# Organisation Module – Frontend API Documentation

**Base URL:** `http://localhost:5001/api/v1`

This document describes the backend APIs for the Organisation page, institute setup, roles, admins, department assignments, and institute assets.

## 1. Common API rules

### Authentication

Send the access token on protected requests:

```http
Authorization: Bearer <access_token>
Content-Type: application/json
```

For institute-scoped APIs, also send:

```http
X-Institute-Id: <institute_id>
```

### Standard success response

```json
{
  "success": true,
  "data": {}
}
```

List endpoints may also return pagination metadata:

```json
{
  "success": true,
  "data": [],
  "meta": {
    "page": 1,
    "limit": 10,
    "total": 25
  }
}
```

Error responses use the backend's standard API error format. Handle HTTP status codes such as:

- `400`: validation or invalid file
- `401`: unauthenticated
- `403`: insufficient permission or access
- `404`: resource not found
- `409`: duplicate or conflicting resource

Do not assume an operation succeeded until the API returns a successful response.

---

## 2. Organisation overview

### `GET /organisation`

**Permission:** Super Admin only.

Returns the organisation overview for the tenant. This endpoint is intended for the Organisation page.

The response includes:

- Society/tenant information.
- Super Admin information.
- Institutes and their basic details.
- Institute logo, principal signature and seal file IDs.
- University and affiliation details, including starting and ending years.
- Courses belonging to each institute.
- Institute administrators and their management capabilities.
- Departments and department in-charge information.
- Institute student, user and role counts.
- Unit information and unit-level statistics.

Use the returned IDs for subsequent edit, upload, role and user requests.

### `GET /organisation/universities`

**Permission:** Super Admin only.

Returns the available universities for the institute affiliation form.

---

## 3. Institute management

### `POST /organisation/institutes`

**Permission:** Super Admin only.

Creates an institute.

Example request:

```json
{
  "name": "Sant Singaji Institute",
  "shortCode": "SSISM",
  "address": "Madhya Pradesh",
  "website": "https://example.com",
  "principalName": "Principal Name",
  "universityId": "<university_id>",
  "affiliatedFrom": 2010,
  "affiliatedTo": null,
  "unitId": null,
  "defaultDepartments": true,
  "roleTemplates": ["Super Admin", "Admin"]
}
```

Important:

- `name` and `shortCode` are required.
- `shortCode` must contain 2–10 uppercase letters or digits and cannot be changed through the update API.
- `affiliatedFrom` is required when a university is selected.
- `affiliatedTo` may be `null` for an ongoing affiliation.
- End year cannot be earlier than start year.
- `unitId: null` creates a separate institute.
- `roleTemplates` selects the built-in roles for a separate institute.
- When joining a unit, the institute uses the unit's roles.

Use the actual role template names returned by the backend; do not hardcode assumed names.

### `PATCH /organisation/institutes/:id`

**Permission:** Super Admin only.

Updates institute information and affiliation.

Example:

```json
{
  "name": "Updated Institute Name",
  "address": "Updated address",
  "principalName": "Updated Principal",
  "universityId": "<university_id>",
  "affiliatedFrom": 2010,
  "affiliatedTo": 2026
}
```

Only send fields being changed. The `shortCode` is intentionally not editable.

---

## 4. Institute assets

All asset endpoints are Super Admin-only.

Supported asset names:

- `logo`
- `principalSignature`
- `sealImage`

### Upload or replace an asset

`POST /organisation/institutes/:id/assets/:asset`

Example:

`POST /organisation/institutes/<institute_id>/assets/logo`

Use `multipart/form-data` with the field name:

`file`

Allowed formats:

- JPEG
- PNG
- WEBP

Maximum file size: **2 MB**.

The API stores the uploaded file and updates the corresponding institute asset reference. Read the returned `data` object for the saved asset/file ID.

### Delete an asset

`DELETE /organisation/institutes/:id/assets/:asset`

Example:

`DELETE /organisation/institutes/<institute_id>/assets/logo`

Supported asset names are the same as the upload API.

After upload or deletion, refresh the Organisation overview to get the latest institute asset IDs.

### Retrieve an uploaded file

`GET /files/:id`

**Permission:** Authenticated member of the institute.

This endpoint returns file bytes, not a JSON response. It sets the content type and serves the file inline.

Frontend implementation:

1. Send an authenticated GET request with the access token.
2. Read the response as a Blob.
3. Create an object URL using `URL.createObjectURL(blob)`.
4. Display the object URL in an image or preview component.
5. Revoke the object URL when it is no longer needed.

A plain `<img src="/api/v1/files/:id">` cannot attach the Authorization header. Use an authenticated fetch request instead.

