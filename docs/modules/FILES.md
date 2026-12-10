# Files Module (`files`)

## A. Module Overview

The **Files (`files`)** module manages metadata and secure authenticated download delivery for all uploaded binary files across Edu-Record (student photos, institute logos/seals/signatures, inward covering letters, handover receiver photos, signed handover receipts, and generated TC PDFs).

- **Primary Users:** All authenticated institute members (`requirePermission()` with no specific permission key — institute membership + tenant scope is enforced).
- **Main Responsibilities:**
  - Tracking file ownership (`tenantId`, `instituteId`, `purpose`, `studentId`, `usedByHandoverId`).
  - Serving files securely via `GET /api/v1/files/:id` from private `UPLOAD_DIR` storage without exposing direct filesystem paths or public URLs.

---

## B. Main Features

1. **Authenticated File Download (`GET /files/:id`)**:
   - Looks up the `File` record via `findScopedOr404(req, File, id, 'File')`.
   - Reads bytes from `UPLOAD_DIR` via `src/utils/storage.js` and streams them with the stored `mimeType` and safe `Content-Disposition`.
2. **File Ownership & Purpose Tracking**:
   - `purpose` (e.g., `'student_photo'`, `'handover_receiver_photo'`, `'handover_signed_receipt'`, `'institute_logo'`, `'tc_pdf'`, etc.) and `studentId` prevent cross-purpose or cross-student file reuse.
   - `usedByHandoverId` prevents proof-file reuse across multiple handover submissions.

---

## C. Folder and File Structure

| File                                   | Responsibility                                                                               |
| -------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/modules/files/file.model.js`      | Mongoose `File` schema                                                                       |
| `src/modules/files/file.routes.js`     | Express router mounted at `/api/v1/files`                                                    |
| `src/modules/files/file.controller.js` | Streams file bytes to HTTP response                                                          |
| `src/utils/storage.js`                 | Local disk storage abstraction under `UPLOAD_DIR`                                            |
| `src/middleware/upload.js`             | Multer memory uploaders (`uploadImage`, `uploadJpegPng`, `uploadImageOrPdf`, `uploadImages`) |

---

## D. Architecture and Execution Flow

```text
GET /api/v1/files/:id
  -> auth
  -> tenantScope
  -> requirePermission() (verifies user belongs to active institute)
  -> validate({ params: idParams })
  -> file.controller.download -> findScopedOr404(req, File, id) -> storage.readFile(storageKey) -> res.send(buffer)
```

---

## E. Database Models and Relationships

### `File` (`files` collection)

| Field              | Type                   | Required | Default / Notes                                    |
| ------------------ | ---------------------- | -------- | -------------------------------------------------- |
| `tenantId`         | ObjectId (`Tenant`)    | Yes      | Tenant boundary                                    |
| `instituteId`      | ObjectId (`Institute`) | Yes      | Owning institute                                   |
| `storageKey`       | String                 | Yes      | Server-generated relative path inside `UPLOAD_DIR` |
| `originalName`     | String                 | No       | `''`                                               |
| `mimeType`         | String                 | Yes      | Validated MIME type                                |
| `size`             | Number                 | Yes      | File size in bytes                                 |
| `purpose`          | String                 | No       | `null` or purpose tag                              |
| `studentId`        | ObjectId (`Student`)   | No       | `null` or owning student                           |
| `usedByHandoverId` | ObjectId (`Handover`)  | No       | `null` until claimed atomically by a handover      |

Indexes: `{ tenantId: 1, instituteId: 1, createdAt: -1 }`. Plugins: `tenantGuard`, `actorFields`.

---

## F. API Documentation

Base path: `/api/v1/files`

| Method | Endpoint | Auth | Permission           | Params          | Success                          | Errors                     | Description               |
| ------ | -------- | ---- | -------------------- | --------------- | -------------------------------- | -------------------------- | ------------------------- |
| `GET`  | `/:id`   | Yes  | Any institute member | `id` (ObjectId) | `200` Binary stream (`mimeType`) | `400`, `401`, `403`, `404` | Download an uploaded file |

---

## G. Permissions and Role-Based Access Control

- `requirePermission()` requires the caller to be authenticated and authorized for the active `instituteId` (or Super Admin).

---

## H. Multi-Tenant Security

- `findScopedOr404` ensures a user in Institute A cannot download a `File` belonging to Institute B (returns `404` and logs `ACCESS_DENIED_RECORD` in `AuditLog`).

---

## I. Validation and Error Handling

- Invalid ObjectId returns `400 Bad Request`.
- Missing `File` record or missing physical file on disk returns `404 Not Found`.

---

## J. File Uploads / Storage

- Files are never uploaded directly to `/api/v1/files`; each module (`students`, `handover`, `organisation`, `tc`) exposes its own validated upload endpoint and creates `File` records via `src/utils/storage.js`.
- **Protected Reference Cleanup**: `students` photo replacement checks all referencing collections (`Student`, `Handover`, `TC`, `InwardBatch`, `User.signatureImage`, `Institute.logo/sealImage/principalSignature`) before deleting an old `File`.

---

## K. Important Business Logic

- Magic-byte verification in `upload.js` / `storage.js` prevents spoofed MIME types.

---

## L. Inter-Module Dependencies

- Referenced by **`students`**, **`organisation`**, **`inward`**, **`handover`**, **`tc`**, and **`users`**.

---

## M. Transactions & Data Integrity

- Handover proof claiming updates `File.usedByHandoverId` atomically inside MongoDB transactions.

---

## N. Tests & Verification

- Covered by `tests/fileDownload.test.js`, `tests/studentPhoto.test.js`, and `tests/handover.test.js`.

---

## O. Known Limitations / Notes

- Storage backend is local disk (`UPLOAD_DIR`); swapping to object storage (S3/GCS) only requires adapting `src/utils/storage.js`.
