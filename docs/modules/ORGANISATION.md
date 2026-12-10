# Organisation Module (`organisation`)

## A. Module Overview

The **Organisation (`organisation`)** module provides Super Admin–only management of the multi-institute structure within a tenant: viewing the organisation overview, creating/updating institutes, uploading/deleting institute visual assets (`logo`, `sealImage`, `principalSignature`), managing per-institute clearance departments, and combining/separating institutes into shared `Unit`s.

- **Primary Users:** Super Admin (`requireSuperAdmin` middleware).
- **Main Responsibilities:**
  - Organisation overview & university catalogue listing.
  - Institute provisioning (with default role templates, university affiliation, and default departments).
  - Institute asset management (`logo`, `sealImage`, `principalSignature`) stored via `File` + `storage.js`.
  - Per-institute Department CRUD (`isMandatory`, `isAccounts` / Accounts department).
  - Unit lifecycle: previewing, creating, renaming, joining, removing, and separating institutes in a `Unit` (merging roles and staff safely).

---

## B. Main Features

1. **Organisation Overview (`GET /organisation`, `GET /organisation/universities`)**: Returns all institutes, units, departments, and universities in the tenant.
2. **Institute Management (`POST /organisation/institutes`, `PATCH /organisation/institutes/:id`)**: Creates institutes with immutable `shortCode` (used in TC numbers like `SSISM/TC/2026/...`), optional university affiliation (`affiliatedFrom`, `affiliatedTo`), starting `roleTemplates`, or `unitId` membership.
3. **Institute Assets (`POST` / `DELETE /organisation/institutes/:id/assets/:asset`)**: Uploads or removes `logo`, `sealImage`, or `principalSignature` (validated image files stored as `File` records).
4. **Department Management (`GET`/`POST`/`PATCH`/`DELETE /organisation/institutes/:id/departments...`)**: Manages institute departments used by the Clearance module.
5. **Unit Operations (`POST /units/preview`, `GET /units/:id`, `POST /units`, `PATCH /units/:id`, `POST /units/:id/join/preview`, `POST /units/:id/join`, `POST /units/:id/remove`, `POST /units/:id/separate`)**: Combines multiple institutes to share roles & staff or separates them cleanly.

---

## C. Folder and File Structure

| File                                                  | Responsibility                                                                                              |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `src/modules/organisation/organisation.routes.js`     | Super Admin router mounted at `/api/v1/organisation`                                                        |
| `src/modules/organisation/organisation.controller.js` | HTTP handlers                                                                                               |
| `src/modules/organisation/organisation.service.js`    | Institute, asset, department, and unit business logic                                                       |
| `src/modules/organisation/organisation.validation.js` | Joi schemas (`combineSchema`, `createInstituteSchema`, `updateInstituteSchema`, department & asset schemas) |
| `src/modules/organisation/unit.model.js`              | Mongoose `Unit` model                                                                                       |

---

## D. Architecture and Execution Flow

```text
Request (/api/v1/organisation/*)
  -> auth
  -> requireSuperAdmin (403 if not Super Admin)
  -> organisationScope (sets req.tenantId without requiring single X-Institute-Id)
  -> [optional uploadImage('file') for asset routes]
  -> validate(...)
  -> organisation.controller -> organisation.service -> Institute / Unit / Department / Affiliation / Role / File -> Response
```

---

## E. Database Models and Relationships

- **`Unit`** (`units` collection): Groups multiple `Institute` records under one shared `Role` and `User` pool (`instituteIds[]`, `name`, `tenantId`).
- **`Institute`**, **`Department`**, **`University`**, **`Affiliation`**: Imported from `src/modules/institutes/`.
- **`Role`**, **`User`**, **`File`**: Updated during institute creation, asset upload/deletion, and unit combine/separate transactions.

---

## F. API Documentation

Base path: `/api/v1/organisation` (All routes require `auth` + `requireSuperAdmin` + `organisationScope`)

