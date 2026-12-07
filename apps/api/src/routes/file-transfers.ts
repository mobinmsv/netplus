import { createReadStream } from "node:fs";
import { stat, writeFile } from "node:fs/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  isAllowedFileExtension,
  validateRequestedHostPath,
  validateTransferFilename,
  FILE_TRANSFER_SHA256_RE,
} from "@netplus/shared";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, requirePasswordCurrent, userAgent } from "../auth/context.js";
import { ApiError, conflict, forbidden, notFound, serviceUnavailable } from "../lib/errors.js";
import { recordAudit } from "../lib/audit.js";
import { getSession, getSessionForUser } from "../services/sessions.js";
import { scanFile } from "../services/file-scan.js";
import {
  appendChunkToSpool,
  auditFileDenied,
  auditFileRequested,
  buildTransferToken,
  cancelTransfer,
  checkTransferQuota,
  claimTransfer,
  completeTransfer,
  createTransferRow,
  ensureTransferSpool,
  findResumableUpload,
  getTransfer,
  hashSpoolFile,
  listTransfers,
  markTransferFailed,
  markTransferReady,
  receiveBodyToSpool,
  removeSpoolFile,
  resolveTransferPolicy,
  sendFileRequest,
  spoolSize,
  SpoolOffsetError,
  transferAgentUrl,
  transferMaxBytes,
  transferModeAllows,
  transferSpoolPath,
  transferToJson,
  transferTokenExpiry,
  verifyTransferToken,
  type FileTransferRow,
  type FileTransferDirection,
  type TransferPolicyDecision,
} from "../services/file-transfer.js";

const DownloadRequestSchema = z.object({ path: z.string().min(1).max(4096) }).strict();

const PREVIEW_MAX_BYTES = 512 * 1024;

