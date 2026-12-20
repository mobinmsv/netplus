import { dirname, join, resolve } from "node:path";
import { parseCli, HELP, loadConfig, enroll, pairEnroll, validateServerTransport } from "./config.js";
import { HostAgent } from "./agent.js";
import { collectWindowsDiscovery } from "./windows-discovery.js";
import { getCurrentWindowsUserSid, runIsolationHealthCheck } from "./isolation.js";
import {
  generatePolicyDocuments,
  loadIsolationPolicy,
  validatePolicyDocuments,
  writePolicyDocuments,
} from "./isolation-policy.js";

async function main(): Promise<void> {
  const options = parseCli(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  const isolationRoot = resolve(
    options.isolationRoot ?? process.env.NETPLUS_AGENT_ISOLATION_ROOT ?? resolve(dirname(options.configPath), "isolation"),
  );
  const fileTransferRoot = resolve(
    process.env.NETPLUS_AGENT_FILE_TRANSFER_ROOT ?? join(isolationRoot, "transfers"),
  );
  const isolationPolicyPath = options.isolationPolicy ?? join(isolationRoot, "approved-executables.json");

  // Generation is a review step, not enforcement. It writes intent documents
  // and exits; nothing is applied to the machine or the OS policy store.
  if (options.writeIsolationPolicy) {
    const loaded = loadIsolationPolicy(isolationPolicyPath);
    if (!loaded.policy) {
      console.error(`[agent] cannot generate isolation policy: ${loaded.result.errors.join("; ")}`);
      process.exitCode = 2;
      return;
    }
    const documents = generatePolicyDocuments(loaded.policy, getCurrentWindowsUserSid());
    const validation = validatePolicyDocuments(documents);
    if (!validation.ok) {
      console.error(`[agent] generated policy failed validation: ${validation.errors.join("; ")}`);
      process.exitCode = 2;
      return;
    }
    const files = writePolicyDocuments(options.writeIsolationPolicy, documents);
    console.log(`[agent] wrote ${files.length} policy review documents:`);
    for (const file of files) console.log(`  ${file}`);
    console.log("[agent] review/sign/deploy with Microsoft tooling; this agent does not apply machine policy");
    return;
  }

  let config = await loadConfig(options.configPath);
  if (options.pair) {
    if (!options.server && config?.server) options.server = config.server;
    const paired = await pairEnroll(options);
    config = paired.config;
  } else if (!config || options.forceEnroll) {
    if (!options.server || !options.token) {
      console.error("No agent config found. --server and --token are required for first enrollment.\n");
      console.error(HELP);
      process.exitCode = 2;
      return;
    }
    console.log(`[agent] enrolling ${options.name ?? "this host"} with ${options.server}`);
    config = await enroll(options);
    console.log(`[agent] enrolled as host ${config.hostId}; config saved to ${options.configPath}`);
  } else if (options.token) {
    console.log("[agent] config already exists; ignoring --token (use --force-enroll to re-enroll)");
  }
  validateServerTransport(config.server, options.allowHttp);
  const loadedPolicy = loadIsolationPolicy(isolationPolicyPath);
  const isolationHealth = runIsolationHealthCheck({
    mode: options.isolation,
    root: isolationRoot,
    policyPath: isolationPolicyPath,
    allowAclOnlyFileBoundary: options.allowAclOnlyIsolation,
  });
  console.log(`[agent] isolation profile=${isolationHealth.mode} status=${isolationHealth.status}${isolationHealth.code ? ` code=${isolationHealth.code}` : ""}`);
  if (isolationHealth.status === "unhealthy") {
    console.warn("[agent] isolation is unhealthy; restricted launches will be refused until the host is repaired");
  } else if (isolationHealth.fileBoundary !== "appcontainer") {
    console.warn(`[agent] file boundary=${isolationHealth.fileBoundary}; production restricted launches require an AppContainer boundary`);
  }
  if (!loadedPolicy.policy) {
    console.warn(`[agent] approved executables unavailable: ${loadedPolicy.result.errors.join("; ")}`);
  }
  const supervisorBridgeFile =
    process.env.NETPLUS_SUPERVISOR_BRIDGE_FILE?.trim() ||
    (process.platform === "win32"
      ? join(process.env.ProgramData ?? "C:\\ProgramData", "NetPlusHostAgent", "supervisor-bridge.json")
      : null);
  let initialHostCapability = null;
  if (process.platform === "win32") {
    try {
      initialHostCapability = collectWindowsDiscovery({ includeUsers: false }).capability;
    } catch (error) {
      console.warn(`[agent] initial host capability unavailable: ${(error as Error).message}`);
    }
  }
  const agent = new HostAgent(config, {
    jtiStorePath: `${options.configPath}.jti.json`,
    isolationHealth,
    supervisorBridgeFile,
    initialHostCapability,
    isolationRequirement: {
      mode: options.isolation,
      requireFileBoundary: !options.allowAclOnlyIsolation,
    },
    approvedExecutables: loadedPolicy.policy,
    isolationRoot,
    fileTransferRoot,
  });
  console.log(`[agent] starting for host ${config.hostId} (${config.name}) against ${config.server}`);
  agent.start();
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[agent] ${signal}; terminating local sessions and disconnecting`);
    await agent.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[agent] fatal:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
