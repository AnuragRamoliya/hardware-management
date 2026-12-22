# Phase M tracker

| Task | Scope | Status | Notes |
| --- | --- | --- | --- |
| M-02 / M-02A | Migration discovery and database preparation | Historical | Investigation retained in Git history and project documentation. |
| M-03 | Asset-return status contract | Complete, pending owner review | Named statuses and validation remain on `fix/asset-return-status-contract`. |
| M-03A | Fixture corrections | Complete, pending owner review | Dynamic fixture IDs, stable request date, and offboarding reference seed support preserved. |
| M-03B | Additional disposable database infrastructure | Cancelled for current scope | Owner selected the existing local `hardware_store_v2` migration workflow. |
| M-03C | Eight unrelated backend regressions | Deferred | Not changed or claimed fixed by M-03R. |
| M-03R | Remove temporary Phase-M infrastructure | Complete | Temporary schemas/worktrees removed; CI comparison setup reverted. |
| Next | Employee and asset migration planning/execution | Not started | Requires a separate task. Do not import data as part of M-03R. |

`Resources.xlsx` remains an untracked migration source and must not be committed.