| Method   | Endpoint                                    | Params / Body                                | Success                            | Errors                     | Description                                    |
| -------- | ------------------------------------------- | -------------------------------------------- | ---------------------------------- | -------------------------- | ---------------------------------------------- |
| `GET`    | `/`                                         | —                                            | `200` `{ institutes, units, ... }` | `401`, `403`               | Organisation overview                          |
| `GET`    | `/universities`                             | —                                            | `200` `{ universities }`           | `401`, `403`               | List available universities                    |
| `POST`   | `/institutes`                               | Body: `createInstituteSchema`                | `201` `{ institute }`              | `400`, `403`, `409`        | Create institute                               |
| `PATCH`  | `/institutes/:id`                           | Params: `id`; Body: `updateInstituteSchema`  | `200` `{ institute }`              | `400`, `403`, `404`        | Update institute & affiliation                 |
| `POST`   | `/institutes/:id/assets/:asset`             | Params: `id`, `asset`; Multipart `file`      | `200` `{ institute }`              | `400`, `403`, `404`        | Upload `logo`/`sealImage`/`principalSignature` |
| `DELETE` | `/institutes/:id/assets/:asset`             | Params: `id`, `asset`                        | `200` `{ institute }`              | `400`, `403`, `404`        | Remove institute asset                         |
| `GET`    | `/institutes/:id/departments`               | Params: `id`                                 | `200` `{ departments }`            | `403`, `404`               | List institute departments                     |
| `POST`   | `/institutes/:id/departments`               | Params: `id`; Body: `createDepartmentSchema` | `201` `{ department }`             | `400`, `403`, `409`        | Create department                              |
| `PATCH`  | `/institutes/:id/departments/:departmentId` | Params: `id`, `departmentId`                 | `200` `{ department }`             | `400`, `403`, `404`        | Update department                              |
| `DELETE` | `/institutes/:id/departments/:departmentId` | Params: `id`, `departmentId`                 | `200` `{ deleted }`                | `400`, `403`, `404`, `409` | Delete department                              |
| `POST`   | `/units/preview`                            | Body: `combineSchema`                        | `200` `{ preview }`                | `400`, `403`               | Preview unit combination                       |
| `GET`    | `/units/:id`                                | Params: `id`                                 | `200` `{ unit }`                   | `403`, `404`               | Get unit details                               |
| `POST`   | `/units`                                    | Body: `combineSchema`                        | `201` `{ unit }`                   | `400`, `403`, `409`        | Combine institutes into unit                   |
| `PATCH`  | `/units/:id`                                | Params: `id`; Body: `{ name }`               | `200` `{ unit }`                   | `400`, `403`, `404`        | Rename unit                                    |
| `POST`   | `/units/:id/join/preview`                   | Params: `id`; Body: `{ instituteId }`        | `200` `{ preview }`                | `400`, `403`, `404`        | Preview adding institute to unit               |
| `POST`   | `/units/:id/join`                           | Params: `id`; Body: `{ instituteId }`        | `200` `{ unit }`                   | `400`, `403`, `404`        | Add institute to unit                          |
| `POST`   | `/units/:id/remove`                         | Params: `id`; Body: `{ instituteId }`        | `200` `{ unit }`                   | `400`, `403`, `404`        | Remove institute from unit                     |
| `POST`   | `/units/:id/separate`                       | Params: `id`                                 | `200` `{ separated }`              | `400`, `403`, `404`        | Dissolve unit into standalone institutes       |

---

## G. Permissions and Role-Based Access Control

- Protected exclusively by `requireSuperAdmin` (ADR-016). Regular institute Admins, Principals, and clerks receive `403 Forbidden`.

---

## H. Multi-Tenant Security

- Uses `organisationScope` (`req.tenantId` derived from `req.user.tenantId`), preventing Super Admins of one tenant from inspecting or modifying another tenant's institutes, units, or departments.

---

## I. Validation and Error Handling

- `shortCode` is immutable after institute creation (`^[A-Z0-9]{2,10}$`).
- `affiliatedTo` cannot be earlier than `affiliatedFrom`.
- `keepRolesFrom` in `combineSchema` must be an institute ID being combined or `'template'`.

---

## J. File Uploads / Storage

- Uses `uploadImage('file')` for `logo`, `sealImage`, and `principalSignature`.
- Saves `File` records owned by the target institute and updates the corresponding `Institute` field; cleans up replaced assets safely.

---

## K. Important Business Logic

- **Unit Combine / Separate**: When institutes combine, roles are unified under `unitId` so staff can operate across unit institutes cleanly without losing `instituteId` record isolation.

---

## L. Inter-Module Dependencies

- **Institutes (`institutes`)**, **Roles (`roles`)**, **Users (`users`)**, **Files (`files`)**, **Clearance (`clearance`)** (departments), **TC (`tc`)** (`shortCode`, `logo`, `sealImage`, `principalSignature`).

---

## M. Transactions & Data Integrity

- Institute creation, unit combination, joining, removal, and separation run inside `withTransaction` so `Institute`, `Unit`, `Role`, `User`, and `Department` updates stay atomic.

---

## N. Tests & Verification

- Covered by `tests/organisation.test.js` and `tests/rbac.test.js`.

---

## O. Known Limitations / Notes

- `shortCode` cannot be edited once created because issued Transfer Certificates embed it in `refNo`.
