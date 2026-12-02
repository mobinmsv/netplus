import "dotenv/config";
import { buildApp } from "./app.js";

const { app, config } = await buildApp();
try {
  await app.listen({ port: config.PORT, host: config.HOST });
  app.log.info({ port: config.PORT, host: config.HOST }, "NetPlus API listening");
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
