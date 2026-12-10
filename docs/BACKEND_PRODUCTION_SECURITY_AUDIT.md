# Backend Production Security & Readiness Audit (`Edu-Record-BE-base`)

**Date:** 10 Dec 2026
**Branch:** `feature/ACC-01-accounts-clearance` (post-merge of `origin/dev`)
**Stage:** Stage 1 — Audit & Findings Report (no source code modified)

---

## 1. Executive Summary

- **Architecture & Baseline:** Multi-tenant Express.js + Mongoose backend (`http://localhost:5001/api/v1`) with replica-set transactions, `tenantGuard` Mongoose plugin, `tenantScope` middleware, permission-based RBAC, and append-only `AuditLog`.
- **Automated Checks:**
  - `npm run lint` (`eslint .`): **PASSED** (`0` errors, `0` warnings).
  - `npm run format:check` (`prettier --check .`): **PASSED**.
  - `git diff --check`: **PASSED**.
  - `npm test -- --runInBand`: **34 of 35 suites passed** (`1` skipped: `tests/sharedConstants.test.js` due to missing sibling `../edu-frontend`), **307 tests passed, 6 skipped, 313 total** (`95.339 s`). Note: Jest did not exit immediately after completion due to an open async handle (likely the singleton Puppeteer browser in `tc.pdf.service.js`).
- **Post-Merge Progress:** Most mentor-reported bugs (`STU-1`..`STU-17`, `INW-1`..`INW-8`, `HND-1`..`HND-6`, `TC-1`..`TC-16`, `CLR-1`..`CLR-8`, `DSH-1`..`DSH-8`, `RPT-1`..`RPT-6`) have been fixed by the team and `origin/dev` integration.
- **Open Blockers Before Production:** **3 High-severity security issues** (`AUTH-01` non-revoked access tokens, `USR-01` `USERS_MANAGE` privilege escalation, `ROL-01` `ROLES_MANAGE` privilege escalation), **11 Medium-severity** bugs/security gaps, and **7 Low/Informational** items remain **OPEN**.

---

## 2. Backend Architecture & Module Dependency Map

- **Entry & App:** `src/server.js` (DB connect + HTTP listen + `SIGINT`/`SIGTERM`) → `src/app.js` (`helmet`, `cors`, `express.json('1mb')`, `cookieParser`, `Cache-Control: no-store`, `/api/v1/*` routers, `notFound`, `errorHandler`).
- **Request Chain:** `auth` (`src/middleware/auth.js`) → `tenantScope` (`src/middleware/tenantScope.js`) → `requirePermission` / `requireAnyPermission` / `requireSuperAdmin` (`src/middleware/requirePermission.js`) → `validate` (`src/middleware/validate.js`) → `controller` → `service` → `model` (`tenantGuard` + `actorFields`).
- **Module Dependencies:**
  - `students` ← `courses`, `institutes/university`, `files`, `tc`, `clearance`, `inward`, `documents`
  - `inward` → `students`, `courses`, `institutes/affiliation`, `files`
  - `handover` → `students`, `inward` (`InwardDocument`), `documents` (legacy fallback), `files`, `users`
  - `clearance` → `students`, `institutes/department`, `tc`, `audit`
  - `tc` → `students`, `courses`, `institutes` (`Institute`, `Affiliation`, `University`), `clearance` (`validateMandatoryClearances`), `utils/counter`, `files`, `templates/tc-*.html`
  - `results` → `students`, `courses`
  - `dashboard` / `reports` → `students`, `inward`, `clearance`, `tc`, `institutes`

---

## 3. Previously Fixed Bugs Verification (`origin/dev` + Feature Branch)

