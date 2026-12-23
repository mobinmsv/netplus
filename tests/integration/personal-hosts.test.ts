import { generateKeyPairSync, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { assign, createApplication, createTestServer, createUserViaAdmin, type TestServer } from "../helpers/server.js";
import { TestClient } from "../helpers/http.js";
import { FakeAgent } from "../helpers/fake-agent.js";

const PASSWORD = "Personal!Pass2026";

const CAPABILITIES = {
  capture: ["window", "desktop"],
  codecs: ["jpeg", "webp"],
  maxFps: 60,
  input: true,
  clipboard: true,
  fileTransfer: true,
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(label: string, fn: () => Promise<T | null | undefined>, timeoutMs = 6_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(50);
  }
}

function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

describe("personal hosts: user enrollment, auto discovery, ownership and launch", () => {
  let server: TestServer;
  let admin: TestClient;
  let userRoleId: string;
  const agents: FakeAgent[] = [];

  beforeAll(async () => {
    server = await createTestServer();
    admin = new TestClient(server.baseUrl);
    expect((await admin.login(server.adminUsername, server.adminPassword)).status).toBe(200);
    const roles = await admin.get<{ roles: { id: string; key: string }[] }>("/api/v1/admin/roles");
    userRoleId = roles.data.roles.find((role) => role.key === "user")!.id;
  });

  afterEach(async () => {
    for (const agent of agents.splice(0)) await agent.close().catch(() => undefined);
    await sleep(80);
  });

  afterAll(async () => {
    await server?.close();
  });

  async function startPairing(name: string, hostname: string, keys: { publicKeyPem: string }) {
    const started = await new TestClient(server.baseUrl).post<{
      pairingId: string;
      secret: string;
      approveUrl: string;
    }>("/api/v1/hosts/pair/start", {
      name,
      hostname,
      os: "Windows 11 Test",
      version: "0.1.0",
      publicKeyPem: keys.publicKeyPem,
      capabilities: CAPABILITIES,
    }, false);
    expect(started.status, JSON.stringify(started.data)).toBe(201);
    return started.data;
  }

  async function pairingStatus(id: string, secret: string) {
    return new TestClient(server.baseUrl).get<{
      status: string;
      hostId?: string;
      controlPublicKey?: string;
      name?: string;
    }>(`/api/v1/hosts/pair/status?id=${id}&secret=${encodeURIComponent(secret)}`);
  }

  it("lets a portal user enroll a personal host, exposes it only to the owner, and scans inventory on connect", async () => {
    const userId = await createUserViaAdmin(admin, {
      email: "ph.owner@test.local",
      displayName: "Personal Owner",
      roleId: userRoleId,
      password: PASSWORD,
      mustChangePassword: false,
    });
    const owner = new TestClient(server.baseUrl);
    expect((await owner.login("ph.owner@test.local", PASSWORD)).status).toBe(200);

    const keys = keyPair();
    const hostname = `personal-${randomUUID().slice(0, 8)}`;
    const started = await startPairing("OWNER-PC", hostname, keys);

    // The one-click approval link is the portal pairing page, not an admin-only route.
    expect(started.approveUrl).toContain(`/pair/${started.pairingId}`);
    expect(started.approveUrl).not.toContain("/admin/");

    const info = await owner.get<{
      pairing: { name: string; hostname: string; status: string };
      pending: boolean;
      canApprove: boolean;
      canEnrollOrganization: boolean;
    }>(`/api/v1/host-pairings/${started.pairingId}`);
    expect(info.status, JSON.stringify(info.data)).toBe(200);
    expect(info.data.pairing).toMatchObject({ name: "OWNER-PC", hostname, status: "pending" });
    expect(info.data.pending).toBe(true);
    expect(info.data.canApprove).toBe(true);
    expect(info.data.canEnrollOrganization).toBe(false);

    // Approval is a credential-minting operation: fresh step-up is required.
    const blocked = await owner.post<{ error?: { code?: string } }>(
      `/api/v1/host-pairings/${started.pairingId}/approve`,
      {},
    );
    expect(blocked.status).toBe(403);
    expect(blocked.data.error?.code).toBe("STEP_UP_REQUIRED");
    expect((await owner.stepUp(PASSWORD)).status).toBe(200);

    // A regular portal account may not mint an organization host.
    const notAdmin = await owner.post<{ error?: { code?: string } }>(
      `/api/v1/host-pairings/${started.pairingId}/approve`,
      { scope: "organization" },
    );
    expect(notAdmin.status).toBe(403);
    expect(notAdmin.data.error?.code).toBe("PERMISSION_DENIED");

    const approved = await owner.post<{ hostId: string; scope: string; ownerUserId: string }>(
      `/api/v1/host-pairings/${started.pairingId}/approve`,
      {},
    );
    expect(approved.status, JSON.stringify(approved.data)).toBe(201);
    expect(approved.data.scope).toBe("personal");
    expect(approved.data.ownerUserId).toBe(userId);
    const hostId = approved.data.hostId;

    const hostRow = await server.db.query<{ owner_user_id: string | null }>(
      "SELECT owner_user_id FROM hosts WHERE id=$1",
      [hostId],
    );
    expect(hostRow.rows[0]?.owner_user_id).toBe(userId);

    const approvalAudit = await server.db.query<{ detail: string }>(
      "SELECT detail::text AS detail FROM audit_events WHERE action='host.pairing_approved' AND object_id=$1 ORDER BY created_at ASC",
      [hostId],
    );
    expect(approvalAudit.rows.at(-1)?.detail).toMatch(/"scope":\s*"personal"/);

    // Agent polling receives its host identity, then connects and is discovered automatically.
    const status = await pairingStatus(started.pairingId, started.secret);
    expect(status.status).toBe(200);
    expect(status.data).toMatchObject({ status: "approved", hostId });
    const agent = await FakeAgent.connectApproved(
      server.baseUrl,
      { hostId, controlPublicKey: status.data.controlPublicKey! },
      keys,
    );
    agents.push(agent);

    const inventory = await waitFor("automatic inventory scan", async () => {
      const row = await server.db.query<{ inventory: { apps?: { name: string }[]; scannedAt?: string } | null }>(
        "SELECT inventory FROM hosts WHERE id=$1",
        [hostId],
      );
      const value = row.rows[0]?.inventory;
      return value?.apps?.length ? value : null;
    });
    expect(inventory.apps?.[0]?.name).toBe("Fake App");
    expect(inventory.scannedAt).toBeTruthy();
    const scanAudit = await server.db.query<{ detail: string }>(
      "SELECT detail::text AS detail FROM audit_events WHERE action='host.inventory_scanned' AND object_id=$1 AND actor_type='agent'",
      [hostId],
    );
    expect(scanAudit.rowCount).toBeGreaterThan(0);
    expect(scanAudit.rows[0]!.detail).toContain("host_connected");

    const computers = await owner.get<{
      computers: {
        id: string;
        online: boolean;
        inventoryCount: number;
        inventoryScannedAt: string | null;
        windowsAccountReady: boolean;
        rdpReadiness: { rdpReady: boolean } | null;
      }[];
    }>("/api/v1/portal/computers");
    expect(computers.status).toBe(200);
    expect(computers.data.computers).toHaveLength(1);
    expect(computers.data.computers[0]).toMatchObject({
      id: hostId,
      online: true,
      inventoryCount: 1,
      windowsAccountReady: false,
    });
    expect(computers.data.computers[0]!.inventoryScannedAt).toBeTruthy();

    const detail = await owner.get<{ computer: { id: string }; inventory: { apps: { name: string }[] } }>(
      `/api/v1/portal/computers/${hostId}`,
    );
    expect(detail.status, JSON.stringify(detail.data)).toBe(200);
    expect(detail.data.inventory.apps[0]!.name).toBe("Fake App");

    // Another portal user never sees the personal host; an admin still sees it with its owner.
    const otherId = await createUserViaAdmin(admin, {
      email: "ph.other@test.local",
      displayName: "Other User",
      roleId: userRoleId,
      password: PASSWORD,
      mustChangePassword: false,
    });
    expect(otherId).toBeTruthy();
    const other = new TestClient(server.baseUrl);
    expect((await other.login("ph.other@test.local", PASSWORD)).status).toBe(200);
    const otherComputers = await other.get<{ computers: unknown[] }>("/api/v1/portal/computers");
    expect(otherComputers.data.computers).toHaveLength(0);
    expect((await other.get(`/api/v1/portal/computers/${hostId}`)).status).toBe(404);
    expect((await other.get(`/api/v1/portal/computers/${hostId}/inventory/refresh`)).status).toBe(404);
    expect((await other.post(`/api/v1/portal/computers/${hostId}/inventory/refresh`, {})).status).toBe(404);

    const adminList = await admin.get<{
      hosts: { id: string; owner_user_id: string; owner_username: string; inventoryScannedAt: string }[];
      meta: { total: number };
    }>(`/api/v1/admin/hosts?q=${encodeURIComponent("ph.owner")}`);
    expect(adminList.status).toBe(200);
    expect(adminList.data.hosts.map((host) => host.id)).toContain(hostId);
    expect(adminList.data.hosts[0]).toMatchObject({ owner_user_id: userId, owner_username: "ph.owner" });
    expect(adminList.data.hosts[0]!.inventoryScannedAt).toBeTruthy();
    const noMatch = await admin.get<{ hosts: unknown[]; meta: { total: number } }>("/api/v1/admin/hosts?q=nonexistent-host-zzz");
    expect(noMatch.data.hosts).toHaveLength(0);
    expect(noMatch.data.meta.total).toBe(0);

    // Fresh step-up (or the next sign-in) provisions the owner's Windows account on their own host.
    await waitFor("rdp state for personal host", async () => {
      const row = await server.db.query<{ management_elevated: boolean; rdp_error: string | null }>(
        "SELECT management_elevated, rdp_error FROM host_rdp_state WHERE host_id=$1",
        [hostId],
      );
      return row.rows[0]?.management_elevated && row.rows[0].rdp_error === null ? row.rows[0] : null;
    });
    expect((await owner.stepUp(PASSWORD)).status).toBe(200);
    const account = await server.db.query<{ windows_username: string }>(
      "SELECT windows_username FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [userId, hostId],
    );
    expect(account.rows[0]?.windows_username).toBe("ph.owner");
    const otherAccount = await server.db.query(
      "SELECT 1 FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [otherId, hostId],
    );
    expect(otherAccount.rowCount).toBe(0);

    const readyComputers = await owner.get<{ computers: { windowsAccountReady: boolean }[] }>("/api/v1/portal/computers");
    expect(readyComputers.data.computers[0]!.windowsAccountReady).toBe(true);

    // Manual refresh still works for the owner and audits a user actor.
    const refresh = await owner.post<{ apps: { name: string }[] }>(`/api/v1/portal/computers/${hostId}/inventory/refresh`, {});
    expect(refresh.status, JSON.stringify(refresh.data)).toBe(200);
    expect(refresh.data.apps[0]!.name).toBe("Fake App");

    // The owner may remove their own host.
    const removed = await owner.delete<{ ok: boolean }>(`/api/v1/portal/computers/${hostId}`);
    expect(removed.status, JSON.stringify(removed.data)).toBe(200);
    expect((await server.db.query("SELECT 1 FROM hosts WHERE id=$1", [hostId])).rowCount).toBe(0);
  });

  it("rejects hostname hijacking, organization-host collisions and denied pairings", async () => {
    const ownerId = await createUserViaAdmin(admin, {
      email: "ph.hijack@test.local",
      displayName: "Host Owner",
      roleId: userRoleId,
      password: PASSWORD,
      mustChangePassword: false,
    });
    const owner = new TestClient(server.baseUrl);
    expect((await owner.login("ph.hijack@test.local", PASSWORD)).status).toBe(200);
    const intruder = new TestClient(server.baseUrl);
    await createUserViaAdmin(admin, {
      email: "ph.intruder@test.local",
      displayName: "Intruder",
      roleId: userRoleId,
      password: PASSWORD,
      mustChangePassword: false,
    });
    expect((await intruder.login("ph.intruder@test.local", PASSWORD)).status).toBe(200);

    const hostname = `owned-${randomUUID().slice(0, 8)}`;
    const first = await startPairing("OWNED-PC", hostname, keyPair());
    await owner.stepUp(PASSWORD);
    const approved = await owner.post<{ hostId: string }>(`/api/v1/host-pairings/${first.pairingId}/approve`, {});
    expect(approved.status, JSON.stringify(approved.data)).toBe(201);
    expect(ownerId).toBeTruthy();

    // Another user cannot take over the hostname with a personal pairing...
    const takeover = await startPairing("TAKEOVER-PC", hostname, keyPair());
    await intruder.stepUp(PASSWORD);
    const stolen = await intruder.post<{ error?: { code?: string } }>(`/api/v1/host-pairings/${takeover.pairingId}/approve`, {});
    expect(stolen.status).toBe(409);
    expect(stolen.data.error?.code).toBe("HOST_OWNED_BY_OTHER_USER");

    // ...and an administrator cannot silently convert it to an organization host.
    await admin.stepUp();
    const converted = await admin.post<{ error?: { code?: string } }>(
      `/api/v1/admin/host-pairings/${takeover.pairingId}/approve`,
      {},
    );
    expect(converted.status).toBe(409);
    expect(converted.data.error?.code).toBe("HOST_OWNED_BY_USER");

    // A pending request can be denied once; a denied request cannot be approved.
    const deniedStart = await startPairing("DENIED-PC", `denied-${randomUUID().slice(0, 8)}`, keyPair());
    const denied = await intruder.post(`/api/v1/host-pairings/${deniedStart.pairingId}/deny`, {});
    expect(denied.status).toBe(200);
    const deniedAgain = await owner.post<{ error?: { code?: string } }>(
      `/api/v1/host-pairings/${deniedStart.pairingId}/approve`,
      {},
    );
    expect(deniedAgain.status).toBe(409);
    expect(deniedAgain.data.error?.code).toBe("PAIRING_NOT_PENDING");
    const poll = await pairingStatus(deniedStart.pairingId, deniedStart.secret);
    expect(poll.status).toBe(403);
  });

  it("prefers the owner's ready personal host for launch and never launches on someone else's", async () => {
    // One organization host shared by everyone; admin-created users get accounts there.
    const orgAgent = await FakeAgent.enroll(admin, server.baseUrl, "ORG-SHARED");
    agents.push(orgAgent);
    const ownerId = await createUserViaAdmin(admin, {
      email: "ph.launch@test.local",
      displayName: "Launch Owner",
      roleId: userRoleId,
      password: PASSWORD,
      mustChangePassword: false,
    });
    const otherId = await createUserViaAdmin(admin, {
      email: "ph.launch.other@test.local",
      displayName: "Launch Other",
      roleId: userRoleId,
      password: PASSWORD,
      mustChangePassword: false,
    });
    const owner = new TestClient(server.baseUrl);
    expect((await owner.login("ph.launch@test.local", PASSWORD)).status).toBe(200);
    const other = new TestClient(server.baseUrl);
    expect((await other.login("ph.launch.other@test.local", PASSWORD)).status).toBe(200);

    const appId = await createApplication(admin, {
      name: "Personal Launch App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      instanceLimit: 2,
    });
    await assign(admin, appId, "user", ownerId);
    await assign(admin, appId, "user", otherId);

    // Owner enrolls their own computer; its agent connects and reports RDP readiness.
    const keys = keyPair();
    const started = await startPairing("OWNER-LAUNCH-PC", `launch-${randomUUID().slice(0, 8)}`, keys);
    await owner.stepUp(PASSWORD);
    const approved = await owner.post<{ hostId: string }>(`/api/v1/host-pairings/${started.pairingId}/approve`, {});
    expect(approved.status, JSON.stringify(approved.data)).toBe(201);
    const personalHostId = approved.data.hostId;
    const status = await pairingStatus(started.pairingId, started.secret);
    const personalAgent = await FakeAgent.connectApproved(
      server.baseUrl,
      { hostId: personalHostId, controlPublicKey: status.data.controlPublicKey! },
      keys,
    );
    agents.push(personalAgent);

    await waitFor("both hosts report RDP readiness", async () => {
      const rows = await server.db.query<{ host_id: string; rdp_error: string | null; management_elevated: boolean }>(
        "SELECT host_id, rdp_error, management_elevated FROM host_rdp_state WHERE host_id = ANY($1::uuid[])",
        [[orgAgent.hostId, personalHostId]],
      );
      return rows.rows.length === 2 && rows.rows.every((row) => row.rdp_error === null && row.management_elevated) ? rows : null;
    });
    // Refresh both hosts so the RemoteApp allow-list includes the newly published app.
    for (const hostId of [orgAgent.hostId, personalHostId]) {
      const refreshed = await admin.post(`/api/v1/admin/hosts/${hostId}/rdp-readiness/refresh`, {});
      expect(refreshed.status, JSON.stringify(refreshed.data)).toBe(200);
    }
    // Fresh step-up provisions the owner's Windows account on the personal host too.
    expect((await owner.stepUp(PASSWORD)).status).toBe(200);
    const accounts = await server.db.query<{ host_id: string }>(
      "SELECT host_id FROM user_windows_accounts WHERE user_id=$1",
      [ownerId],
    );
    expect(accounts.rows.map((row) => row.host_id).sort()).toEqual([orgAgent.hostId, personalHostId].sort());

    // The owner's launch is placed on their own ready personal host.
    const ownLaunch = await owner.post<{ launchId: string }>(`/api/v1/portal/applications/${appId}/launch`, {});
    expect(ownLaunch.status, JSON.stringify(ownLaunch.data)).toBe(201);
    const ownLaunchRow = await server.db.query<{ host_id: string }>(
      "SELECT host_id FROM rdp_launches WHERE id=$1",
      [ownLaunch.data.launchId],
    );
    expect(ownLaunchRow.rows[0]?.host_id).toBe(personalHostId);

    // Another user never lands on the owner's personal host; they use the shared org host.
    const otherLaunch = await other.post<{ launchId: string }>(`/api/v1/portal/applications/${appId}/launch`, {});
    expect(otherLaunch.status, JSON.stringify(otherLaunch.data)).toBe(201);
    const otherLaunchRow = await server.db.query<{ host_id: string }>(
      "SELECT host_id FROM rdp_launches WHERE id=$1",
      [otherLaunch.data.launchId],
    );
    expect(otherLaunchRow.rows[0]?.host_id).toBe(orgAgent.hostId);
    const foreignAccount = await server.db.query(
      "SELECT 1 FROM user_windows_accounts WHERE user_id=$1 AND host_id=$2",
      [otherId, personalHostId],
    );
    expect(foreignAccount.rowCount).toBe(0);

    // An app pinned to someone else's personal host is refused for another user.
    const pinnedApp = await createApplication(admin, {
      name: "Pinned Personal App",
      executablePath: "C:\\Windows\\System32\\charmap.exe",
      hostId: personalHostId,
      instanceLimit: 2,
    });
    await assign(admin, pinnedApp, "user", otherId);
    await admin.post(`/api/v1/admin/hosts/${personalHostId}/rdp-readiness/refresh`, {});
    const blocked = await other.post<{ error?: { code?: string } }>(`/api/v1/portal/applications/${pinnedApp}/launch`, {});
    expect(blocked.status).toBe(503);
    expect(blocked.data.error?.code).toBe("NO_HOST_AVAILABLE");
  });
});
