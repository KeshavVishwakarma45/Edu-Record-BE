# Institutes Module (`institutes`)

## A. Module Overview

The **Institutes (`institutes`)** module defines the foundational multi-tenant and academic-structure Mongoose models: `Tenant`, `Institute`, `University`, `Affiliation`, and `Department`.

- **Primary Users:** Internal domain models consumed by `organisation`, `users`, `courses`, `students`, `inward`, `clearance`, and `tc`. (HTTP endpoints for managing institutes and departments live in the **`organisation`** module.)
- **Main Responsibilities:**
  - Defining top-level customer organisations (`Tenant`).
  - Defining individual colleges/schools (`Institute`) with immutable `shortCode` and visual asset references.
  - Defining shared university/board master records (`University`) and per-institute university links (`Affiliation`).
  - Defining per-institute clearance departments (`Department`) with `mandatory` and `order` metadata.

---

## B. Main Features

1. **Tenant Isolation Root (`Tenant`)**: Represents the society, trust, or educational group.
2. **Institute Master (`Institute`)**: Holds `shortCode` (used in TC numbering), `address`, `website`, `principalName`, `unitId`, and `File` references (`logo`, `sealImage`, `principalSignature`).
3. **University & Affiliation (`University`, `Affiliation`)**: `University` stores global board/university metadata (`shortCode`, `enrollmentLabel` printed on TCs); `Affiliation` binds an `Institute` to a `University` across `fromYear`–`toYear`.
4. **Clearance Departments (`Department`)**: Stores per-institute departments (e.g., Library, Sports, Accounts) with `mandatory` flag controlling TC clearance gating.

---

## C. Folder and File Structure

| File                                          | Responsibility                                                                     |
| --------------------------------------------- | ---------------------------------------------------------------------------------- |
| `src/modules/institutes/tenant.model.js`      | `Tenant` schema (`name`, `address`, `contact`, `plan`, `status`)                   |
| `src/modules/institutes/institute.model.js`   | `Institute` schema (`tenantId`, `name`, `shortCode`, assets, `unitId`, `settings`) |
| `src/modules/institutes/university.model.js`  | Global `University` schema (`name`, `shortCode`, `enrollmentLabel`)                |
| `src/modules/institutes/affiliation.model.js` | `Affiliation` schema linking `Institute` and `University`                          |
| `src/modules/institutes/department.model.js`  | `Department` schema (`name`, `order`, `mandatory`)                                 |

Note: `src/modules/institutes/` does not mount its own Express router; CRUD operations are exposed through `/api/v1/organisation/*` (`organisation.routes.js`).

---

## D. Architecture and Execution Flow

Models in `src/modules/institutes/` are imported by services across `organisation`, `courses`, `inward`, `clearance`, and `tc`.

---

## E. Database Models and Relationships

```mermaid
erDiagram
    Tenant ||--o{ Institute : owns
    University ||--o{ Affiliation : referenced_by
    Institute ||--o{ Affiliation : has
    Institute ||--o{ Department : has
    Institute }o--o| Unit : member_of
```

- **`Tenant`** (`tenants`): `name` (unique), `status` (`'active' | 'suspended'`). No `tenantId`.
- **`University`** (`universities`): `name`, `shortCode` (unique, uppercase), `enrollmentLabel`. Shared across tenants (no `tenantId`).
- **`Institute`** (`institutes`): Unique `{ tenantId, shortCode }`; indexed `{ tenantId, unitId }`; `tenantGuard` + `actorFields`.
- **`Affiliation`** (`affiliations`): Unique `{ tenantId, instituteId, universityId }`; `fromYear`, `toYear` (`null` = ongoing); `tenantGuard` + `actorFields`.
- **`Department`** (`departments`): Unique `{ tenantId, instituteId, name }`; `order`, `mandatory` (default `true`); `tenantGuard` + `actorFields`.

---

## F. API Documentation

No standalone routes are mounted for `institutes`. See [ORGANISATION.md](./ORGANISATION.md) for `/api/v1/organisation/institutes*` and `/api/v1/organisation/universities`.

---

## G. Permissions and Role-Based Access Control

Managed via `organisation` (Super Admin only for mutations). Read access for courses/inward/clearance uses each consuming module's permissions.

---

## H. Multi-Tenant Security

`Institute`, `Affiliation`, and `Department` enforce `tenantGuard` (`tenantId` + `instituteId`). `Tenant` and `University` are the only collections without `tenantId`.

---

## I. Validation and Error Handling

Schema-level unique indexes prevent duplicate `shortCode` per tenant, duplicate `Affiliation` per university, and duplicate `Department` names per institute.

---

## J. File Uploads / Storage

`Institute.logo`, `Institute.sealImage`, and `Institute.principalSignature` store `ObjectId` references to `File` documents managed via `/api/v1/organisation/institutes/:id/assets/:asset`.

---

## K. Important Business Logic

- `Department.mandatory` controls whether TC eligibility waits for that department's clearance (note: Accounts dues `amountDue > 0` still block TC eligibility regardless of `mandatory`).

---

## L. Inter-Module Dependencies

Consumed by `organisation`, `users`, `courses`, `inward`, `clearance`, and `tc`.

---

## M. Transactions & Data Integrity

Unique compound indexes enforce referential integrity alongside `organisation.service.js` transaction guards.

---

## N. Tests & Verification

Exercised by `tests/organisation.test.js`, `tests/courses.test.js`, `tests/clearance.test.js`, and `tests/tcApi.test.js`.

---

## O. Known Limitations / Notes

- `University` records are shared globally across tenants and seeded/managed at platform level.
