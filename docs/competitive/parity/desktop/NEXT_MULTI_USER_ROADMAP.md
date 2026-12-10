# Next multi-user roadmap

Date: 2026-12-10.

1. **Per-session worker (highest blocker):** SYSTEM supervisor uses
   `WTSQueryUserToken` + `CreateProcessAsUser` into each active session; worker
   reports session id/SID/desktop; one worker per session; capture/input per
   worker. Required before any RDS second session is served.
2. **Licensed RDS lab:** Server 2022 + RDS Session Host + RD Licensing + CALs;
   two active users; CAL capacity reading or explicit UNKNOWN; no bypass.
3. **Cross-session denial tests:** pipe ACL live attempt, input/capture/process/
   file/clipboard denial between two real sessions.
4. **Broker UI:** wire launch from the dashboard, per-user allowed apps, live
   worker health, stale-data handling.
5. **Resource quotas:** per-user CPU/RAM/GPU/network and process caps, encoder
   isolation, load/soak.
6. **VM-per-user integration** if RDS is not the target: VM lifecycle,
   provisioning, image/update, per-VM agent.
7. **Kerberos/NTLM SSO** with a real SPNEGO front end (currently NOT_IMPLEMENTED).
8. **Domain/AD discovery** on a real domain (currently IMPLEMENTED_UNVERIFIED).
