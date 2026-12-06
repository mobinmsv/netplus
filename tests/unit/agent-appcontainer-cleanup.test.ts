import { describe, expect, it, vi } from "vitest";
import type { AppContainerProcess } from "../../apps/host-agent/src/appcontainer.js";
import { withProfileCleanup } from "../../apps/host-agent/src/agent.js";

function fakeContainer() {
  const listeners: Array<(code: number | null) => void> = [];
  const cleanupProfile = vi.fn(async () => ({ deleted: true, hresult: null }));
  const terminate = vi.fn(async () => undefined);
  const container = {
    pid: 1234,
    terminate,
    cleanupProfile,
    onExit: (listener: (code: number | null) => void) => {
      listeners.push(listener);
    },
    exit: (code: number | null) => {
      for (const listener of listeners) listener(code);
    },
  } as unknown as AppContainerProcess & { exit: (code: number | null) => void };
  return { container, cleanupProfile, terminate };
}

describe("withProfileCleanup", () => {
  it("deletes the AppContainer profile once when the process exits", async () => {
    const { container, cleanupProfile } = fakeContainer();
    const process = withProfileCleanup(container);
    container.exit(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    container.exit(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(process.pid).toBe(1234);
    expect(cleanupProfile).toHaveBeenCalledTimes(1);
  });

  it("terminates the process and deletes the profile without repeating", async () => {
    const { container, cleanupProfile, terminate } = fakeContainer();
    const process = withProfileCleanup(container);
    await process.terminate();
    await process.terminate();
    container.exit(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(terminate).toHaveBeenCalledTimes(2);
    expect(cleanupProfile).toHaveBeenCalledTimes(1);
  });
});
