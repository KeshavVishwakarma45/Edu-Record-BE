# Authentication Module (`auth`)

## A. Module Overview

The **Authentication (`auth`)** module handles user authentication, JWT access-token issuance, password-setup/reset flows for newly created or reset users, and authenticated session self-inspection (`/auth/me`) and logout (`/auth/logout`).

- **Primary Users:** All system users (Super Admin, Admin, Principal, Exam Clerk, TC Clerk, Accounts, Department In-charge).
- **Main Responsibilities:**
  - Credential verification (`email` + `password` via `bcrypt`).
  - Brute-force protection (`loginLimiter`).
  - Account-setup / password-reset token generation and consumption.
  - Stateless JWT issuance paired with server-side `tokenVersion` revocation.
  - Audit logging of authentication events (`LOGIN_SUCCESS`, `LOGIN_FAILED`, `PASSWORD_SET`, `LOGOUT`).

---

## B. Main Features

1. **Email & Password Login (`POST /auth/login`)**
   - Normalizes email (`trim`, `lowercase`), checks `User` active status (`isActive === true`), verifies password hash with `bcrypt.compare`, and issues a signed JWT containing `{ userId, tenantId, tokenVersion }`.
   - Returns sanitized user profile, resolved institutes, and effective permission list.
   - Logs `LOGIN_FAILED` (for unknown user, inactive user, or wrong password) and `LOGIN_SUCCESS`.
2. **Account Setup / Password Reset (`POST /auth/setup-password`)**
   - Consumes a one-time, time-limited setup token (hashed in DB via SHA-256) to set a new password, clears the setup token fields, increments `tokenVersion` to invalidate older JWTs, and logs `PASSWORD_SET`.
3. **Current User Profile (`GET /auth/me`)**
   - Returns the authenticated user's profile, tenant info, assigned institutes, roles, and resolved permissions.
4. **Logout (`POST /auth/logout`)**
   - Increments `user.tokenVersion` in MongoDB so the current access token (and any other active sessions for that user) is immediately rejected by `auth` middleware, and logs `LOGOUT`.

---

## C. Folder and File Structure

| File                                  | Responsibility                                                   |
| ------------------------------------- | ---------------------------------------------------------------- |
| `src/modules/auth/auth.routes.js`     | Express routes for `/login`, `/setup-password`, `/me`, `/logout` |
| `src/modules/auth/auth.controller.js` | Request/response handlers calling `auth.service.js`              |
| `src/modules/auth/auth.service.js`    | Login, setup-password, me, and logout business logic             |
| `src/modules/auth/auth.validation.js` | Joi schemas (`loginSchema`, `setupPasswordSchema`)               |
| `src/middleware/auth.js`              | JWT bearer verification, `isActive` check, `tokenVersion` check  |
| `src/middleware/rateLimit.js`         | `loginLimiter` brute-force rate limiter                          |
| `src/utils/setupLink.js`              | Generates hashed setup tokens and expiry timestamps              |

---

## D. Architecture and Execution Flow

```text
POST /api/v1/auth/login
  -> loginLimiter (rate limit per IP)
  -> validate({ body: loginSchema })
  -> controller.login
  -> service.login (find active user -> bcrypt.compare -> sign JWT -> audit -> return user + token)

GET /api/v1/auth/me & POST /api/v1/auth/logout
  -> auth (verify Bearer JWT -> load active User -> verify tokenVersion === user.tokenVersion)
  -> controller.me / controller.logout
```

Note: `auth` routes do **not** run `tenantScope` because login/me/logout operate at the user/identity level (before or independent of selecting a specific `X-Institute-Id`).

---

## E. Database Models and Relationships

This module operates directly on the **`User`** model (`users` collection, defined in `src/modules/users/user.model.js`) and writes to **`AuditLog`** (`auditLogs` collection).

Key `User` fields used by `auth`:

- `email` (String, lowercase, unique per tenant/index)
- `passwordHash` (String, `select: false` by default)
- `isActive` (Boolean)
- `tokenVersion` (Number, default `0` — incremented on logout / password set / role-or-status changes)
- `setupTokenHash` (String, `select: false`)
- `setupTokenExpiresAt` (Date)
- `isSuperAdmin` (Boolean)
- `tenantId` (ObjectId -> `Tenant`)
- `instituteIds`, `roleIds`, `departmentIds`

