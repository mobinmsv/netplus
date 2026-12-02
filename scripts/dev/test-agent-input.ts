import { writeFile } from "node:fs/promises";
import { Window } from "../../apps/host-agent/node_modules/node-screenshots/index.js";
import { focusWindow, setCursor, mouseButton } from "../../apps/host-agent/src/win32.ts";

const windows = Window.all().filter((w) => /Character Map/i.test(w.title()) && !w.isMinimized());
const window = windows[0];
if (!window) throw new Error("Character Map window not found");
console.log("window", { id: window.id(), pid: window.pid(), x: window.x(), y: window.y(), w: window.width(), h: window.height() });
focusWindow(window.id());
setCursor(window.x() + 14, window.y() + 331);
await new Promise((resolve) => setTimeout(resolve, 300));
mouseButton(0, "down");
await new Promise((resolve) => setTimeout(resolve, 80));
mouseButton(0, "up");
await new Promise((resolve) => setTimeout(resolve, 600));
mouseButton(0, "down");
await new Promise((resolve) => setTimeout(resolve, 80));
mouseButton(0, "up");
await new Promise((resolve) => setTimeout(resolve, 1000));
const image = await window.captureImage();
await writeFile(".data/agentlib-click.png", await image.toPng());
console.log("saved");

