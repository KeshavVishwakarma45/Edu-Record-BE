# ADR-018: Super Admin Read-Only Access on Clearance Operations

- **Status:** Accepted (Interim, pending product confirmation)
- **Date:** 2 Dec 2026
- **Related Findings:** `CLR-7`, `SEC-27`

## Context

`ADR-016` specifies that access control is governed by permissions (`PERMISSIONS.X`), not role names or `isSuperAdmin` checks in services. However, `src/modules/clearance/clearance.service.js` includes `ensureSuperAdminReadOnly(req)` on clearance mutations (`createApplication`, `updateClearanceItem`, `updateClearanceDues`), and `tests/clearanceApplication.test.js` explicitly tests that the Super Admin has view-only access to clearance operations.

## Decision

Keep `ensureSuperAdminReadOnly(req)` in `clearance.service.js` until the Society/product owner confirms whether the Super Admin should be permitted to perform operational clearance actions when a single institute is selected (`X-Institute-Id: <id>`).

## Consequences

- Existing `tests/clearanceApplication.test.js` expectations remain intact.
- If the product owner decides Super Admin should act on clearance when a single institute is selected, remove `ensureSuperAdminReadOnly(req)` and update `tests/clearanceApplication.test.js`.
