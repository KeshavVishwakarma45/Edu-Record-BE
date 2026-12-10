# Roles Module (`roles`)

## A. Module Overview

The **Roles (`roles`)** module implements configurable Role-Based Access Control (RBAC) for each institute or shared unit. It supports built-in role templates (`Admin`, `Principal`, `Exam Clerk`, `TC Clerk`, `Accounts`, `Department In-charge`) as well as custom roles with fine-grained permissions.

- **Primary Users:** Admin, Super Admin (`ROLES_MANAGE` permission).
- **Main Responsibilities:**
  - Listing roles and available permission keys (`PERMISSIONS`).
  - Creating, updating, and deleting custom roles.
  - Preventing modification or deletion of roles that are still assigned to active users (or system-protected templates where restricted).

---

## B. Main Features

1. **List Roles (`GET /roles`)**: Returns all roles belonging to the active institute (or its shared `Unit`).
2. **Permission Catalogue (`GET /roles/permissions`)**: Lists all valid system permission constants from `src/constants/permissions.js` for UI role-builder forms.
3. **Create Role (`POST /roles`)**: Creates a new role scoped to the institute or unit with validated `permissions[]`.
4. **Update Role (`PATCH /roles/:id`)**: Updates role name and permissions, and increments `tokenVersion` for users holding that role so permission changes take effect immediately.
5. **Delete Role (`DELETE /roles/:id`)**: Removes an unused custom role; blocks deletion if users are still assigned to it.

---

## C. Folder and File Structure

| File                                   | Responsibility                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------ |
| `src/modules/roles/role.model.js`      | Mongoose `Role` schema (`name`, `permissions`, `instituteId` / `unitId`, `isSystem`) |
| `src/modules/roles/role.routes.js`     | Express router mounted at `/api/v1/roles`                                            |
| `src/modules/roles/role.controller.js` | Request/response handlers                                                            |
| `src/modules/roles/role.service.js`    | Role CRUD, unit/institute scoping, user-reference checks                             |
| `src/modules/roles/role.validation.js` | Joi schemas validating role names and `PERMISSION_LIST`                              |
| `src/constants/permissions.js`         | Canonical 24 `PERMISSIONS` constants                                                 |
| `src/constants/roleTemplates.js`       | 6 built-in `ROLE_TEMPLATES`                                                          |

---

## D. Architecture and Execution Flow

```text
Request (/api/v1/roles/*)
  -> auth
  -> tenantScope
  -> requirePermission(PERMISSIONS.ROLES_MANAGE)
  -> validate(...)
  -> role.controller -> role.service -> Role / User models -> Response
```

---

## E. Database Models and Relationships

### `Role` (`roles` collection)

| Field         | Type                   | Required    | Notes                                                           |
| ------------- | ---------------------- | ----------- | --------------------------------------------------------------- |
| `tenantId`    | ObjectId (`Tenant`)    | Yes         | Tenant boundary                                                 |
| `instituteId` | ObjectId (`Institute`) | Conditional | Set for standalone institute roles; `null` for unit-level roles |
| `unitId`      | ObjectId (`Unit`)      | Conditional | Set when institutes are combined into a Unit                    |
| `name`        | String                 | Yes         | Trimmed, unique per institute/unit                              |
| `permissions` | `[String]`             | Yes         | Enum validated against `PERMISSION_LIST`                        |
| `isSystem`    | Boolean                | No          | Marks seeded template roles                                     |

### Built-in Role Templates (`src/constants/roleTemplates.js`)

- `Admin`
- `Principal`
- `Exam Clerk`
- `TC Clerk`
- `Accounts` (has `CLEARANCE_ACCOUNTS_VIEW`, `CLEARANCE_ACCOUNTS_ACT`, `REPORT_VIEW`, etc.; intentionally does **not** have `CLEARANCE_ACT`)
- `Department In-charge`

---

## F. API Documentation

Base path: `/api/v1/roles`

| Method   | Endpoint       | Auth | Permission     | Params / Body                                 | Success                   | Errors                     | Description                                   |
| -------- | -------------- | ---- | -------------- | --------------------------------------------- | ------------------------- | -------------------------- | --------------------------------------------- |
| `GET`    | `/`            | Yes  | `ROLES_MANAGE` | —                                             | `200` `{ rows }`          | `401`, `403`               | List roles for active institute/unit          |
| `GET`    | `/permissions` | Yes  | `ROLES_MANAGE` | —                                             | `200` `{ permissions }`   | `401`, `403`               | List all available permission keys            |
| `POST`   | `/`            | Yes  | `ROLES_MANAGE` | Body: `{ name, permissions }`                 | `201` `{ role }`          | `400`, `403`, `409`        | Create custom role                            |
| `PATCH`  | `/:id`         | Yes  | `ROLES_MANAGE` | Params: `id`; Body: `{ name?, permissions? }` | `200` `{ role }`          | `400`, `403`, `404`, `409` | Update role & invalidate assigned user tokens |
| `DELETE` | `/:id`         | Yes  | `ROLES_MANAGE` | Params: `id`                                  | `200` `{ deleted: true }` | `400`, `403`, `404`, `409` | Delete unused role                            |

---

## G. Permissions and Role-Based Access Control

- Guarded by `PERMISSIONS.ROLES_MANAGE`.
- `requirePermission` / `requireAnyPermission` (`src/middleware/requirePermission.js`) resolve effective permissions from `req.user.roleIds` (Super Admins bypass institute role permission checks for read/setup operations, subject to explicit Super Admin read-only guards on operational write endpoints).

---

## H. Multi-Tenant Security

- Roles are scoped by `tenantId` and either `instituteId` or `unitId`.
- Single-role lookups use `findScopedOr404` / tenant checks to prevent cross-tenant or cross-institute access.

---

## I. Validation and Error Handling

- Every permission string in `permissions[]` must belong to `PERMISSION_LIST` (`src/constants/permissions.js`).
- Duplicate role names within the same institute/unit return `409 Conflict`.
- Deleting a role still referenced by any `User.roleIds` returns `409 Conflict`.

---

## J. File Uploads / Storage

Not applicable.

---

## K. Important Business Logic

- When a role's permissions are updated, assigned users' `tokenVersion` is incremented (or re-evaluated dynamically on `auth`) so revoked permissions cannot persist.

---

## L. Inter-Module Dependencies

- **Organisation (`organisation`)**: Creates/merges/separates unit-level roles when institutes join or leave a `Unit`.
- **Users (`users`)**: Assigns `roleIds` to users.
- **Audit (`audit`)**: Records `ROLE_CREATED`, `ROLE_UPDATED`, `ROLE_DELETED`.

---

## M. Transactions & Data Integrity

- Prevents deleting roles actively assigned to users.

---

## N. Tests & Verification

- Covered by `tests/usersRoles.test.js` and `tests/rbac.test.js` (including `Accounts` role template permission assertions).

---

## O. Known Limitations / Notes

- Unit-combined institutes share the same `Unit` role set; per-institute `roleIds` selection is managed via `PATCH /organisation/institutes/:id`.
