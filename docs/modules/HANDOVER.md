# Handover Module (`documents/handover.*`)

## A. Module Overview

The **Handover (`handover`)** module manages the physical issuance of university documents (marksheets, degrees, migration certificates) from institute custody (`IN_CUSTODY`) to a student or authorized receiver (`ISSUED`), capturing receiver identity, live receiver photo, and signed receipt proof inside an atomic MongoDB transaction.

- **Primary Users:** Exam Clerk, TC Clerk, Admin (`HANDOVER_VIEW`, `HANDOVER_ISSUE`). Super Admin is blocked from write/upload actions (`requireNotSuperAdmin`).
- **Main Responsibilities:**
  - Listing documents currently `IN_CUSTODY` for a student.
  - Uploading and auditing receiver photos (`uploadJpegPng`) and signed receipts (`uploadImageOrPdf`) bound to `studentId` and `purpose`.
  - Atomically claiming proof `File` records (`usedByHandoverId`), transitioning `InwardDocument` records from `IN_CUSTODY` to `ISSUED`, creating the `Handover` record, and logging audit entries.
  - Providing searchable, IST-date-filtered handover history.

---

## B. Main Features

1. **List Student In-Custody Documents (`GET /handover/students/:studentId/documents`)**: Lists `InwardDocument` items ready to hand over.
2. **Upload Receiver Photo (`POST /handover/upload-photo`)**: Accepts JPEG/PNG (`photo`), binds `purpose` + `studentId` on `File`, and audits upload.
3. **Upload Signed Receipt (`POST /handover/upload-signature`)**: Accepts JPEG/PNG/PDF (`signature`), binds `purpose` + `studentId` on `File`, and audits upload.
4. **Submit Handover (`POST /handover`)**: Validates `receiverPhotoId !== signedReceiptId`, verifies both `File` records match `studentId`, `purpose`, `tenantId`, and `instituteId`, sequentially claims both files atomically (`usedByHandoverId: null -> handoverId`), updates `InwardDocument` statuses to `ISSUED`, and commits inside `withTransaction`.
5. **Handover History (`GET /handover/history`)**: Paginated history with IST `fromDate`/`toDate` filtering, `search`, and `ownerFilter(req)` scoping.

---

## C. Folder and File Structure

| File                                           | Responsibility                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `src/modules/documents/handover.model.js`      | Mongoose `Handover` schema                                                                                               |
| `src/modules/documents/handover.routes.js`     | Express router mounted at `/api/v1/handover`                                                                             |
| `src/modules/documents/handover.controller.js` | HTTP handlers                                                                                                            |
| `src/modules/documents/handover.service.js`    | Transactional handover submission, atomic proof claiming, history                                                        |
| `src/modules/documents/handover.validation.js` | Joi schemas (`submitHandoverSchema`, `signatureUploadSchema`, `receiverPhotoUploadSchema`, `handoverHistoryQuerySchema`) |
| `src/constants/handover.js`                    | `RECEIVER_TYPE_LIST`                                                                                                     |

---

## D. Architecture and Execution Flow

```text
POST /api/v1/handover
  -> auth
  -> tenantScope
  -> requirePermission(PERMISSIONS.HANDOVER_ISSUE)
  -> requireNotSuperAdmin
  -> validate({ body: submitHandoverSchema })
  -> handover.controller.submitHandover
  -> handover.service.submitHandover (withTransaction):
       1. findScopedOr404(Student)
       2. Verify receiverPhotoId !== signedReceiptId
       3. Sequentially claim receiverPhoto File (purpose, studentId, usedByHandoverId: null)
       4. Sequentially claim signedReceipt File (purpose, studentId, usedByHandoverId: null)
       5. Verify & transition InwardDocument[] (IN_CUSTODY -> ISSUED)
       6. Create Handover record + audit()
```

---

## E. Database Models and Relationships

### `Handover` (`handovers` collection)

- `tenantId`, `instituteId`, `studentId` (`Student`)
- `documentIds` (`[ObjectId]` -> `InwardDocument`)
- `receiverType` (`RECEIVER_TYPE_LIST`), `receiverName`, `receiverMobile`
- `receiverPhotoId` (`File`), `signedReceiptId` (`File`)
- `issuedBy` (`User`), `handoverTime` (IST-aware timestamp)

---

## F. API Documentation

Base path: `/api/v1/handover`

| Method | Endpoint | Permission | Params / Query / Body | Success | Errors | Description |
|---|---|---|---|---|---|---|---|
| `GET` | `/students/:studentId/documents` | `HANDOVER_VIEW` | Params: `studentId` | `200` `{ documents }` | `400`, `403`, `404` | List student's `IN_CUSTODY` docs |
| `POST` | `/upload-photo` | `HANDOVER_ISSUE` + Not Super Admin | Multipart `photo`; Body: `{ studentId }` | `201` `{ fileId }` | `400`, `403`, `404` | Upload receiver photo proof |
| `POST` | `/upload-signature` | `HANDOVER_ISSUE` + Not Super Admin | Multipart `signature`; Body: `{ studentId }` | `201` `{ fileId }` | `400`, `403`, `404` | Upload signed receipt proof |
| `POST` | `/` | `HANDOVER_ISSUE` + Not Super Admin | Body: `submitHandoverSchema` | `201` `{ handover }` | `400`, `403`, `404`, `409` | Submit atomic handover |
| `GET` | `/history` | `HANDOVER_VIEW` | Query: `handoverHistoryQuerySchema` | `200` `{ rows, meta }` | `400`, `403` | List handover history |

---

## G. Permissions and Role-Based Access Control

- `HANDOVER_VIEW` for listing student documents and handover history.
- `HANDOVER_ISSUE` + `requireNotSuperAdmin` for uploading proofs and submitting handovers.

---

## H. Multi-Tenant Security

- Uses `findScopedOr404` on `Student`, `File`, and `InwardDocument` records (cross-institute attempts log `ACCESS_DENIED_RECORD` and return `404`).

---

## I. Validation and Error Handling

- Rejects `receiverPhotoId === signedReceiptId` (`400`).
- Rejects reused, wrong-student, or wrong-purpose `File` IDs (`400`/`409`).
- Rejects `fromDate > toDate` in history query (`400`).

---

## J. File Uploads / Storage

- Proof files are stored via `storage.js` and protected from deletion by student photo cleanup.
- Sequential claiming inside `withTransaction` avoids MongoDB's parallel-session-operation pitfall (`Promise.all` on one `session` is prohibited).

---

## K. Important Business Logic

- **End-to-End Custody Sync (HND-1)**: Submitting a handover marks `InwardDocument.status = 'ISSUED'`, immediately decreasing the Dashboard's `inCustody` count.

---

## L. Inter-Module Dependencies

- **Inward (`inward`)** (`InwardDocument`), **Students (`students`)**, **Files (`files`)**, **Dashboard (`dashboard`)**, **Audit (`audit`)**.

---

## M. Transactions & Data Integrity

- Full rollback on any failure restores `File.usedByHandoverId = null` and `InwardDocument.status = 'IN_CUSTODY'`.

---

## N. Tests & Verification

- Covered by `tests/handover.test.js` (including duplicate file IDs, wrong student/purpose, concurrent claims, transaction rollback, and Inward -> Handover -> Dashboard E2E).

---

## O. Known Limitations / Notes

- Abandoned proof uploads (uploaded but never submitted) are retained safely rather than aggressively purged to avoid deleting legal evidence.