---

## 5. Institute departments

These Organisation department-management routes are Super Admin-only.

### List departments

`GET /organisation/institutes/:id/departments`

### Create department

`POST /organisation/institutes/:id/departments`

Request:

```json
{
  "name": "Library",
  "order": 0,
  "mandatory": true
}
```

Fields:

- `name`: required, 2–100 characters.
- `order`: optional non-negative integer; defaults to `0`.
- `mandatory`: optional boolean; defaults to `true`.

### Update department

`PATCH /organisation/institutes/:id/departments/:departmentId`

Example:

```json
{
  "name": "Central Library",
  "order": 1,
  "mandatory": true
}
```

Send only the fields being updated.

### Delete department

`DELETE /organisation/institutes/:id/departments/:departmentId`

The backend prevents deletion when the department is still referenced by clearance records or user assignments. Handle a conflict response and resolve those references before retrying.

---

## 6. Roles

Base path: `/roles`

All role-management endpoints require `roles.manage`.

### List roles

`GET /roles`

Supports:

- `page`
- `limit`
- `search`
- `sort`

Example:

`GET /roles?page=1&limit=10&search=Admin`

The response includes role information and `userCount`.

### Get role templates

`GET /roles/templates`

Returns built-in roles that can be used as starting points.

### Create role

`POST /roles`

Request:

```json
{
  "name": "Department Admin",
  "description": "Manages assigned department work",
  "permissions": ["clearance.view", "clearance.act"]
}
```

### Update role

`PATCH /roles/:id`

Send only the fields being changed.

### Delete role

`DELETE /roles/:id`

A role cannot be deleted while users are assigned to it. The backend returns a conflict response in that case.

### Role rules

- Roles belong to the selected institute or its unit.
- A user can grant only permissions they themselves possess.
- An administrator cannot remove `users.manage` or `roles.manage` from their own role.
- Unit roles may contain `instituteIds`.
- Empty or missing `instituteIds` means the role applies to all institutes in that unit.
- In All Institutes view, role rows include `ownerName` and `ownerInstituteId`.
- To update a role in All Institutes view, send `X-Institute-Id` using that role's `ownerInstituteId`.

---

## 7. Admin and staff management

Base path: `/users`

Staff-management endpoints generally require `users.manage`.

### List users

`GET /users`

Supports:

- `page`
- `limit`
- `search`
- `sort`

Example:

`GET /users?page=1&limit=10&search=Ram`

Rows include available user details such as:

- User ID
- Name
- Email
- Mobile
- Status
- Role ID and role name
- Department assignments
- Owner/institute information

In All Institutes view, a Super Admin can list staff across institutes. Use `?instituteId=<id>` to filter to one institute.

### Get form options

`GET /users/options`

Returns roles and departments for staff/admin forms.

Use the returned role and department IDs; do not create IDs on the frontend.

### Invite or add an admin/staff member

`POST /users/invite`

Permission: `users.manage`

Request:

```json
{
  "name": "Admin Name",
  "email": "admin@example.com",
  "mobile": "9876543210",
  "roleId": "<role_id>",
  "departmentIds": []
}
```

Required:

- `name`
- `email`
- `roleId`

Optional:

- `mobile`
- `departmentIds`

The backend supports two cases:

**New user**

- Creates an invited user.
- Returns the user, an `inviteLink`, and `expiresAt`.
- The invite link is used to set the account password.

**Existing user**

- If the user does not already have access to this institute/unit, the backend can add the new access assignment.
- If the existing account is active, the response may have `inviteLink: null`.
- If the account is still invited, the setup link may be renewed.
- If the user already has access to the same owner, the backend returns `409`; update their existing access instead.

The setup link expires after 7 days and is one-time use.

### Update a user's role or department assignment

`PATCH /users/:id/access`

Request:

```json
{
  "roleId": "<role_id>",
  "departmentIds": ["<department_id>"]
}
```

Use an empty array to remove department assignment:

```json
{
  "roleId": "<role_id>",
  "departmentIds": []
}
```

A user can be assigned to at most one department through this access assignment.

### Remove institute/unit access

`DELETE /users/:id/access`

Removes the selected owner's access assignment. It does not delete the user's account.

### Generate a new setup/reset link

`POST /users/:id/setup-link`

The backend generates an invite link for an invited user or a password-reset link for an active user.

### Disable or enable an account

- `POST /users/:id/disable`
- `POST /users/:id/enable`

These operations are Super Admin-only and affect the account globally.

### Admin list in Organisation overview

Use the `admins` list returned for each institute in `GET /organisation`.

The overview distinguishes management capabilities, including:

- `canManage`: user-management capability.
- `canManageRoles`: role-management capability.

