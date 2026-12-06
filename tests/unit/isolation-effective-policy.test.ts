import { describe, expect, it } from "vitest";
import { summarizeIsolationHealth } from "@netplus/shared";
import { hostIsolationSummary } from "../../apps/api/src/services/isolation.js";
import {
  buildAppLockerPolicy,
  classifyAppLockerReadback,
  readAppLockerPolicyXml,
  type IsolationPolicyFile,
} from "../../apps/host-agent/src/isolation-policy.js";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

const POLICY: IsolationPolicyFile = {
  version: 1,
  profile: "restricted",
  approvedExecutables: [
    { path: "C:\\Program Files\\NetPlus Apps\\calc.exe", sha256: HASH_A },
    { path: "C:\\Program Files\\NetPlus Apps\\writer.exe", sha256: HASH_B },
  ],
};

const generated = buildAppLockerPolicy(POLICY, "S-1-5-21-1-2-3-1001");

describe("effective AppLocker readback", () => {
  it("classifies the machine policy as validated only when every generated rule is present and enforced", () => {
    const result = classifyAppLockerReadback(generated.xml, generated.xml);
    expect(result.state).toBe("validated");
    expect(result.detail).toContain("2/2");
  });

  it("reports an empty machine policy as not-configured", () => {
    const result = classifyAppLockerReadback(generated.xml, '<?xml version="1.0" encoding="utf-8"?>\n<AppLockerPolicy Version="1" />\n');
    expect(result.state).toBe("not-configured");
    expect(result.detail).toContain("not applied");
  });

  it("refuses to call a policy enforced when the Exe collection is in AuditOnly mode", () => {
    const auditOnly = generated.xml.replace('EnforcementMode="Enforced"', 'EnforcementMode="AuditOnly"');
    const result = classifyAppLockerReadback(generated.xml, auditOnly);
    expect(result.state).toBe("invalid");
    expect(result.detail).toContain("AuditOnly");
  });

  it("treats a partially applied policy as invalid drift, not as success", () => {
    const oneRule = buildAppLockerPolicy({ ...POLICY, approvedExecutables: POLICY.approvedExecutables.slice(0, 1) }, "S-1-5-21-1-2-3-1001");
    const result = classifyAppLockerReadback(generated.xml, oneRule.xml);
    expect(result.state).toBe("invalid");
    expect(result.detail).toContain("1/2");
  });

  it("returns invalid for output that is not an AppLocker policy", () => {
    expect(classifyAppLockerReadback(generated.xml, "Get-AppLockerPolicy : Access is denied.").state).toBe("invalid");
    expect(readAppLockerPolicyXml("not xml at all")).toBeNull();
  });

  it("extracts rule ids and the Exe enforcement mode from a policy document", () => {
    const parsed = readAppLockerPolicyXml(generated.xml);
    expect(parsed?.ruleIds).toHaveLength(2);
    expect(parsed?.exeEnforced).toBe(true);
  });

  it("degrades health and projects the state through the admin summary", () => {
    const health = summarizeIsolationHealth({
      mode: "restricted",
      platform: "win32 10.0.22631",
      checks: [
        {
          id: "applocker-effective-policy",
          ok: false,
          code: "ISOLATION_APPLOCKER_NOT_ENFORCED",
          detail: "The machine policy contains none of the 2 NetPlus rules.",
        },
      ],
      privateDesktop: "not-used",
      fileBoundary: "appcontainer",
      appLockerPolicy: "not-configured",
      fatalCheckIds: [],
    });
    expect(health.status).toBe("degraded");

    const summary = hostIsolationSummary({ reportedIsolation: health });
    expect(summary.reported).toBe(true);
    expect(summary.health?.appLockerPolicy).toBe("not-configured");
    expect(summary.health?.checks.map((check) => check.id)).toContain("applocker-effective-policy");
  });
});
