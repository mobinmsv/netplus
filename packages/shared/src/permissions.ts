/**
 * Canonical permission vocabulary. Permissions are checked server-side only;
 * the UI may use them to hide controls but never to enforce access.
 */
export const PERMISSIONS = [
  "applications.read",
  "applications.write",
  "assignments.read",
  "assignments.write",
  "users.read",
  "users.write",
  "groups.write",
  "roles.write",
  "sessions.read",
  "sessions.manage",
  "hosts.read",
  "hosts.enroll",
  "hosts.discover",
  "files.read",
  "files.manage",
  "audit.read",
  "security.read",
  "security.write",
  "settings.read",
  "settings.write",
  "reports.read",
  "backups.read",
  "backups.write",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const SYSTEM_ROLES = {
  super_admin: {
    name: "مدیر ارشد",
    description: "دسترسی کامل به همه‌ی بخش‌ها",
    permissions: PERMISSIONS,
  },
  administrator: {
    name: "مدیر",
    description: "مدیریت روزمره‌ی کاربران، برنامه‌ها و میزبان‌ها",
    permissions: PERMISSIONS.filter((p) => p !== "security.write" && p !== "backups.write"),
  },
  security_admin: {
    name: "مدیر امنیت",
    description: "سیاست‌های امنیتی، نشست‌ها و رویدادها",
    permissions: [
      "security.read",
      "security.write",
      "audit.read",
      "sessions.read",
      "sessions.manage",
      "users.read",
      "applications.read",
      "reports.read",
      "hosts.read",
      "hosts.discover",
    ],
  },
  helpdesk: {
    name: "پشتیبانی",
    description: "مشاهده و پایان دادن به نشست‌ها، بدون تغییر سیاست",
    permissions: ["users.read", "applications.read", "sessions.read", "sessions.manage"],
  },
  auditor: {
    name: "حسابرس",
    description: "دسترسی فقط‌خواندنی به گزارش‌ها و رویدادها",
    permissions: ["audit.read", "reports.read", "sessions.read", "users.read", "applications.read", "security.read"],
  },
  user: {
    name: "کاربر",
    description: "دسترسی به پرتال کاربری و برنامه‌های تخصیص‌یافته",
    permissions: [],
  },
} as const satisfies Record<string, { name: string; description: string; permissions: readonly Permission[] }>;

export type SystemRoleKey = keyof typeof SYSTEM_ROLES;

export function hasPermission(permissions: readonly string[], required: Permission): boolean {
  return permissions.includes(required);
}

export function hasAnyPermission(permissions: readonly string[], required: readonly Permission[]): boolean {
  return required.some((p) => permissions.includes(p));
}
