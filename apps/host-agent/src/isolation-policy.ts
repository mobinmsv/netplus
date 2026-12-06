import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { restrictFilePermissionsSync } from "./secret-store.js";
import type { IsolationPolicyState } from "@netplus/shared";

/**
 * AppLocker/WDAC intent generation and approved executable validation.
 *
 * These documents are for administrators to review and apply through the
 * supported Windows tooling. This module never applies a machine-wide policy,
 * never elevates, and never edits the local AppLocker/WDAC store. That remains
 * an explicit deployment step in an isolated lab.
 */

const SHA256 = z.string().regex(/^[a-f0-9]{64}$/i, "SHA-256 must be 64 hex characters");

export const ApprovedExecutableSchema = z
  .object({
    /** Absolute Windows path. No wildcards, environment variables or traversal. */
    path: z.string().min(4).max(1024),
    sha256: SHA256,
    publisher: z.string().trim().min(1).max(256).optional(),
    version: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

export const IsolationPolicyFileSchema = z
  .object({
    version: z.literal(1),
    profile: z.enum(["restricted", "restricted-desktop"]).default("restricted"),
    approvedExecutables: z.array(ApprovedExecutableSchema).min(1).max(500),
  })
  .strict();

export type ApprovedExecutable = z.infer<typeof ApprovedExecutableSchema>;
export type IsolationPolicyFile = z.infer<typeof IsolationPolicyFileSchema>;

export interface PolicyValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

function normalizeForCompare(path: string): string {
  return path.replace(/\//g, "\\").toLowerCase();
}

function validWindowsPath(path: string): boolean {
  if (!/^[a-zA-Z]:[\\/]|^\\\\/.test(path)) return false;
  if (path.includes("\0") || path.includes("..")) return false;
  if (/[*?%]/.test(path)) return false;
  return isAbsolute(path.replace(/\//g, "\\"));
}

/** Semantic validation independent of file hashing. */
export function validatePolicyFile(value: unknown): PolicyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const parsed = IsolationPolicyFileSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "policy"}: ${issue.message}`),
      warnings,
    };
  }
  const seen = new Set<string>();
  for (const [index, entry] of parsed.data.approvedExecutables.entries()) {
    if (!validWindowsPath(entry.path)) {
      errors.push(`approvedExecutables[${index}].path must be an absolute Windows path without wildcards or traversal`);
    }
    const key = normalizeForCompare(entry.path);
    if (seen.has(key)) errors.push(`approvedExecutables[${index}].path is duplicated`);
    seen.add(key);
    if (!entry.publisher) warnings.push(`approvedExecutables[${index}] has no publisher identity; hash-only approval is weaker`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function loadIsolationPolicy(path: string): { policy: IsolationPolicyFile | null; result: PolicyValidationResult } {
  if (!existsSync(path)) {
    return { policy: null, result: { ok: false, errors: [`policy file not found: ${path}`], warnings: [] } };
  }
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
    const result = validatePolicyFile(value);
    return { policy: result.ok ? (value as IsolationPolicyFile) : null, result };
  } catch (error) {
    return { policy: null, result: { ok: false, errors: [`policy file is not valid JSON: ${(error as Error).message}`], warnings: [] } };
  }
}

/** Computes the on-disk identity used for approval. No content is logged. */
export function executableIdentity(path: string): { path: string; sha256: string; size: number } {
  const data = readFileSync(path);
  return {
    path,
    sha256: createHash("sha256").update(data).digest("hex"),
    size: data.length,
  };
}

export function evaluateExecutableApproval(
  policy: IsolationPolicyFile | null,
  path: string,
  sha256: string,
): { approved: boolean; code: string; message: string } {
  if (!policy) {
    return { approved: false, code: "ISOLATION_APPROVED_IDENTITIES_UNCONFIGURED", message: "No approved-executable policy is configured." };
  }
  const normalized = normalizeForCompare(path);
  const entry = policy.approvedExecutables.find((candidate) => normalizeForCompare(candidate.path) === normalized);
  if (!entry) {
    return { approved: false, code: "ISOLATION_EXECUTABLE_NOT_APPROVED", message: "The executable path is not in the approved list." };
  }
  if (entry.sha256.toLowerCase() !== sha256.toLowerCase()) {
    return { approved: false, code: "ISOLATION_EXECUTABLE_HASH_MISMATCH", message: "The executable hash does not match the approved identity." };
  }
  return { approved: true, code: "ISOLATION_EXECUTABLE_OK", message: "Executable identity is approved." };
}

function guidFor(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex").toUpperCase();
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}}`;
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface AppLockerPolicyDocument {
  schema: "netplus.applocker.intent.v1";
  version: 1;
  enforcementMode: "Enforced";
  userOrGroupSid: string;
  ruleCollection: "Exe";
  rules: {
    id: string;
    name: string;
    action: "Allow";
    path: string;
    sha256: string;
    publisher?: string;
  }[];
}

export interface AppLockerPolicyXmlShape {
  ruleIds: string[];
  exeEnforced: boolean;
}

/**
 * Reads the parts of an AppLocker XML document that a readback comparison
 * needs. Returns null when the text is not an AppLocker policy document, so a
 * cmdlet error is never mistaken for an empty policy.
 */
export function readAppLockerPolicyXml(xml: string): AppLockerPolicyXmlShape | null {
  if (typeof xml !== "string" || !/<AppLockerPolicy\b/i.test(xml)) return null;
  const ruleIds: string[] = [];
  for (const match of xml.matchAll(/<FileHashRule\b[^>]*\bId="([^"]+)"/gi)) ruleIds.push(match[1]!.toLowerCase());
  const exeCollection = /<RuleCollection\b[^>]*\bType="Exe"[^>]*>/i.exec(xml);
  const exeEnforced = Boolean(exeCollection && /\bEnforcementMode="Enforced"/i.test(exeCollection[0]!));
  return { ruleIds, exeEnforced };
}

/**
 * Compares the generated intent document with the machine's effective policy.
 * Only an exact, enforced match may claim the policy is applied.
 */
export function classifyAppLockerReadback(
  generatedXml: string,
  effectiveXml: string,
): { state: IsolationPolicyState; detail: string } {
  const generated = readAppLockerPolicyXml(generatedXml);
  const effective = readAppLockerPolicyXml(effectiveXml);
  if (!generated || generated.ruleIds.length === 0) {
    return { state: "invalid", detail: "The generated policy contains no executable rules; nothing can be verified." };
  }
  if (!effective) {
    return { state: "invalid", detail: "The machine did not return an AppLocker policy document." };
  }
  const total = generated.ruleIds.length;
  const present = generated.ruleIds.filter((id) => effective.ruleIds.includes(id)).length;
  if (present === 0) {
    return {
      state: "not-configured",
      detail: `The machine policy contains none of the ${total} NetPlus rules; child-process control is not applied.`,
    };
  }
  if (present < total) {
    return { state: "invalid", detail: `Only ${present}/${total} NetPlus rules are applied; the machine policy has drifted.` };
  }
  if (!effective.exeEnforced) {
    return { state: "invalid", detail: `All ${total} NetPlus rules are present but the Exe collection is not Enforced (AuditOnly).` };
  }
  return { state: "validated", detail: `All ${present}/${total} NetPlus rules are present and enforced.` };
}

export function buildAppLockerPolicy(policy: IsolationPolicyFile, userOrGroupSid: string): { document: AppLockerPolicyDocument; xml: string } {
  if (!/^S-1-[0-9-]+$/.test(userOrGroupSid)) throw new Error("userOrGroupSid must be a Windows SID");
  const rules = policy.approvedExecutables.map((entry, index) => ({
    id: guidFor(`applocker:${entry.path}:${entry.sha256}`),
    name: `NetPlus approved executable ${index + 1}`,
    action: "Allow" as const,
    path: entry.path,
    sha256: entry.sha256.toLowerCase(),
    ...(entry.publisher ? { publisher: entry.publisher } : {}),
  }));
  const document: AppLockerPolicyDocument = {
    schema: "netplus.applocker.intent.v1",
    version: 1,
    enforcementMode: "Enforced",
    userOrGroupSid,
    ruleCollection: "Exe",
    rules,
  };
  const xmlRules = rules
    .map(
      (rule) => `    <FileHashRule Id="${rule.id}" Name="${xmlEscape(rule.name)}" Description="NetPlus approved executable" UserOrGroupSid="${xmlEscape(userOrGroupSid)}" Action="Allow">
      <Conditions>
        <FileHashCondition>
          <FileHash Type="SHA256" Data="0x${rule.sha256}" SourceFileName="${xmlEscape(rule.path)}" />
        </FileHashCondition>
      </Conditions>
    </FileHashRule>`,
    )
    .join("\n");
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<AppLockerPolicy Version="1">
  <RuleCollection Type="Exe" EnforcementMode="Enforced">
${xmlRules}
  </RuleCollection>
</AppLockerPolicy>
`;
  return { document, xml };
}

export interface WdacPolicyDocument {
  schema: "netplus.wdac.intent.v1";
  version: 1;
  policyType: "base";
  policyId: string;
  basePolicyId: string;
  enforcing: true;
  fileRules: { id: string; type: "fileHash"; action: "allow"; filePath: string; sha256: string; signingScenario: "windows" }[];
  rules: ["Enabled:UMCI"];
  note: string;
}

export function buildWdacPolicy(policy: IsolationPolicyFile, options: { policyId?: string } = {}): { document: WdacPolicyDocument; xml: string } {
  const policyId = options.policyId ?? guidFor(`wdac:${policy.approvedExecutables.map((entry) => `${entry.path}:${entry.sha256}`).join("|")}`);
  const fileRules = policy.approvedExecutables.map((entry, index) => ({
    id: `NETPLUS_FILE_${index + 1}`,
    type: "fileHash" as const,
    action: "allow" as const,
    filePath: entry.path,
    sha256: entry.sha256.toLowerCase(),
    signingScenario: "windows" as const,
  }));
  const document: WdacPolicyDocument = {
    schema: "netplus.wdac.intent.v1",
    version: 1,
    policyType: "base",
    policyId,
    basePolicyId: policyId,
    enforcing: true,
    fileRules,
    rules: ["Enabled:UMCI"],
    note: "Intent document only. Review, sign and deploy with Microsoft WDAC tooling in an isolated lab; this agent never applies it.",
  };
  const xmlRules = fileRules
    .map((rule) => `    <FileRule Id="${rule.id}" Type="FileHash" Value="${rule.sha256}" FriendlyName="${xmlEscape(rule.filePath)}" />`)
    .join("\n");
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<!-- NetPlus WDAC intent skeleton. Not applied automatically. -->
<SiPolicy xmlns="urn:schemas-microsoft-com:sipolicy" PolicyType="Base Policy">
  <VersionEx>10.0.0.0</VersionEx>
  <PolicyID>${policyId}</PolicyID>
  <BasePolicyID>${policyId}</BasePolicyID>
  <FileRules>
${xmlRules}
  </FileRules>
  <Rules>
    <Rule><Option>Enabled:UMCI</Option></Rule>
  </Rules>
</SiPolicy>
`;
  return { document, xml };
}

export interface PolicyDocuments {
  appLocker: AppLockerPolicyDocument;
  appLockerXml: string;
  wdac: WdacPolicyDocument;
  wdacXml: string;
}

export function generatePolicyDocuments(policy: IsolationPolicyFile, userOrGroupSid: string): PolicyDocuments {
  const appLocker = buildAppLockerPolicy(policy, userOrGroupSid);
  const wdac = buildWdacPolicy(policy);
  return { appLocker: appLocker.document, appLockerXml: appLocker.xml, wdac: wdac.document, wdacXml: wdac.xml };
}

/** Writes reviewable documents next to the policy. Never applies them. */
export function writePolicyDocuments(directory: string, documents: PolicyDocuments): string[] {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const files: [string, string][] = [
    ["applocker-policy.json", JSON.stringify(documents.appLocker, null, 2)],
    ["applocker-policy.xml", documents.appLockerXml],
    ["wdac-policy.json", JSON.stringify(documents.wdac, null, 2)],
    ["wdac-policy.xml", documents.wdacXml],
  ];
  const written: string[] = [];
  for (const [name, content] of files) {
    const target = resolve(directory, name);
    writeFileSync(target, content, { encoding: "utf8", mode: 0o600 });
    restrictFilePermissionsSync(target);
    written.push(target);
  }
  return written;
}

/** Validates the generated intent before an admin reviews it. */
export function validatePolicyDocuments(documents: PolicyDocuments): PolicyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (documents.appLocker.enforcementMode !== "Enforced") errors.push("AppLocker enforcementMode must be Enforced");
  if (documents.appLocker.ruleCollection !== "Exe") errors.push("AppLocker rule collection must be Exe");
  if (!/^S-1-[0-9-]+$/.test(documents.appLocker.userOrGroupSid)) errors.push("AppLocker userOrGroupSid is invalid");
  if (documents.appLocker.rules.length === 0) errors.push("AppLocker policy must contain at least one allow rule");
  if (documents.wdac.fileRules.length !== documents.appLocker.rules.length) errors.push("AppLocker and WDAC rule counts differ");
  for (const rule of documents.appLocker.rules) {
    if (!SHA256.safeParse(rule.sha256).success) errors.push(`AppLocker rule ${rule.id} has an invalid SHA-256`);
    if (!validWindowsPath(rule.path)) errors.push(`AppLocker rule ${rule.id} has an unsafe path`);
  }
  for (const rule of documents.wdac.fileRules) {
    if (!SHA256.safeParse(rule.sha256).success) errors.push(`WDAC rule ${rule.id} has an invalid SHA-256`);
    if (!validWindowsPath(rule.filePath)) errors.push(`WDAC rule ${rule.id} has an unsafe path`);
  }
  if (!documents.appLockerXml.includes("<AppLockerPolicy")) errors.push("AppLocker XML root is missing");
  if (!documents.wdacXml.includes("<SiPolicy")) errors.push("WDAC XML root is missing");
  if (documents.appLockerXml.includes("Action=\"Deny\"")) warnings.push("AppLocker policy contains explicit deny rules; review precedence");
  return { ok: errors.length === 0, errors, warnings };
}
