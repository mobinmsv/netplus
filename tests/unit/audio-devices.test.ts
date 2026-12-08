import { describe, expect, it } from "vitest";
import {
  audioDeviceErrorCode,
  normalizeAudioDevices,
  sinkIdTarget,
} from "../../apps/web/src/lib/pcm-audio.js";

describe("audio device inventory", () => {
  it("keeps audio devices only, removes duplicates and puts the system default first", () => {
    const result = normalizeAudioDevices([
      { deviceId: "mic-1", kind: "audioinput", label: "USB Microphone", groupId: "g1" },
      { deviceId: "default", kind: "audioinput", label: "Default - USB Microphone", groupId: "g1" },
      { deviceId: "mic-1", kind: "audioinput", label: "USB Microphone", groupId: "g1" },
      { deviceId: "cam-1", kind: "videoinput", label: "Camera", groupId: "g2" },
      { deviceId: "", kind: "audioinput", label: "No id", groupId: "g3" },
      { deviceId: "speaker-1", kind: "audiooutput", label: "Speakers", groupId: "g4" },
    ]);

    expect(result.inputs.map((device) => device.deviceId)).toEqual(["default", "mic-1"]);
    expect(result.inputs[0]).toMatchObject({ isDefault: true, label: "Default - USB Microphone", hasLabel: true });
    expect(result.outputs).toEqual([
      { deviceId: "speaker-1", kind: "audiooutput", label: "Speakers", isDefault: false, hasLabel: true },
    ]);
  });

  it("provides stable fallback labels before microphone permission is granted", () => {
    const result = normalizeAudioDevices([
      { deviceId: "raw-mic", kind: "audioinput", label: "   ", groupId: "g1" },
      { deviceId: "raw-out", kind: "audiooutput", label: "", groupId: "g2" },
    ]);

    expect(result.inputs[0]).toMatchObject({ label: "میکروفون ۱", hasLabel: false, isDefault: false });
    expect(result.outputs[0]).toMatchObject({ label: "بلندگو ۱", hasLabel: false, isDefault: false });
  });

  it("returns empty lists instead of throwing on malformed input", () => {
    expect(normalizeAudioDevices(null)).toEqual({ inputs: [], outputs: [] });
    expect(normalizeAudioDevices([null, "x", { kind: "audioinput" }])).toEqual({ inputs: [], outputs: [] });
  });
});

describe("audio output sink selection", () => {
  it("maps the enumerateDevices default sentinel to the AudioContext empty-string reset", () => {
    expect(sinkIdTarget("default")).toBe("");
    expect(sinkIdTarget("")).toBe("");
    expect(sinkIdTarget("speaker-1")).toBe("speaker-1");
  });
});

describe("audio device error mapping", () => {
  it.each([
    ["SecureContextError", "SECURE_CONTEXT_REQUIRED"],
    ["NotAllowedError", "PERMISSION_DENIED"],
    ["SecurityError", "PERMISSION_DENIED"],
    ["NotFoundError", "DEVICE_NOT_FOUND"],
    ["DevicesNotFoundError", "DEVICE_NOT_FOUND"],
    ["NotReadableError", "DEVICE_BUSY"],
    ["TrackStartError", "DEVICE_BUSY"],
    ["OverconstrainedError", "DEVICE_UNAVAILABLE"],
    ["ConstraintNotSatisfiedError", "DEVICE_UNAVAILABLE"],
    ["AbortError", "DEVICE_FAILED"],
    ["SomethingElse", "DEVICE_FAILED"],
  ])("maps %s to %s", (name, code) => {
    expect(audioDeviceErrorCode({ name })).toBe(code);
  });

  it("maps a non-DOM error and a missing value to DEVICE_FAILED", () => {
    expect(audioDeviceErrorCode(new Error("boom"))).toBe("DEVICE_FAILED");
    expect(audioDeviceErrorCode(undefined)).toBe("DEVICE_FAILED");
  });
});
