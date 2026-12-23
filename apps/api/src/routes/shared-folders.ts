import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  FILE_TRANSFER_SHA256_RE,
  isAllowedFileExtension,
  isDangerousFileExtension,
  validateSharedFolderName,
  validateTransferFilename,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import { assertCsrf, clientIp, requireAuth, requirePasswordCurrent, userAgent } from "../auth/context.js";
import { ApiError, conflict, forbidden, notFound, parseBody } from "../lib/errors.js";
import { recordAudit, type AuditInput } from "../lib/audit.js";
import { PREVIEW_MAX_BYTES, previewContentType } from "../lib/preview.js";
import { asciiFilename, decodeHeaderFilename, headerValue } from "../lib/http-filename.js";
import {
  appendSharedChunk,
  completeSharedUpload,
  createSharedFolder,
  deleteSharedFolder,
  ensureSharedStorage,
  getSharedFile,
  getSharedFileIncludingDeleted,
  getSharedFolderView,
  listSharedFiles,
  listSharedFolders,
  loadSharedFolder,
  removeSharedTemp,
  renameSharedFile,
  requireSharedWrite,
  sharedBlobPath,
  sharedFileMaxBytes,
  sharedFileToJson,
  sharedFolderToJson,
  softDeleteSharedFile,
  startSharedUpload,
  type SharedFileRow,
} from "../services/shared-folders.js";
import { SpoolOffsetError } from "../services/file-transfer.js";

const FolderCreateSchema = z
  .object({
    name: z.string().min(1).max(200),
    visibility: z.enum(["org", "restricted"]).default("org"),
    grants: z
      .array(
        z
          .object({
            principalType: z.enum(["user", "group"]),
            principalId: z.string().uuid(),
            role: z.enum(["read", "write"]),
          })
          .strict(),
      )
      .max(100)
      .default([]),
  })
  .strict();

const RenameSchema = z.object({ name: z.string().min(1).max(400) }).strict();

type Auth = ReturnType<typeof requireAuth>;

function auditBase(req: FastifyRequest, auth: Auth): Omit<AuditInput, "action"> {
  return {
    orgId: auth.user.orgId,
    category: "file",
    actorType: "user",
    actorId: auth.user.id,
    actorLabel: auth.user.username,
    ip: clientIp(req),
    userAgent: userAgent(req),
  };
}

function limits(config: RuntimeConfig): Record<string, number> {
  return {
    maxFileSizeMb: config.sharedFileMaxMb,
    folderQuotaMb: config.sharedFolderQuotaMb,
    orgQuotaMb: config.sharedOrgQuotaMb,
    trashRetentionDays: config.sharedTrashRetentionDays,
  };
}

function validateUploadName(raw: string | null, headerEncoded = true): string {
  if (!raw) throw new ApiError(400, "FILE_NAME_INVALID", "نام فایل ارسال نشده است");
  const name = validateTransferFilename(headerEncoded ? decodeHeaderFilename(raw) : raw);
  if (!name.ok) {
    throw new ApiError(
      400,
      name.code,
      name.code === "FILE_NAME_RESERVED" ? "این نام فایل در ویندوز رزرو شده است" : "نام فایل معتبر نیست",
    );
  }
  // No folder-level extension allow-list exists in this slice; empty means
  // unrestricted, exactly like the session transfer policy semantics.
  if (!isAllowedFileExtension(name.filename, [])) {
    throw forbidden("پسوند این فایل مجاز نیست", "SHARED_FILE_EXTENSION_DENIED");
  }
  if (isDangerousFileExtension(name.filename)) {
    throw forbidden("این نوع فایل اجرایی یا اسکریپتی در پوشه‌ی اشتراکی مجاز نیست", "SHARED_FILE_EXTENSION_DENIED");
  }
  return name.filename;
}

function ownedUploadingFile(auth: Auth, file: SharedFileRow | null): SharedFileRow {
  if (!file || file.uploader_id !== auth.user.id) throw notFound("فایل ارسالی یافت نشد");
  if (file.status !== "uploading") throw conflict("این ارسال دیگر قابل ادامه نیست", "FILE_NOT_UPLOADING");
  return file;
}

