# Students Module (`students`)

## A. Module Overview

The **Students (`students`)** module is the central academic master for student records, supporting CRUD, Excel bulk import/template download, photo upload with safe reference-checked cleanup, status updates (`STUDYING`, `PASSED_OUT`, `LEFT`), TC-issued locking, soft deletion with concurrency protection, and shared academic year/semester display enrichment.

- **Primary Users:** Exam Clerk, TC Clerk, Admin, Principal (`STUDENT_READ`, `STUDENT_WRITE`, `STUDENT_IMPORT`, plus `TC_APPLY` for student TC-eligibility/data sub-routes).
- **Main Responsibilities:**
  - Managing student profiles (`scholarNo`, `enrollmentNo`, `rollNo`, `name`, `fatherName`, `mobile`, `courseId`, `branch`, `track`, `batch`, `semester`, `academicYear`, `dob`, `admissionDate`, `status`, `photo`).
  - Bulk Excel import with ZIP-bomb protection, sparse-row limits, rate limiting, and row-level validation.
  - Enforcing case-insensitive `scholarNo` uniqueness per institute.
  - Protecting historical/legal integrity (no manual status changes after `TC_ISSUED`, no deletion when linked to TC/clearance/inward/handover/documents).

---

## B. Main Features

1. **Student List & Batch Filter (`GET /students`, `GET /students/batches`)**: Paginated, filterable (`courseId`, `batch`, `status`, `search`), sorted listing including `mobile` and computed `yearSemesterDisplay` / `academicYearDisplay` via `src/utils/academicDisplay.js`.
2. **Student Details (`GET /students/:id`)**: Returns full active student profile enriched with `courseId` (`pattern`, `duration`) and `yearSemesterDisplay`.
3. **Create & Update Student (`POST /students`, `PATCH /students/:id`)**: Validates dates (`dob` not in future, `admissionDate >= dob`), course-pattern-aware `semester` / `academicYear`, `noFormulaPrefix` formula-injection checks, and case-insensitive `scholarNo` uniqueness.
4. **Student Status Update (`PATCH /students/:studentId/status`)**: Allows `STUDYING`, `PASSED_OUT`, `LEFT` (blocks `TC_ISSUED` — only the TC workflow sets `TC_ISSUED` — and returns `409 Conflict` if student is already `TC_ISSUED`).
5. **Dedicated Photo Upload (`PATCH /students/:id/photo`)**: Uploads student photo as a `File` (`purpose: 'student_photo'`, `studentId`) and cleans up the previous photo only after verifying it is an image and **not** referenced by `Student`, `Handover`, `TC`, `InwardBatch`, `User.signatureImage`, or `Institute` (`logo`, `sealImage`, `principalSignature`).
6. **Excel Import & Template (`GET /students/import-template`, `POST /students/import`)**: Generates `.xlsx` template (including `track` location column) and imports up to 1,000 rows with `importLimiter`, magic-byte + central-directory/decompressed-size ZIP-bomb verification, and batched course/scholarNo lookups.
7. **Transactional Soft Delete (`DELETE /students/:id`)**: Runs inside `withTransaction` checking `TC`, `ClearanceApplication`, `ClearanceItem`, `InwardDocument`, `Document`, and `Handover` dependencies before setting `deletedAt`.
8. **TC Pre-Check Sub-Routes**: `GET /students/:studentId/tc-eligibility` and `GET /students/:studentId/tc-data` delegate to `tc.controller.js`.

---

## C. Folder and File Structure

| File                                         | Responsibility                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `src/modules/students/student.model.js`      | Mongoose `Student` schema, indexes, `tenantGuard`, `actorFields`                                             |
| `src/modules/students/student.routes.js`     | Express router mounted at `/api/v1/students`                                                                 |
| `src/modules/students/student.controller.js` | HTTP handlers                                                                                                |
| `src/modules/students/student.service.js`    | CRUD, status, photo cleanup, Excel import/template, transactional soft-delete                                |
| `src/modules/students/student.validation.js` | Joi schemas (`createStudentSchema`, `updateStudentSchema`, `updateStudentStatusSchema`, `listStudentsQuery`) |
| `src/utils/academicDisplay.js`               | Shared `enrichStudentAcademicFields()` / `formatYearSemesterDisplay()` helper                                |
| `src/middleware/uploadExcel.js`              | Excel upload + ZIP-bomb protection (`assertSafeZipBuffer`)                                                   |

