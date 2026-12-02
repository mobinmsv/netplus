import { describe, expect, it } from "vitest";
import { intersectTransferModes } from "../../apps/api/src/services/file-transfer.js";

describe("intersectTransferModes", () => {
  it("keeps a direction only when both policies allow it", () => {
    expect(intersectTransferModes("both", "both")).toBe("both");
    expect(intersectTransferModes("both", "upload")).toBe("upload");
    expect(intersectTransferModes("download", "both")).toBe("download");
    expect(intersectTransferModes("upload", "download")).toBe("disabled");
    expect(intersectTransferModes("disabled", "both")).toBe("disabled");
    expect(intersectTransferModes("upload", "upload")).toBe("upload");
  });
});
