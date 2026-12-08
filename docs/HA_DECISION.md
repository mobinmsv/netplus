# Two-node farm / HA decision and split-brain analysis (2026-12-09)

**Status: NOT IMPLEMENTED / BLOCKED.** A naive second API instance is unsafe with
the current process-local state. No two-node HA or failover claim is made.

## Current state

- `AgentHub`, session socket registry, observer registry and shadow registry are
  process-local maps.
- The host agent opens one control WebSocket to one API instance; sessions and
  host ownership are not routed across instances.
- A second instance would not see the first instance's sockets/sessions and could
  accept a duplicate launch or terminate a session it does not own.

## Required before two nodes

1. **Ownership lease/fencing:** Postgres advisory lease or row lock per host and
   session; one writer; stale lease expiry; fencing token on every mutation.
2. **Routing:** host→instance directory and a session→instance mapping; the
   gateway must forward control messages to the owning instance.
3. **Shared state:** session/observer/shadow/recording registries or a sticky
   owner contract; no process-local assumptions.
4. **Health/draining:** readiness/liveness, stop accepting new launches, drain
   existing sessions, no split ownership.
5. **Failure matrix:** node crash, network partition, DB interruption, partial
   failure, concurrent failover; duplicate-launch and session-loss assertions.

## Split-brain risks

- Two instances both believe they own a host after a partition; both launch the
  same app and deliver conflicting input.
- A stale lease is reused after a pause; fencing must reject the old writer.
- Session clients reconnect to a different instance that cannot reach the owning
  agent; failover must be explicit, not optimistic.
- Process-local observer/shadow registries would expose a session to the wrong
  node or lose the owner notice.

## Decision

Do not implement a two-node façade on top of process-local state. Gate B is not
met, and a demo of two processes would not be HA. The next executable is the
shared lease/routing design and failure-injection harness after the per-user
worker and clean-VM gates. Until then SES-010/OPS-006/REF-009 remain
IN_PROGRESS/BLOCKED, with no split-brain guarantee.