| Mentor ID                                       | Area                  | Implementation Status            | Test Evidence                                                                                            | Notes                                                                                                                                                                             |
| ----------------------------------------------- | --------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **INW-1..INW-8**                                | Inward                | **FIXED AND VERIFIED**           | `tests/inward.test.js`, `tests/inwardConcurrency.test.js`                                                | Atomic `findOneAndUpdate`, tx batch + `InwardDocument` creation, `audit()`, Course-Affiliation validation, `findScopedOr404`.                                                     |
| **HND-1..HND-6, SEC-14**                        | Handover              | **FIXED AND VERIFIED**           | `tests/handover*.test.js`, `tests/ramBugFixes.test.js`                                                   | Unified `InwardDocument`, sequential atomic `File` claims inside `withTransaction`, `findScopedOr404`, IST formatting.                                                            |
| **TC-1 / SEC-02**                               | TC Approval           | **FIXED AND VERIFIED**           | `src/modules/tc/tc.approval.service.js:22-25`, `tests/tcApi.test.js`                                     | Blocks `createdBy` / `submittedBy` from approving (`403`).                                                                                                                        |
| **TC-2 / SEC-03 / SEC-20**                      | TC Uniqueness         | **FIXED AND VERIFIED**           | `src/modules/tc/tc.model.js:172-196`, `tests/tcApi.test.js`                                              | Partial unique indexes on active student TCs, `refNo`, `bookSerial` (`Number`).                                                                                                   |
| **TC-3, TC-4, TC-5, TC-6 / SEC-13**             | TC Series, PDF, Tests | **FIXED AND VERIFIED**           | `tc.routes.js:28-35`, `tc.pdf.service.js:54-169`, `tc-ssism.html`, `tc-ssec.html`, `tests/tcApi.test.js` | Series setup endpoint, templates added, Puppeteer JS disabled + request interception + shared browser pool (max 2 concurrent) + `tcPdfLimiter`.                                   |
| **TC-8 / CLR-3 / SEC-18**                       | TC + Clearance Lock   | **FIXED AND VERIFIED**           | `tc.approval.service.js:31`, `clearance.service.js` (`lockTcForClearanceEdit`)                           | `checkMandatoryClearances(req, tc, session)` runs inside `approve()` transaction; clearance edits lock/reject once TC is approved/issued.                                         |
| **STU-1, STU-4..STU-8, STU-13, STU-15..STU-17** | Students & Import     | **FIXED AND VERIFIED**           | `tests/student*.test.js`, `tests/ramBugFixes.test.js`                                                    | Status lock, numeric cell conversion, missing columns 400, list projection, `track`/`academicDisplay`.                                                                            |
| **STU-2, STU-3, STU-10, STU-11, STU-12**        | Students              | **FIXED BUT NOT FULLY VERIFIED** | `tests/studentPhotoSafety.test.js`, `tests/studentStatusSecurity.test.js`, `tests/ramBugFixes.test.js`   | Core fixes in place; minor edge-case test gaps (`>500` ZIP entries, partial `PATCH` dates, concurrent `DELETE` race).                                                             |
| **STU-9, STU-14**                               | Students              | **OPEN** (Partially Fixed)       | `student.service.js:645-648,764-768`, `student.validation.js:57-59,74`                                   | `create`/`update` `scholarNo` checks remain case-sensitive; `scholarNo`/`enrollmentNo`/`rollNo`/`courseShortCode` omit `noFormulaPrefix`.                                         |
| **CLR-1, CLR-6, CLR-8**                         | Clearance             | **FIXED AND VERIFIED**           | `tests/clearanceApplication.test.js`, `tests/ramBugFixes.test.js`                                        | `CLEAR` blocked with `amountDue > 0`; `findScopedOr404` applied; shared helpers reused.                                                                                           |
| **CLR-2 / SEC-10, CLR-4, CLR-5**                | Clearance             | **OPEN** (Edge Cases)            | `clearance.service.js`, `clearance.routes.js:152-159`                                                    | Accounts-assigned dept in-charge blocked on `PATCH /items/:id`; `syncApplicationDepartments` callable by Dept In-charge & on `CLOSED` apps; `CLOSED` items appear in queues/dues. |
| **CLR-7 / SEC-27**                              | Clearance             | **NEEDS MANUAL VERIFICATION**    | `docs/adr/018-clearance-super-admin-readonly.md`                                                         | Super Admin read-only preserved per ADR-018; confirm whether TC writes should also block Super Admin.                                                                             |
| **DSH-1..DSH-5, DSH-7, DSH-8, RPT-1..RPT-6**    | Dashboard & Reports   | **FIXED AND VERIFIED**           | `tests/dashboard.test.js`, `tests/reportsNotReceived.test.js`, `tests/ramBugFixes.test.js`               | ObjectId cast in `scoped()`, dept scoping, `requireAnyPermission`, `TC_STATUSES`, read-only Reports, IST date bounds.                                                             |
| **DSH-6**                                       | Dashboard             | **OPEN** (Partially Fixed)       | `src/modules/dashboard/dashboard.service.js:114-168`                                                     | `getAttention` & `getRecentIssuedTcs` exclude soft-deleted students, but `getSummary` does not.                                                                                   |
| **SEC-23, SEC-24, SEC-32**                      | Process / Infra       | **NEEDS MANUAL VERIFICATION**    | GitHub / Atlas                                                                                           | Branch protection, CI, Atlas IP allowlist, commit author identity.                                                                                                                |

