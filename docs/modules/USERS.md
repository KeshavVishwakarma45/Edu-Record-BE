# Users Module (`users`)

## A. Module Overview

The **Users (`users`)** module manages staff and administrative user accounts within an institute or unit, including user listing, creation (with one-time setup link generation), profile/role/department updates, activation/deactivation, and setup-link regeneration.

- **Primary Users:** Admin, Super Admin (or any role granted `USERS_MANAGE`).
- **Main Responsibilities:**
  - Creating staff accounts without storing plaintext passwords.
  - Assigning `instituteIds`, `roleIds`, and `departmentIds`.
  - Enforcing tenant/institute/unit boundaries when assigning roles and departments.
  - Deactivating/reactivating users and invalidating active JWTs on privilege or status changes.

---

## B. Main Features

1. **List Users (`GET /users`)**: Paginated, searchable listing of users scoped to the active institute (or unit / `allInstitutes` for Super Admin).
2. **Create User (`POST /users`)**: Creates a user with `isActive: true`, generates a one-time password setup link (`setupTokenHash` + `setupTokenExpiresAt`), and audits `USER_CREATED`.
3. **Update User (`PATCH /users/:id`)**: Updates user name, roles, departments, or institute assignments; increments `tokenVersion` when permissions/institutes/status change so old tokens cannot retain stale privileges.
4. **Resend Setup Link (`POST /users/:id/resend-setup`)**: Generates a fresh setup token for users who have not yet set their password or whose token expired.
5. **Deactivate / Reactivate (`PATCH /users/:id/status`)**: Toggles `isActive` (cannot deactivate oneself; increments `tokenVersion` on deactivation).

---

## C. Folder and File Structure

| File                                   | Responsibility                                                |
| -------------------------------------- | ------------------------------------------------------------- |
| `src/modules/users/user.model.js`      | Mongoose `User` schema, indexes, `tenantGuard`, `actorFields` |
| `src/modules/users/user.routes.js`     | Express router mounted at `/api/v1/users`                     |
| `src/modules/users/user.controller.js` | HTTP handlers delegating to `user.service.js`                 |
| `src/modules/users/user.service.js`    | User CRUD, role/department validation, setup link generation  |
| `src/modules/users/user.validation.js` | Joi schemas for list, create, update, status                  |

---

## D. Architecture and Execution Flow

```text
Request (/api/v1/users/*)
  -> auth
  -> tenantScope
  -> requirePermission(PERMISSIONS.USERS_MANAGE)
  -> validate({ params, query, body })
  -> user.controller -> user.service -> User / Role / Department / Institute models -> Response
```

---

## E. Database Models and Relationships

### `User` (`users` collection)

| Field                 | Type                        | Required | Default / Notes                                            |
| --------------------- | --------------------------- | -------- | ---------------------------------------------------------- |
| `tenantId`            | ObjectId (`Tenant`)         | Yes      | Tenant boundary                                            |
| `name`                | String                      | Yes      | Trimmed                                                    |
| `email`               | String                      | Yes      | Lowercase, trimmed                                         |
| `passwordHash`        | String                      | No       | `select: false`; null until setup completed                |
| `isSuperAdmin`        | Boolean                     | No       | `false`                                                    |
| `isActive`            | Boolean                     | No       | `true`                                                     |
| `tokenVersion`        | Number                      | No       | `0`; incremented on logout/password/role/status changes    |
| `instituteIds`        | `[ObjectId]` (`Institute`)  | No       | Institutes user belongs to                                 |
| `roleIds`             | `[ObjectId]` (`Role`)       | No       | Roles assigned to user                                     |
| `departmentIds`       | `[ObjectId]` (`Department`) | No       | Departments assigned (for Department In-charge / Accounts) |
| `setupTokenHash`      | String                      | No       | `select: false`                                            |
| `setupTokenExpiresAt` | Date                        | No       | Setup link expiration                                      |

---

## F. API Documentation

Base path: `/api/v1/users`

| Method  | Endpoint            | Auth | Permission     | Params / Query / Body                                                    | Success                     | Errors              | Description              |
| ------- | ------------------- | ---- | -------------- | ------------------------------------------------------------------------ | --------------------------- | ------------------- | ------------------------ |
| `GET`   | `/`                 | Yes  | `USERS_MANAGE` | Query: `page`, `limit`, `search`, `sort`, `isActive`                     | `200` `{ rows, meta }`      | `400`, `401`, `403` | List users in scope      |
| `POST`  | `/`                 | Yes  | `USERS_MANAGE` | Body: `{ name, email, roleIds, departmentIds?, instituteIds? }`          | `201` `{ user, setupLink }` | `400`, `403`, `409` | Create user & setup link |
| `PATCH` | `/:id`              | Yes  | `USERS_MANAGE` | Params: `id`; Body: `{ name?, roleIds?, departmentIds?, instituteIds? }` | `200` `{ user }`            | `400`, `403`, `404` | Update user assignments  |
| `PATCH` | `/:id/status`       | Yes  | `USERS_MANAGE` | Params: `id`; Body: `{ isActive }`                                       | `200` `{ user }`            | `400`, `403`, `404` | Activate/deactivate user |
| `POST`  | `/:id/resend-setup` | Yes  | `USERS_MANAGE` | Params: `id`                                                             | `200` `{ setupLink }`       | `400`, `403`, `404` | Regenerate setup token   |

---

## G. Permissions and Role-Based Access Control

- All endpoints require `PERMISSIONS.USERS_MANAGE`.
- Non-Super-Admin users cannot modify or deactivate Super Admin accounts, nor assign roles/institutes outside their own scope.
- `passwordHash` and `setupTokenHash` are excluded from API responses.

---

## H. Multi-Tenant Security

- Uses `tenantScope`, `scoped(req)`, and `findScopedOr404` for single-user lookups.
- Cross-tenant or cross-institute user IDs are rejected with `404` and audited (`ACCESS_DENIED_RECORD`).
- Assigned `roleIds`, `departmentIds`, and `instituteIds` are verified to belong to the same `tenantId` (and institute/unit).

---

## I. Validation and Error Handling

- Validates ObjectIds via `objectId()`.
- Duplicate email within the same tenant returns `409 Conflict`.
- Self-deactivation is rejected with `400 Bad Request`.

---

## J. File Uploads / Storage

`User` schema includes `signatureImage` (ObjectId -> `File`, used for official TC signatures when applicable); file deletion checks in `students` protect referenced `User.signatureImage` files.

---

## K. Important Business Logic

- **Privilege Change Invalidation:** Updating `roleIds`, `instituteIds`, `departmentIds`, or `isActive` increments `user.tokenVersion` so existing JWTs are invalidated immediately.

---

## L. Inter-Module Dependencies

- **Roles (`roles`)**: Validates assigned `roleIds`.
- **Institutes (`institutes`)**: Validates `instituteIds` and `departmentIds`.
- **Auth (`auth`)**: Consumes `passwordHash`, `tokenVersion`, and `setupTokenHash`.
- **Audit (`audit`)**: Logs user creation, updates, status changes, and setup link resends.

---

## M. Transactions & Data Integrity

- Prevents orphaned cross-tenant role/department references by verifying ownership before saving.

---

## N. Tests & Verification

- Covered by `tests/usersRoles.test.js` and `tests/rbac.test.js`.

---

## O. Known Limitations / Notes

- Setup links are returned in the API response for onboarding workflows (or delivered via configured notification channel if integrated).
