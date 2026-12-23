/**
 * Shared contract for LDAP / Active Directory authentication (P-034).
 *
 * This module contains only schemas and pure functions: no Node, no database
 * driver and no LDAP client. The API owns the network adapter and the admin
 * routes; the web page consumes these types.
 *
 * Security properties encoded here:
 *  - the login value is always escaped with RFC 4515 rules before it is
 *    interpolated into an administrator-supplied search filter;
 *  - the filter template is validated (single well-formed expression, known
 *    placeholder) so a typo cannot silently broaden the user search;
 *  - group -> role mapping is explicit and matches either the full group
 *    value (DN) or its RDN (CN); a directory value never names a role
 *    directly;
 *  - production requires TLS and certificate verification.
 *
 * Registration: `packages/shared/src/index.ts` must add
 *   export * from "./auth-directory.js";
 * The integrator owns that file.
 */
import { z } from "zod";

export const LDAP_LOGIN_PLACEHOLDER = "{{login}}";
export const LDAP_DEFAULT_USER_FILTER = "(&(objectClass=person)(uid={{login}}))";
export const LDAP_DEFAULT_GROUP_ATTRIBUTE = "memberOf";
export const LDAP_DEFAULT_UNIQUE_ID_ATTRIBUTE = "objectGUID";
export const LDAP_DEFAULT_DISPLAY_NAME_ATTRIBUTE = "displayName";
export const LDAP_MAX_FILTER_LENGTH = 1024;
export const LDAP_MAX_GROUP_MAPPINGS = 100;

/** LDAP attribute description: attribute type plus optional options (`;binary`). */
const ATTRIBUTE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9.-]{0,63}(?:;[A-Za-z0-9-]{1,32})?$/;
const ROLE_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export class LdapContractError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "LdapContractError";
  }
}

// ---------------------------------------------------------------------------
// Filter escaping and template validation (RFC 4515)
// ---------------------------------------------------------------------------

/**
 * Escapes a value so it is inert inside an LDAP search filter. The five
 * mandatory escapes are `\`, `*`, `(`, `)` and NUL; other control characters
 * are escaped defensively. Non-ASCII text is left intact (UTF-8).
 */
export function escapeLdapFilterValue(value: string): string {
  let out = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (character === "\\") out += "\\5c";
    else if (character === "*") out += "\\2a";
    else if (character === "(") out += "\\28";
    else if (character === ")") out += "\\29";
    else if (code === 0) out += "\\00";
    else if (code < 0x20 || code === 0x7f) out += `\\${code.toString(16).padStart(2, "0")}`;
    else out += character;
  }
  return out;
}

export function containsControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

/**
 * Checks parenthesis balance while treating `\XX` as an escaped octet. A
 * malformed escape makes the filter invalid rather than being ignored.
 */
