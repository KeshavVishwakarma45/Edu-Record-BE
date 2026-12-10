# Transfer Certificate Module (`tc`)

## A. Module Overview

The **Transfer Certificate (`tc`)** module manages the complete lifecycle of Transfer Certificates: eligibility checks, draft creation and editing, submission for approval, Principal approval (generating atomic `refNo` and `bookSerial` numbers from `TCSeries`), rejection, official Puppeteer PDF rendering, physical handover/issuance (`TC_ISSUED` student lock), cancellation, and history tracking.

- **Primary Users:** TC Clerk (`TC_APPLY`, `TC_DRAFT`, `TC_ISSUE`), Principal (`TC_APPROVE`), Readers (`TC_READ`).
- **Main Responsibilities:**
  - Verifying student clearance & dues eligibility (`TC_APPLY`).
  - Managing TC numbering series (`TCSeries`: `ref` per course/year and `serial` per institute/year).
  - Enforcing strict state-machine transitions (`draft -> pending_approval -> approved -> issued`, `rejected`, `cancelled`).
  - Rendering official PDF certificates via Puppeteer (`tcPdfLimiter` rate-limited).
  - Marking the student `status: 'TC_ISSUED'` atomically upon issuance.

---

## B. Main Features

1. **Eligibility & Preview Data (`GET /students/:studentId/tc-eligibility`, `GET /students/:studentId/tc-data`)**: Checks active student status, mandatory department clearances, zero dues across all departments, and returns pre-filled student/course/institute/university data.
2. **TC Series Management (`GET /tcs/series`, `POST /tcs/series`)**: Configures `ref` (per `courseShortCode` + `year`) and `serial` counters.
3. **Draft Lifecycle (`POST /tcs`, `PATCH /tcs/:id`, `POST /tcs/:id/submit`)**: Creates/updates `reasonForLeaving` and `conduct`, then submits for approval (`pending_approval`).
4. **Approval & Rejection (`POST /tcs/:id/approve`, `POST /tcs/:id/reject`)**: Re-validates active (non-deleted) student and clearance inside a transaction, atomically increments `TCSeries` for `refNo` & `bookSerial`, and stamps approval metadata (or records `rejectionReason`).
5. **Official PDF Generation (`GET /tcs/:id/pdf`)**: Renders HTML template with institute `logo`, `sealImage`, `principalSignature`, and university `enrollmentLabel` via Puppeteer (`tcPdfLimiter`).
6. **Issuance & Cancellation (`POST /tcs/:id/issue`, `POST /tcs/:id/cancel`, `GET /tcs/:id/history`)**: Records `receivedBy` + optional handover images, sets `Student.status = 'TC_ISSUED'`, or cancels with mandatory `cancellationReason`.

---

## C. Folder and File Structure

