import { describe, expect, it } from "vitest";
import { WgcCaptureSession } from "../../apps/host-agent/src/wgc-capture.js";

const onWindows = process.platform === "win32";

describe.skipIf(!onWindows)("WGC capture targeting", () => {
  it("rejects a request with no window or monitor", async () => {
    await expect(WgcCaptureSession.start({ fps: 30 })).rejects.toMatchObject({ code: "helper_rejected" });
  });

  it("rejects a request with both a window and a monitor", async () => {
    await expect(
      WgcCaptureSession.start({ hwnd: 1, pid: 1, monitor: 1, fps: 30 }),
    ).rejects.toMatchObject({ code: "helper_rejected" });
  });

  it("rejects DXGI for a window target", async () => {
    await expect(
      WgcCaptureSession.start({ hwnd: 1, pid: 1, backend: "dxgi", fps: 30 }),
    ).rejects.toMatchObject({ code: "helper_rejected" });
  });

  it("rejects DXGI without a monitor", async () => {
    await expect(WgcCaptureSession.start({ backend: "dxgi", fps: 30 })).rejects.toMatchObject({
      code: "helper_rejected",
    });
  });
});
