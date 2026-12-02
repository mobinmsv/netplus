import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildAppLockerPolicy,
  buildWdacPolicy,
  evaluateExecutableApproval,
  executableIdentity,
  generatePolicyDocuments,
  loadIsolationPolicy,
  validatePolicyDocuments,
  validatePolicyFile,
  writePolicyDocuments,
  type IsolationPolicyFile,
} from "../../apps/host-agent/src/isolation-policy.js";

const temps: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "netplus-policy-"));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop()!;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
});

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function policy(overrides: Partial<IsolationPolicyFile> = {}): IsolationPolicyFile {
  return {
    version: 1,
    profile: "restricted",
    approvedExecutables: [
      { path: "C:\\Program Files\\NetPlus\\app.exe", sha256: HASH_A, publisher: "NetPlus" },
      { path: "C:\\Windows\\System32\\charmap.exe", sha256: HASH_B },
    ],
    ...overrides,
  };
}

describe("approved executable policy validation", () => {
  it("accepts a well-formed policy", () => {
    const result = validatePolicyFile(policy());
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("rejects relative paths, wildcards and traversal", () => {
    for (const path of ["app.exe", "C:\\Apps\\*.exe", "C:\\Apps\\..\\escape.exe", "C:\\Apps\\%TEMP%\\app.exe"]) {
      const result = validatePolicyFile(policy({ approvedExecutables: [{ path, sha256: HASH_A }] }));
      expect(result.ok, path).toBe(false);
    }
  });

  it("rejects malformed and duplicate hashes", () => {
    expect(validatePolicyFile(policy({ approvedExecutables: [{ path: "C:\\a.exe", sha256: "abc" }] })).ok).toBe(false);
    expect(
      validatePolicyFile(
        policy({
          approvedExecutables: [
            { path: "C:\\a.exe", sha256: HASH_A },
            { path: "C:\\A.EXE", sha256: HASH_B },
          ],
        }),
      ).ok,
    ).toBe(false);
  });

  it("requires at least one approved executable", () => {
    expect(validatePolicyFile({ version: 1, profile: "restricted", approvedExecutables: [] }).ok).toBe(false);
  });

  it("loads a policy from disk and reports parse errors without throwing", () => {
    const dir = tempDir();
    const good = join(dir, "good.json");
    writeFileSync(good, JSON.stringify(policy()), "utf8");
    expect(loadIsolationPolicy(good).policy).not.toBeNull();

    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{not json", "utf8");
    const loaded = loadIsolationPolicy(bad);
    expect(loaded.policy).toBeNull();
    expect(loaded.result.ok).toBe(false);
    expect(loaded.result.errors[0]).toMatch(/not valid JSON/);
  });
});

describe("executable identity approval", () => {
  it("approves an exact path and hash and rejects a changed hash", () => {
    const dir = tempDir();
    const file = join(dir, "app.exe");
    writeFileSync(file, "harmless fixture", "utf8");
    const identity = executableIdentity(file);
    expect(identity.sha256).toBe(createHash("sha256").update("harmless fixture").digest("hex"));

    const exact = policy({ approvedExecutables: [{ path: file, sha256: identity.sha256 }] });
    expect(evaluateExecutableApproval(exact, file, identity.sha256).approved).toBe(true);

    const changed = policy({ approvedExecutables: [{ path: file, sha256: HASH_A }] });
    expect(evaluateExecutableApproval(changed, file, identity.sha256).code).toBe("ISOLATION_EXECUTABLE_HASH_MISMATCH");
  });

  it("refuses an unapproved path and a missing policy", () => {
    const dir = tempDir();
    const file = join(dir, "app.exe");
    writeFileSync(file, "x", "utf8");
    const identity = executableIdentity(file);
    expect(evaluateExecutableApproval(policy(), file, identity.sha256).code).toBe("ISOLATION_EXECUTABLE_NOT_APPROVED");
    expect(evaluateExecutableApproval(null, file, identity.sha256).code).toBe("ISOLATION_APPROVED_IDENTITIES_UNCONFIGURED");
  });
});

describe("AppLocker/WDAC intent generation", () => {
  it("generates an enforced AppLocker policy and a WDAC intent document", () => {
    const documents = generatePolicyDocuments(policy(), "S-1-5-21-1-2-3-1001");
    const validation = validatePolicyDocuments(documents);
    expect(validation.ok, validation.errors.join("; ")).toBe(true);
    expect(documents.appLocker.enforcementMode).toBe("Enforced");
    expect(documents.appLocker.rules).toHaveLength(2);
    expect(documents.wdac.fileRules).toHaveLength(2);
    expect(documents.appLockerXml).toContain("SHA256");
    expect(documents.appLockerXml).toContain("0x" + HASH_A);
    expect(documents.wdacXml).toContain("<SiPolicy");
    expect(documents.wdac.policyType).toBe("base");
  });

  it("escapes XML and never emits a wildcard allow rule", () => {
    const escaped = policy({
      approvedExecutables: [{ path: "C:\\Apps & Tools\\a<b>.exe", sha256: HASH_A }],
    });
    const documents = generatePolicyDocuments(escaped, "S-1-5-21-1-2-3-1001");
    expect(documents.appLockerXml).toContain("&amp;");
    expect(documents.appLockerXml).toContain("&lt;");
    expect(documents.appLockerXml).not.toContain("C:\\Apps & Tools");
    expect(documents.appLockerXml).not.toContain("*");
  });

  it("rejects an invalid user/group SID instead of generating a broad policy", () => {
    expect(() => buildAppLockerPolicy(policy(), "Everyone")).toThrow(/SID/);
  });

  it("rejects a WDAC/AppLocker document whose rule sets diverge", () => {
    const documents = generatePolicyDocuments(policy(), "S-1-5-21-1-2-3-1001");
    documents.wdac.fileRules.pop();
    const validation = validatePolicyDocuments(documents);
    expect(validation.ok).toBe(false);
    expect(validation.errors.join(" ")).toMatch(/rule counts differ/);
  });

  it("writes review documents with no secrets and sample content", () => {
    const dir = tempDir();
    const documents = generatePolicyDocuments(policy(), "S-1-5-21-1-2-3-1001");
    const files = writePolicyDocuments(dir, documents);
    expect(files).toHaveLength(4);
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content).not.toMatch(/PRIVATE KEY|BEGIN.*KEY|password/i);
    }
    expect(readFileSync(join(dir, "applocker-policy.xml"), "utf8")).toContain("<AppLockerPolicy");
    expect(readFileSync(join(dir, "wdac-policy.json"), "utf8")).toContain("netplus.wdac.intent.v1");
  });

  it("builds deterministic rule ids for the same identity", () => {
    const first = buildWdacPolicy(policy());
    const second = buildWdacPolicy(policy());
    expect(first.document.policyId).toBe(second.document.policyId);
    expect(first.document.fileRules).toEqual(second.document.fileRules);
    expect(buildAppLockerPolicy(policy(), "S-1-5-21-1-2-3-1001").document).toEqual(
      buildAppLockerPolicy(policy(), "S-1-5-21-1-2-3-1001").document,
    );
  });
});
