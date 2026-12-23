import { z } from "zod";
import { isValidWindowsUsername } from "./windows-accounts.js";

export const uuid = z.string().uuid();
export const isoDate = z.string().datetime({ offset: true });

export const ClipboardMode = z.enum(["disabled", "read", "write", "readwrite"]);
export const FileTransferMode = z.enum(["disabled", "upload", "download", "both"]);
export const CaptureMode = z.enum(["window", "desktop"]);

export const ApplicationPolicySchema = z
  .object({
    clipboard: ClipboardMode,
    fileTransfer: FileTransferMode,
    printing: z.boolean(),
    audio: z.boolean(),
    microphone: z.boolean(),
    webcam: z.boolean().default(false),
    allowedChildProcesses: z.array(z.string().min(1).max(260)).max(100).default([]),
    allowedDirectories: z.array(z.string().min(1).max(1024)).max(50).default([]),
    allowedExtensions: z.array(z.string().regex(/^\.?[a-zA-Z0-9]{1,16}$/)).max(50).default([]),
    fileSizeLimitMb: z.number().int().min(1).max(10240),
    network: z.enum(["allow", "deny"]),
    captureMode: CaptureMode,
    sessionRecording: z.boolean(),
  })
  .strict();

export type ApplicationPolicy = z.infer<typeof ApplicationPolicySchema>;

/**
 * Per-assignment overrides must stay truly optional. Using
 * `ApplicationPolicySchema.partial()` is unsafe because fields with `.default()`
 * are still populated when missing, which would silently turn an empty override
 * into `printing/audio/microphone/webcam: false` and deny features allowed by
 * the application policy. Overrides may only tighten what was explicitly set.
 */
export const ApplicationPolicyOverridesSchema = z
  .object({
    clipboard: ClipboardMode.optional(),
    fileTransfer: FileTransferMode.optional(),
    printing: z.boolean().optional(),
    audio: z.boolean().optional(),
    microphone: z.boolean().optional(),
    webcam: z.boolean().optional(),
    allowedChildProcesses: z.array(z.string().min(1).max(260)).max(100).optional(),
    allowedDirectories: z.array(z.string().min(1).max(1024)).max(50).optional(),
    allowedExtensions: z.array(z.string().regex(/^\.?[a-zA-Z0-9]{1,16}$/)).max(50).optional(),
    fileSizeLimitMb: z.number().int().min(1).max(10240).optional(),
    network: z.enum(["allow", "deny"]).optional(),
    captureMode: CaptureMode.optional(),
    sessionRecording: z.boolean().optional(),
  })
  .strict();

export const ScheduleSchema = z
  .object({
    days: z.array(z.number().int().min(0).max(6)).max(7),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    timezone: z.string().min(1).max(64).default("Asia/Tehran"),
  })
  .strict();

export const LoginSchema = z
  .object({
    identifier: z.string().trim().min(1).max(254),
    password: z.string().min(1).max(1024),
    totp: z.string().regex(/^\d{6}$/).optional(),
    recoveryCode: z.string().trim().min(6).max(64).optional(),
    // Opt out of the trusted-device shortcut and require the normal second
    // factor. It can only make login stricter, never skip MFA.
    skipDevice: z.boolean().optional(),
  })
  .strict();

export const TrustedDeviceMode = z.enum(["off", "optional"]);

export const TrustedDevicePolicySchema = z
  .object({
    mode: TrustedDeviceMode,
    trustDays: z.number().int().min(1).max(365),
  })
  .strict();

export const TrustedDevicePublicKeySchema = z
  .object({
    kty: z.literal("EC"),
    crv: z.literal("P-256"),
    x: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    y: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })
  .strict();

