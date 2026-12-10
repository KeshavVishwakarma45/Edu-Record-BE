# Clearance Module (`clearance`)

## A. Module Overview

The **Clearance (`clearance`)** module manages multi-department "No-Dues" clearance applications required before a student can receive a Transfer Certificate (TC). It coordinates department-level approvals (`CLEAR` / `NOT_CLEAR`), Accounts dues verification (`amountDue`, `accountsStatus`), TC workflow locking, and mandatory department synchronization.

- **Primary Users:**
  - `TC_APPLY` / `CLEARANCE_VIEW`: Creating and viewing clearance applications.
  - `CLEARANCE_ACT`: Department In-charges acting on their assigned departments.
  - `CLEARANCE_ACCOUNTS_VIEW` / `CLEARANCE_ACCOUNTS_ACT`: Accounts staff (and Accounts-assigned Department In-charges) viewing and updating student dues.
  - Super Admin: **Read-only** (`ensureSuperAdminReadOnly` blocks all clearance write operations per ADR-018).

---

## B. Main Features

1. **Create Clearance Application (`POST /clearance/applications`)**: Creates one `OPEN` `ClearanceApplication` per student per institute (enforced by partial unique index) along with `ClearanceItem` rows for all institute departments.
2. **List & View Applications (`GET /clearance/applications`, `GET /clearance/applications/:clearanceApplicationId`, `GET /clearance/students/:studentId`)**: Lists and inspects applications with per-department items and summary status (`CLEARANCE_DISPLAY_STATUSES`).
3. **Sync Mandatory Departments (`POST /clearance/applications/:clearanceApplicationId/sync-departments`)**: Adds `ClearanceItem` rows for any newly added departments while the application is `OPEN` (removed from GET endpoints so GET stays strictly read-only per CLR-4).
4. **Department Clearance Queue & History (`GET /clearance/queue`, `GET /clearance/history`)**: Lists `OPEN`-application clearance items scoped to the caller's assigned `departmentIds` (or all departments for institute-wide clearance viewers).
5. **Department Item Action (`PATCH /clearance/items/:itemId`)**: Updates item `status` (`CLEAR` / `NOT_CLEAR`), `remark` (required for `NOT_CLEAR`), and checks Accounts dues/TC locking inside a transaction.
6. **Accounts Dues Queue & Update (`GET /clearance/dues`, `PATCH /clearance/items/:itemId/dues`)**: Lists and updates `amountDue` for the institute's Accounts department; automatically resets item status to `NOT_CLEAR` if `amountDue > 0` and blocks `CLEAR` while `amountDue > 0`.

---

## C. Folder and File Structure

| File                                                  | Responsibility                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- |
| `src/modules/clearance/clearanceApplication.model.js` | `ClearanceApplication` schema (`OPEN`/`CLOSED` partial unique index)            |
| `src/modules/clearance/clearanceItem.model.js`        | `ClearanceItem` schema (`status`, `amountDue`, `accountsStatus`, etc.)          |
| `src/modules/clearance/clearance.routes.js`           | Express router mounted at `/api/v1/clearance`                                   |
| `src/modules/clearance/clearance.controller.js`       | HTTP handlers                                                                   |
| `src/modules/clearance/clearance.service.js`          | Clearance workflows, Accounts auth, TC locking, transactions                    |
| `src/modules/clearance/clearance.validation.js`       | Joi schemas                                                                     |
| `src/constants/clearanceStatuses.js`                  | `CLEARANCE_STATUSES`, `CLEARANCE_ACTION_STATUSES`, `CLEARANCE_DISPLAY_STATUSES` |

---

## D. Architecture and Execution Flow

```text
Request (/api/v1/clearance/*)
  -> auth
  -> tenantScope
  -> requirePermission / requireAnyPermission
  -> validate(...)
  -> clearance.controller -> clearance.service:
       - ensureSuperAdminReadOnly(req) on all write endpoints
       - findScopedOr404 for application / item / student
       - lockTcForClearanceEdit(req, applicationId, session) on edits
       - atomic transaction updates + audit()
```

---

## E. Database Models and Relationships

```mermaid
erDiagram
    Student ||--o{ ClearanceApplication : submits
    ClearanceApplication ||--o{ ClearanceItem : contains
    Department ||--o{ ClearanceItem : tracks
```

- **`ClearanceApplication`** (`clearanceApplications`): `tenantId`, `instituteId`, `studentId`, `lastClassAttended`, `leavingReason`, `documentsEnclosed` (`tenthMarksheet`, `twelfthMarksheet`, `yearSemesterMarksheets`), `declarations` (`feesPaid`, `duesCleared`, `booksReturned`), `status` (`'OPEN' | 'CLOSED'`). Partial unique index on `{ tenantId, instituteId, studentId }` where `status: 'OPEN'`.
- **`ClearanceItem`** (`clearanceItems`): `applicationId`, `studentId`, `departmentId`, `status` (`PENDING`, `CLEAR`, `NOT_CLEAR`), `remark`, `amountDue` (`>= 0`), `accountsStatus` (`PENDING`, `VERIFIED`), `accountsRemark`, `accountsUpdatedBy`, `accountsUpdatedAt`, `statusUpdatedBy`, `statusUpdatedAt`.

