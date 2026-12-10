import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { WgcMessageParser } from "../../apps/host-agent/src/wgc-protocol.js";
import sharp from "sharp";
import { Monitor } from "node-screenshots";

const monitor = Monitor.all().find((m) => m.isPrimary()) ?? Monitor.all()[0];
const pipeName = `netplus-dxgi-test-${process.pid}-${randomBytes(8).toString("hex")}`;
const helper = "apps/host-agent/native/bin/NetPlusWgcCapture.exe";
const partial = process.env.NETPLUS_DXGI_PARTIAL === "1";
let frames = 0;
let partialFrames = 0;
let fullFrames = 0;
let bytes = 0;
let readyAt = 0;
const started = performance.now();
const parser = new WgcMessageParser();
let saved = false;

const server = createServer((socket) => {
  socket.on("data", (chunk) => {
    for (const message of parser.push(chunk)) {
      const header = message.header;
      if (header.type === "ready") {
        readyAt = performance.now() - started;
        console.log("ready", header, "ms", readyAt.toFixed(0));
      } else if (header.type === "frame") {
        frames++;
        if (header.partial) partialFrames++;
        else fullFrames++;
        bytes += message.payload.length;
        if (!header.partial && (frames === 1 || fullFrames === 2)) {
          let sum = 0;
          const step = Math.max(3, Math.floor(message.payload.length / 3000));
          for (let i = 0; i < message.payload.length; i += step) sum += message.payload[i];
          console.log("frame brightness", frames, (sum / Math.ceil(message.payload.length / step)).toFixed(1));
          void sharp(message.payload, { raw: { width: Number(header.width), height: Number(header.height), channels: 3 } })
            .jpeg({ quality: 80 })
            .toFile(`.data/dxgi-frame-${frames}.jpg`)
            .then(() => console.log("saved frame", frames));
        }
        if (frames <= 3 || frames % 10 === 0) {
          console.log("frame", frames, header.width + "x" + header.height, "bytes", message.payload.length, "at", (performance.now() - started).toFixed(0));
        }
      } else {
        console.log("message", header);
      }
    }
  });
});

server.listen(`\\\\.\\pipe\\${pipeName}`, () => {
  const args = ["--dxgi", "1", "--monitor", monitor.id().toString(16)];
  if (partial) args.push("--partial", "1");
  args.push("--pipe", pipeName, "--fps", "30", "--verbose", "1");
  const child = spawn(helper, args, {
    windowsHide: false,
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.on("exit", (code) => console.log("helper exit", code));
  setTimeout(() => {
    const seconds = (performance.now() - started) / 1000;
    console.log(JSON.stringify({ monitor: monitor.id(), partial, readyAt, frames, fullFrames, partialFrames, seconds, fps: frames / Math.max(seconds, 0.001), bytes, kbPerFrame: frames ? bytes / frames / 1024 : 0 }));
    child.kill();
    server.close();
    setTimeout(() => process.exit(0), 300);
  }, 6000);
});
