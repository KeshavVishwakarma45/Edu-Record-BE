# Reports Module (`reports`)

## A. Module Overview

The **Reports (`reports`)** module provides read-only operational reporting for missing/not-received university documents across inward batches, with filtering by course, document type, IST date range, search, sorting, and pagination.

- **Primary Users:** Principal, Admin, Exam Clerk, Accounts (`REPORT_VIEW`).
- **Main Responsibilities:**
  - Listing not-received (`MISSING`) `InwardDocument` records enriched with student, course, and inward batch metadata.
  - Enforcing strict IST `YYYY-MM-DD` date-only filtering and soft-delete student exclusion.

---

## B. Main Features

1. **Not-Received Documents Report (`GET /reports/not-received`)**:
   - Filters `InwardDocument` by `courseId`, `documentType` (`INWARD_DOCUMENT_TYPES`), `fromDate` / `toDate` (`dateOnly()`), and `search`.
   - Sorts by `receivedDate`, `followUpDate`, `createdAt`, `documentType`, `studentName`, or `scholarNo`.
   - Paginates via standard `page` / `limit` `meta`.

---

## C. Folder and File Structure

| File                                       | Responsibility                                          |
| ------------------------------------------ | ------------------------------------------------------- |
| `src/modules/reports/report.routes.js`     | Express router mounted at `/api/v1/reports`             |
| `src/modules/reports/report.controller.js` | HTTP handler                                            |
| `src/modules/reports/report.service.js`    | Aggregation pipeline & IST date filtering               |
| `src/modules/reports/report.validation.js` | Joi schemas (`notReceivedListQuery` using `dateOnly()`) |

---

## D. Architecture and Execution Flow

```text
GET /api/v1/reports/not-received
  -> auth
  -> tenantScope
  -> requirePermission(PERMISSIONS.REPORT_VIEW)
  -> validate({ query: notReceivedListQuery })
  -> report.controller.getNotReceivedDocuments -> report.service -> InwardDocument aggregation -> Response
```

---

## E. Database Models and Relationships

Read-only module querying **`InwardDocument`**, **`InwardBatch`**, **`Student`**, and **`Course`**.

---

## F. API Documentation

Base path: `/api/v1/reports`

| Method | Endpoint | Permission | Query | Success | Errors | Description |
|---|---|---|---|---|---|---|---|
| `GET` | `/not-received` | `REPORT_VIEW` | `page`, `limit`, `search`, `sort`, `courseId`, `documentType`, `fromDate` (`YYYY-MM-DD`), `toDate` (`YYYY-MM-DD`) | `200` `{ rows, meta }` | `400`, `403` | Paginated not-received documents report |

---

## G. Permissions and Role-Based Access Control

- Guarded by `PERMISSIONS.REPORT_VIEW`.
- Strictly read-only (follow-up updates live in `PATCH /api/v1/inward-batches/:id/missing/:missingId`).

---

## H. Multi-Tenant Security

- Uses `tenantScope` and `scoped(req)` in aggregation `$match` stages.

---

## I. Validation and Error Handling

- `fromDate` and `toDate` use `dateOnly()` (`YYYY-MM-DD` strict format, rejecting full ISO timestamps/timezones).
- Rejects `fromDate > toDate` with `400 Bad Request`.

---

## J. File Uploads / Storage

Not applicable.

---

## K. Important Business Logic

- **IST Date Range Filtering (RPT-5)**: Date-only bounds are converted to `Asia/Kolkata` (`+05:30`) start-of-day and end-of-day boundaries before querying MongoDB UTC `Date` fields.

---

## L. Inter-Module Dependencies

- **Inward (`inward`)**, **Students (`students`)**, **Courses (`courses`)**.

---

## M. Transactions & Data Integrity

- Strictly read-only.

---

## N. Tests & Verification

- Covered by `tests/reports.test.js`.

---

## O. Known Limitations / Notes

- Follow-up edits were intentionally removed from `reports` and consolidated into `inward` (`PATCH /inward-batches/:id/missing/:missingId`).
