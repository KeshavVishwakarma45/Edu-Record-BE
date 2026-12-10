# Edu-Record Backend — System Architecture

## 1. Overview

**Edu-Record Backend** is a multi-tenant institute record management system built with **Node.js (>=22)**, **Express 5**, **MongoDB**, and **Mongoose 9**. It manages the end-to-end academic and administrative lifecycle of students across one or more institutes under a single tenant (organisation), including:

- Organisation setup (Institutes, Units, Universities, Affiliations, Departments, and Image Assets)
- Role-Based Access Control (RBAC) and User Management
- Course & Student Master Management (with Excel bulk import and photo uploads)
- Inward University Document Batches, Receipts, and Missing-Document Tracking
- Student Document Handover with Photo & Signed Receipt Proofs
- Multi-Department & Accounts Transfer Certificate (TC) Clearance
- Transfer Certificate (TC) Workflow, Numbering Series, and Puppeteer PDF Generation
- Student Examination Results
- Role-Aware Dashboard Summaries & Read-Only Reports
- Tamper-Evident Security & Business Audit Logging

---

## 2. Technology Stack

| Layer               | Technology                                 | Version / Notes                                                                   |
| ------------------- | ------------------------------------------ | --------------------------------------------------------------------------------- |
| Runtime             | Node.js                                    | `>=22` (ESM `"type": "module"`)                                                   |
| Web Framework       | Express                                    | `^5.3.0`                                                                          |
| Database & ODM      | MongoDB + Mongoose                         | `^9.11.4` (replica set required for multi-doc transactions)                       |
| Validation          | Joi                                        | `^18.3.1`                                                                         |
| Authentication      | `jsonwebtoken` + `bcrypt`                  | JWT HS256 (`tokenVersion` invalidation), bcrypt cost via `BCRYPT_ROUNDS`          |
| File Uploads        | `multer`                                   | Memory-buffered uploads stored locally in `UPLOAD_DIR` via `src/utils/storage.js` |
| Excel Processing    | `exceljs`                                  | `.xlsx` template generation & import with ZIP-bomb guards                         |
| PDF Generation      | `puppeteer`                                | Official TC PDF rendering from HTML templates                                     |
| Security Middleware | `helmet`, `cors`, `express-rate-limit`     | HTTP security headers, origin whitelist, auth/import/PDF rate limiting            |
| Testing             | Jest + Supertest + `mongodb-memory-server` | Integration & unit tests                                                          |

---

## 3. Application Bootstrap & Middleware Pipeline

### Entry Point (`src/server.js` & `src/app.js`)

1. `src/server.js` connects to MongoDB via `connectDB()` (`src/config/db.js`, 10s server selection timeout, verifies replica set via `hello.setName` so `withTransaction` works), starts Express on `env.PORT`, and registers `SIGINT`/`SIGTERM` graceful shutdown (`closePdfBrowser()` + `disconnectDB()`).
2. `src/app.js` configures:
   - `helmet()` security headers
   - `cors()` with configured origin
   - `express.json({ limit: '1mb' })`
   - `cookieParser()`
   - `morgan` HTTP logging
   - `/api/v1` router with `Cache-Control: no-store` on all API responses
   - `/api/v1/health` health check endpoint (`{ status: 'ok' }`)
   - 15 mounted module routers under `/api/v1`:
     - `/auth`, `/courses`, `/students`, `/clearance`, `/files`, `/organisation`, `/roles`, `/users`, `/handover`, `/inward-batches/pending`, `/inward-batches`, `/reports`, `/results`, `/tcs`, `/dashboard`
   - `notFound` and `errorHandler` middleware

### Standard Request Lifecycle

Every protected route follows a deterministic middleware chain:

