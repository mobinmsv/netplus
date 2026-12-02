# Feature Specification: Performance Optimization

**Feature Branch:** `022-performance-optimization`  
**Status:** PARTIAL  
**Created:** 2026-12-02

## Summary

Measured WebSocket transport and an honest comparison plan.

## Functional requirements

- Local FPS/latency/bandwidth observation
- Adaptive quality and backpressure
- Benchmark methodology for LAN/latency/loss/bandwidth
- RDP/TSplus comparison only in an equivalent lab

## Security and constraints

- RDP/TSplus baseline blocked (B-01/B-02).
- No target-percentage claim yet.

## Acceptance evidence

- docs/PERFORMANCE_REPORT.md

## Acceptance rule

This feature may only be marked `COMPLETE` when the real acceptance evidence above exists, the tests pass, security implications are documented, and the traceability matrix is updated. Blocked items remain visible.