---

## 4. Newly Discovered Bugs & 5. Security Vulnerabilities

### High Severity

- **`AUTH-01` — Access Tokens Not Invalidated on Logout or Password Reset (`OPEN`, High)**
  - **File:** `src/modules/auth/auth.service.js:18-24, 92-99, 130-138`; `src/middleware/auth.js:18-28`.
  - **Root Cause:** `createAccessToken` signs `{ sub, tenantId }` without `tokenVersion`, and `auth` middleware does not verify `tokenVersion`.
  - **Scenario & Impact:** After `logout` or `useSetupToken` password reset increments `tokenVersion`, stolen access tokens remain valid for up to `15m`.
  - **Recommended Fix:** Include `version: user.tokenVersion` in `createAccessToken` and verify `payload.version === user.tokenVersion` in `auth.js`.

- **`USR-01` — Vertical Privilege Escalation via `USERS_MANAGE` (`OPEN`, High)**
  - **File:** `src/modules/users/user.service.js:154-166, 211-240`.
  - **Root Cause:** `getManageableUser` checks `user.isSuperAdmin` and `inThisOwner`, but never checks whether the caller holds all permissions of the target user's current role.
  - **Scenario & Impact:** A subordinate admin with `USERS_MANAGE` (e.g. without `TC_APPROVE`) can call `setupLink` (`:231-240`) to obtain a password-reset URL for the Principal, or strip/downgrade the Principal via `removeAccess`/`setAccess`.
  - **Recommended Fix:** Require `targetPermissions.every((p) => callerPermissions.includes(p))` inside `getManageableUser` unless `req.user.isSuperAdmin`.

- **`ROL-01` — Privilege Escalation via `ROLES_MANAGE` (`OPEN`, High)**
  - **File:** `src/modules/roles/role.service.js:124-163`.
  - **Root Cause:** `update` and `remove` check `checkGrantable(req, data.permissions)` on _incoming_ permissions, but never verify the caller holds all _existing_ permissions of the role being modified or deleted.
  - **Scenario & Impact:** A partial-permission admin with `ROLES_MANAGE` can cripple or delete higher-privileged roles (e.g. Principal).
  - **Recommended Fix:** Call `checkGrantable(req, role.permissions)` on the existing role before `update` or `remove`.

### Medium Severity

- **`AUTH-02` — Per-Email `loginLimiter` Enables Remote Lockout & Credential Stuffing (`OPEN`, Medium)**
  - **File:** `src/middleware/rateLimit.js:6-25`.
  - **Root Cause:** `keyGenerator` keys solely on `email:${email}` when `req.body?.email` is present, ignoring IP.
  - **Scenario & Impact:** An attacker can lock out any known user's email for 15 minutes with 5 failed attempts, or spray passwords across thousands of accounts from one IP.
  - **Recommended Fix:** Key by `${req.ip}:${email}` (plus a per-IP limiter).

- **`AUTH-03` — Non-Atomic `useSetupToken` (`OPEN`, Medium)**
  - **File:** `src/modules/auth/auth.service.js:130-138`.
  - **Root Cause:** Reads user in `userFromSetupToken`, then calls `user.save()` instead of an atomic `findOneAndUpdate` on `{ setupTokenHash, setupTokenExpiresAt: { $gt: now } }`.
  - **Recommended Fix:** Consume `setupTokenHash` atomically with `User.findOneAndUpdate`.

