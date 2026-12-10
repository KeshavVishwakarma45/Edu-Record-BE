# Inward Module (`inward`)

## A. Module Overview

The **Inward (`inward`)** module tracks university document batches received by the institute (marksheets, degrees, migration certificates, provisional certificates, etc.), records individual student document receipts (`IN_CUSTODY`) with physical storage locations, and tracks missing/not-received documents with follow-up dates.

- **Primary Users:** Exam Clerk, Admin, Principal (`INWARD_READ`, `INWARD_MANAGE`).
- **Main Responsibilities:**
  - Creating and listing inward batches per University + Course + Exam Term + Exam Session + Document Type.
  - Listing expected students for a batch alongside their document custody status.
  - Creating/updating document receipts (`InwardDocument` with `status: 'IN_CUSTODY'`) inside transactions.
  - Marking missing documents (`MISSING`) with reason and follow-up date, and receiving previously missing documents in a later batch.
  - Exposing pending/missing documents via `/api/v1/inward-batches/pending`.

---

## B. Main Features

1. **Inward Batch Management (`POST /inward-batches`, `GET /inward-batches`, `GET /inward-batches/:id`, `GET /inward-batches/:id/counts`)**: Records batch metadata, covering letter `File` reference, and expected/received/missing counts.
2. **Expected Students (`GET /inward-batches/:id/students`)**: Lists eligible students for the batch's course and their current `InwardDocument` state.
3. **Document Receipts (`POST /inward-batches/:id/receipts`, `PATCH /inward-batches/:id/receipts/:receiptId`)**: Transitions expected documents to `IN_CUSTODY` with `documentSerialNo` and `storageLocation` (`almirah`, `fileNo`).
4. **Missing Documents (`POST /inward-batches/:id/missing`, `GET /inward-batches/:id/missing`, `PATCH /inward-batches/:id/missing/:missingId`, `POST /inward-batches/:newBatchId/missing/:missingId/receive`)**: Tracks missing reasons (`MISSING_REASONS`), follow-up dates, and late receipt into a new batch.
5. **Global Pending Documents (`GET /inward-batches/pending`)**: Paginated list of pending/missing documents across batches.

---

## C. Folder and File Structure

| File                                         | Responsibility                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------- |
| `src/modules/inward/inwardBatch.model.js`    | `InwardBatch` schema                                                                |
| `src/modules/inward/inwardDocument.model.js` | Shared `InwardDocument` schema (`EXPECTED` -> `IN_CUSTODY` / `MISSING` -> `ISSUED`) |
| `src/modules/inward/inward.routes.js`        | `router` (`/inward-batches`) and `pendingRouter` (`/inward-batches/pending`)        |
| `src/modules/inward/inward.controller.js`    | HTTP handlers                                                                       |
| `src/modules/inward/inward.service.js`       | Batch, receipt, missing, and pending business logic                                 |
| `src/modules/inward/inward.validation.js`    | Joi schemas                                                                         |
| `src/constants/inward.js`                    | `INWARD_DOCUMENT_TYPES`, `MISSING_REASONS`                                          |

---

## D. Architecture and Execution Flow

```text
Request (/api/v1/inward-batches/*)
  -> auth
  -> tenantScope
  -> requirePermission(INWARD_READ | INWARD_MANAGE)
  -> validate(...)
  -> inward.controller -> inward.service -> InwardBatch / InwardDocument / Student / Course -> Response
```

Note: In `src/app.js`, `/inward-batches/pending` (`pendingRouter`) is mounted **before** `/inward-batches` (`router`) so `"pending"` is not matched as `:id`.

---

## E. Database Models and Relationships

- **`InwardBatch`** (`inwardBatches` collection): `tenantId`, `instituteId`, `universityId`, `courseId`, `examTerm`, `examSession` (`{ month, year }`), `documentType`, `receivedDate`, `referenceNumber`, `coveringLetterFileId`.
- **`InwardDocument`** (`inwardDocuments` collection): Single source of truth for document custody lifecycle (`IN_CUSTODY`, `MISSING`, `ISSUED`), linked to `inwardBatchId`, `studentId`, `courseId`, `documentSerialNo`, `storageLocation`, `receivedAt`, `missingReason`, `followUpDate`, and `handoverId`.

