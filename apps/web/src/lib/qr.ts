import QRCode from "qrcode";

/**
 * Renders the handoff URL as a local data URL. The token must never be sent
 * to a remote image service, so no network request is involved here.
 */
export async function handoffQrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 320,
    color: { dark: "#000000", light: "#ffffff" },
  });
}