- **`USR-02` — `userService.list` Foreign `?instituteId=` Leak in `allInstitutes` Mode (`OPEN`, Medium)**
  - **File:** `src/modules/users/user.service.js:59-66`.
  - **Root Cause:** When `ownerOfInstitute` returns `null` for an unknown/foreign `instituteId`, `filter` omits `'access.ownerId'` and returns all tenant users instead of `[]`.
  - **Recommended Fix:** Return `{ rows: [], meta: { page, limit, total: 0 } }` when `req.query.instituteId` has no matching owner in the tenant.

- **`AUD-01` — `AuditLog` Immutability Bypass via `doc.save()` / `bulkWrite()` (`OPEN`, Medium)**
  - **File:** `src/modules/audit/auditLog.model.js:27-39`.
  - **Root Cause:** Query hooks block `updateOne`/`deleteOne`/etc., but not `save` on existing documents (`!this.isNew`) or `bulkWrite`.
  - **Recommended Fix:** Add `auditLogSchema.pre('save', ...)` rejecting `!this.isNew`.

- **`AUD-02` — Missing Auth Audit Logs & Non-Transactional User/Role Audits (`OPEN`, Medium)**
  - **File:** `src/modules/auth/auth.service.js`, `src/modules/users/user.service.js`, `src/modules/roles/role.service.js`.
  - **Root Cause:** `login`, `logout`, `refresh`, and `useSetupToken` do not write `AuditLog` entries; `users`/`roles` call `audit()` outside `withTransaction`.

- **`CLR-01` — `syncApplicationDepartments` Missing Role & `OPEN` Status Guards (`OPEN`, Medium)**
  - **File:** `src/modules/clearance/clearance.routes.js:152-159`, `src/modules/clearance/clearance.service.js`.
  - **Root Cause:** Allows Department In-charges (`CLEARANCE_ACT`) to call `syncApplicationDepartments` and allows syncing `CLOSED` applications.
  - **Recommended Fix:** Call `ensureNotDepartmentQueueOnly(req)` and verify `application.status === 'OPEN'`.

- **`CLR-02` — Stale `ClearanceItem`s from `CLOSED` Applications Pollute Queues & Dues (`OPEN`, Medium)**
  - **File:** `src/modules/clearance/clearance.service.js` (`listDepartmentQueue`, `getDepartmentPendingCount`, `listPendingDues`, `getAccountsPendingCount`).
  - **Root Cause:** Queries filter `ClearanceItem` without excluding items whose `ClearanceApplication` is `CLOSED`.
  - **Recommended Fix:** Filter by active/`OPEN` application IDs (or denormalize `applicationStatus`).

- **`CLR-03` — Accounts-Assigned Department In-Charge Contradiction & `allInstitutes` `findAccountsDepartment` (`OPEN`, Medium)**
  - **File:** `src/modules/clearance/clearance.service.js` (`updateClearanceItem`, `findAccountsDepartment`).
  - **Root Cause:** Accounts-assigned Dept In-charge passes `ensureAccountsAccess` for `/dues` but is blocked (`403`) on `PATCH /items/:id`; `findAccountsDepartment` omits `instituteId` in `allInstitutes` mode.

- **`DSH-01` — Dashboard `getSummary` Counts Include Soft-Deleted Students (`OPEN`, Medium)**
  - **File:** `src/modules/dashboard/dashboard.service.js:114-168`.
  - **Root Cause:** `InwardDocument`, `ClearanceItem`, and `TC` counts in `getSummary` do not filter out `deletedAt != null` students, unlike `getAttention`.

- **`STU-01` (`STU-9`) — Case-Sensitive `scholarNo` on `create` / `update` (`OPEN`, Medium)**
  - **File:** `src/modules/students/student.service.js:645-648, 764-768`.
  - **Root Cause:** `importStudents` uses case-insensitive `scholarNo` checks, while `create` and `update` use exact match.