export const TrustedDeviceRegisterSchema = z
  .object({
    challengeId: uuid,
    label: z.string().trim().max(60).optional(),
    publicKeyJwk: TrustedDevicePublicKeySchema,
    // Raw P1363 r||s (64 bytes), base64url without padding.
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();

export const TrustedDeviceAssertSchema = z
  .object({
    challengeId: uuid,
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();

export const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(1024),
    newPassword: z.string().min(12).max(256),
  })
  .strict();

export const PasswordSchema = z
  .string()
  .min(12, "رمز عبور باید حداقل ۱۲ نویسه باشد")
  .max(256)
  .refine((v) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v), {
    message: "رمز عبور باید حروف بزرگ، کوچک و رقم داشته باشد",
  });

export const UserCreateSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(20)
      .regex(/^[a-zA-Z0-9._-]{3,20}$/)
      .refine(isValidWindowsUsername, { message: "نام کاربری باید یک نام کاربری محلی معتبر ویندوز باشد" }),
    displayName: z.string().trim().min(1).max(120),
    password: PasswordSchema.optional(),
    roleId: uuid,
    groupIds: z.array(uuid).max(100).default([]),
    status: z.enum(["active", "suspended"]).default("active"),
    mustChangePassword: z.boolean().default(true),
    linkExistingWindowsAccount: z.boolean().default(false),
  })
  .strict();

export const UserUpdateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).optional(),
    roleId: uuid.optional(),
    status: z.enum(["active", "suspended"]).optional(),
    groupIds: z.array(uuid).max(100).optional(),
  })
  .strict();

export const GroupCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).default(""),
  })
  .strict();

export const RoleCreateSchema = z
  .object({
    key: z.string().trim().regex(/^[a-z][a-z0-9_]{2,40}$/),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).default(""),
    permissions: z.array(z.string().min(1).max(80)).max(100),
  })
  .strict();

// Fields without defaults. Create applies defaults explicitly; update must not,
// otherwise a one-field PATCH silently re-enables an app, clears its schedule,
// resets its policy and extends its timeouts (security configuration drift).
const ApplicationFieldsSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000),
    kind: z.enum(["application", "desktop"]),
    executablePath: z.string().trim().max(1024),
    arguments: z.string().max(2000),
    workingDirectory: z.string().trim().max(1024),
    environment: z.record(z.string().max(80), z.string().max(256)),
    // Uploaded application icons are inert raster data URLs (or an HTTPS URL).
    icon: z.string().trim().max(1_600_000),
    category: z.string().trim().max(80),
    hostId: uuid.nullable(),
    desktopUserId: uuid.nullable(),
    enabled: z.boolean(),
    instanceLimit: z.number().int().min(1).max(100),
    sessionTimeoutSeconds: z.number().int().min(60).max(86400),
    idleTimeoutSeconds: z.number().int().min(60).max(86400),
    reuseSessions: z.boolean(),
    policy: ApplicationPolicySchema.partial(),
    schedule: ScheduleSchema.nullable(),
  })
  .strict();

export const ApplicationCreateSchema = ApplicationFieldsSchema.extend({
  description: ApplicationFieldsSchema.shape.description.default(""),
  kind: ApplicationFieldsSchema.shape.kind.default("application"),
  arguments: ApplicationFieldsSchema.shape.arguments.default(""),
  workingDirectory: ApplicationFieldsSchema.shape.workingDirectory.default(""),
  environment: ApplicationFieldsSchema.shape.environment.default({}),
  icon: ApplicationFieldsSchema.shape.icon.default(""),
  category: ApplicationFieldsSchema.shape.category.default("عمومی"),
  hostId: ApplicationFieldsSchema.shape.hostId.optional(),
  desktopUserId: ApplicationFieldsSchema.shape.desktopUserId.default(null),
  enabled: ApplicationFieldsSchema.shape.enabled.default(true),
  instanceLimit: ApplicationFieldsSchema.shape.instanceLimit.default(1),
  sessionTimeoutSeconds: ApplicationFieldsSchema.shape.sessionTimeoutSeconds.default(28800),
  idleTimeoutSeconds: ApplicationFieldsSchema.shape.idleTimeoutSeconds.default(1800),
  reuseSessions: ApplicationFieldsSchema.shape.reuseSessions.default(false),
  policy: ApplicationFieldsSchema.shape.policy.default({}),
  schedule: ApplicationFieldsSchema.shape.schedule.default(null),
})
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === "application" && !/^[a-zA-Z]:[\\/]|^\\\\/.test(value.executablePath)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["executablePath"], message: "مسیر اجرایی باید یک مسیر مطلق ویندوز باشد" });
    }
    if (value.kind !== "desktop" && value.desktopUserId !== null && value.desktopUserId !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["desktopUserId"], message: "تخصیص حساب ویندوزی فقط برای دسکتاپ ویندوزی مجاز است" });
    }
  });

