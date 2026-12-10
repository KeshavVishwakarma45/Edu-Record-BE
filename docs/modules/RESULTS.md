# Results Module (`results`)

## A. Module Overview

The **Results (`results`)** module stores and retrieves student examination results per `examTerm` and `session`, including `resultStatus` (`PASS`, `ATKT`, `FAIL`, etc.), `atktSubjects`, `division`, `cgpa`, and `resultDate`.

- **Primary Users:** Exam Clerk, Admin, Principal (`STUDENT_READ` + `INWARD_READ` for reading; `STUDENT_WRITE` + `INWARD_MANAGE` for recording/updating).
- **Main Responsibilities:**
  - Recording and updating student exam results (`POST /results`, `PATCH /results/:id`).
  - Listing results, computing institute result summaries (`GET /results/summary`), and looking up results by student (`GET /results/students/:studentId`) or result ID (`GET /results/:id`).
  - Enforcing one result per student per `examTerm` and `session` within an institute.

---

## B. Main Features

1. **List Results (`GET /results`)**: Lists results scoped to the active institute.
2. **Result Summary (`GET /results/summary`)**: Aggregated result counts by status (`PASS`, `ATKT`, `FAIL`, etc.).
3. **Student Results (`GET /results/students/:studentId`)**: Validates `studentId` ObjectId and verifies the student exists and is not soft-deleted (`deletedAt: null`) before returning results.
4. **Get Single Result (`GET /results/:id`)**: Scoped lookup via `findScopedOr404`.
5. **Create & Update Result (`POST /results`, `PATCH /results/:id`)**: Validates active student & course ownership, `RESULT_STATUS_LIST`, `atktSubjects`, `division`, `cgpa`, and `resultDate`.

---

## C. Folder and File Structure

| File                                       | Responsibility                                                              |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| `src/modules/results/result.model.js`      | Mongoose `Result` schema (`tenantGuard`, `actorFields`, unique index)       |
| `src/modules/results/result.routes.js`     | Express router mounted at `/api/v1/results`                                 |
| `src/modules/results/result.controller.js` | HTTP handlers                                                               |
| `src/modules/results/result.service.js`    | Result CRUD, student/course checks, summary aggregation                     |
| `src/modules/results/result.validation.js` | Joi schemas (`createResultSchema`, `updateResultSchema`, `studentIdParams`) |
| `src/constants/resultStatuses.js`          | `RESULT_STATUS_LIST`                                                        |

---

## D. Architecture and Execution Flow

```text
Request (/api/v1/results/*)
  -> auth
  -> tenantScope
  -> requirePermission(...)
  -> validate({ params, body })
  -> result.controller -> result.service -> Result / Student / Course -> Response
```

Note: `/summary` and `/students/:studentId` are registered before `/:id` in `result.routes.js`.

---

## E. Database Models and Relationships

### `Result` (`results` collection)

| Field                     | Type                 | Required | Notes                       |
| ------------------------- | -------------------- | -------- | --------------------------- |
| `tenantId`, `instituteId` | ObjectId             | Yes      | Tenant & institute boundary |
| `studentId`               | ObjectId (`Student`) | Yes      | Active student reference    |
| `courseId`                | ObjectId (`Course`)  | Yes      | Associated course           |
| `examTerm`                | String               | Yes      | Trimmed                     |
| `session`                 | String               | Yes      | Trimmed                     |
| `resultStatus`            | String               | Yes      | `RESULT_STATUS_LIST`        |
| `atktSubjects`            | `[String]`           | No       | `[]`                        |
| `division`                | String               | No       | `null`                      |
| `cgpa`                    | Number               | No       | `null`                      |
| `resultDate`              | Date                 | Yes      | Declaration date            |

Unique index: `{ tenantId: 1, instituteId: 1, studentId: 1, examTerm: 1, session: 1 }`.

---

## F. API Documentation

Base path: `/api/v1/results`

| Method | Endpoint | Permission | Params / Body | Success | Errors | Description |
|---|---|---|---|---|---|---|---|
| `GET` | `/` | `STUDENT_READ` + `INWARD_READ` | — | `200` `{ rows }` | `401`, `403` | List results in scope |
| `GET` | `/summary` | `STUDENT_READ` + `INWARD_READ` | — | `200` summary object | `401`, `403` | Result status summary |
| `GET` | `/students/:studentId` | `STUDENT_READ` + `INWARD_READ` | Params: `studentId` | `200` `{ rows }` | `400`, `403`, `404` | Get results for active student |
| `GET` | `/:id` | `STUDENT_READ` + `INWARD_READ` | Params: `id` | `200` `{ result }` | `400`, `403`, `404` | Get single result |
| `POST` | `/` | `STUDENT_WRITE` + `INWARD_MANAGE` | Body: `createResultSchema` | `201` `{ result }` | `400`, `403`, `404`, `409` | Create student result |
| `PATCH` | `/:id` | `STUDENT_WRITE` + `INWARD_MANAGE` | Params: `id`; Body: `updateResultSchema` | `200` `{ result }` | `400`, `403`, `404` | Update student result |

---

## G. Permissions and Role-Based Access Control

- Read routes require `STUDENT_READ` and `INWARD_READ`.
- Write routes require `STUDENT_WRITE` and `INWARD_MANAGE`.

---

## H. Multi-Tenant Security

- Uses `tenantScope`, `scoped(req)`, and `findScopedOr404`.
- `checkStudent` verifies the student belongs to the active institute and is not soft-deleted (`deletedAt: null`).

---

## I. Validation and Error Handling

- `studentIdParams` validates `studentId` as a 24-hex ObjectId (`400 Bad Request` on malformed IDs).
- Duplicate `{ studentId, examTerm, session }` within an institute returns `409 Conflict`.

---

## J. File Uploads / Storage

Not applicable.

---

## K. Important Business Logic

- Soft-deleted students are excluded from `checkStudent` so results cannot be attached to or queried for deleted students.

---

## L. Inter-Module Dependencies

- **Students (`students`)**, **Courses (`courses`)**.

---

## M. Transactions & Data Integrity

- Compound unique index prevents duplicate exam-term/session records per student.

---

## N. Tests & Verification

- Covered by `tests/results.test.js` (including invalid `studentId`, soft-deleted students, cross-tenant access, and duplicate checks).

---

## O. Known Limitations / Notes

- `GET /` and `GET /summary` accept no custom query filters (`validate({})`).
