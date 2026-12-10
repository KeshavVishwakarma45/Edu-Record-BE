# Audit Module (`audit`)

## A. Module Overview

The **Audit (`audit`)** module provides a centralized, append-only security and compliance audit trail across the entire Edu-Record backend.

- **Primary Users:** Internal backend services (writes) and compliance/security reviewers (database/future UI queries).
- **Main Responsibilities:**
  - Recording security events (failed logins, cross-institute record access denials, permission denials).
  - Recording sensitive business state transitions (user/role changes, student CRUD/imports/deletes, file uploads/cleanups, handover submissions, clearance updates, TC approvals/issues/cancellations).

---

## B. Main Features

1. **Centralized `audit()` Helper (`src/utils/audit.js`)**: Fire-and-forget or session-aware insertion into `AuditLog` capturing `tenantId`, `instituteId`, `actorId`, `action`, `entityType`, `entityId`, `metadata`, `ip`, and `userAgent`.
2. **Standardized Action Constants (`src/constants/auditActions.js`)**: Prevents typos and ensures consistent event names across modules.

---

## C. Folder and File Structure

| File                                  | Responsibility                                                            |
| ------------------------------------- | ------------------------------------------------------------------------- |
| `src/modules/audit/auditLog.model.js` | Mongoose `AuditLog` schema and indexes                                    |
| `src/utils/audit.js`                  | `audit(req, payload)` helper used by all services and security middleware |
| `src/constants/auditActions.js`       | Canonical `AUDIT_ACTIONS` enum constants                                  |

Note: `src/modules/audit/` does **not** expose standalone HTTP routes in `src/app.js`; it is a shared infrastructure module.

---

## D. Architecture and Execution Flow

```text
Service / Middleware (auth, requirePermission, findScopedOr404, student/handover/clearance/tc services)
  -> audit(req, { action, entityType, entityId, instituteId?, metadata? }, session?)
  -> AuditLog.create(...)
```

---

## E. Database Models and Relationships

### `AuditLog` (`auditLogs` collection)

| Field         | Type                   | Required    | Notes                                                                          |
| ------------- | ---------------------- | ----------- | ------------------------------------------------------------------------------ |
| `tenantId`    | ObjectId (`Tenant`)    | Conditional | Tenant context (null only for pre-auth failures where tenant is unknown)       |
| `instituteId` | ObjectId (`Institute`) | No          | Target institute if applicable                                                 |
| `actorId`     | ObjectId (`User`)      | No          | Authenticated user performing the action                                       |
| `action`      | String                 | Yes         | Action constant from `AUDIT_ACTIONS`                                           |
| `entityType`  | String                 | No          | e.g., `'Student'`, `'User'`, `'Handover'`, `'TC'`, `'ClearanceItem'`, `'File'` |
| `entityId`    | ObjectId / String      | No          | Affected record ID                                                             |
| `metadata`    | Mixed                  | No          | Sanitized contextual details (never passwords, tokens, or secrets)             |
| `ip`          | String                 | No          | Client IP from `req.ip`                                                        |
| `userAgent`   | String                 | No          | Client User-Agent header                                                       |
| `createdAt`   | Date                   | Auto        | Indexed for chronological queries                                              |

---

## F. API Documentation

There are no HTTP endpoints mounted for `/api/v1/audit` in `src/app.js`. Audit logs are written internally by backend services and middleware.

---

## G. Permissions and Role-Based Access Control

- `PERMISSIONS.AUDIT_VIEW` is defined in `src/constants/permissions.js` for future/administrative audit log viewing endpoints.
- All authenticated and unauthenticated security failures (such as `LOGIN_FAILED`, `PERMISSION_DENIED`, and `ACCESS_DENIED_RECORD`) are logged automatically regardless of caller role.

---

## H. Multi-Tenant Security

- `AuditLog` captures `tenantId` and `instituteId` on every scoped operation.
- `findScopedOr404` automatically logs `ACCESS_DENIED_RECORD` whenever a user attempts to access a record ID belonging to a different institute.

---

## I. Validation and Error Handling

- `audit()` is designed not to leak sensitive credentials (passwords, JWTs, setup tokens) into `metadata`.

---

## J. File Uploads / Storage

Not applicable (file upload and cleanup events are audited via `metadata` referencing `fileId` and `purpose`).

---

## K. Important Business Logic

- **Security Event Coverage:**
  - `LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGOUT`, `PASSWORD_SET`
  - `ACCESS_DENIED_RECORD`, `PERMISSION_DENIED`
  - `STUDENT_CREATED`, `STUDENT_UPDATED`, `STUDENT_DELETED`, `STUDENT_STATUS_UPDATED`, `STUDENT_IMPORTED`, `STUDENT_PHOTO_UPDATED`
  - `HANDOVER_SUBMITTED`, `HANDOVER_PROOF_UPLOADED`
  - `CLEARANCE_CREATED`, `CLEARANCE_ITEM_UPDATED`, `CLEARANCE_DUES_UPDATED`
  - `TC_CREATED`, `TC_SUBMITTED`, `TC_APPROVED`, `TC_REJECTED`, `TC_ISSUED`, `TC_CANCELLED`

---

## L. Inter-Module Dependencies

- Consumed by virtually every module and security middleware (`auth`, `requirePermission`, `findScopedOr404`, `users`, `roles`, `organisation`, `students`, `courses`, `inward`, `handover`, `clearance`, `tc`, `results`).

---

## M. Transactions & Data Integrity

- Supports optional Mongoose `session` when called inside `withTransaction` blocks, or non-blocking writes for security-denial events (so denied requests that throw `403`/`404` still persist their audit trail!).

---

## N. Tests & Verification

- Verified across security regression tests (`tests/rbac.test.js`, `tests/studentUpdateDelete.test.js`, `tests/handover.test.js`, `tests/clearance.test.js`, `tests/tcApi.test.js`) asserting `AuditLog` entries for `ACCESS_DENIED_RECORD` and state mutations.

---

## O. Known Limitations / Notes

- Currently write-only from application code; an HTTP query route using `PERMISSIONS.AUDIT_VIEW` can be added in the future without schema changes.
