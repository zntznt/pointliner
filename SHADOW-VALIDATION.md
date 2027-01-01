# Disposable dependency ratchet controls · DO NOT MERGE

Base f15f1dbf5b8121c1dec960a52395eed83a7dff19 · #1833, #2075.
Each push replaces the previous experiment relative to that same base.
Observe the trusted compare job, not the status of ordinary PR suites.
The publisher must be skipped throughout. No repository setting changes.

V01 documentation only: pass. V02 local-only edit: pass.
V03 increase an existing reference count: reject. V04 new direction: reject.
V05 new writer with flat reference counts: reject. V06 substitute an edge:
reject. V07 reduction: pass. V08 exact ledger entry without approval:
reject. V09 change a protected tool without review: reject.
V10 original application restored: pass. Close without merging.