---

## D. Architecture and Execution Flow

```text
GET/POST/PATCH/DELETE /api/v1/students/*
  -> auth
  -> tenantScope
  -> requirePermission(STUDENT_READ | STUDENT_WRITE | STUDENT_IMPORT | TC_APPLY)
  -> [importLimiter + uploadExcel('file')] | [uploadImage('photo')]
  -> validate(...)
  -> student.controller -> student.service -> Student / Course / File / TC / Clearance / Inward / Handover -> Response
```

---

## E. Database Models and Relationships

### `Student` (`students` collection)

| Field                              | Type                | Required | Notes                                                                           |
| ---------------------------------- | ------------------- | -------- | ------------------------------------------------------------------------------- |
| `tenantId`, `instituteId`          | ObjectId            | Yes      | Tenant & institute isolation                                                    |
| `scholarNo`                        | String              | Yes      | Unique per institute (case-insensitive check + index)                           |
| `enrollmentNo`, `rollNo`           | String              | No       | Optional academic identifiers (`noFormulaPrefix`)                               |
| `name`, `fatherName`, `motherName` | String              | Yes/No   | Personal details (`noFormulaPrefix`)                                            |
| `mobile`, `email`, `address`       | String              | No       | Contact details (`address` uses `noFormulaPrefix`)                              |
| `courseId`                         | ObjectId (`Course`) | Yes      | Enrolled course                                                                 |
| `branch`, `batch`, `track`         | String              | No       | `track` = originating place/location (e.g., `Harda`, `Khategaon`), NOT semester |
| `semester`                         | Number              | No       | Current semester for `semester`-pattern courses                                 |
| `academicYear`                     | Number              | No       | Stored year for `year`-pattern courses (`null` for semester-wise courses)       |
| `dob`, `admissionDate`             | Date                | No       | Date-only validated                                                             |
| `status`                           | String              | Yes      | `STUDYING`, `PASSED_OUT`, `LEFT`, `TC_ISSUED`                                   |
| `photo`                            | ObjectId (`File`)   | No       | Set only via `PATCH /:id/photo`                                                 |
| `deletedAt`                        | Date                | No       | Soft-delete timestamp (`null` = active)                                         |

---

## F. API Documentation

Base path: `/api/v1/students`

| Method | Endpoint | Permission | Params / Query / Body | Success | Errors | Description |
|---|---|---|---|---|---|---|---|
| `GET` | `/` | `STUDENT_READ` | Query: `page`, `limit`, `search`, `courseId`, `batch`, `status`, `sort` | `200` `{ rows, meta }` | `400`, `403` | List active students with `mobile` & display labels |
| `GET` | `/batches` | `STUDENT_READ` | Query: `listStudentsQuery` | `200` `{ batches }` | `400`, `403` | Distinct batch options |
| `GET` | `/import-template` | `STUDENT_IMPORT` | — | `200` `.xlsx` binary | `403` | Download Excel import template |
| `GET` | `/:id` | `STUDENT_READ` | Params: `id` | `200` `{ student }` | `400`, `403`, `404` | Get active student details |
| `POST` | `/import` | `STUDENT_IMPORT` | Multipart `file` (`.xlsx`) | `200` `{ imported, ... }` | `400`, `403`, `429` | Bulk import students (max 1,000 rows) |
| `POST` | `/` | `STUDENT_WRITE` | Body: `createStudentSchema` | `201` `{ student }` | `400`, `403`, `409` | Create student |
| `PATCH` | `/:id` | `STUDENT_WRITE` | Params: `id`; Body: `updateStudentSchema` | `200` `{ student }` | `400`, `403`, `404`, `409` | Partial update student |
| `DELETE` | `/:id` | `STUDENT_WRITE` | Params: `id` | `200` `{ deleted: true }` | `400`, `403`, `404`, `409` | Transactional soft delete |
| `PATCH` | `/:studentId/status` | `STUDENT_WRITE` | Params: `studentId`; Body: `{ status }` | `200` `{ student }` | `400`, `403`, `404`, `409` | Update status (`STUDYING`/`PASSED_OUT`/`LEFT`) |
| `PATCH` | `/:id/photo` | `STUDENT_WRITE` | Params: `id`; Multipart `photo` | `200` `{ student }` | `400`, `403`, `404` | Upload/replace student photo |
| `GET` | `/:studentId/tc-eligibility` | `TC_APPLY` | Params: `studentId` | `200` eligibility object | `403`, `404` | Check TC eligibility |
| `GET` | `/:studentId/tc-data` | `TC_APPLY` | Params: `studentId` | `200` TC preview data | `403`, `404` | Fetch student TC preview data |

