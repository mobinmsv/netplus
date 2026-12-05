/**
 * CycloneDX comparison helpers for the committed SBOM and CI artifacts.
 * Dependency-free so it can run from a clean checkout.
 */

function componentKey(component) {
  return (
    component.purl ??
    component["bom-ref"] ??
    `${component.name}@${component.version}`
  );
}

function licenseIds(component) {
  return (Array.isArray(component.licenses) ? component.licenses : [])
    .map(
      (entry) =>
        entry?.license?.id ??
        entry?.license?.name ??
        entry?.expression ??
        "unknown",
    )
    .map(String)
    .sort();
}

function propertyValue(sbom, name) {
  const property = (sbom?.metadata?.properties ?? []).find(
    (item) => item?.name === name,
  );
  return property?.value ?? null;
}

export function diffSboms(base, head) {
  const baseComponents = new Map();
  for (const component of base?.components ?? [])
    baseComponents.set(componentKey(component), component);
  const headComponents = new Map();
  for (const component of head?.components ?? [])
    headComponents.set(componentKey(component), component);

  const baseNames = new Map();
  for (const component of baseComponents.values()) {
    if (!baseNames.has(component.name))
      baseNames.set(component.name, new Set());
    baseNames.get(component.name).add(String(component.version));
  }
  const headNames = new Map();
  for (const component of headComponents.values()) {
    if (!headNames.has(component.name))
      headNames.set(component.name, new Set());
    headNames.get(component.name).add(String(component.version));
  }

  const added = [];
  for (const [key, component] of headComponents) {
    if (!baseComponents.has(key)) {
      added.push({ key, name: component.name, version: component.version });
    }
  }
  const removed = [];
  for (const [key, component] of baseComponents) {
    if (!headComponents.has(key)) {
      removed.push({ key, name: component.name, version: component.version });
    }
  }

  const versionChanged = [];
  for (const [name, baseVersions] of baseNames) {
    const headVersions = headNames.get(name);
    if (!headVersions) continue;
    const shared = [...baseVersions].some((version) =>
      headVersions.has(version),
    );
    if (!shared) {
      versionChanged.push({
        name,
        baseVersions: [...baseVersions].sort(),
        headVersions: [...headVersions].sort(),
      });
    }
  }

  const licenseChanged = [];
  for (const [key, baseComponent] of baseComponents) {
    const headComponent = headComponents.get(key);
    if (!headComponent) continue;
    const before = licenseIds(baseComponent);
    const after = licenseIds(headComponent);
    if (before.join("\u0000") !== after.join("\u0000")) {
      licenseChanged.push({
        key,
        name: baseComponent.name,
        version: baseComponent.version,
        before,
        after,
      });
    }
  }

  const baseLock = propertyValue(base, "netplus:pnpmLockSha256");
  const headLock = propertyValue(head, "netplus:pnpmLockSha256");
  const metadataMismatch = [];
  if ((base?.specVersion ?? null) !== (head?.specVersion ?? null)) {
    metadataMismatch.push(
      `specVersion: ${base?.specVersion} -> ${head?.specVersion}`,
    );
  }
  if (baseLock !== headLock)
    metadataMismatch.push(`pnpmLockSha256: ${baseLock} -> ${headLock}`);
  if ((base?.serialNumber ?? null) !== (head?.serialNumber ?? null)) {
    metadataMismatch.push(
      `serialNumber: ${base?.serialNumber} -> ${head?.serialNumber}`,
    );
  }
  if (
    (base?.metadata?.component?.version ?? null) !==
    (head?.metadata?.component?.version ?? null)
  ) {
    metadataMismatch.push(
      `application version: ${base?.metadata?.component?.version} -> ${head?.metadata?.component?.version}`,
    );
  }

  const counts = {
    baseComponents: baseComponents.size,
    headComponents: headComponents.size,
    added: added.length,
    removed: removed.length,
    versionChanged: versionChanged.length,
    licenseChanged: licenseChanged.length,
  };

  return {
    baseFormat: base?.bomFormat ?? null,
    headFormat: head?.bomFormat ?? null,
    baseLockSha256: baseLock,
    headLockSha256: headLock,
    lockChanged: baseLock !== headLock,
    metadataMismatch,
    counts,
    added: added.sort((a, b) => a.key.localeCompare(b.key)),
    removed: removed.sort((a, b) => a.key.localeCompare(b.key)),
    versionChanged: versionChanged.sort((a, b) => a.name.localeCompare(b.name)),
    licenseChanged: licenseChanged.sort((a, b) => a.key.localeCompare(b.key)),
    changed:
      counts.added +
        counts.removed +
        counts.versionChanged +
        counts.licenseChanged +
        metadataMismatch.length >
      0,
  };
}

export function renderDiffMarkdown(
  diff,
  { baseLabel = "base", headLabel = "head" } = {},
) {
  const lines = [];
  lines.push("# SBOM diff");
  lines.push("");
  lines.push(
    `- Base: \`${baseLabel}\` (${diff.counts.baseComponents} components)`,
  );
  lines.push(
    `- Head: \`${headLabel}\` (${diff.counts.headComponents} components)`,
  );
  lines.push(`- Lockfile changed: **${diff.lockChanged ? "yes" : "no"}**`);
  lines.push(
    `- Added: ${diff.counts.added} | Removed: ${diff.counts.removed} | Version changed: ${diff.counts.versionChanged} | License changed: ${diff.counts.licenseChanged}`,
  );
  lines.push("");

  if (!diff.changed) {
    lines.push("No SBOM differences.");
    return `${lines.join("\n")}\n`;
  }

  if (diff.metadataMismatch.length > 0) {
    lines.push("## Metadata");
    lines.push("");
    for (const mismatch of diff.metadataMismatch) lines.push(`- ${mismatch}`);
    lines.push("");
  }

  if (diff.added.length > 0) {
    lines.push("## Added components");
    lines.push("");
    lines.push("| Component | Version |");
    lines.push("|---|---|");
    for (const item of diff.added)
      lines.push(`| ${item.name} | ${item.version} |`);
    lines.push("");
  }

  if (diff.removed.length > 0) {
    lines.push("## Removed components");
    lines.push("");
    lines.push("| Component | Version |");
    lines.push("|---|---|");
    for (const item of diff.removed)
      lines.push(`| ${item.name} | ${item.version} |`);
    lines.push("");
  }

  if (diff.versionChanged.length > 0) {
    lines.push("## Version changes");
    lines.push("");
    lines.push("| Component | Before | After |");
    lines.push("|---|---|---|");
    for (const item of diff.versionChanged) {
      lines.push(
        `| ${item.name} | ${item.baseVersions.join(", ")} | ${item.headVersions.join(", ")} |`,
      );
    }
    lines.push("");
  }

  if (diff.licenseChanged.length > 0) {
    lines.push("## License changes");
    lines.push("");
    lines.push("| Component | Version | Before | After |");
    lines.push("|---|---|---|---|");
    for (const item of diff.licenseChanged) {
      lines.push(
        `| ${item.name} | ${item.version} | ${item.before.join(", ") || "none"} | ${item.after.join(", ") || "none"} |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}
