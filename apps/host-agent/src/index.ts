import { parseCli, HELP, loadConfig, enroll, validateServerTransport } from "./config.js";
import { HostAgent } from "./agent.js";

async function main(): Promise<void> {
  const options = parseCli(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  let config = await loadConfig(options.configPath);
  if (!config || options.forceEnroll) {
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
  const agent = new HostAgent(config, { jtiStorePath: `${options.configPath}.jti.json` });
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
