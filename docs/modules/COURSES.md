# Courses Module (`courses`)

## A. Module Overview

The **Courses (`courses`)** module manages academic programs offered by an institute (e.g., B.Tech, B.Sc., B.Com), including their university affiliation, course `shortCode`, `pattern` (`semester` vs `year`), `duration`, and optional `branches`.

- **Primary Users:** Admin, Principal, Exam Clerk, TC Clerk (`COURSE_READ`, `COURSE_WRITE`).
- **Main Responsibilities:**
  - CRUD for institute courses linked to valid `Affiliation` records.
  - Exposing affiliation/course options for UI dropdowns.
  - Guarding course deletion when referenced by students (including soft-deleted students), inward batches, or legacy documents.

---

## B. Main Features

1. **List & Search Courses (`GET /courses`)**: Paginated course list with `search`, `sort`, and optional affiliation/pattern filters.
2. **Course Options (`GET /courses/options`)**: Returns active affiliations and course patterns for course creation forms.
3. **Create / Update Course (`POST /courses`, `PATCH /courses/:id`)**: Validates `shortCode` (used in TC `refNo`), `pattern` (`COURSE_PATTERNS`), `duration`, and `noFormulaPrefix` formula-injection safety on text fields.
4. **Safe Course Deletion (`DELETE /courses/:id`)**: Runs inside `withTransaction` and blocks deletion (`409 Conflict`) if any `Student` (active or soft-deleted), `InwardBatch`, or `Document` references the course.

---

## C. Folder and File Structure

| File                                       | Responsibility                                                               |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `src/modules/courses/course.model.js`      | Mongoose `Course` schema                                                     |
| `src/modules/courses/course.routes.js`     | Express router mounted at `/api/v1/courses`                                  |
| `src/modules/courses/course.controller.js` | HTTP handlers                                                                |
| `src/modules/courses/course.service.js`    | Course CRUD, affiliation lookup, transactional delete guards                 |
| `src/modules/courses/course.validation.js` | Joi schemas (`createCourseSchema`, `updateCourseSchema`, `listCoursesQuery`) |
| `src/constants/coursePatterns.js`          | `COURSE_PATTERNS` (`semester`, `year`)                                       |

---

## D. Architecture and Execution Flow

```text
Request (/api/v1/courses/*)
  -> auth
  -> tenantScope
  -> requirePermission(COURSE_READ | COURSE_WRITE)
  -> validate(...)
  -> course.controller -> course.service -> Course / Affiliation / Student / InwardBatch -> Response
```

---

## E. Database Models and Relationships

### `Course` (`courses` collection)

| Field           | Type                     | Required | Notes                                                            |
| --------------- | ------------------------ | -------- | ---------------------------------------------------------------- |
| `tenantId`      | ObjectId (`Tenant`)      | Yes      | Tenant boundary                                                  |
| `instituteId`   | ObjectId (`Institute`)   | Yes      | Owning institute                                                 |
| `affiliationId` | ObjectId (`Affiliation`) | Yes      | Links course to university affiliation                           |
| `name`          | String                   | Yes      | Course display name (e.g., `B.Tech`)                             |
| `shortCode`     | String                   | Yes      | Uppercase short code used in TC `refNo` (e.g., `BTECH`, `B.Com`) |
| `pattern`       | String                   | Yes      | `'semester'` or `'year'` (`COURSE_PATTERNS`)                     |
| `duration`      | Number                   | Yes      | Total duration in years                                          |
| `branches`      | `[String]`               | No       | Optional branch list                                             |
| `deletedAt`     | Date                     | No       | Soft-delete timestamp (`null` = active)                          |

---

## F. API Documentation

Base path: `/api/v1/courses`

| Method   | Endpoint   | Auth | Permission     | Params / Query / Body                    | Success                            | Errors                     | Description                           |
| -------- | ---------- | ---- | -------------- | ---------------------------------------- | ---------------------------------- | -------------------------- | ------------------------------------- |
| `GET`    | `/`        | Yes  | `COURSE_READ`  | Query: `page`, `limit`, `search`, `sort` | `200` `{ rows, meta }`             | `400`, `401`, `403`        | List active courses                   |
| `GET`    | `/options` | Yes  | `COURSE_WRITE` | —                                        | `200` `{ affiliations, patterns }` | `401`, `403`               | Dropdown options for creating courses |
| `GET`    | `/:id`     | Yes  | `COURSE_READ`  | Params: `id`                             | `200` `{ course }`                 | `400`, `403`, `404`        | Get single course                     |
| `POST`   | `/`        | Yes  | `COURSE_WRITE` | Body: `createCourseSchema`               | `201` `{ course }`                 | `400`, `403`, `409`        | Create course                         |
| `PATCH`  | `/:id`     | Yes  | `COURSE_WRITE` | Params: `id`; Body: `updateCourseSchema` | `200` `{ course }`                 | `400`, `403`, `404`, `409` | Update course                         |
| `DELETE` | `/:id`     | Yes  | `COURSE_WRITE` | Params: `id`                             | `200` `{ deleted: true }`          | `400`, `403`, `404`, `409` | Soft/safe delete unreferenced course  |

---

## G. Permissions and Role-Based Access Control

- `COURSE_READ` for listing and viewing courses.
- `COURSE_WRITE` for `/options`, creating, updating, and deleting courses.

---

## H. Multi-Tenant Security

- Scoped via `tenantScope` and `findScopedOr404` (`ACCESS_DENIED_RECORD` logged on cross-institute lookups).
- Verifies `affiliationId` belongs to the same `tenantId` and `instituteId`.

---

## I. Validation and Error Handling

- Text fields enforce `noFormulaPrefix` to block Excel formula injection (`=`, `+`, `-`, `@`).
- Duplicate `shortCode` within an institute returns `409 Conflict`.
- Deleting a referenced course returns `409 Conflict`.

---

## J. File Uploads / Storage

Not applicable.

---

## K. Important Business Logic

- **`pattern` (`semester` vs `year`)**: Drives student validation (`semester` vs `academicYear`) and `src/utils/academicDisplay.js` formatting (`2nd / 3rd` for semester-wise vs `2nd` for year-wise).

---

## L. Inter-Module Dependencies

- **Institutes (`institutes`)**: `Affiliation`.
- **Students (`students`)**: `Student.courseId` + `academicDisplay.js`.
- **Inward (`inward`)**: `InwardBatch.courseId`.
- **Documents (`documents`)**: `Document.courseId`.
- **TC (`tc`)**: `Course.shortCode` used in TC reference numbers.
- **Results (`results`)** & **Reports (`reports`)**.

---

## M. Transactions & Data Integrity

- `remove` runs inside `withTransaction` checking `Student`, `InwardBatch`, and `Document` references before deleting.

---

## N. Tests & Verification

- Covered by `tests/courses.test.js`.

---

## O. Known Limitations / Notes

- `GET /courses/options` must remain registered before `GET /courses/:id` in `course.routes.js`.