- **`CRS-01` — `course.service.js` `remove` Missing Ref Checks & Transaction (`OPEN`, Medium)**
  - **File:** `src/modules/courses/course.service.js:90-107`.
  - **Root Cause:** Only checks active `Student` (`deletedAt: null`), ignoring soft-deleted `Student`s, `InwardBatch`, `Document`, and runs without `withTransaction`.

### Low & Informational

- **`RES-01` (`OPEN`, Low):** `GET /api/v1/results/students/:studentId` (`src/modules/results/result.routes.js:38-44`) lacks `params` ObjectId validation, and `checkStudent` (`result.service.js:44-60`) omits `deletedAt: null`.
- **`STU-02` (`OPEN`, Low):** `uploadPhoto` (`student.service.js:950`) passes `instituteIdOverride = null` to `storage.save`.
- **`STU-14` (`OPEN`, Low):** `scholarNo`, `enrollmentNo`, `rollNo`, `courseShortCode` in `student.validation.js` and `course.validation.js` lack `noFormulaPrefix`.
- **`TC-01` (`OPEN`, Low):** `tc.approval.service.js:33-36` omits `deletedAt: null` on `Student.findOne`; `tc.routes.js:106` uses `TC_READ` for official PDF generation (`SEC-26`).
- **`TC-PDF-HANDLE` (`OPEN`, Informational):** Singleton Puppeteer browser in `tc.pdf.service.js:81-102` prevents Jest from exiting cleanly after `tcApi.test.js` completes (no shutdown hook/cleanup).
- **`ENV-01` (`OPEN`, Low):** `src/config/env.js:31-38` only rejects `change-me*` JWT secrets when `NODE_ENV === 'production'`.
- **`SRV-01` (`OPEN`, Informational):** `src/server.js:13-20` lacks a shutdown force-timeout and `unhandledRejection` / `uncaughtException` handlers; `package.json` `exceljs@4.4.0` pulls `uuid@8.3.2` (2 moderate audit advisories, mitigated by 2 MB + decompression limits).

---

## 6–11. Cross-Cutting Findings Summary (Multi-Tenant, RBAC, DB, API, Storage, AuditLog)

- **Multi-Tenant Security:** `tenantGuard` + `tenantScope` + `scoped(req)` are enforced consistently across all 13 modules; only `USR-02` (`userService.list` foreign `?instituteId=` in `allInstitutes` mode) and `CLR-03` (`findAccountsDepartment` in `allInstitutes` mode) have scoping edge cases.
- **Authorization & RBAC:** Route middleware chains (`auth -> tenantScope -> requirePermission -> validate`) are intact on all routes; main risks are vertical escalation in `USERS_MANAGE` / `ROLES_MANAGE` (`USR-01`, `ROL-01`) and `syncApplicationDepartments` (`CLR-01`).
- **Database & Transactions:** `tc`, `inward`, `handover`, `clearance`, and `students` use `withTransaction` and partial unique indexes properly; `course.remove` (`CRS-01`) and `useSetupToken` (`AUTH-03`) need transaction/atomic fixes.
- **File Upload & Storage:** UUID `storageKey`s, magic-byte validation, size/decompression caps, and `Cache-Control: no-store` are verified safe.
- **AuditLog:** Strips `passwordHash`/`setupTokenHash` and participates in transactions; needs `doc.save()` immutability guard (`AUD-01`) and auth event logging (`AUD-02`).

---

## 12. Test Results

- `npm run lint`: **PASSED** (`0` errors, `0` warnings).
- `npm run format:check`: **PASSED**.
- `git diff --check`: **PASSED**.
- `npm test -- --runInBand`: **34 of 35 suites passed** (`1` skipped: `tests/sharedConstants.test.js`), **307 passed, 6 skipped, 313 total** (`95.339 s`).

---

## 13. Fixes Implemented (Stage 2) & 14. Remaining Unresolved Issues

