# Documents Module (`documents` — Legacy Document Model)

## A. Module Overview

The **`documents`** directory (`src/modules/documents/`) houses both the legacy **`Document`** model (`document.model.js`) and the active **Handover (`handover.*`)** feature (documented in [HANDOVER.md](./HANDOVER.md)).

- **Primary Users:** Internal legacy data compatibility & referential-integrity checks (`students`, `courses`).
- **Main Responsibilities:**
  - Retaining schema compatibility for historical `Document` records (`documents` collection) created prior to the unified `InwardDocument` lifecycle (HND-1).
  - Participating in `Student` soft-delete and `Course` deletion safety checks so historical document records are never orphaned.

---

## B. Main Features

1. **Legacy Document Schema (`Document`)**: Tracks `documentName`, `documentType`, `documentNumber`, `serialNumber`, `status` (`DOCUMENT_STATUS_LIST`), `receivedAt`, `custodyDate`, and physical `location` (`almirah`, `fileNo`).
2. **Unified Lifecycle Transition**: Active document custody workflows (Expected -> In Custody -> Issued) now use `InwardDocument` in `src/modules/inward/` so Inward, Handover, and Dashboard stay synchronized.

---

## C. Folder and File Structure

| File                                           | Responsibility                                       |
| ---------------------------------------------- | ---------------------------------------------------- |
| `src/modules/documents/document.model.js`      | Legacy Mongoose `Document` schema                    |
| `src/modules/documents/handover.model.js`      | `Handover` schema (see [HANDOVER.md](./HANDOVER.md)) |
| `src/modules/documents/handover.routes.js`     | `/api/v1/handover` routes                            |
| `src/modules/documents/handover.controller.js` | Handover HTTP handlers                               |
| `src/modules/documents/handover.service.js`    | Handover business logic                              |
| `src/modules/documents/handover.validation.js` | Handover Joi schemas                                 |

---

## D. Architecture and Execution Flow

`document.model.js` does not mount standalone `/api/v1/documents` routes; it is queried by `student.service.js` (during `DELETE /students/:id`) and `course.service.js` (during `DELETE /courses/:id`).

---

## E. Database Models and Relationships

### `Document` (`documents` collection)

| Field                            | Type                     | Required | Default / Notes                             |
| -------------------------------- | ------------------------ | -------- | ------------------------------------------- |
| `tenantId`, `instituteId`        | ObjectId                 | Yes      | Tenant & institute boundary                 |
| `studentId`                      | ObjectId (`Student`)     | Yes      | Owning student                              |
| `courseId`                       | ObjectId (`Course`)      | Yes      | Associated course                           |
| `inwardBatchId`                  | ObjectId (`InwardBatch`) | No       | `null`                                      |
| `documentName`, `documentType`   | String                   | Yes      | Trimmed                                     |
| `documentNumber`, `serialNumber` | String                   | No       | `''`                                        |
| `status`                         | String                   | No       | `DOCUMENT_STATUS_LIST` (default `EXPECTED`) |
| `receivedAt`, `custodyDate`      | Date                     | No       | `null`                                      |
| `receivedBy`                     | ObjectId (`User`)        | No       | `null`                                      |

Plugins: `tenantGuard`, `actorFields`.

---

## F. API Documentation

No standalone `/api/v1/documents` HTTP endpoints exist. See [INWARD.md](./INWARD.md) and [HANDOVER.md](./HANDOVER.md) for active document endpoints.

---

## G. Permissions and Role-Based Access Control

Protected via consuming modules (`STUDENT_WRITE`, `COURSE_WRITE`).

---

## H. Multi-Tenant Security

Enforces `tenantGuard` (`tenantId`, `instituteId`).

---

## I. Validation and Error Handling

`status` is enum-validated against `DOCUMENT_STATUS_LIST`.

---

## J. File Uploads / Storage

Not applicable.

---

## K. Important Business Logic

- **Legacy Compatibility**: `student.service.js` and `course.service.js` check **both** `InwardDocument` and legacy `Document` before allowing deletion.

---

## L. Inter-Module Dependencies

- Referenced by **`students`** (`remove`) and **`courses`** (`remove`).

---

## M. Transactions & Data Integrity

- Queried inside `withTransaction` sessions during student/course deletion.

---

## N. Tests & Verification

- Exercised by `tests/studentUpdateDelete.test.js` and `tests/courses.test.js`.

---

## O. Known Limitations / Notes

- New document custody workflows must use `InwardDocument`, not `Document`.