// Only inert text and image types are served inline; everything else stays an
// attachment and is never rendered by this origin.
const PREVIEW_TYPES: Record<string, string> = {
  txt: "text/plain; charset=utf-8",
  log: "text/plain; charset=utf-8",
  csv: "text/plain; charset=utf-8",
  json: "text/plain; charset=utf-8",
  xml: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  ini: "text/plain; charset=utf-8",
  cfg: "text/plain; charset=utf-8",
  yml: "text/plain; charset=utf-8",
  yaml: "text/plain; charset=utf-8",
  js: "text/plain; charset=utf-8",
  ts: "text/plain; charset=utf-8",
  css: "text/plain; charset=utf-8",
  html: "text/plain; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

function previewContentType(filename: string): string | null {
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  return PREVIEW_TYPES[extension] ?? null;
}

function headerValue(req: FastifyRequest, name: string): string | null {
  const value = req.headers[name];
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === "string" ? value : null;
}

function decodeHeaderFilename(raw: string): string {
  if (!raw.includes("%")) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function shaHeadersMatch(declared: string | null, actual: string): boolean {
  return declared !== null && declared.toLowerCase() === actual.toLowerCase();
}

async function recordFailure(
  db: Db,
  config: RuntimeConfig,
  transfer: FileTransferRow,
  code: string,
): Promise<void> {
  const failed = await markTransferFailed(db, transfer.id, code);
  await removeSpoolFile(config, transfer.id);
  if (!failed) return;
  await recordAudit(db, {
    orgId: failed.org_id,
    category: "file",
    severity: "warning",
    actorType: "user",
    actorId: failed.user_id,
    action: "file.failed",
    objectType: "file_transfer",
    objectId: failed.id,
    detail: { sessionId: failed.session_id, direction: failed.direction, code },
  });
}

async function failAgentTransfer(
  db: Db,
  transfer: FileTransferRow,
  code: string,
): Promise<void> {
  const failed = await markTransferFailed(db, transfer.id, code);
  if (!failed) return;
  await recordAudit(db, {
    orgId: failed.org_id,
    category: "file",
    severity: "warning",
    actorType: "agent",
    actorId: failed.host_id,
    action: "file.failed",
    objectType: "file_transfer",
    objectId: failed.id,
    detail: { sessionId: failed.session_id, direction: failed.direction, code },
  });
}

function ensureDirection(
  decision: TransferPolicyDecision,
  direction: FileTransferDirection,
  ctx: { orgId: string; userId: string; userLabel: string; sessionId: string; ip: string; userAgent: string },
  db: Db,
): void {
  if (!decision.allowed) {
    void auditFileDenied(db, { ...ctx, direction, code: decision.code, reason: decision.reason });
    throw forbidden(
      decision.code === "APPLICATION_ACCESS_REVOKED"
        ? "دسترسی شما به این برنامه دیگر معتبر نیست"
        : "انتقال فایل برای این برنامه مجاز نیست",
      decision.code,
    );
  }
  if (!transferModeAllows(decision.policy.mode, direction)) {
    void auditFileDenied(db, { ...ctx, direction, code: "FILE_TRANSFER_DIRECTION_DENIED", reason: decision.policy.mode });
    throw forbidden(
      direction === "upload" ? "ارسال فایل برای این برنامه مجاز نیست" : "دریافت فایل برای این برنامه مجاز نیست",
      "FILE_TRANSFER_DIRECTION_DENIED",
    );
  }
}

function asciiFilename(filename: string): string {
  return filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
}

export async function registerFileTransferRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, config, hub } = deps;
  await ensureTransferSpool(config);
  const hardLimit = config.fileTransferMaxMb * 1024 * 1024;

  app.get("/api/v1/portal/sessions/:id/files", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    const session = await getSessionForUser(db, auth.user.id, params.id);
    if (!session) throw notFound("نشست یافت نشد");
    const transfers = await listTransfers(db, session.id, auth.user.id);
    const decision = await resolveTransferPolicy(db, config, session);
    return reply.send({
      transfers: transfers.map(transferToJson),
      session: {
        id: session.id,
        status: session.status,
        hostOnline: hub.isOnline(session.host_id),
      },
      policy: decision.allowed
        ? {
            fileTransfer: decision.policy.mode,
            allowedDirectories: decision.policy.allowedDirectories,
            allowedExtensions: decision.policy.allowedExtensions,
            fileSizeLimitMb: decision.policy.fileSizeLimitMb,
          }
        : { fileTransfer: "disabled", allowedDirectories: [], allowedExtensions: [], fileSizeLimitMb: 0 },
      accessRevoked: !decision.allowed,
      limits: {
        maxFileSizeMb: decision.allowed ? decision.policy.fileSizeLimitMb : 0,
        sessionQuotaMb: config.fileTransferSessionQuotaMb,
        retentionMinutes: config.fileTransferRetentionMinutes,
      },
    });
  });

  // Shared authorization for starting or continuing an upload. Re-evaluated on
  // every chunk so a revoked assignment or an ended session stops the transfer.
  const authorizeUpload = async (req: FastifyRequest) => {
    const auth = requirePasswordCurrent(req);
    const params = req.params as { id: string };
    const session = await getSessionForUser(db, auth.user.id, params.id);
    if (!session) throw notFound("نشست یافت نشد");
    const decision = await resolveTransferPolicy(db, config, session);
    const auditCtx = {
      orgId: session.org_id,
      userId: auth.user.id,
      userLabel: auth.user.email,
      sessionId: session.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
    };
    ensureDirection(decision, "upload", auditCtx, db);
    if (!decision.allowed) throw forbidden("انتقال فایل مجاز نیست", "FILE_TRANSFER_DENIED");
    if (session.status !== "running") {
      void auditFileDenied(db, { ...auditCtx, direction: "upload", code: "SESSION_NOT_ACTIVE", reason: session.status });
      throw conflict("این نشست فعال نیست؛ انتقال فایل ممکن نیست", "SESSION_NOT_ACTIVE");
    }
    if (!hub.isOnline(session.host_id)) {
      void auditFileDenied(db, { ...auditCtx, direction: "upload", code: "HOST_OFFLINE", reason: "offline" });
      throw serviceUnavailable("میزبان این نشست آفلاین است", "HOST_OFFLINE");
    }
    return { auth, session, decision, auditCtx };
  };

  const ownedUpload = async (req: FastifyRequest, sessionId: string, userId: string) => {
    const params = req.params as { transferId: string };
    const transfer = await getTransfer(db, params.transferId);
    if (!transfer || transfer.session_id !== sessionId || transfer.user_id !== userId || transfer.direction !== "upload") {
      throw notFound("انتقال فایل یافت نشد");
    }
    if (transfer.status !== "in_progress") throw conflict("این انتقال دیگر قابل ادامه نیست", "TRANSFER_NOT_ACTIVE");
    return transfer;
  };

  // Chunked upload, step 1: create a transfer or resume an interrupted one.
  app.post(
    "/api/v1/portal/sessions/:id/files/uploads",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } }, bodyLimit: 1024 },
    async (req, reply) => {
      assertCsrf(req);
      const { auth, session, decision, auditCtx } = await authorizeUpload(req);
      const policy = decision.policy;
      const maxBytes = transferMaxBytes(policy);

      const rawFilename = headerValue(req, "x-file-name");
      if (!rawFilename) {
        void auditFileDenied(db, { ...auditCtx, direction: "upload", code: "FILE_NAME_INVALID", reason: "missing" });
        throw new ApiError(400, "FILE_NAME_INVALID", "نام فایل ارسال نشده است");
      }
      const name = validateTransferFilename(decodeHeaderFilename(rawFilename));
      if (!name.ok) {
        void auditFileDenied(db, { ...auditCtx, direction: "upload", code: name.code, reason: "filename" });
        throw new ApiError(
          400,
          name.code,
          name.code === "FILE_NAME_RESERVED" ? "این نام فایل در ویندوز رزرو شده است" : "نام فایل معتبر نیست",
        );
      }
      if (!isAllowedFileExtension(name.filename, policy.allowedExtensions)) {
        void auditFileDenied(db, { ...auditCtx, direction: "upload", code: "FILE_EXTENSION_DENIED", reason: "extension" });
        throw forbidden("پسوند این فایل برای انتقال مجاز نیست", "FILE_EXTENSION_DENIED");
      }
      const declaredSha = headerValue(req, "x-file-sha256")?.toLowerCase();
      if (!declaredSha || !FILE_TRANSFER_SHA256_RE.test(declaredSha)) {
        void auditFileDenied(db, { ...auditCtx, direction: "upload", code: "FILE_HASH_REQUIRED", reason: "sha256" });
        throw new ApiError(400, "FILE_HASH_REQUIRED", "چک‌سام SHA-256 فایل لازم است");
      }
      const sizeHeader = headerValue(req, "x-file-size");
      const declaredSize = sizeHeader === null ? Number.NaN : Number(sizeHeader);
      if (!Number.isInteger(declaredSize) || declaredSize < 0) {
        throw new ApiError(400, "FILE_SIZE_INVALID", "حجم فایل معتبر نیست");
      }
      if (declaredSize > maxBytes) {
        void auditFileDenied(db, {
          ...auditCtx,
          direction: "upload",
          code: "FILE_TOO_LARGE",
          reason: `limit=${policy.fileSizeLimitMb}mb`,
        });
        throw new ApiError(413, "FILE_TOO_LARGE", `حجم فایل بیش از سقف ${policy.fileSizeLimitMb} مگابایت است`);
      }

      const existing = await findResumableUpload(db, session.id, auth.user.id, name.filename, declaredSha);
      if (existing) {
        const uploaded = await spoolSize(config, existing.id);
        if (uploaded <= declaredSize) {
          return reply.code(200).send({ transfer: transferToJson(existing), uploadedBytes: uploaded });
        }
        // A spool longer than the declared file cannot be resumed safely.
        await recordFailure(db, config, existing, "SPOOL_INCONSISTENT");
      }

      const quota = await checkTransferQuota(db, session.id, declaredSize, config);
      if (!quota.ok) {
        void auditFileDenied(db, { ...auditCtx, direction: "upload", code: "FILE_TRANSFER_QUOTA", reason: quota.reason });
        throw new ApiError(429, "FILE_TRANSFER_QUOTA", "سهمیه یا تعداد انتقال‌های هم‌زمان این نشست تکمیل شده است");
      }
      const overwrite = ["1", "true"].includes((headerValue(req, "x-file-overwrite") ?? "").toLowerCase());
      const transfer = await createTransferRow(db, {
        orgId: session.org_id,
        sessionId: session.id,
        userId: auth.user.id,
        hostId: session.host_id,
        direction: "upload",
        filename: name.filename,
        overwrite,
        status: "in_progress",
      });
      await db.query("UPDATE file_transfers SET size_bytes=$2, detail = detail || $3::jsonb WHERE id=$1", [
        transfer.id,
        String(declaredSize),
        JSON.stringify({ uploadSha256: declaredSha, declaredSize }),
      ]);
      return reply
        .code(201)
        .send({ transfer: transferToJson({ ...transfer, size_bytes: String(declaredSize) }), uploadedBytes: 0 });
    },
  );

  // Chunked upload, step 2: append one slice at the exact confirmed offset.
  app.put(
    "/api/v1/portal/sessions/:id/files/uploads/:transferId",
    { config: { rateLimit: { max: 600, timeWindow: "1 minute" } }, bodyLimit: hardLimit },
    async (req, reply) => {
      assertCsrf(req);
      const { auth, session, decision } = await authorizeUpload(req);
      const transfer = await ownedUpload(req, session.id, auth.user.id);
      const offsetHeader = headerValue(req, "x-file-offset");
      const offset = offsetHeader === null ? Number.NaN : Number(offsetHeader);
      if (!Number.isInteger(offset) || offset < 0) {
        throw new ApiError(400, "FILE_OFFSET_INVALID", "موقعیت قطعه معتبر نیست");
      }
      const declaredSize = Number(transfer.detail?.declaredSize ?? 0);
      const maxBytes = declaredSize > 0 ? declaredSize : transferMaxBytes(decision.policy);
      const lengthHeader = headerValue(req, "content-length");
      const declaredLength = lengthHeader === null ? Number.NaN : Number(lengthHeader);
      if (!Number.isInteger(declaredLength) || declaredLength < 0) {
        throw new ApiError(400, "CONTENT_LENGTH_INVALID", "طول درخواست معتبر نیست");
      }
      if (offset + declaredLength > maxBytes) {
        await recordFailure(db, config, transfer, "FILE_TOO_LARGE");
        throw new ApiError(413, "FILE_TOO_LARGE", "حجم فایل بیش از سقف مجاز است");
      }
      const body = req.body as unknown;
      if (!body || typeof (body as { pipe?: unknown }).pipe !== "function") {
        throw new ApiError(415, "FILE_BODY_REQUIRED", "بدنه‌ی فایل ارسال نشده است");
      }
      try {
        const { receivedBytes } = await appendChunkToSpool(
          transferSpoolPath(config, transfer.id),
          offset,
          body as unknown as import("node:stream").Readable,
          maxBytes,
        );
        return reply.send({ receivedBytes });
      } catch (error) {
        if (error instanceof SpoolOffsetError) {
          throw new ApiError(409, "FILE_OFFSET_MISMATCH", "موقعیت قطعه با فایل ذخیره‌شده مطابقت ندارد", {
            receivedBytes: error.receivedBytes,
          });
        }
        if ((error as { code?: string }).code === "FILE_TOO_LARGE") {
          await recordFailure(db, config, transfer, "FILE_TOO_LARGE");
          throw new ApiError(413, "FILE_TOO_LARGE", "حجم فایل بیش از سقف مجاز است");
        }
        // Keep the accepted bytes: the browser resumes at the server-confirmed offset.
        throw new ApiError(400, "UPLOAD_RECEIVE_FAILED", "دریافت قطعه ناقص ماند");
      }
    },
  );

  // Chunked upload, step 3: verify the whole spool, then dispatch it to the host.
  app.post(
    "/api/v1/portal/sessions/:id/files/uploads/:transferId/complete",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      assertCsrf(req);
      const { auth, session } = await authorizeUpload(req);
      const transfer = await ownedUpload(req, session.id, auth.user.id);
      const declaredSha = typeof transfer.detail?.uploadSha256 === "string" ? transfer.detail.uploadSha256 : null;
      const declaredSize = Number(transfer.detail?.declaredSize ?? 0);
      const hashed = await hashSpoolFile(transferSpoolPath(config, transfer.id));
      if (hashed.sizeBytes !== declaredSize) {
        throw conflict("فایل کامل دریافت نشده است؛ ادامه‌ی ارسال را از سر بگیرید", "FILE_INCOMPLETE");
      }
      // A zero-byte upload never wrote a spool; create it so the agent can fetch it.
      if (declaredSize === 0) {
        await writeFile(transferSpoolPath(config, transfer.id), Buffer.alloc(0), { mode: 0o600 }).catch(() => undefined);
      }
      if (!declaredSha || !shaHeadersMatch(declaredSha, hashed.sha256)) {
        await recordFailure(db, config, transfer, "FILE_HASH_MISMATCH");
        throw new ApiError(400, "FILE_HASH_MISMATCH", "چک‌سام فایل با محتوای دریافت‌شده مطابقت ندارد");
      }
      const quotaAfter = await checkTransferQuota(db, session.id, 0, config);
      if (!quotaAfter.ok) {
        await recordFailure(db, config, transfer, "FILE_TRANSFER_QUOTA");
        throw new ApiError(429, "FILE_TRANSFER_QUOTA", "سهمیه یا تعداد انتقال‌های هم‌زمان این نشست تکمیل شده است");
      }
      const scan = await scanFile(transferSpoolPath(config, transfer.id), {
        command: config.fileTransferScanCommand,
        args: config.fileTransferScanArgs,
        timeoutMs: config.fileTransferScanTimeoutMs,
      });
      if (!scan.ok) {
        await recordFailure(db, config, transfer, scan.code);
        void auditFileDenied(db, {
          orgId: session.org_id,
          userId: auth.user.id,
          userLabel: auth.user.email,
          sessionId: session.id,
          ip: clientIp(req),
          userAgent: userAgent(req),
          direction: "upload",
          code: scan.code,
          reason: scan.detail ?? scan.code,
        });
        throw new ApiError(422, scan.code, "اسکن امنیتی فایل را رد کرد");
      }
      const ready = await markTransferReady(db, transfer.id, hashed.sizeBytes, hashed.sha256);
      if (!ready) throw conflict("وضعیت انتقال فایل معتبر نیست", "TRANSFER_STATE_INVALID");
      const expiry = transferTokenExpiry();
      const token = buildTransferToken(config, ready, expiry.expiresAt);
      const sent = sendFileRequest(hub, session.host_id, {
        type: "session.file",
        sessionId: session.id,
        transferId: ready.id,
        direction: "upload",
        path: ready.filename,
        filename: ready.filename,
        url: transferAgentUrl(ready.id, token),
        sha256: hashed.sha256,
        sizeBytes: hashed.sizeBytes,
        overwrite: ready.overwrite,
        expiresAt: expiry.expiresAt.toISOString(),
      });
      if (!sent) {
        await recordFailure(db, config, ready, "HOST_OFFLINE");
        throw serviceUnavailable("میزبان این نشست آفلاین است", "HOST_OFFLINE");
      }
      await auditFileRequested(db, ready, { id: auth.user.id, label: auth.user.email }, clientIp(req), userAgent(req));
      return reply.code(201).send({ transfer: transferToJson(ready) });
    },
  );

  // Cancels a queued or in-flight transfer. The one-time agent token is bound
  // to the pending row, so an agent that has not claimed it can no longer do so.
  app.post(
    "/api/v1/portal/sessions/:id/files/:transferId/cancel",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      assertCsrf(req);
      const auth = requirePasswordCurrent(req);
      const params = req.params as { id: string; transferId: string };
      const session = await getSessionForUser(db, auth.user.id, params.id);
      if (!session) throw notFound("نشست یافت نشد");
      const cancelled = await cancelTransfer(db, params.transferId, session.id, auth.user.id);
      if (!cancelled) {
        const existing = await getTransfer(db, params.transferId);
        if (!existing || existing.session_id !== session.id || existing.user_id !== auth.user.id) {
          throw notFound("انتقال فایل یافت نشد");
        }
        throw conflict("این انتقال دیگر قابل لغو نیست", "TRANSFER_NOT_CANCELLABLE");
      }
      await removeSpoolFile(config, cancelled.id);
      await recordAudit(db, {
        orgId: cancelled.org_id,
        category: "file",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.email,
        action: "file.cancelled",
        objectType: "file_transfer",
        objectId: cancelled.id,
        ip: clientIp(req),
        userAgent: userAgent(req),
        detail: { sessionId: session.id, direction: cancelled.direction, filename: cancelled.filename },
      });
      return reply.send({ transfer: transferToJson(cancelled) });
    },
  );

  app.post(
    "/api/v1/portal/sessions/:id/files/download",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const auth = requirePasswordCurrent(req);
      assertCsrf(req);
      const params = req.params as { id: string };
      const ip = clientIp(req);
      const ua = userAgent(req);
      const session = await getSessionForUser(db, auth.user.id, params.id);
      if (!session) throw notFound("نشست یافت نشد");
      const decision = await resolveTransferPolicy(db, config, session);
      const auditCtx = {
        orgId: session.org_id,
        userId: auth.user.id,
        userLabel: auth.user.email,
        sessionId: session.id,
        ip,
        userAgent: ua,
      };
      ensureDirection(decision, "download", auditCtx, db);
      if (session.status !== "running") {
        void auditFileDenied(db, { ...auditCtx, direction: "download", code: "SESSION_NOT_ACTIVE", reason: session.status });
        throw conflict("این نشست فعال نیست؛ انتقال فایل ممکن نیست", "SESSION_NOT_ACTIVE");
      }
      if (!hub.isOnline(session.host_id)) {
        void auditFileDenied(db, { ...auditCtx, direction: "download", code: "HOST_OFFLINE", reason: "offline" });
        throw serviceUnavailable("میزبان این نشست آفلاین است", "HOST_OFFLINE");
      }
      if (!decision.allowed) throw forbidden("انتقال فایل مجاز نیست", "FILE_TRANSFER_DENIED");
      const body = DownloadRequestSchema.safeParse(req.body);
      if (!body.success) throw new ApiError(400, "FILE_PATH_INVALID", "مسیر فایل درخواستی معتبر نیست");
      const requested = validateRequestedHostPath(body.data.path);
      if (!requested.ok) {
        void auditFileDenied(db, { ...auditCtx, direction: "download", code: requested.code, reason: "path" });
        throw new ApiError(
          400,
          requested.code,
          requested.code === "FILE_PATH_TRAVERSAL" ? "مسیر شامل بازگشت به پوشه‌ی بالاتر است" : "مسیر باید مطلق باشد",
        );
      }
      const policy = decision.policy;
      const basename = requested.path.split(/[\\/]/).pop() ?? "";
      const filename = validateTransferFilename(basename);
      if (!filename.ok) {
        void auditFileDenied(db, { ...auditCtx, direction: "download", code: filename.code, reason: "filename" });
        throw new ApiError(400, filename.code, "نام فایل مسیر معتبر نیست");
      }
      if (!isAllowedFileExtension(filename.filename, policy.allowedExtensions)) {
        void auditFileDenied(db, { ...auditCtx, direction: "download", code: "FILE_EXTENSION_DENIED", reason: "extension" });
        throw forbidden("پسوند این فایل برای انتقال مجاز نیست", "FILE_EXTENSION_DENIED");
      }
      const quota = await checkTransferQuota(db, session.id, 0, config);
      if (!quota.ok) {
        void auditFileDenied(db, { ...auditCtx, direction: "download", code: "FILE_TRANSFER_QUOTA", reason: quota.reason });
        throw new ApiError(429, "FILE_TRANSFER_QUOTA", "سهمیه یا تعداد انتقال‌های هم‌زمان این نشست تکمیل شده است");
      }
      const transfer = await createTransferRow(db, {
        orgId: session.org_id,
        sessionId: session.id,
        userId: auth.user.id,
        hostId: session.host_id,
        direction: "download",
        filename: filename.filename,
        overwrite: false,
        status: "pending",
      });
      // The agent must enforce exactly the same byte ceiling that the portal
      // user was shown, so persist it on the row (metadata only).
      await db.query("UPDATE file_transfers SET detail = detail || $2::jsonb WHERE id=$1", [
        transfer.id,
        JSON.stringify({ maxBytes: transferMaxBytes(policy), requestedPath: requested.path }),
      ]);
      const expiry = transferTokenExpiry();
      const token = buildTransferToken(config, transfer, expiry.expiresAt);
      const sent = sendFileRequest(hub, session.host_id, {
        type: "session.file",
        sessionId: session.id,
        transferId: transfer.id,
        direction: "download",
        path: requested.path,
        filename: filename.filename,
        url: transferAgentUrl(transfer.id, token),
        sizeBytes: 0,
        expiresAt: expiry.expiresAt.toISOString(),
      });
      if (!sent) {
        await recordFailure(db, config, transfer, "HOST_OFFLINE");
        throw serviceUnavailable("میزبان این نشست آفلاین است", "HOST_OFFLINE");
      }
      await auditFileRequested(db, transfer, { id: auth.user.id, label: auth.user.email }, ip, ua);
      return reply.code(201).send({ transfer: transferToJson(transfer) });
    },
  );

  app.get("/api/v1/portal/sessions/:id/files/:transferId/content", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string; transferId: string };
    const session = await getSessionForUser(db, auth.user.id, params.id);
    if (!session) throw notFound("نشست یافت نشد");
    const transfer = await getTransfer(db, params.transferId);
    if (!transfer || transfer.session_id !== session.id || transfer.user_id !== auth.user.id) throw notFound("انتقال فایل یافت نشد");
    if (transfer.direction !== "download") throw new ApiError(400, "FILE_NOT_DOWNLOADABLE", "این انتقال فایل قابل دانلود نیست");
    if (transfer.status !== "completed") throw conflict("فایل هنوز آماده نیست", "FILE_NOT_READY");
    const path = transferSpoolPath(config, transfer.id);
    const info = await stat(path).catch(() => null);
    if (!info || !info.isFile()) {
      throw new ApiError(410, "FILE_EXPIRED", "فایل موقت منقضی شده است؛ لطفاً دوباره درخواست دهید");
    }
    const preview = (req.query as { preview?: string }).preview === "1";
    if (preview) {
      // Preview only known-safe text and image types: the bytes come from the
      // host and must never be executed by this origin.
      const contentType = previewContentType(transfer.filename);
      if (!contentType) throw new ApiError(415, "FILE_PREVIEW_UNSUPPORTED", "پیش‌نمایش این نوع فایل پشتیبانی نمی‌شود");
      const length = Math.min(info.size, PREVIEW_MAX_BYTES);
      await recordAudit(db, {
        orgId: transfer.org_id,
        category: "file",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.email,
        action: "file.previewed",
        objectType: "file_transfer",
        objectId: transfer.id,
        ip: clientIp(req),
        userAgent: userAgent(req),
        detail: { sessionId: session.id, direction: "download", filename: transfer.filename, bytes: length },
      });
      reply.header("content-type", contentType);
      reply.header("content-length", String(length));
      reply.header("content-disposition", "inline");
      reply.header("content-security-policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
      reply.header("x-content-type-options", "nosniff");
      return reply.send(createReadStream(path, { end: length - 1 }));
    }
    await recordAudit(db, {
      orgId: transfer.org_id,
      category: "file",
      actorType: "user",
      actorId: auth.user.id,
      actorLabel: auth.user.email,
      action: "file.downloaded",
      objectType: "file_transfer",
      objectId: transfer.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      detail: { sessionId: session.id, direction: "download", filename: transfer.filename, sizeBytes: Number(transfer.size_bytes) },
    });
    reply.header("content-type", "application/octet-stream");
    reply.header("content-length", String(info.size));
    reply.header(
      "content-disposition",
      `attachment; filename="${asciiFilename(transfer.filename)}"; filename*=UTF-8''${encodeURIComponent(transfer.filename)}`,
    );
    reply.header("x-content-type-options", "nosniff");
    return reply.send(createReadStream(path));
  });

  // Agent-facing one-time upload fetch. No cookie/session auth: possession of a
  // valid, unexpired, host-bound HMAC token plus the pending row is required.
  app.get("/api/v1/agent/file-transfers/:transferId/content", async (req, reply) => {
    const params = req.params as { transferId: string };
    const token = (req.query as { token?: string }).token;
    if (typeof token !== "string") throw new ApiError(401, "FILE_TOKEN_REQUIRED", "نشانه‌ی انتقال فایل لازم است");
    const transfer = await getTransfer(db, params.transferId);
    if (!transfer) throw notFound("انتقال فایل یافت نشد");
    const verified = verifyTransferToken(config, token, transfer);
    if (!verified.ok) {
      await recordAudit(db, {
        orgId: transfer.org_id,
        category: "security",
        severity: "warning",
        actorType: "agent",
        action: "file.token_rejected",
        objectType: "file_transfer",
        objectId: transfer.id,
        ip: clientIp(req),
        detail: { direction: "upload", reason: verified.error },
      });
      throw forbidden("نشانه‌ی انتقال فایل معتبر نیست", "FILE_TOKEN_INVALID");
    }
    if (transfer.direction !== "upload") throw new ApiError(400, "FILE_DIRECTION_INVALID", "این انتقال فایل قابل دریافت نیست");
    const session = transfer.session_id ? await getSession(db, transfer.session_id) : null;
    if (!session || session.status !== "running") {
      throw conflict("نشست فعال نیست", "SESSION_NOT_ACTIVE");
    }
    const claimed = await claimTransfer(db, transfer.id, "upload");
    if (!claimed) {
      throw conflict("این نشانه‌ی انتقال قبلاً استفاده شده است", "FILE_TOKEN_USED");
    }
    const path = transferSpoolPath(config, transfer.id);
    const info = await stat(path).catch(() => null);
    if (!info || !info.isFile()) {
      await failAgentTransfer(db, claimed, "SPOOL_MISSING");
      throw new ApiError(410, "FILE_SPOOL_MISSING", "محتوای انتقال یافت نشد");
    }
    reply.header("content-type", "application/octet-stream");
    reply.header("content-length", String(info.size));
    reply.header("x-file-sha256", claimed.sha256 ?? "");
    reply.header("x-file-size", String(info.size));
    reply.header("x-content-type-options", "nosniff");
    const stream = createReadStream(path);
    stream.on("close", () => {
      void removeSpoolFile(config, transfer.id);
    });
    return reply.send(stream);
  });

  // Agent-facing one-time download delivery. The agent reads the file locally
  // and POSTs the bytes here; the browser later fetches the stored spool.
  app.post(
    "/api/v1/agent/file-transfers/:transferId/content",
    { bodyLimit: hardLimit },
    async (req, reply) => {
      const params = req.params as { transferId: string };
      const token = (req.query as { token?: string }).token;
      if (typeof token !== "string") throw new ApiError(401, "FILE_TOKEN_REQUIRED", "نشانه‌ی انتقال فایل لازم است");
      const transfer = await getTransfer(db, params.transferId);
      if (!transfer) throw notFound("انتقال فایل یافت نشد");
      const verified = verifyTransferToken(config, token, transfer);
      if (!verified.ok) {
        await recordAudit(db, {
          orgId: transfer.org_id,
          category: "security",
          severity: "warning",
          actorType: "agent",
          action: "file.token_rejected",
          objectType: "file_transfer",
          objectId: transfer.id,
          ip: clientIp(req),
          detail: { direction: "download", reason: verified.error },
        });
        throw forbidden("نشانه‌ی انتقال فایل معتبر نیست", "FILE_TOKEN_INVALID");
      }
      if (transfer.direction !== "download") throw new ApiError(400, "FILE_DIRECTION_INVALID", "این انتقال فایل قابل بارگذاری نیست");
      const session = transfer.session_id ? await getSession(db, transfer.session_id) : null;
      if (!session || session.status !== "running") throw conflict("نشست فعال نیست", "SESSION_NOT_ACTIVE");
      const claimed = await claimTransfer(db, transfer.id, "download");
      if (!claimed) throw conflict("این نشانه‌ی انتقال قبلاً استفاده شده است", "FILE_TOKEN_USED");

      const maxBytes = Math.max(1, Number(claimed.detail?.maxBytes ?? hardLimit));
      const declaredSha = headerValue(req, "x-file-sha256")?.toLowerCase();
      const lengthHeader = headerValue(req, "content-length");
      const declaredLength = lengthHeader === null ? null : Number(lengthHeader);
      if (declaredLength !== null && (!Number.isInteger(declaredLength) || declaredLength < 0 || declaredLength > maxBytes)) {
        await failAgentTransfer(db, claimed, "FILE_TOO_LARGE");
        throw new ApiError(413, "FILE_TOO_LARGE", "حجم فایل بیش از سقف مجاز است");
      }
      const usage = await db.query<{ total: string }>(
        `SELECT coalesce(sum(size_bytes) FILTER (WHERE status IN ('pending','in_progress','completed') AND id <> $2),0)::text AS total
           FROM file_transfers WHERE session_id=$1`,
        [session.id, transfer.id],
      );
      if (Number(usage.rows[0]?.total ?? 0) + Math.max(0, declaredLength ?? 0) > config.fileTransferSessionQuotaMb * 1024 * 1024) {
        await failAgentTransfer(db, claimed, "FILE_TRANSFER_QUOTA");
        throw new ApiError(429, "FILE_TRANSFER_QUOTA", "سهمیه‌ی فایل این نشست تکمیل شده است");
      }
      const body = req.body as unknown;
      if (!body || typeof (body as { pipe?: unknown }).pipe !== "function") {
        await failAgentTransfer(db, claimed, "FILE_BODY_REQUIRED");
        throw new ApiError(415, "FILE_BODY_REQUIRED", "بدنه‌ی فایل ارسال نشده است");
      }
      const target = transferSpoolPath(config, transfer.id);
      let received: { sizeBytes: number; sha256: string };
      try {
        received = await receiveBodyToSpool(body as unknown as import("node:stream").Readable, target, maxBytes);
      } catch (error) {
        const code = (error as { code?: string }).code === "FILE_TOO_LARGE" ? "FILE_TOO_LARGE" : "DOWNLOAD_RECEIVE_FAILED";
        await failAgentTransfer(db, claimed, code);
        throw new ApiError(400, code, "دریافت فایل از میزبان ناقص ماند");
      }
      const quotaAfterReceive = await db.query<{ total: string }>(
        `SELECT coalesce(sum(size_bytes) FILTER (WHERE status IN ('pending','in_progress','completed') AND id <> $2),0)::text AS total
           FROM file_transfers WHERE session_id=$1`,
        [session.id, transfer.id],
      );
      if (Number(quotaAfterReceive.rows[0]?.total ?? 0) + received.sizeBytes > config.fileTransferSessionQuotaMb * 1024 * 1024) {
        await removeSpoolFile(config, transfer.id);
        await failAgentTransfer(db, claimed, "FILE_TRANSFER_QUOTA");
        throw new ApiError(429, "FILE_TRANSFER_QUOTA", "سهمیه‌ی فایل این نشست تکمیل شده است");
      }
      if (declaredSha && !shaHeadersMatch(declaredSha, received.sha256)) {
        await removeSpoolFile(config, transfer.id);
        await failAgentTransfer(db, claimed, "FILE_HASH_MISMATCH");
        throw new ApiError(400, "FILE_HASH_MISMATCH", "چک‌سام فایل مطابقت ندارد");
      }
      const completed = await completeTransfer(db, transfer.id, received.sizeBytes, received.sha256);
      if (!completed) {
        // The owner cancelled while the bytes were in flight; do not keep the spool.
        await removeSpoolFile(config, transfer.id);
        throw conflict("وضعیت انتقال فایل معتبر نیست", "TRANSFER_STATE_INVALID");
      }
      await recordAudit(db, {
        orgId: completed.org_id,
        category: "file",
        actorType: "agent",
        actorId: completed.host_id,
        action: "file.completed",
        objectType: "file_transfer",
        objectId: completed.id,
        ip: clientIp(req),
        detail: {
          sessionId: completed.session_id,
          direction: "download",
          filename: completed.filename,
          sizeBytes: Number(completed.size_bytes),
          sha256: completed.sha256,
        },
      });
      return reply.send({ ok: true, transferId: completed.id, sizeBytes: Number(completed.size_bytes), sha256: completed.sha256 });
    },
  );
}

