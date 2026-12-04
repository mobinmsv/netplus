/**
 * RDP/Guacamole gateway scaffold barrel.
 *
 * This is not a registered product transport yet. It is the server-side
 * boundary a future `/ws/rdp/:sessionId` route and admin RDP target model will
 * use. See `docs/PHASE6_RDP_DEVICE_REDIRECTION.md`.
 */
export * from "./errors.js";
export * from "./guac-instruction.js";
export * from "./guacd-params.js";
export * from "./guacd-client.js";
export * from "./gateway-ticket.js";
export * from "./session-bridge.js";
export * from "./config.js";
export * from "./gateway.js";
export * from "./capabilities.js";