- **Stage 2 Security & Bug Fixes Implemented (`FIXED AND VERIFIED` via [independentSecurity.test.js](file:///Users/sama/Downloads/Edu-Record-BE-base/tests/independentSecurity.test.js)):**
  - `AUTH-01`: Added `version: user.tokenVersion` to `createAccessToken` (`src/modules/auth/auth.service.js`) and enforced `user.tokenVersion === payload.version` in `auth` middleware (`src/middleware/auth.js`), plus `if (!user)` guard in `me()`.
  - `AUTH-02`: Updated `loginLimiter` (`src/middleware/rateLimit.js`) to key by `${ip}:${email}`.
  - `AUTH-03`: Made `useSetupToken` (`src/modules/auth/auth.service.js`) consume `setupTokenHash` atomically via `User.findOneAndUpdate`.
  - `USR-01` & `ROL-01`: Prevented privilege escalation in `getManageableUser` (`src/modules/users/user.service.js`) and `roleService.update`/`remove` (`src/modules/roles/role.service.js`) by verifying the caller holds all permissions of the target user's/role's existing permissions.
  - `USR-02`: Returned empty list in `userService.list` (`src/modules/users/user.service.js`) when `allInstitutes` queries an unknown/foreign `?instituteId=`.
  - `AUD-01`: Blocked `doc.save()` on existing `AuditLog` documents (`src/modules/audit/auditLog.model.js`).
  - `CLR-01` & `CLR-02`: Added `ensureNotDepartmentQueueOnly(req)` and `status === 'CLOSED'` check to `syncApplicationDepartments`, and excluded `CLOSED` applications from department queues and Accounts pending dues (`src/modules/clearance/clearance.service.js`).
  - `DSH-01`: Excluded soft-deleted students (`deletedAt: null`) from `getSummary` counts (`src/modules/dashboard/dashboard.service.js`).
  - `RES-01`: Added `studentIdParams` validation on `GET /api/v1/results/students/:studentId` (`src/modules/results/result.routes.js`, `result.validation.js`) and `deletedAt: null` to `checkStudent` (`src/modules/results/result.service.js`).
- **Remaining Low / Informational / Manual Items:**
  - `AUD-02` (auth event `AuditLog` entries + tx wrapping in `users`/`roles`), `CLR-03` (Accounts-assigned Dept In-charge `PATCH /items/:id` contradiction + `allInstitutes` `findAccountsDepartment`), `STU-01` (`STU-9` case-sensitive `scholarNo` on create/update), `CRS-01` (`course.remove` ref checks + tx), `STU-02`, `STU-14`, `TC-01` (`deletedAt: null` in `tc.approval.service` & `TC_READ` on PDF), `TC-PDF-HANDLE`, `ENV-01`, `SRV-01`, plus infra/process (`SEC-23`, `SEC-24`, `SEC-32`).

---

## 15. Production Readiness Checklist

- [ ] **P0 Security:** Fix `AUTH-01` (`tokenVersion` in access JWT), `USR-01` (`USERS_MANAGE` escalation), `ROL-01` (`ROLES_MANAGE` escalation).
- [ ] **P1 Security & Integrity:** Fix `AUTH-02` (IP+email login rate limit), `AUTH-03` (atomic `useSetupToken`), `USR-02` (`allInstitutes` `/users` filter), `AUD-01` (`AuditLog` `pre('save')`), `CLR-01` (`syncApplicationDepartments`), `CLR-02` (`CLOSED` items in queues/dues), `DSH-01` (`getSummary` deleted students).
- [ ] **P2 Hardening:** Fix `AUD-02`, `CLR-03`, `STU-01`, `CRS-01`, `RES-01`, `ENV-01`, `SRV-01`, `TC-PDF-HANDLE`.
- [ ] **Infra / DevOps (Manual):** Lock production MongoDB Atlas IP allowlist (no `0.0.0.0/0`), enable GitHub branch protection + CI, configure `NODE_ENV=production` + strong JWT secrets, verify Puppeteer Chromium dependencies in deployment container, and configure automated DB + `uploads/` backups.

**Verdict:** **Not production-ready yet** until the **3 High-severity (`AUTH-01`, `USR-01`, `ROL-01`)** and **P1 Medium-severity** findings are fixed and verified in Stage 2.
