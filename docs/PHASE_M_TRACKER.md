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
| M-04/M-05/M-07/M-09/M-12 | Local workbook migration execution | Partial | `hardware_store_v2` now contains 28 imported employees, 158 individual assets, 102 quantity resource rows, and migration provenance. Current/historical assignments are unresolved because employee or asset identity verification is incomplete. |
| M-12A | Employee code correction and assignment reconciliation | Partial | 19 verified DTL company codes were corrected in place. 16 current assignments and 2 historical assignments were imported; 1 explicit quantity allocation was imported. 9 employee codes and unresolved assignment/quantity records remain blocked. |
| M-16 | Standard Excel migration framework | Implemented, owner review required | One versioned workbook schema, reusable CLI, template/example/current/dry-run workbooks, and migration documentation are complete. No company-data execution was performed. |
| M-17 | Employee login and consolidated source preparation | Implemented, owner review required | Consolidated three available owner workbooks; no company records or user accounts changed. |
| M-18 | Migration correction and execution readiness | Readiness review complete | `Resources.xlsx` matches the reported Resources(1) checksum. Ready workbook: zero validation blockers. Consolidated/pending/dry-run workbooks remain owner-review items. No actual migration execute ran. |
| M-18.1 | Resolve migration blockers | Ready for owner review | Original 307 database-resolution blockers resolved to zero in the ready plan through dependency resolution and parser correction. Genuine pending records remain. Resigned login and employee own-record guards corrected. No actual data execution. |
| M-17 | Actual company data consolidation and login provisioning | Prepared, owner review required | Consolidated three owner workbooks, added Employee Logins schema 1.1, generated pending/dry-run reports, and did not execute company-data migration or create employee accounts. |

`Resources.xlsx` remains an untracked migration source and must not be committed.