export const ApplicationUpdateSchema = ApplicationFieldsSchema.partial();

export const AssignmentCreateSchema = z
  .object({
    applicationId: uuid,
    principalType: z.enum(["user", "group"]),
    principalId: uuid,
    effect: z.enum(["allow", "deny"]).default("allow"),
    policyOverrides: ApplicationPolicyOverridesSchema.default({}),
  })
  .strict();

export const HostEnrollSchema = z
  .object({
    token: z.string().min(20).max(200),
    name: z.string().trim().min(1).max(120),
    hostname: z.string().trim().min(1).max(255),
    os: z.string().trim().max(120).default("Windows"),
    version: z.string().trim().max(40).default("0.1.0"),
    publicKeyPem: z.string().min(100).max(4000),
    capabilities: z
      .object({
        capture: z.array(z.string()).default(["window"]),
        codecs: z.array(z.string()).default(["jpeg", "webp"]),
        maxFps: z.number().int().min(1).max(120).default(60),
        input: z.boolean().default(true),
        clipboard: z.boolean().default(false),
        fileTransfer: z.boolean().default(false),
      })
      .strict(),
  })
  .strict();

export const HostInventoryAppSchema = z.object({
  name: z.string().min(1).max(255),
  executablePath: z.string().min(1).max(1024),
  version: z.string().max(80).default(""),
  publisher: z.string().max(255).default(""),
});
export const HostInventorySchema = z.object({
  apps: z.array(HostInventoryAppSchema).max(5000),
  scannedAt: z.string().datetime({ offset: true }),
});

export const HostUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    maintenance: z.boolean().optional(),
    weight: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const SessionLaunchSchema = z.object({ applicationId: uuid }).strict();

export const SessionMessageSchema = z
  .object({
    type: z.literal("message"),
    text: z.string().min(1).max(2000),
  })
  .strict();

export const PaginationSchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(25),
    q: z.string().trim().max(200).optional(),
    sort: z.string().trim().max(80).optional(),
    order: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();

/** Keep in sync with the defaults in apps/api/migrations/019_branding.sql. */
export const DEFAULT_FOOTER_TEXT = "NetPlus remote enterprise - Powered by network-pulse.ir";
export const DEFAULT_FOOTER_URL = "https://network-pulse.ir";

// Only HTTPS links are accepted for branding; an empty value clears the link.
const optionalHttpsUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => value === "" || /^https:\/\/[^\s"'<>]+$/i.test(value), {
    message: "نشانی باید با https:// شروع شود",
  });

export const SettingsUpdateSchema = z
  .object({
    organizationName: z.string().trim().min(1).max(120).optional(),
    primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    // Uploaded logos are stored as inert raster data URLs (or an HTTPS logo URL).
    logoUrl: z.string().trim().max(1_600_000).optional(),
    theme: z.enum(["lapis", "light"]).optional(),
    defaultLocale: z.enum(["fa", "en"]).optional(),
    announcement: z.string().max(2000).optional(),
    maintenanceMode: z.boolean().optional(),
    footerText: z.string().trim().max(500).optional(),
    footerUrl: optionalHttpsUrl.optional(),
    footerLogoUrl: z.string().trim().max(1_600_000).optional(),
    loginTitle: z.string().trim().max(120).optional(),
    loginSubtitle: z.string().trim().max(300).optional(),
    bootTitle: z.string().trim().max(160).optional(),
    bootSubtitle: z.string().trim().max(500).optional(),
    copyrightText: z.string().trim().max(200).optional(),
  })
  .strict();

export const MfaEnableSchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
export const RecoveryCodeSchema = z.object({ code: z.string().trim().min(6).max(64) }).strict();

export const sanitizeFilename = (name: string): string =>
  name.replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_").replace(/\.{2,}/g, ".").slice(0, 180) || "file";

export const FileTransferSchema = z
  .object({
    direction: z.enum(["upload", "download"]),
    filename: z.string().min(1).max(255),
    sizeBytes: z.number().int().min(0).max(10 * 1024 * 1024 * 1024),
    applicationId: uuid.optional(),
  })
  .strict();