| File                                    | Responsibility                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/modules/tc/tc.model.js`            | Mongoose `TC` schema                                                                             |
| `src/modules/tc/tcSeries.model.js`      | `TCSeries` atomic numbering counter schema                                                       |
| `src/modules/tc/tc.routes.js`           | Express router mounted at `/api/v1/tcs` (plus eligibility/data sub-routes on `/api/v1/students`) |
| `src/modules/tc/tc.controller.js`       | HTTP handlers                                                                                    |
| `src/modules/tc/tc.drafts.service.js`   | Draft creation, updates, submission, eligibility                                                 |
| `src/modules/tc/tc.approval.service.js` | Transactional approval, rejection, issuance, cancellation                                        |
| `src/modules/tc/tc.pdf.service.js`      | Puppeteer PDF generation & `closePdfBrowser()`                                                   |
| `src/modules/tc/tc.helpers.js`          | Shared TC formatting & query helpers                                                             |
| `src/modules/tc/tc.validation.js`       | Joi schemas                                                                                      |

---

## D. Architecture and Execution Flow

```text
Request (/api/v1/tcs/*)
  -> auth
  -> tenantScope
  -> requirePermission(TC_READ | TC_APPLY | TC_DRAFT | TC_APPROVE | TC_ISSUE)
  -> [tcPdfLimiter on /:id/pdf] | [uploadImages() on /:id/issue]
  -> validate(...)
  -> tc.controller -> tc.*service -> TC / TCSeries / Student / Clearance / Institute -> Response
```

---

## E. Database Models and Relationships

- **`TC`** (`tcs` collection): `tenantId`, `instituteId`, `studentId`, `courseId`, `clearanceApplicationId`, `status` (`draft`, `submitted`, `pending_approval`, `approved`, `rejected`, `issued`, `cancelled`), `refNo`, `bookSerial`, `reasonForLeaving`, `conduct`, `receivedBy`, `rejectionReason`, `cancellationReason`, `history[]`.
- **`TCSeries`** (`tcSeries` collection): `kind` (`'ref' | 'serial'`), `courseShortCode` (required when `kind === 'ref'`), `year`, `nextNumber` (`>= 1`), guarded by partial unique indexes.

---

## F. API Documentation

Base path: `/api/v1/tcs`

| Method | Endpoint | Permission | Params / Query / Body | Success | Errors | Description |
|---|---|---|---|---|---|---|---|
| `GET` | `/` | `TC_READ` | Query: `listTcsQuery` | `200` `{ rows, meta }` | `400`, `403` | List TCs |
| `GET` | `/series` | `TC_READ` | — | `200` `{ series }` | `403` | List TC numbering series |
| `POST` | `/series` | `TC_APPROVE` | Body: `createTcSeriesSchema` | `201` `{ series }` | `400`, `403`, `409` | Initialize/create TC series |
| `POST` | `/` | `TC_DRAFT` | Body: `createTcSchema` | `201` `{ tc }` | `400`, `403`, `409` | Create TC draft |
| `GET` | `/:id` | `TC_READ` | Params: `id` | `200` `{ tc }` | `403`, `404` | Get TC details |
| `PATCH` | `/:id` | `TC_DRAFT` | Params: `id`; Body: `updateTcSchema` | `200` `{ tc }` | `400`, `403`, `404`, `409` | Update TC draft |
| `POST` | `/:id/submit` | `TC_DRAFT` | Params: `id` | `200` `{ tc }` | `403`, `404`, `409` | Submit TC for approval |
| `POST` | `/:id/approve` | `TC_APPROVE` | Params: `id` | `200` `{ tc }` | `403`, `404`, `409` | Approve TC & assign numbers |
| `POST` | `/:id/reject` | `TC_APPROVE` | Params: `id`; Body: `rejectTcSchema` | `200` `{ tc }` | `400`, `403`, `404`, `409` | Reject TC with reason |
| `GET` | `/:id/pdf` | `TC_READ` (`tcPdfLimiter`) | Params: `id` | `200` `application/pdf` | `403`, `404`, `429` | Download official TC PDF |
| `POST` | `/:id/issue` | `TC_ISSUE` | Params: `id`; Multipart + `{ receivedBy }` | `200` `{ tc }` | `400`, `403`, `404`, `409` | Issue TC & lock student status |
| `POST` | `/:id/cancel` | `TC_APPROVE` | Params: `id`; Body: `cancelTcSchema` | `200` `{ tc }` | `400`, `403`, `404`, `409` | Cancel TC with reason |
| `GET` | `/:id/history` | `TC_READ` | Params: `id` | `200` `{ history }` | `403`, `404` | Get TC audit history |

---

## G. Permissions and Role-Based Access Control

- Separation of duties: `TC_DRAFT` (Clerk) prepares and submits, `TC_APPROVE` (Principal) approves/rejects/cancels, `TC_ISSUE` issues physically, `TC_READ` reads/downloads PDF.

---

## H. Multi-Tenant Security

- Uses `findScopedOr404` on `TC`, `Student`, `Course`, and `ClearanceApplication`.

---

## I. Validation and Error Handling

- Approval rejects soft-deleted students (`deletedAt !== null`) and incomplete clearances (`409`).
- Rejection and cancellation require non-empty reasons (`min(3).max(500)`).

---

## J. File Uploads / Storage

- `POST /tcs/:id/issue` accepts handover proof images via `uploadImages()`.
- `GET /tcs/:id/pdf` embeds institute `logo`, `sealImage`, `principalSignature` from `File` storage.

---

## K. Important Business Logic

- **Atomic Numbering**: `TCSeries` increments `nextNumber` atomically inside the approval transaction so two concurrent approvals never receive duplicate `refNo` or `bookSerial`.

---

## L. Inter-Module Dependencies

- **Students (`students`)**, **Courses (`courses`)**, **Clearance (`clearance`)**, **Institutes (`institutes`)**, **Files (`files`)**, **Dashboard (`dashboard`)**, **Audit (`audit`)**.

---

## M. Transactions & Data Integrity

- Approval, rejection, issuance (including `Student.status = 'TC_ISSUED'`), and cancellation run inside `withTransaction`.

---

## N. Tests & Verification

- Covered by `tests/tcApi.test.js` and `tests/clearance.test.js`.

---

## O. Known Limitations / Notes

- Puppeteer browser instance is shared and closed cleanly on `SIGINT`/`SIGTERM` via `closePdfBrowser()` in `src/server.js`.
