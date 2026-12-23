import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/index.js";
import type { RuntimeConfig } from "../config.js";
import type { AgentHub } from "../services/agent-hub.js";
import { assertCsrf, clientIp, requireAuth, requirePasswordCurrent, userAgent } from "../auth/context.js";
import { getSessionForUser } from "../services/sessions.js";
import { loadSessionPolicy } from "../services/session-policy.js";
import {
  buildTransferToken,
  createTransferRow,
  markTransferFailed,
  transferAgentUrl,
  transferTokenExpiry,
} from "../services/file-transfer.js";
import { recordAudit } from "../lib/audit.js";
import { ApiError, conflict, forbidden, notFound, serviceUnavailable } from "../lib/errors.js";

const PrintRequestSchema = z
  .object({
    imageBase64: z.string().min(100).max(4_500_000),
    title: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

const PRINT_MAX_BYTES = 3 * 1024 * 1024;
const PRINT_MAX_PAGES = 40;

function decodeImage(value: string): Buffer {
  const base64 = value.startsWith("data:") ? value.slice(value.indexOf(",") + 1) : value;
  let bytes: Buffer;
  try {
    bytes = Buffer.from(base64, "base64");
  } catch {
    throw new ApiError(400, "PRINT_IMAGE_INVALID", "تصویر چاپ معتبر نیست");
  }
  if (bytes.length < 100 || bytes.length > PRINT_MAX_BYTES) {
    throw new ApiError(413, "PRINT_IMAGE_TOO_LARGE", "تصویر چاپ بیش از حد مجاز است");
  }
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (!jpeg && !png) throw new ApiError(415, "PRINT_IMAGE_UNSUPPORTED", "فقط تصویر JPEG یا PNG برای چاپ پذیرفته می‌شود");
  return bytes;
}

export async function registerPrintRoutes(
  app: FastifyInstance,
  deps: { db: Db; config: RuntimeConfig; hub: AgentHub },
): Promise<void> {
  const { db, config, hub } = deps;

  app.post(
    "/api/v1/portal/sessions/:id/print",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } }, bodyLimit: 6 * 1024 * 1024 },
    async (req, reply) => {
      assertCsrf(req);
      const auth = requirePasswordCurrent(req);
      const params = req.params as { id: string };
      const body = PrintRequestSchema.parse(req.body ?? {});
      const image = decodeImage(body.imageBase64);
      const session = await getSessionForUser(db, auth.user.id, params.id);
      if (!session) throw notFound("نشست یافت نشد");
      const policy = await loadSessionPolicy(db, session.id);
      if (!policy?.printing) throw forbidden("چاپ برای این برنامه مجاز نیست", "PRINT_DENIED");
      if (session.status !== "running") throw conflict("این نشست فعال نیست", "SESSION_NOT_ACTIVE");
      if (!hub.isOnline(session.host_id)) throw serviceUnavailable("میزبان این نشست آفلاین است", "HOST_OFFLINE");

      const transfer = await createTransferRow(db, {
        orgId: session.org_id,
        sessionId: session.id,
        userId: auth.user.id,
        hostId: session.host_id,
        direction: "download",
        filename: `print-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}.pdf`,
        overwrite: false,
        status: "pending",
      });
      await db.query("UPDATE file_transfers SET detail=$2::jsonb WHERE id=$1", [
        transfer.id,
        JSON.stringify({ kind: "print", maxBytes: 8 * 1024 * 1024 }),
      ]);
      const job = await db.query<{ id: string }>(
        `INSERT INTO print_jobs
           (org_id, session_id, user_id, application_id, document_name, status,
            transfer_id, source_kind, rtl, max_pages, size_bytes)
         VALUES ($1,$2,$3,$4,$5,'queued',$6,'image',false,$7,0)
         RETURNING id`,
        [session.org_id, session.id, auth.user.id, session.application_id, body.title ?? "NetPlus view", transfer.id, PRINT_MAX_PAGES],
      );
      const expiresAt = transferTokenExpiry();
      const token = buildTransferToken(config, transfer, expiresAt.expiresAt);
      const url = transferAgentUrl(transfer.id, token);
      const sent = hub.sendToAgent(session.host_id, {
        type: "session.print",
        sessionId: session.id,
        printJobId: job.rows[0]!.id,
        transferId: transfer.id,
        url,
        title: body.title ?? "NetPlus view",
        imageBase64: image.toString("base64"),
        maxPages: PRINT_MAX_PAGES,
        expiresAt: expiresAt.expiresAt.toISOString(),
      });
      if (!sent) {
        await markTransferFailed(db, transfer.id, "HOST_OFFLINE");
        await db.query("UPDATE print_jobs SET status='failed', error='HOST_OFFLINE' WHERE id=$1", [job.rows[0]!.id]);
        throw serviceUnavailable("میزبان این نشست آفلاین است", "HOST_OFFLINE");
      }
      await recordAudit(db, {
        orgId: session.org_id,
        category: "print",
        actorType: "user",
        actorId: auth.user.id,
        actorLabel: auth.user.username,
        action: "print.requested",
        objectType: "print_job",
        objectId: job.rows[0]!.id,
        ip: clientIp(req),
        userAgent: userAgent(req),
        detail: { sessionId: session.id, transferId: transfer.id, sourceKind: "image", maxPages: PRINT_MAX_PAGES },
      });
      return reply.code(202).send({ printJobId: job.rows[0]!.id, transferId: transfer.id });
    },
  );

  app.get("/api/v1/portal/sessions/:id/print", async (req, reply) => {
    const auth = requireAuth(req);
    const params = req.params as { id: string };
    const session = await getSessionForUser(db, auth.user.id, params.id);
    if (!session) throw notFound("نشست یافت نشد");
    const rows = await db.query<{
      id: string;
      transfer_id: string | null;
      document_name: string;
      status: string;
      pages: number | null;
      size_bytes: string | null;
      created_at: string;
      transfer_status: string | null;
      transfer_bytes: string | null;
    }>(
      `SELECT p.id, p.transfer_id, p.document_name, p.status, p.page_count AS pages,
              p.size_bytes, p.created_at, t.status AS transfer_status, t.size_bytes AS transfer_bytes
         FROM print_jobs p LEFT JOIN file_transfers t ON t.id=p.transfer_id
        WHERE p.session_id=$1 AND p.user_id=$2
        ORDER BY p.created_at DESC LIMIT 20`,
      [session.id, auth.user.id],
    );
    return reply.send({
      jobs: rows.rows.map((row) => ({
        id: row.id,
        transferId: row.transfer_id,
        documentName: row.document_name,
        status: row.transfer_status ?? row.status,
        pages: row.pages,
        sizeBytes: Number(row.transfer_bytes ?? row.size_bytes ?? 0),
        createdAt: row.created_at,
      })),
      limits: { maxPages: PRINT_MAX_PAGES, maxImageBytes: PRINT_MAX_BYTES },
    });
  });
}