export function hasBalancedLdapFilter(value: string): boolean {
  let depth = 0;
  let index = 0;
  while (index < value.length) {
    const character = value[index]!;
    if (character === "\\") {
      const hex = value.slice(index + 1, index + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return false;
      index += 3;
      continue;
    }
    if (character === "(") depth += 1;
    else if (character === ")") {
      depth -= 1;
      if (depth < 0) return false;
      // A filter is one expression: `(a=b)(c=d)` must not be accepted as a
      // template even though its parentheses are balanced.
      if (depth === 0 && value.slice(index + 1).trim() !== "") return false;
    }
    index += 1;
  }
  return depth === 0;
}

export interface LdapFilterTemplateFailure {
  ok: false;
  code: "LDAP_FILTER_INVALID" | "LDAP_FILTER_PLACEHOLDER_MISSING";
  message: string;
}

export type LdapFilterTemplateResult = { ok: true } | LdapFilterTemplateFailure;

/**
 * Validates an administrator-supplied filter template. The template must be a
 * single expression that starts with `(` and ends with `)`, contains 1..8
 * `{{login}}` placeholders and nothing else that looks like a placeholder.
 */
export function validateLdapFilterTemplate(template: string): LdapFilterTemplateResult {
  if (template.length === 0 || template.length > LDAP_MAX_FILTER_LENGTH) {
    return { ok: false, code: "LDAP_FILTER_INVALID", message: "طول الگوی جست‌وجوی کاربر معتبر نیست" };
  }
  if (containsControlCharacters(template)) {
    return { ok: false, code: "LDAP_FILTER_INVALID", message: "الگوی جست‌وجو نباید نویسه‌ی کنترلی داشته باشد" };
  }
  const placeholderCount = template.split(LDAP_LOGIN_PLACEHOLDER).length - 1;
  if (placeholderCount < 1 || placeholderCount > 8) {
    return {
      ok: false,
      code: "LDAP_FILTER_PLACEHOLDER_MISSING",
      message: "الگوی جست‌وجو باید حداقل یک جای‌نگهدار {{login}} داشته باشد",
    };
  }
  if (!template.startsWith("(") || !template.endsWith(")")) {
    return { ok: false, code: "LDAP_FILTER_INVALID", message: "الگوی جست‌وجو باید با پرانتز شروع و پایان یابد" };
  }
  const remaining = template.split(LDAP_LOGIN_PLACEHOLDER).join("");
  if (remaining.includes("{{") || remaining.includes("}}")) {
    return { ok: false, code: "LDAP_FILTER_INVALID", message: "الگوی جست‌وجو جای‌نگهدار ناشناخته دارد" };
  }
  if (!hasBalancedLdapFilter(template.split(LDAP_LOGIN_PLACEHOLDER).join("x"))) {
    return { ok: false, code: "LDAP_FILTER_INVALID", message: "پرانتزهای الگوی جست‌وجو متوازن نیستند" };
  }
  return { ok: true };
}

/**
 * Interpolates an already-validated template with the escaped login value.
 * Throws `LdapContractError` instead of returning a malformed filter.
 */
export function buildLdapUserFilter(template: string, login: string): string {
  const templateResult = validateLdapFilterTemplate(template);
  if (!templateResult.ok) throw new LdapContractError(templateResult.code, templateResult.message);
  if (!login || login.length > 254 || containsControlCharacters(login)) {
    throw new LdapContractError("LDAP_LOGIN_INVALID", "شناسه‌ی ورود معتبر نیست");
  }
  return template.split(LDAP_LOGIN_PLACEHOLDER).join(escapeLdapFilterValue(login));
}

// ---------------------------------------------------------------------------
// DN / group helpers
// ---------------------------------------------------------------------------

function firstUnescapedIndex(value: string, separator: string): number {
  let escaped = false;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (character === separator) return index;
  }
  return -1;
}

function unescapeRdnValue(value: string): string {
  return value.replace(/\\([0-9a-fA-F]{2})|\\(.)/g, (_match, hex: string | undefined, literal: string | undefined) => {
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    }
    return literal ?? "";
  });
}

/**
 * Returns the first RDN value of a DN (`CN=Domain Users,OU=...` -> `Domain
 * Users`) so an admin can map a group by its common name instead of the full
 * DN. A value that is not a DN is returned trimmed.
 */
export function groupNameFromDn(value: string): string {
  const trimmed = value.trim();
  const comma = firstUnescapedIndex(trimmed, ",");
  const rdn = comma >= 0 ? trimmed.slice(0, comma) : trimmed;
  const equals = firstUnescapedIndex(rdn, "=");
  if (equals < 0) return trimmed;
  return unescapeRdnValue(rdn.slice(equals + 1)).trim();
}

/**
 * Returns the explicit role keys mapped from directory group values. Matching
 * is case-insensitive and accepts the full DN or its first RDN. Duplicate
 * roles are returned once, in mapping order.
 */
export function mappedRoleKeysForGroups(
  groups: readonly string[],
  mappings: readonly LdapGroupRoleMapping[],
): string[] {
  const groupKeys = new Set<string>();
  for (const group of groups) {
    const trimmed = group.trim();
    if (!trimmed) continue;
    groupKeys.add(trimmed.toLowerCase());
    const rdn = groupNameFromDn(trimmed);
    if (rdn) groupKeys.add(rdn.toLowerCase());
  }
  const roles: string[] = [];
  const seen = new Set<string>();
  for (const mapping of mappings) {
    const mappingKeys = new Set([mapping.group.trim().toLowerCase()]);
    const mappingRdn = groupNameFromDn(mapping.group.trim());
    if (mappingRdn) mappingKeys.add(mappingRdn.toLowerCase());
    if (![...mappingKeys].some((key) => groupKeys.has(key))) continue;
    const roleKey = mapping.role;
    const normalized = roleKey.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    roles.push(roleKey);
  }
  return roles;
}