---

## F. API Documentation

Base path: `/api/v1/inward-batches`

| Method | Endpoint | Permission | Params / Query / Body | Success | Errors | Description |
|---|---|---|---|---|---|---|---|
| `GET` | `/pending` | `INWARD_READ` | Query: `inwardPendingQuery` | `200` `{ rows, meta }` | `400`, `403` | List pending/missing documents |
| `GET` | `/` | `INWARD_READ` | Query: `listInwardBatchesQuery` | `200` `{ rows, meta }` | `400`, `403` | List inward batches |
| `POST` | `/` | `INWARD_MANAGE` | Body: `createInwardBatchSchema` | `201` `{ batch }` | `400`, `403` | Create inward batch |
| `GET` | `/:id` | `INWARD_READ` | Params: `id` | `200` `{ batch }` | `400`, `403`, `404` | Get batch details |
| `GET` | `/:id/counts` | `INWARD_READ` | Params: `id` | `200` `{ counts }` | `403`, `404` | Get batch receipt/missing counts |
| `GET` | `/:id/students` | `INWARD_READ` | Params: `id` | `200` `{ students }` | `403`, `404` | Expected students for batch |
| `POST` | `/:id/receipts` | `INWARD_MANAGE` | Params: `id`; Body: `createReceiptSchema` | `201` `{ document }` | `400`, `403`, `404`, `409` | Record document receipt (`IN_CUSTODY`) |
| `PATCH` | `/:id/receipts/:receiptId` | `INWARD_MANAGE` | Params: `id`, `receiptId` | `200` `{ document }` | `400`, `403`, `404` | Update receipt serial/location |
| `GET` | `/:id/missing` | `INWARD_READ` | Params: `id` | `200` `{ rows }` | `403`, `404` | List missing documents in batch |
| `POST` | `/:id/missing` | `INWARD_MANAGE` | Params: `id`; Body: `markMissingDocumentSchema` | `201` `{ document }` | `400`, `403`, `404` | Mark student document missing |
| `PATCH` | `/:id/missing/:missingId` | `INWARD_MANAGE` | Params: `id`, `missingId` | `200` `{ document }` | `400`, `403`, `404` | Update missing reason/follow-up |
| `POST` | `/:newBatchId/missing/:missingId/receive` | `INWARD_MANAGE` | Params: `newBatchId`, `missingId` | `200` `{ document }` | `400`, `403`, `404` | Receive missing doc in new batch |

---

## G. Permissions and Role-Based Access Control

- `INWARD_READ` for all GET endpoints.
- `INWARD_MANAGE` for batch creation, receipts, missing marking, and late receiving.

---

## H. Multi-Tenant Security

- Uses `tenantScope`, `scoped(req)`, and `findScopedOr404` on batches, courses, students, and documents.

---

## I. Validation and Error Handling

- `markMissingDocumentSchema` requires `otherReason` when `reason === 'OTHER'`.
- Duplicate receipt/missing entries for the same student + batch are rejected with `409 Conflict`.

---

## J. File Uploads / Storage

- `InwardBatch.coveringLetterFileId` references a `File` record (checked during student/file cleanup).

---

## K. Important Business Logic

- **`InwardDocument` Lifecycle (HND-1)**: `inward` creates `IN_CUSTODY` / `MISSING` records in `InwardDocument`, which `handover` later transitions to `ISSUED` and `dashboard` aggregates in real time.

---

## L. Inter-Module Dependencies

- **Institutes (`institutes`)**, **Courses (`courses`)**, **Students (`students`)**, **Files (`files`)**, **Handover (`documents`)**, **Dashboard (`dashboard`)**, **Reports (`reports`)**.

---

## M. Transactions & Data Integrity

- Receipt creation and missing-document receive operations execute inside `withTransaction` to avoid duplicate custody records.

---

## N. Tests & Verification

- Covered by `tests/inward.test.js` and end-to-end handover tests in `tests/handover.test.js`.

---

## O. Known Limitations / Notes

- Follow-up edits for not-received documents live in `PATCH /inward-batches/:id/missing/:missingId`, while `reports` provides the read-only reporting view.