export async function registerSharedFolderRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig },
): Promise<void> {
  const { db, config } = deps;
  await ensureSharedStorage(config);
  const hardLimit = sharedFileMaxBytes(config);

  app.get("/api/v1/portal/shared-folders", async (req, reply) => {
    const auth = requireAuth(req);
    const folders = await listSharedFolders(db, auth.user);
    return reply.send({ folders: folders.map(sharedFolderToJson), limits: limits(config) });
  });

  app.post(
    "/api/v1/portal/shared-folders",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } }, bodyLimit: 64 * 1024 },
    async (req, reply) => {
      assertCsrf(req);
      const auth = requirePasswordCurrent(req);
      const body = parseBody(FolderCreateSchema, req.body ?? {});
      const name = validateSharedFolderName(body.name);
      if (!name.ok) {
        throw new ApiError(400, name.code, name.code === "FOLDER_NAME_RESERVED" ? "این نام پوشه رزرو شده است" : "نام پوشه معتبر نیست");
      }
      const folder = await createSharedFolder(db, config, {
        orgId: auth.user.orgId,
        ownerId: auth.user.id,
        name: name.name,
        visibility: body.visibility,
        grants: body.grants.map((grant) => ({
          principalType: grant.principalType,
          principalId: grant.principalId,
          role: grant.role,
        })),
      });
      await recordAudit(db, {
        ...auditBase(req, auth),
        action: "shared_folder.created",
        objectType: "shared_folder",
        objectId: folder.id,
        detail: { name: folder.name, visibility: folder.visibility },
      });
      return reply.code(201).send({
        folder: sharedFolderToJson({ folder, access: "write", usedBytes: 0, fileCount: 0 }),
        limits: limits(config),
      });
    },
  );

  app.delete(
    "/api/v1/portal/shared-folders/:id",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      assertCsrf(req);
      const auth = requirePasswordCurrent(req);
      const params = req.params as { id: string };
      const context = await loadSharedFolder(db, params.id, auth.user);
      if (!context) throw notFound("پوشه یافت نشد");
      if (!context.canDelete) throw forbidden("فقط مالک یا مدیر فایل می‌تواند پوشه را حذف کند", "SHARED_FOLDER_DELETE_DENIED");
      await deleteSharedFolder(db, context.folder.id);
      await recordAudit(db, {
        ...auditBase(req, auth),
        category: "file",
        severity: "warning",
        action: "shared_folder.deleted",
        objectType: "shared_folder",
        objectId: context.folder.id,
        detail: { name: context.folder.name },
      });
      return reply.send({ ok: true });
    },
  );

  app.get("/api/v1/portal/shared-folders/:id/files", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    const context = await loadSharedFolder(db, params.id, auth.user);
    if (!context) throw notFound("پوشه یافت نشد");
    const [files, view] = await Promise.all([listSharedFiles(db, context.folder.id), getSharedFolderView(db, context.folder, context.access)]);
    return reply.send({
      folder: sharedFolderToJson(view),
      files: files.map(sharedFileToJson),
      limits: limits(config),
    });
  });

  // Chunked upload, step 1: create or resume an upload. The client never sends
  // a filesystem path; temp bytes are named from the server-generated file id.
  app.post(
    "/api/v1/portal/shared-folders/:id/files/uploads",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } }, bodyLimit: 1024 },
    async (req, reply) => {
      assertCsrf(req);
      const auth = requirePasswordCurrent(req);
      const params = req.params as { id: string };
      const context = await loadSharedFolder(db, params.id, auth.user);
      if (!context) throw notFound("پوشه یافت نشد");
      requireSharedWrite(context);

      const fileName = headerValue(req, "x-file-name");
      const filename = validateUploadName(fileName);
      const sizeHeader = headerValue(req, "x-file-size");
      const declaredSize = sizeHeader === null ? Number.NaN : Number(sizeHeader);
      if (!Number.isInteger(declaredSize) || declaredSize < 0) {
        throw new ApiError(400, "FILE_SIZE_INVALID", "حجم فایل معتبر نیست");
      }
      if (declaredSize > hardLimit) {
        throw new ApiError(413, "SHARED_FILE_TOO_LARGE", `حجم فایل بیش از سقف ${config.sharedFileMaxMb} مگابایت است`);
      }
      const declaredSha = headerValue(req, "x-file-sha256")?.toLowerCase() ?? null;
      if (declaredSha && !FILE_TRANSFER_SHA256_RE.test(declaredSha)) {
        throw new ApiError(400, "FILE_HASH_INVALID", "چک‌سام SHA-256 معتبر نیست");
      }
      const overwrite = ["1", "true"].includes((headerValue(req, "x-file-overwrite") ?? "").toLowerCase());
      const started = await startSharedUpload(db, config, {
        folderId: context.folder.id,
        orgId: auth.user.orgId,
        userId: auth.user.id,
        filename,
        sizeBytes: declaredSize,
        overwrite,
      });
      await recordAudit(db, {
        ...auditBase(req, auth),
        action: "shared_file.upload_started",
        objectType: "shared_file",
        objectId: started.file.id,
        detail: { folderId: context.folder.id, filename, sizeBytes: declaredSize },
      });
      return reply.code(started.uploadedBytes > 0 ? 200 : 201).send({
        file: sharedFileToJson(started.file),
        uploadedBytes: started.uploadedBytes,
      });
    },
  );

  // Chunked upload, step 2: append one slice at the exact confirmed offset.
  app.put(
    "/api/v1/portal/shared-folders/:id/files/uploads/:fileId",
    { config: { rateLimit: { max: 600, timeWindow: "1 minute" } }, bodyLimit: hardLimit },
    async (req, reply) => {
      assertCsrf(req);
      const auth = requirePasswordCurrent(req);
      const params = req.params as { id: string; fileId: string };
      const context = await loadSharedFolder(db, params.id, auth.user);
      if (!context) throw notFound("پوشه یافت نشد");
      requireSharedWrite(context);
      const file = ownedUploadingFile(auth, await getSharedFile(db, context.folder.id, params.fileId));

      const offsetHeader = headerValue(req, "x-file-offset");
      const offset = offsetHeader === null ? Number.NaN : Number(offsetHeader);
      if (!Number.isInteger(offset) || offset < 0) {
        throw new ApiError(400, "FILE_OFFSET_INVALID", "موقعیت قطعه معتبر نیست");
      }
      const lengthHeader = headerValue(req, "content-length");
      const declaredLength = lengthHeader === null ? Number.NaN : Number(lengthHeader);
      if (!Number.isInteger(declaredLength) || declaredLength < 0) {
        throw new ApiError(400, "CONTENT_LENGTH_INVALID", "طول درخواست معتبر نیست");
      }
      if (offset + declaredLength > Number(file.size_bytes)) {
        throw new ApiError(413, "SHARED_FILE_TOO_LARGE", "حجم فایل بیش از سقف اعلام‌شده است");
      }
      const body = req.body as unknown;
      if (!body || typeof (body as { pipe?: unknown }).pipe !== "function") {
        throw new ApiError(415, "FILE_BODY_REQUIRED", "بدنه‌ی فایل ارسال نشده است");
      }
      try {
        const { receivedBytes } = await appendSharedChunk(
          config,
          file,
          offset,
          body as unknown as import("node:stream").Readable,
        );
        return reply.send({ receivedBytes });
      } catch (error) {
        if (error instanceof SpoolOffsetError) {
          throw new ApiError(409, "FILE_OFFSET_MISMATCH", "موقعیت قطعه با فایل ذخیره‌شده مطابقت ندارد", {
            receivedBytes: error.receivedBytes,
          });
        }
        if ((error as { code?: string }).code === "FILE_TOO_LARGE") {
          throw new ApiError(413, "SHARED_FILE_TOO_LARGE", "حجم فایل بیش از سقف اعلام‌شده است");
        }
        throw new ApiError(400, "UPLOAD_RECEIVE_FAILED", "دریافت قطعه ناقص ماند");
      }
    },
  );

  // Chunked upload, step 3: verify size/hash, scan, dedupe and commit.
  app.post(
    "/api/v1/portal/shared-folders/:id/files/uploads/:fileId/complete",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      assertCsrf(req);
      const auth = requirePasswordCurrent(req);
      const params = req.params as { id: string; fileId: string };
      const context = await loadSharedFolder(db, params.id, auth.user);
      if (!context) throw notFound("پوشه یافت نشد");
      requireSharedWrite(context);
      const file = ownedUploadingFile(auth, await getSharedFile(db, context.folder.id, params.fileId));
      const sha = headerValue(req, "x-file-sha256")?.toLowerCase() ?? null;
      if (!sha || !FILE_TRANSFER_SHA256_RE.test(sha)) {
        throw new ApiError(400, "FILE_HASH_REQUIRED", "چک‌سام SHA-256 فایل لازم است");
      }
      const ready = await completeSharedUpload(db, config, { file, sha256: sha, actor: { id: auth.user.id, label: auth.user.username } });
      await recordAudit(db, {
        ...auditBase(req, auth),
        action: "shared_file.uploaded",
        objectType: "shared_file",
        objectId: ready.id,
        detail: { folderId: ready.folder_id, filename: ready.name, sizeBytes: Number(ready.size_bytes), sha256: ready.sha256 },
      });
      return reply.code(201).send({ file: sharedFileToJson(ready) });
    },
  );

  app.patch("/api/v1/portal/shared-folders/:id/files/:fileId", async (req, reply) => {
    assertCsrf(req);
    const auth = requirePasswordCurrent(req);
    const params = req.params as { id: string; fileId: string };
    const context = await loadSharedFolder(db, params.id, auth.user);
    if (!context) throw notFound("پوشه یافت نشد");
    requireSharedWrite(context);
    const file = await getSharedFile(db, context.folder.id, params.fileId);
    if (!file || file.status !== "ready") throw notFound("فایل یافت نشد");
    const body = parseBody(RenameSchema, req.body ?? {});
    const next = validateUploadName(body.name, false);
    const renamed = await renameSharedFile(db, file, next);
    if (!renamed) throw conflict("این فایل قابل تغییر نام نیست", "FILE_NOT_RENAMEABLE");
    await recordAudit(db, {
      ...auditBase(req, auth),
      action: "shared_file.renamed",
      objectType: "shared_file",
      objectId: renamed.id,
      detail: { folderId: renamed.folder_id, from: file.name, to: renamed.name },
    });
    return reply.send({ file: sharedFileToJson(renamed) });
  });

  app.delete("/api/v1/portal/shared-folders/:id/files/:fileId", async (req, reply) => {
    assertCsrf(req);
    const auth = requirePasswordCurrent(req);
    const params = req.params as { id: string; fileId: string };
    const context = await loadSharedFolder(db, params.id, auth.user);
    if (!context) throw notFound("پوشه یافت نشد");
    requireSharedWrite(context);
    const file = await getSharedFile(db, context.folder.id, params.fileId);
    if (!file) throw notFound("فایل یافت نشد");
    if (file.status === "uploading") {
      await removeSharedTemp(config, file.id);
    }
    const deleted = await softDeleteSharedFile(db, file.id);
    if (!deleted) throw conflict("این فایل قابل حذف نیست", "FILE_NOT_DELETABLE");
    await recordAudit(db, {
      ...auditBase(req, auth),
      category: "file",
      severity: "warning",
      action: "shared_file.deleted",
      objectType: "shared_file",
      objectId: deleted.id,
      detail: { folderId: deleted.folder_id, filename: deleted.name, sha256: deleted.sha256 },
    });
    return reply.send({ ok: true });
  });

  app.get("/api/v1/portal/shared-folders/:id/files/:fileId/content", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string; fileId: string };
    const context = await loadSharedFolder(db, params.id, auth.user);
    if (!context) throw notFound("پوشه یافت نشد");
    const file = await getSharedFile(db, context.folder.id, params.fileId);
    if (!file) {
      const deleted = await getSharedFileIncludingDeleted(db, context.folder.id, params.fileId);
      if (deleted?.deleted_at) throw new ApiError(410, "FILE_EXPIRED", "این فایل حذف شده است");
      throw notFound("فایل یافت نشد");
    }
    if (file.status !== "ready" || !file.sha256) throw conflict("فایل هنوز آماده نیست", "FILE_NOT_READY");
    const path = sharedBlobPath(config, file.sha256);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new ApiError(410, "FILE_EXPIRED", "محتوای فایل در دسترس نیست");

    const preview = (req.query as { preview?: string }).preview === "1";
    if (preview) {
      const contentType = previewContentType(file.name);
      if (!contentType) throw new ApiError(415, "FILE_PREVIEW_UNSUPPORTED", "پیش‌نمایش این نوع فایل پشتیبانی نمی‌شود");
      const length = Math.min(info.size, PREVIEW_MAX_BYTES);
      await recordAudit(db, {
        ...auditBase(req, auth),
        action: "shared_file.previewed",
        objectType: "shared_file",
        objectId: file.id,
        detail: { folderId: file.folder_id, filename: file.name, bytes: length },
      });
      reply.header("content-type", contentType);
      reply.header("content-length", String(length));
      reply.header("content-disposition", "inline");
      reply.header("content-security-policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
      reply.header("x-content-type-options", "nosniff");
      return reply.send(createReadStream(path, { end: length - 1 }));
    }
    await recordAudit(db, {
      ...auditBase(req, auth),
      action: "shared_file.downloaded",
      objectType: "shared_file",
      objectId: file.id,
      detail: { folderId: file.folder_id, filename: file.name, sizeBytes: Number(file.size_bytes) },
    });
    reply.header("content-type", "application/octet-stream");
    reply.header("content-length", String(info.size));
    reply.header(
      "content-disposition",
      `attachment; filename="${asciiFilename(file.name)}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    reply.header("x-content-type-options", "nosniff");
    return reply.send(createReadStream(path));
  });
}
