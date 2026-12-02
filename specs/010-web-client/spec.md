# Feature Specification: Web Client and Portal

**Feature Branch:** `010-web-client`  
**Status:** IMPLEMENTED / PARTIALLY VERIFIED  
**Created:** 2026-12-02

## Summary

Persian-first responsive browser portal and real remote canvas, PWA shell, session reconnection and quality controls.

## Functional requirements

- Login/MFA, app catalog, categories, search, favorites
- Active sessions, reconnect and terminate
- Canvas renderer for the authenticated frame protocol
- Mouse/wheel/keyboard and mobile text input
- Clipboard policy enforcement and read/write requests
- Fullscreen, quality presets, FPS/latency/bandwidth metrics
- Persian RTL and English LTR, light/dark themes
- PWA manifest/service worker and offline shell

## Security and constraints

- Playwright E2E and mobile/touch/accessibility audits are pending.
- Remote audio/microphone and WebRTC are not present.

## Acceptance evidence

- pnpm --filter @netplus/web build
- real browser session evidence

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