---

## F. API Documentation

Base path: `/api/v1/clearance`

| Method | Endpoint | Permission | Params / Query / Body | Success | Errors | Description |
|---|---|---|---|---|---|---|---|
| `POST` | `/applications` | `TC_APPLY` | Body: `createClearanceApplicationSchema` | `201` `{ application, items }` | `400`, `403`, `409` | Create clearance application |
| `GET` | `/applications` | `CLEARANCE_VIEW` or `TC_APPLY` | Query: `listClearanceApplicationsQuery` | `200` `{ rows, meta }` | `400`, `403` | List clearance applications |
| `GET` | `/applications/:clearanceApplicationId` | `CLEARANCE_VIEW` or `TC_APPLY` | Params: `clearanceApplicationId` | `200` `{ application, items }` | `403`, `404` | Get application details |
| `POST` | `/applications/:clearanceApplicationId/sync-departments` | `CLEARANCE_ACT` or `TC_APPLY` | Params: `clearanceApplicationId` | `200` `{ addedCount }` | `403`, `404`, `409` | Sync missing departments (`OPEN` only) |
| `GET` | `/students/:studentId` | `CLEARANCE_VIEW` or `TC_APPLY` | Params: `studentId` | `200` `{ application, items }` | `403`, `404` | Get student's latest clearance |
| `GET` | `/queue` | `CLEARANCE_VIEW` or `CLEARANCE_ACT` | Query: `listClearanceQueueQuery` | `200` `{ rows, meta }` | `400`, `403` | Department clearance queue (`OPEN` apps) |
| `GET` | `/history` | `CLEARANCE_VIEW` or `CLEARANCE_ACT` | Query: `listDepartmentHistoryQuery` | `200` `{ rows, meta }` | `400`, `403` | Department clearance history |
| `GET` | `/dues` | `CLEARANCE_ACCOUNTS_VIEW` or `CLEARANCE_ACCOUNTS_ACT` or `CLEARANCE_VIEW` | Query: `listClearanceQueueQuery` | `200` `{ rows, meta }` | `400`, `403` | Accounts pending dues queue |
| `PATCH` | `/items/:itemId` | `CLEARANCE_ACT` or `CLEARANCE_ACCOUNTS_ACT` | Params: `itemId`; Body: `updateClearanceItemSchema` | `200` `{ item }` | `400`, `403`, `404`, `409` | Update department clearance item |
| `PATCH` | `/items/:itemId/dues` | `CLEARANCE_ACCOUNTS_ACT` | Params: `itemId`; Body: `updateClearanceDuesSchema` | `200` `{ item }` | `400`, `403`, `404`, `409` | Update Accounts dues |

---

## G. Permissions and Role-Based Access Control

- **Accounts Authorization (CLR-2 / SEC-10)**:
  - Uses dedicated `CLEARANCE_ACCOUNTS_VIEW` and `CLEARANCE_ACCOUNTS_ACT` permissions (remembering the `Accounts` role template does **not** hold `CLEARANCE_ACT`).
  - Never infers Accounts access from an empty `departmentIds` array; verifies explicit Accounts permission or Accounts department assignment.
  - Non-Accounts Department In-charges cannot access `/dues` or edit another department's items (`403`).
- **Super Admin Read-Only**: Blocked on all write routes (`403`).

---

## H. Multi-Tenant Security

- Uses `findScopedOr404` for applications, items, and students; `findAccountsDepartment` scopes strictly to the resolved institute (supporting `allInstitutes` read-only filtering cleanly).

---

## I. Validation and Error Handling

- `updateClearanceItemSchema` rejects `status: 'CLEAR'` when `amountDue > 0` and requires `remark` when `status === 'NOT_CLEAR'`.
- `CLOSED` applications cannot be synced or edited (`409 Conflict`).

---

## J. File Uploads / Storage

Not applicable.

---

## K. Important Business Logic

- **Dues & TC Eligibility (CLR-1)**: Any department with `amountDue > 0` blocks TC eligibility even if that department is marked `mandatory: false`.
- **TC Locking (CLR-3 / SEC-18)**: `lockTcForClearanceEdit` blocks clearance modifications once a linked TC is `approved`, `issued`, or in an active approval workflow.

---

## L. Inter-Module Dependencies

- **Students (`students`)**, **Institutes (`institutes`)** (`Department`), **TC (`tc`)**, **Dashboard (`dashboard`)**, **Audit (`audit`)**.

---

## M. Transactions & Data Integrity

- Item updates, dues updates, application creation, and department sync execute inside `withTransaction`.

---

## N. Tests & Verification

- Covered by `tests/clearance.test.js` and `tests/tcApi.test.js`.

---

## O. Known Limitations / Notes

- Only one `OPEN` clearance application can exist per student per institute at any time.
