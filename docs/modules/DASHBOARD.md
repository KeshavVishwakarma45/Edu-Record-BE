# Dashboard Module (`dashboard`)

## A. Module Overview

The **Dashboard (`dashboard`)** module provides role-aware operational KPIs, prioritized action queues ("Needs your attention"), recent inward batches, and recently issued Transfer Certificates for the active institute (or across all institutes for Super Admin).

- **Primary Users:** All operational staff holding at least one `DASHBOARD_READ_PERMISSIONS` permission (`INWARD_READ`, `REPORT_VIEW`, `HANDOVER_ISSUE`, `HANDOVER_VIEW`, `CLEARANCE_VIEW`, `CLEARANCE_ACT`, `TC_APPLY`, `TC_READ`, `TC_APPROVE`, `TC_ISSUE`).
- **Main Responsibilities:**
  - Aggregating institute summary counts (`students`, `inCustody` documents, `missing` documents, `pendingClearance`, `pendingTcs`, `issuedTcs`) while respecting soft-delete rules (`deletedAt: null`).
  - Returning actionable attention items filtered by the user's permissions and `departmentIds`.
  - Listing recent inward batches and recently issued TCs with pagination.

---

## B. Main Features

1. **Summary KPIs (`GET /dashboard/summary`)**: Returns role-relevant counts using centralized status constants (`ACTIVE_TC_STATUSES`, `TC_STATUSES`, `DOCUMENT_STATUSES`) and excluding soft-deleted students.
2. **Needs Your Attention (`GET /dashboard/attention`)**: Returns prioritized action items (up to `limit`, max 20) scoped to the caller's permissions and department assignments.
3. **Recent Inward Batches (`GET /dashboard/recent-inward`)**: Paginated list of recent `InwardBatch` records (`INWARD_READ` or `REPORT_VIEW`).
4. **Recently Issued TCs (`GET /dashboard/recent-tcs`)**: Paginated list of recently issued `TC` records (`TC_READ`, `TC_APPROVE`, `TC_ISSUE`, or `REPORT_VIEW`).

---

## C. Folder and File Structure

| File                                            | Responsibility                                                                               |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/modules/dashboard/dashboard.routes.js`     | Express router mounted at `/api/v1/dashboard`                                                |
| `src/modules/dashboard/dashboard.controller.js` | HTTP handlers                                                                                |
| `src/modules/dashboard/dashboard.service.js`    | Aggregation pipelines & scoped queries                                                       |
| `src/modules/dashboard/dashboard.validation.js` | Joi query schemas (`dashboardSummaryQuery`, `dashboardAttentionQuery`, `dashboardListQuery`) |

---

## D. Architecture and Execution Flow

```text
GET /api/v1/dashboard/*
  -> auth
  -> tenantScope
  -> requireAnyPermission(...)
  -> validate({ query })
  -> dashboard.controller -> dashboard.service -> Student / InwardBatch / InwardDocument / ClearanceItem / TC -> Response
```

---

## E. Database Models and Relationships

Read-only module querying `Student`, `InwardBatch`, `InwardDocument`, `ClearanceApplication`, `ClearanceItem`, and `TC`.

---

## F. API Documentation

Base path: `/api/v1/dashboard`

| Method | Endpoint | Permission | Query | Success | Errors | Description |
|---|---|---|---|---|---|---|---|
| `GET` | `/summary` | `DASHBOARD_READ_PERMISSIONS` | `instituteId?` | `200` summary counts object | `400`, `403` | Role-aware dashboard KPIs |
| `GET` | `/attention` | `DASHBOARD_READ_PERMISSIONS` | `limit?` (1–20), `instituteId?` | `200` `{ items }` | `400`, `403` | Actionable attention list |
| `GET` | `/recent-inward` | `INWARD_READ` or `REPORT_VIEW` | `page`, `limit` (1–100), `instituteId?` | `200` `{ rows, meta }` | `400`, `403` | Recent inward batches |
| `GET` | `/recent-tcs` | `TC_READ` \| `TC_APPROVE` \| `TC_ISSUE` \| `REPORT_VIEW` | `page`, `limit` (1–100), `instituteId?` | `200` `{ rows, meta }` | `400`, `403` | Recently issued TCs |

---

## G. Permissions and Role-Based Access Control

- `requireAnyPermission` gates each endpoint cleanly; `dashboard.service.js` further filters `attention` and `summary` fields by the caller's effective permissions and `departmentIds`.

---

## H. Multi-Tenant Security

- Uses `tenantScope` and `scoped(req)`. Super Admin may pass optional `instituteId` query parameter in `allInstitutes` mode (validated against `req.tenantId`).

---

## I. Validation and Error Handling

- `limit` is capped (`max(20)` on `/attention`, `max(100)` on list endpoints).
- `instituteId` is validated via `objectId()`.

---

## J. File Uploads / Storage

Not applicable.

---

## K. Important Business Logic

- **Soft-Delete Consistency (DSH-6)**: Counts and lists exclude soft-deleted students (`deletedAt: null`) so deleted students never inflate active summary totals.
- **In-Custody Sync (HND-1)**: Reads `InwardDocument` directly, reflecting inward receipts and handover issuances immediately.

---

## L. Inter-Module Dependencies

- **Students (`students`)**, **Inward (`inward`)**, **Clearance (`clearance`)**, **TC (`tc`)**.

---

## M. Transactions & Data Integrity

- Strictly read-only.

---

## N. Tests & Verification

- Covered by `tests/dashboard.test.js` and `tests/handover.test.js`.

---

## O. Known Limitations / Notes

- Super Admin `instituteId` query filtering is ignored/constrained to the caller's own institute for non-Super-Admin users.
