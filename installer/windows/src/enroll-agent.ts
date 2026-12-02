/**
 * Installer-only host-agent enrollment helper.
 *
 * Bundled from the release commit's host-agent sources. It performs the same
 * one-time enrollment as `netplus-host-agent --server ... --token ...`, but
 * exits after writing the protected agent config instead of starting capture.
 *
 * The token is passed on the command line by the installer (it is a one-time
 * secret). It is never written to the config or the install log.
 */
import { parseCli, enroll } from "./apps/host-agent/src/config.js";

async function main(): Promise<void> {
  const options = parseCli(process.argv.slice(2));
  if (options.help) {
    console.log("NetPlus installer enrollment helper");
    console.log("Usage: node enroll-agent.js --server <url> --name <name> --config <path> [--allow-http]");
    console.log("The one-time token is read from NETPLUS_ENROLL_TOKEN so it is not exposed in the process list.");
    return;
  }
  if (!options.token) options.token = process.env.NETPLUS_ENROLL_TOKEN;
  if (!options.server || !options.token) {
    throw new Error("--server and a token (NETPLUS_ENROLL_TOKEN or --token) are required");
  }
  const config = await enroll(options);
  console.log(`ENROLLED hostId=${config.hostId} config=${options.configPath}`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("ERROR " + message.replace(/\s+/g, " ").trim());
  process.exitCode = 1;
});