---

## F. API Documentation

Base path: `/api/v1/auth`

| Method | Endpoint          | Auth | Permission              | Request Body          | Success Response        | Errors              | Description                             |
| ------ | ----------------- | ---- | ----------------------- | --------------------- | ----------------------- | ------------------- | --------------------------------------- |
| `POST` | `/login`          | No   | Public (`loginLimiter`) | `{ email, password }` | `200` `{ token, user }` | `400`, `401`, `429` | Authenticate user and issue JWT         |
| `POST` | `/setup-password` | No   | Public                  | `{ token, password }` | `200` `{ message }`     | `400`, `401`        | Set password using one-time setup token |
| `GET`  | `/me`             | Yes  | Any authenticated user  | —                     | `200` `{ user }`        | `401`               | Get current authenticated user context  |
| `POST` | `/logout`         | Yes  | Any authenticated user  | —                     | `200` `{ message }`     | `401`               | Revoke active JWTs via `tokenVersion`   |

### Example: Login Request & Response

```json
// POST /api/v1/auth/login
{
  "email": "admin@college.edu",
  "password": "StrongPassword@123"
}
```

```json
// 200 OK
{
  "success": true,
  "data": {
    "token": "<jwt-access-token>",
    "user": {
      "id": "665f1a...",
      "name": "Institute Admin",
      "email": "admin@college.edu",
      "isSuperAdmin": false,
      "tenantId": "665f01..."
    }
  }
}
```

---

## G. Permissions and Role-Based Access Control

- `/login` and `/setup-password` are public (unauthenticated).
- `/me` and `/logout` require a valid JWT (`auth` middleware) and have no extra `requirePermission` gate.
- `auth` middleware rejects tokens when:
  - Header `Authorization: Bearer <token>` is missing or malformed (`401`).
  - JWT signature or expiry fails (`401`).
  - User does not exist or `isActive === false` (`401`).
  - `payload.tokenVersion !== user.tokenVersion` (`401` — prevents use of logged-out or pre-password-reset tokens).

---

## H. Multi-Tenant Security

- The JWT embeds `tenantId` and `userId`.
- `auth` middleware loads the authoritative `User` record from MongoDB and attaches `req.user`, ensuring tenant membership cannot be spoofed by client headers.

---

## I. Validation and Error Handling

- `loginSchema`: `email` (valid email, required), `password` (string, required).
- `setupPasswordSchema`: `token` (string, required), `password` (string matching password policy, required).
- Invalid credentials return `401 Unauthorized` without leaking whether the email exists.

---

## J. File Uploads / Storage

Not applicable.

---

## K. Important Business Logic

- **Immediate Token Revocation (`tokenVersion`)**: Because JWTs are stateless, logging out or resetting a password increments `user.tokenVersion`. Every subsequent API call with an older token fails `payload.tokenVersion !== user.tokenVersion` in `src/middleware/auth.js`.
- **Setup Links (`src/utils/setupLink.js`)**: Raw setup tokens are returned/sent out-of-band while only their SHA-256 hash is persisted on the `User` document.

---

## L. Inter-Module Dependencies

- **Users (`users`)**: Reads/updates `User` records.
- **Roles (`roles`) & Institutes (`institutes`)**: Resolves roles/permissions/institutes for `/login` and `/me`.
- **Audit (`audit`)**: Logs `LOGIN_SUCCESS`, `LOGIN_FAILED`, `PASSWORD_SET`, `LOGOUT`.

---

## M. Transactions & Data Integrity

- Setup-password atomically clears `setupTokenHash` / `setupTokenExpiresAt`, sets `passwordHash`, and increments `tokenVersion` so a setup link cannot be replayed.

---

## N. Tests & Verification

- Covered by `tests/auth.test.js` and `tests/rbac.test.js` (login, invalid credentials, inactive users, setup-password, tokenVersion revocation on logout).

---

## O. Known Limitations / Notes

- Access tokens are short-lived Bearer JWTs without a separate refresh-token endpoint; re-authentication is performed via `/auth/login`.
