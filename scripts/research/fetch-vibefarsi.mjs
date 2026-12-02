#!/usr/bin/env node
/**
 * Fetch real VibeFarsi registry components through the official MCP endpoint.
 * This is research/vendoring tooling, not part of the production runtime.
 * The output keeps a provenance record for every fetched file.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const MCP_URL = "https://vibefarsi.ir/mcp";
const OUT = "packages/ui/src";
const PROVENANCE = "docs/UI_COMPONENT_INVENTORY.md";

const NAMES = [
  "utils", "jalali", "persian", "button", "input", "field", "dialog",
  "alert-dialog", "badge", "avatar", "progress", "table", "data-table",
  "sidebar", "stat", "select", "switch", "tabs", "tooltip", "skeleton",
  "dropdown-menu", "toast", "checkbox", "label", "card", "separator",
  "sheet", "textarea"
];

let rpcId = 1;
async function call(name, args) {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  if (!dataLine) throw new Error(`No SSE data in response for ${name}: ${text.slice(0, 300)}`);
  const payload = JSON.parse(dataLine.slice(6));
  if (payload.error) throw new Error(JSON.stringify(payload.error));
  return payload.result.content.map((c) => c.text).join("\n");
}

function parseFiles(markdown) {
  const files = [];
  const re = /####\s+([^\n]+)\n\n```(?:tsx?|jsx?|css)\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(markdown))) files.push({ path: m[1].trim(), source: m[2] });
  return files;
}

const record = [];
await mkdir(OUT, { recursive: true });
for (const name of NAMES) {
  const text = await call("get_component", { names: [name], includeDeps: true });
  const files = parseFiles(text);
  if (!files.length) {
    console.warn(`WARN no files for ${name}`);
    record.push({ name, path: null, files: [], note: "no files returned" });
    continue;
  }
  const written = [];
  for (const file of files) {
    let rel = file.path
      .replace(/^components\/ui\//, "components/ui/")
      .replace(/^lib\//, "lib/")
      .replace(/^hooks\//, "hooks/");
    // Keep the package self-contained: only accept the known generated folders.
    if (!/^(components|lib|hooks)\//.test(rel)) continue;
    // Rewrite the registry's app-local alias to the UI package alias.
    const source = file.source
      .replaceAll("@/lib/", "@ui/lib/")
      .replaceAll("@/components/ui/", "@ui/components/ui/")
      .replaceAll("@/hooks/", "@ui/hooks/");
    const target = join(OUT, rel);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, source, "utf8");
    written.push({ registryPath: file.path, localPath: target, bytes: source.length });
  }
  record.push({ name, files: written });
  console.log(`fetched ${name}: ${written.map((f) => f.localPath).join(", ")}`);
}

await mkdir("research/evidence", { recursive: true });
await writeFile("research/evidence/vibefarsi-components.json", JSON.stringify({ fetchedAt: new Date().toISOString(), source: MCP_URL, record }, null, 2));

const md = [
  "# VibeFarsi component provenance",
  "",
  `Fetched from the official VibeFarsi MCP server (${MCP_URL}) on ${new Date().toISOString()}.`,
  "The registry is copy-paste source, so components are vendored in `packages/ui/src` and owned by this project.",
  "Imports were rewritten from `@/` to `@ui/`; no component-suite dependency is added.",
  "",
  "| Registry item | Local files |",
  "| --- | --- |",
  ...record.map((r) => `| ${r.name} | ${r.files.map((f) => "`" + f.localPath + "`").join("<br>") || "—"} |`),
  "",
  "Raw provenance, including byte counts: `research/evidence/vibefarsi-components.json`.",
  "",
];
await mkdir("docs", { recursive: true });
await writeFile(PROVENANCE, md.join("\n"));
console.log("done", record.length);