Use these values to control frontend actions. Do not infer permissions from a display label alone.

---

## 8. Institute switching and All Institutes mode

The selected institute is provided through:

`X-Institute-Id: <institute_id>`

For Super Admin's All Institutes view:

`X-Institute-Id: all`

Rules:

- `all` is supported only for Super Admin.
- All Institutes mode is read-only for tenant-scoped APIs.
- Do not send create/update/delete requests with `X-Institute-Id: all`.
- For institute-specific changes, select the institute and send its actual ID.
- For role changes in All Institutes view, use the role's `ownerInstituteId`.
- For user management in All Institutes view, use `?instituteId=<id>` when a specific institute is selected.

After changing a user's role or department assignment, make the next protected API request with the appropriate institute header. The backend resolves the current access assignment and permissions from the database.

---

## 9. Department In-charge and Clearance

A Department In-charge is assigned through the user's access assignment:

`PATCH /users/:id/access`

Example:

```json
{
  "roleId": "<department_incharge_role_id>",
  "departmentIds": ["<assigned_department_id>"]
}
```

The department must belong to the selected institute/owner. The backend supports at most one department assignment per access entry.

### Department In-charge APIs

All these endpoints require `clearance.view`, except the update endpoint which requires `clearance.act`.

| Method | Endpoint                                          | Permission       | Purpose                                 |
| ------ | ------------------------------------------------- | ---------------- | --------------------------------------- |
| GET    | `/clearance/applications/:clearanceApplicationId` | `clearance.view` | Assigned department application details |
| GET    | `/clearance/applications`                         | `clearance.view` | List clearance applications             |
| GET    | `/clearance/queue/pending-count`                  | `clearance.view` | Assigned department pending count       |
| GET    | `/clearance/queue`                                | `clearance.view` | Assigned department queue               |
| GET    | `/clearance/history`                              | `clearance.view` | Department clearance history            |
| PATCH  | `/clearance/items/:itemId`                        | `clearance.act`  | Update department clearance status      |
| GET    | `/clearance/students/:studentId`                  | `clearance.view` | Student-wise clearance status           |

The backend checks the assigned department on queue and department operations. A user cannot access another department's queue merely by changing a query parameter.

### Accounts APIs

These routes require `clearance.act`:

| Method | Endpoint                            | Purpose                |
| ------ | ----------------------------------- | ---------------------- |
| GET    | `/clearance/accounts/history`       | Accounts audit history |
| GET    | `/clearance/accounts/pending-count` | Pending dues count     |
| GET    | `/clearance/accounts/pending-dues`  | Pending dues list      |
| PATCH  | `/clearance/items/:itemId/dues`     | Update accounts dues   |

Department-scoped users cannot use institute-level Accounts operations.

### Clearance application

`POST /clearance/applications`

Permission: `tc.apply`

Use the request schema defined by the backend clearance validation. Do not assume a payload shape beyond the current frontend/backend contract.

---

## 10. Existing unit management APIs

The existing unit combine/join/rename/remove/separate APIs remain available and unchanged.

All are Super Admin-only:

| Method | Endpoint                               | Purpose                           |
| ------ | -------------------------------------- | --------------------------------- |
| POST   | `/organisation/units/preview`          | Preview combining institutes      |
| POST   | `/organisation/units`                  | Combine institutes                |
| PATCH  | `/organisation/units/:id`              | Rename unit                       |
| POST   | `/organisation/units/:id/join/preview` | Preview joining an institute      |
| POST   | `/organisation/units/:id/join`         | Add an institute to a unit        |
| POST   | `/organisation/units/:id/remove`       | Remove one institute from a unit  |
| POST   | `/organisation/units/:id/separate`     | Separate all institutes in a unit |

Do not replace or bypass these existing flows when implementing the redesigned Organisation UI.

---

## 11. Frontend integration recommendations

1. Keep the selected institute ID in the application's institute context.
2. Add `X-Institute-Id` to every institute-scoped request.
3. Use `X-Institute-Id: all` only for Super Admin read-only views.
4. Use `GET /organisation` as the main source for Organisation overview data.
5. Use `GET /users/options` to populate role and department selectors.
6. Use `GET /roles/templates` for built-in role choices.
7. Use authenticated Blob fetching for institute asset previews.
8. Use `canManage` and `canManageRoles` to control admin actions.
9. Use role permissions to show/hide role and user management screens.
10. Treat backend `403`, `409`, and validation errors as authoritative; frontend visibility checks are not security controls.
11. Refresh the relevant overview/list after successful create, update, upload, or delete operations.
12. Do not hardcode database IDs, role IDs, department IDs, or file IDs.