// ---------------------------------------------------------------------------
// Configuration schemas
// ---------------------------------------------------------------------------

export const LdapGroupRoleMappingSchema = z
  .object({
    group: z.string().trim().min(1).max(1024),
    role: z.string().trim().regex(ROLE_KEY_PATTERN, "کلید نقش معتبر نیست"),
  })
  .strict();

export type LdapGroupRoleMapping = z.infer<typeof LdapGroupRoleMappingSchema>;

export const LdapGroupRoleMapSchema = z
  .array(LdapGroupRoleMappingSchema)
  .max(LDAP_MAX_GROUP_MAPPINGS)
  .default([]);

const AttributeNameSchema = z
  .string()
  .trim()
  .regex(ATTRIBUTE_NAME_PATTERN, "نام ویژگی LDAP معتبر نیست");

export const LdapSettingsInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120).default("LDAP / Active Directory"),
    enabled: z.boolean().default(false),
    /** `ldaps://...` or `ldap://...`; TLS policy is enforced server-side. */
    url: z.string().trim().min(1).max(2048),
    baseDn: z.string().trim().min(1).max(1024),
    /** Service account DN or AD user principal name. */
    bindDn: z.string().trim().min(1).max(1024),
    /** Omitted on update means "keep the stored password". Never returned. */
    bindPassword: z.string().min(1).max(1024).optional(),
    userFilter: z.string().trim().min(8).max(LDAP_MAX_FILTER_LENGTH).default(LDAP_DEFAULT_USER_FILTER),
    groupAttribute: AttributeNameSchema.default(LDAP_DEFAULT_GROUP_ATTRIBUTE),
    uniqueIdAttribute: AttributeNameSchema.default(LDAP_DEFAULT_UNIQUE_ID_ATTRIBUTE),
    displayNameAttribute: AttributeNameSchema.default(LDAP_DEFAULT_DISPLAY_NAME_ATTRIBUTE),
    groupRoleMap: LdapGroupRoleMapSchema,
    jitProvisioning: z.boolean().default(false),
    /** Upgrade a plain `ldap://` connection with StartTLS before binding. */
    startTls: z.boolean().default(false),
    tlsVerify: z.boolean().default(true),
    connectTimeoutMs: z.number().int().min(1000).max(30_000).default(5_000),
    operationTimeoutMs: z.number().int().min(1000).max(30_000).default(10_000),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const mapping of value.groupRoleMap) {
      const key = `${mapping.group.toLowerCase()}\u0000${mapping.role.toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["groupRoleMap"],
          message: "نگاشت گروه تکراری است",
        });
        break;
      }
      seen.add(key);
    }
  });

export type LdapSettingsInput = z.infer<typeof LdapSettingsInputSchema>;

/** Login body. The identifier is trimmed; the password is never trimmed. */
export const DirectoryLoginSchema = z
  .object({
    identifier: z
      .string()
      .trim()
      .min(1)
      .max(254)
      .refine((value) => !containsControlCharacters(value), "شناسه‌ی ورود نباید نویسه‌ی کنترلی داشته باشد"),
    password: z.string().min(1).max(1024),
  })
  .strict();

export type DirectoryLoginInput = z.infer<typeof DirectoryLoginSchema>;

/** Admin view. The bind password is represented only by `hasBindPassword`. */
export interface AdminLdapSettings {
  configured: boolean;
  name: string;
  enabled: boolean;
  url: string;
  baseDn: string;
  bindDn: string;
  hasBindPassword: boolean;
  userFilter: string;
  groupAttribute: string;
  uniqueIdAttribute: string;
  displayNameAttribute: string;
  groupRoleMap: LdapGroupRoleMapping[];
  jitProvisioning: boolean;
  startTls: boolean;
  tlsVerify: boolean;
  connectTimeoutMs: number;
  operationTimeoutMs: number;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastErrorCode: string | null;
  updatedAt: string | null;
}

export interface LdapTestResult {
  ok: boolean;
  code: string;
  elapsedMs: number;
  testedAt: string;
}

// ---------------------------------------------------------------------------
// URL / TLS policy
// ---------------------------------------------------------------------------

export type LdapPolicyCode =
  | "LDAP_URL_INVALID"
  | "LDAP_STARTTLS_INVALID"
  | "LDAP_TLS_REQUIRED"
  | "LDAP_TLS_VERIFY_REQUIRED"
  | "LDAP_BASE_DN_INVALID"
  | "LDAP_BIND_PRINCIPAL_INVALID"
  | "LDAP_FILTER_INVALID"
  | "LDAP_FILTER_PLACEHOLDER_MISSING";

export type LdapPolicyResult = { ok: true } | { ok: false; code: LdapPolicyCode; message: string };

export function isLoopbackLdapHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/**
 * Conservative DN check. It deliberately accepts unusual but valid
 * attribute types and escaping; it only rejects empty/control-character
 * values, unbalanced separators and strings without an `attr=value` RDN.
 */
export function isPlausibleLdapDn(value: string): boolean {
  const dn = value.trim();
  if (!dn || dn.length > 1024 || containsControlCharacters(dn)) return false;
  if (dn.startsWith(",") || dn.endsWith(",") || dn.includes(",,")) return false;
  const equals = firstUnescapedIndex(dn, "=");
  if (equals <= 0) return false;
  const attribute = dn.slice(0, equals).trim();
  if (!/^[A-Za-z][A-Za-z0-9.-]{0,63}$/.test(attribute)) return false;
  const firstComma = firstUnescapedIndex(dn, ",");
  const firstValue = (firstComma >= 0 ? dn.slice(equals + 1, firstComma) : dn.slice(equals + 1)).trim();
  return firstValue.length > 0;
}

/** AD accepts a UPN (`svc@example.com`) for bind in addition to a DN. */
export function isPlausibleBindPrincipal(value: string): boolean {
  const principal = value.trim();
  if (!principal || principal.length > 1024 || containsControlCharacters(principal)) return false;
  if (principal.includes("@")) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(principal) && !principal.includes("\\");
  }
  return isPlausibleLdapDn(principal);
}

/**
 * Validates the security-relevant parts of an LDAP configuration. Production
 * requires either LDAPS or StartTLS plus certificate verification; plaintext
 * is allowed outside production only on loopback for a local test server.
 */
export function validateLdapSecurityPolicy(
  settings: LdapSettingsInput,
  options: { production: boolean },
): LdapPolicyResult {
  let url: URL;
  try {
    url = new URL(settings.url);
  } catch {
    return { ok: false, code: "LDAP_URL_INVALID", message: "آدرس LDAP معتبر نیست" };
  }
  if (url.protocol !== "ldaps:" && url.protocol !== "ldap:") {
    return { ok: false, code: "LDAP_URL_INVALID", message: "آدرس باید با ldap:// یا ldaps:// شروع شود" };
  }
  if (!url.hostname || url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== "/")) {
    return { ok: false, code: "LDAP_URL_INVALID", message: "آدرس LDAP نباید اطلاعات کاربر، مسیر، پرس‌وجو یا بخش داشته باشد" };
  }
  if (url.protocol === "ldaps:" && settings.startTls) {
    return { ok: false, code: "LDAP_STARTTLS_INVALID", message: "برای ldaps:// گزینه‌ی StartTLS باید خاموش باشد" };
  }
  if (url.protocol === "ldap:" && !settings.startTls && (options.production || !isLoopbackLdapHost(url.hostname))) {
    return {
      ok: false,
      code: "LDAP_TLS_REQUIRED",
      message: "اتصال ساده‌ی ldap:// فقط روی loopback و خارج از production مجاز است؛ از ldaps:// یا StartTLS استفاده کنید",
    };
  }
  if (options.production && !settings.tlsVerify) {
    return {
      ok: false,
      code: "LDAP_TLS_VERIFY_REQUIRED",
      message: "در production نمی‌توان بررسی گواهی TLS را خاموش کرد",
    };
  }
  if (!isPlausibleLdapDn(settings.baseDn)) {
    return { ok: false, code: "LDAP_BASE_DN_INVALID", message: "Base DN معتبر نیست" };
  }
  if (!isPlausibleBindPrincipal(settings.bindDn)) {
    return { ok: false, code: "LDAP_BIND_PRINCIPAL_INVALID", message: "شناسه‌ی اتصال (Bind DN/UPN) معتبر نیست" };
  }
  const filter = validateLdapFilterTemplate(settings.userFilter);
  if (!filter.ok) return filter;
  return { ok: true };
}
