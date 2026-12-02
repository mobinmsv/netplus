# Feature Specification: Gateway

**Feature Branch:** `016-gateway`  
**Status:** PARTIAL/BLOCKED  
**Created:** 2026-12-02

## Summary

Controlled public entry point and reverse-proxy deployment for TLS/WSS, routing and failover.

## Functional requirements

- Document HTTPS/WSS reverse proxy
- No default public RDP exposure
- WS gateway routes session/agent traffic
- Future redundant gateway and certificate rotation

## Security and constraints

- No production gateway/redundancy implementation; TLS is external (B-10).
- Single control-plane instance.

## Acceptance evidence

- docs/NETWORK_PORTS.md

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
