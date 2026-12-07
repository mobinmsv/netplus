import { expect, test } from "@playwright/test";

test("browser device key is non-extractable, stripped and signs a challenge", async ({ page }) => {
  await page.goto("/login");
  const result = await page.evaluate(async () => {
    const mod = await import("/src/lib/device-key.ts");
    const userId = "e2e-device-key-user";
    await mod.forgetDeviceKey(userId);
    const jwk = await mod.createOrGetDeviceKey(userId);
    const signature = await mod.signDeviceChallenge(userId, "challenge-123");

    const imported = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const raw = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      imported,
      raw,
      new TextEncoder().encode("netplus-device-v1\nchallenge-123"),
    );

    const stored = await new Promise<{ privateKey: CryptoKey }>((resolve, reject) => {
      const request = indexedDB.open("netplus-device", 1);
      request.onsuccess = () => {
        const db = request.result;
        const get = db.transaction("keys", "readonly").objectStore("keys").get(userId);
        get.onsuccess = () => resolve(get.result as { privateKey: CryptoKey });
        get.onerror = () => reject(get.error);
      };
      request.onerror = () => reject(request.error);
    });
    const privateExportable = await crypto.subtle
      .exportKey("jwk", stored.privateKey)
      .then(() => true)
      .catch(() => false);

    await mod.forgetDeviceKey(userId);
    return { jwkKeys: Object.keys(jwk).sort(), signatureLength: signature.length, verified, privateExportable };
  });

  expect(result.jwkKeys).toEqual(["crv", "kty", "x", "y"]);
  expect(result.signatureLength).toBe(86);
  expect(result.verified).toBe(true);
  expect(result.privateExportable).toBe(false);
});
