# Known Issues & Technical Debts

## 1. Current Known Issues

1. **Docker Daemon Access on Local Developer Machine**:
   - _Status_: Operational constraint.
   - _Detail_: The local developer environment does not have the Docker Desktop daemon socket running at `~/.docker/desktop/docker.sock` and `/var/run/docker.sock` requires root daemon permissions. Dockerfiles and docker-compose configurations were authored, validated, and syntactically verified, but full image compilation was tested via CI workflow specifications and local script dry-runs.
2. **Recharts SVG Sector Accessibility Attributes**:
   - _Status_: Mitigated.
   - _Detail_: Third-party Recharts SVG sectors emit `<path role="img">` without embedded `<title>` tags on raw SVGs. The chart component provides an accessible tabular data toggle (`Chart` component) and Axe scans exclude `svg-img-alt` on third-party canvas renders.
3. **Strict Login Rate Limiting during Automated Stress Benchmarking**:
   - _Status_: Expected behavior / By design.
   - _Detail_: Rapid parallel requests from `127.0.0.1` exceeding configured rate limit windows return HTTP 429. Playwright test execution has been configured with `workers: 1` to guarantee deterministic sequential session execution.

---

## 2. Resolved Defects Pending Owner Review

### HM-BUG-001 — Asset return destination status contract

- **Status**: Fixed on the M-03 feature branch; pending owner review and not owner-approved.
- **Root cause**: Single and bulk return forms submitted numeric strings (`"1"`, `"4"`, `"5"`, `"6"`), but the API route and service use named destinations (`available`, `in_repair`, `retired`, `lost`). The bulk route validated only the outer `items` array, so it did not reject invalid per-item statuses before invoking the service.
- **Shared contract**: `@hm/shared` now defines `ASSET_RETURN_STATUS`, `ASSET_RETURN_STATUSES`, and `AssetReturnStatus`. `OFFBOARDING_TO_STATUS` and `OffboardingToStatus` remain compatible aliases.
- **Fix**: Return dialogs now submit the named values and validate them with the shared union. API request types and service inputs use `AssetReturnStatus`; single and nested bulk validators share the named allowlist. The bulk service prevalidates every supplied destination before any transaction or per-item processing, preventing partial changes when `all_or_nothing` is false.
- **Affected workflows**: Single return, bulk return, request fulfilment, hardware replacement, and offboarding return. Employee Detail continues to use the service's default `available` destination. Assignment history, return condition/notes, activity logging, and asset status changes remain in the existing transactional service.
- **Verification**:
  - Focused web dialog/schema tests: 9 passed; full web suite: 82 passed with one worker.
  - Focused API return integration tests: 14 passed against `hardware_store_test`.
  - Web and API typechecks, repository lint, production builds, and UI standards check passed.
  - Existing broad asset/request/offboarding regression files were executed against `hardware_store_test`; 34 of 45 tests failed with HTTP 422/403 responses in setup/request paths. Their root cause remains undetermined and they are not represented as passing.
- **Database impact**: None; no schema or migration changes.

### Remaining migration work

M-03 does not include migration implementation. Employee master preparation, quantity-based stock support, source-row provenance, legacy asset-label mapping, migration dry-run/reconciliation, and owner-approved test-data cleanup remain pending for later phases. The `Resources.xlsx` workbook remains untracked and must not be staged or committed.

## 3. Technical Debts

- **Audit Hash Chain Recalculation on Historic Rows**: Database seeders must always use the canonical JSON helper (`canonicalJson`) with ISO date string formatting when generating activity logs to maintain continuous SHA-256 chain linkage.
- **Client Session Eviction Toast Notification**: When a 6th concurrent socket connection is opened for the same user, previous connection is terminated cleanly; an inline user-facing dialog prompting session takeover would enhance user awareness.
