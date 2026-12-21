export * from "./permissions.js";
export * from "./access.js";
export * from "./schemas.js";
export * from "./auth-directory.js";
export * from "./files.js";
export * from "./shared-folders.js";
export * from "./network-settings.js";
export * from "./host-folders.js";
export * from "./protocol.js";
export * from "./isolation.js";
export * from "./discovery.js";
export * from "./windows-auth.js";
export { HOST_RDP_CERT_PATTERN } from "./host-management.js";
export {
  HostWallpaperRequestSchema,
  RemoteAppSyncEntrySchema,
  type HostRdpInfo,
  type HostWallpaperResult,
  type RemoteAppSyncEntry,
  type RemoteAppSyncResult,
} from "./host-management.js";
export * from "./windows-accounts.js";
export * from "./rdp.js";

export const PRODUCT = {
  name: "NetPlus",
  nameFa: "نت پلاس",
  productName: "RemoteAccess Enterprise",
  version: "0.1.0",
  apiPrefix: "/api/v1",
} as const;