```text
Request
  -> auth (JWT verification + active user + tokenVersion check -> populates req.user)
  -> tenantScope / organisationScope (resolves tenantId, instituteId, or allInstitutes mode)
  -> requirePermission / requireAnyPermission / requireSuperAdmin / requireNotSuperAdmin
  -> rateLimiter (where applicable: login, import, TC PDF)
  -> multer upload (where applicable: image / PDF / Excel)
  -> validate({ params, query, body }) (Joi validation)
  -> controller (thin wrapper delegating to service and calling sendSuccess / streaming binary)
  -> service (business rules, transactions, findScopedOr404, audit logging)
  -> errorHandler (converts ApiError / Mongoose / Multer errors into standard JSON error envelope)
```

---

## 4. Multi-Tenant & Multi-Institute Architecture

Edu-Record enforces strict **two-level isolation**:

1. **Tenant (`tenantId`)**: Top-level organisation boundary. Every domain model attaches `tenantGuard` (`src/utils/tenantGuard.js`) which enforces `tenantId` on queries.
2. **Institute (`instituteId`)**: Individual college/school inside a tenant.
   - `tenantScope` (`src/middleware/tenantScope.js`) validates `X-Institute-Id` (or user's `defaultInstituteId`).
   - **Super Admin** (`user.isSuperAdmin === true`) can pass `X-Institute-Id: all` (`req.allInstitutes = true`) for cross-institute read views, or target a specific institute within their `tenantId`.
   - **Organisation routes** (`/api/v1/organisation/*`) use `organisationScope`, which binds `req.tenantId` without requiring a single institute.
   - **Units (`Unit`)**: Institutes combined into a Unit share Roles and Staff (`instituteIds[]`), while still preserving per-institute `instituteId` data isolation on records.

### Scoped Helpers

- `scoped(req)` builds `{ tenantId, instituteId }` (or `{ tenantId }` when `req.allInstitutes` is true).
- `findScopedOr404(req, Model, id, label)` fetches by `_id` + `tenantId` first; if the record exists in another institute of the same tenant that the user cannot access, it logs `ACCESS_DENIED_RECORD` to `AuditLog` and returns `404` (preventing cross-institute existence leaks).

---

## 5. Module Dependency Map

```mermaid
flowchart TD
    Auth[auth] --> Users[users]
    Auth --> Audit[audit]
    Org[organisation] --> Inst[institutes]
    Org --> Roles[roles]
    Org --> Files[files]
    Users --> Roles
    Users --> Inst
    Students[students] --> Courses[courses]
    Students --> Files
    Inward[inward] --> Inst
    Inward --> Courses
    Inward --> Students
    Inward --> Files
    Handover[documents / handover] --> Inward
    Handover --> Students
    Handover --> Files
    Clearance[clearance] --> Students
    Clearance --> Inst
    Clearance --> TC[tc]
    TC --> Students
    TC --> Courses
    TC --> Clearance
    TC --> Inst
    TC --> Files
    Results[results] --> Students
    Results --> Courses
    Dashboard[dashboard] --> Students
    Dashboard --> Inward
    Dashboard --> Clearance
    Dashboard --> TC
    Reports[reports] --> Inward
    Reports --> Courses
    Reports --> Students
```

---

## 6. Cross-Cutting Security & Data Integrity Patterns

- **Atomic Transactions (`withTransaction`)**: Multi-document state changes (student soft-delete race check, handover proof claiming, clearance updates + TC locking, TC approval/issuance/cancellation, inward batch creation/receipts, organisation unit combine/separate) execute inside MongoDB sessions.
- **Audit Trail (`audit()` in `src/utils/audit.js`)**: Records security events (`LOGIN_FAILED`, `ACCESS_DENIED_RECORD`, `PERMISSION_DENIED`) and business mutations inside `AuditLog`.
- **Soft Delete**: `Student`, `Course`, and `User` (`isActive: false`) preserve historical integrity for TCs, handovers, and audit logs rather than hard-deleting referenced records.
- **Actor Tracking (`actorFields`)**: Mongoose plugin automatically tracks `createdBy` and `updatedBy` references.
- **Safe File Storage (`src/utils/storage.js`)**: Uploaded binaries are never exposed via static file serving; all downloads go through `GET /api/v1/files/:id` with full auth, tenant scope, and magic-byte/MIME validation.