---

## G. Permissions and Role-Based Access Control

- `STUDENT_READ`: list, batches, getById.
- `STUDENT_WRITE`: create, update, remove, updateStatus, uploadPhoto.
- `STUDENT_IMPORT`: import-template, import (`importLimiter` also applies).
- `TC_APPLY`: `/tc-eligibility` and `/tc-data`.

---

## H. Multi-Tenant Security

- All queries enforce `scoped(req)` or `findScopedOr404`.
- `uploadPhoto` resolves the target student's `instituteId` from the scoped student record (works cleanly even in `allInstitutes` mode for Super Admin while preserving institute ownership on `File`).

---

## I. Validation and Error Handling

- `photo` and `status` are excluded from `createStudentSchema` / `updateStudentSchema` (`unknown(false)`).
- `noFormulaPrefix` blocks leading `=`, `+`, `-`, `@` on user-entered text fields (`name`, `fatherName`, `address`, `religion`, `previousSchool`, `branch`, `batch`, `track`, `scholarNo`, `enrollmentNo`, `rollNo`).
- `academicYear` is cleared to `null` for `semester`-pattern courses whenever `semester` is set (and rejected with `400` if an explicit conflicting `academicYear` is sent).

---

## J. File Uploads / Storage

- Excel imports verify `.xlsx` ZIP magic bytes, reject falsified central-directory headers / ZIP bombs, and reject sparse worksheets (e.g., populated cell at row 1,048,576).
- Photo cleanup never deletes files referenced elsewhere and catches cleanup errors so a successful DB update never turns into a misleading `500`.

---

## K. Important Business Logic

- **`academicDisplay.js`**:
  - `semester`-pattern courses: `Academic Year = Math.ceil(semester / 2)` -> e.g. semester 3 -> `2nd / 3rd`.
  - `year`-pattern courses: displays only `academicYear` ordinal (e.g. `2nd`), ignoring any unrelated `semester` value; returns `—` if unavailable.

---

## L. Inter-Module Dependencies

- **Courses (`courses`)**, **Files (`files`)**, **Clearance (`clearance`)**, **Inward (`inward`)**, **Handover (`documents`)**, **TC (`tc`)**, **Results (`results`)**, **Dashboard (`dashboard`)**.

---

## M. Transactions & Data Integrity

- `remove` runs inside `withTransaction` checking all dependent collections.
- Bulk Excel import rolls back or aborts before writing if worksheet validation fails.

---

## N. Tests & Verification

- Covered by `tests/studentTrack.test.js`, `tests/studentAcademicDisplay.test.js`, `tests/studentImport.test.js`, `tests/studentPhoto.test.js`, `tests/studentUpdateDelete.test.js`.

---

## O. Known Limitations / Notes

- `track` is strictly a location string (e.g., `Harda`, `Khategaon`), separate from `semester` and `academicYear`.
