# Edu-Record Backend — Module Documentation Index

This index links to the complete developer documentation for the Edu-Record Backend architecture and every module under `src/modules/`.

## System Architecture

- [System Architecture Overview](./modules/SYSTEM_ARCHITECTURE.md) — Tech stack, request lifecycle, multi-tenant & multi-institute isolation, module dependency map, and cross-cutting security patterns.

## Module Documentation

| Module                        | Directory (`src/modules/`) | Documentation                                    | Status   | Summary                                                                  |
| ----------------------------- | -------------------------- | ------------------------------------------------ | -------- | ------------------------------------------------------------------------ |
| **Authentication**            | `auth/`                    | [AUTHENTICATION.md](./modules/AUTHENTICATION.md) | Complete | Login, password setup, `/auth/me`, logout & `tokenVersion` revocation    |
| **Users**                     | `users/`                   | [USERS.md](./modules/USERS.md)                   | Complete | Staff user CRUD, role/department assignment, setup links, status         |
| **Roles**                     | `roles/`                   | [ROLES.md](./modules/ROLES.md)                   | Complete | RBAC roles, permission catalogue, role templates, unit-shared roles      |
| **Audit**                     | `audit/`                   | [AUDIT.md](./modules/AUDIT.md)                   | Complete | Centralized security & business audit logging (`AuditLog`)               |
| **Organisation**              | `organisation/`            | [ORGANISATION.md](./modules/ORGANISATION.md)     | Complete | Super Admin institute, asset, department & unit management               |
| **Institutes**                | `institutes/`              | [INSTITUTES.md](./modules/INSTITUTES.md)         | Complete | `Tenant`, `Institute`, `University`, `Affiliation`, `Department` models  |
| **Files**                     | `files/`                   | [FILES.md](./modules/FILES.md)                   | Complete | Authenticated file metadata & private storage download delivery          |
| **Courses**                   | `courses/`                 | [COURSES.md](./modules/COURSES.md)               | Complete | Course master, pattern (`semester`/`year`), transactional delete guards  |
| **Students**                  | `students/`                | [STUDENTS.md](./modules/STUDENTS.md)             | Complete | Student CRUD, Excel import/template, photo cleanup, academic display     |
| **Inward**                    | `inward/`                  | [INWARD.md](./modules/INWARD.md)                 | Complete | University document batches, receipts (`IN_CUSTODY`), missing tracking   |
| **Documents (Legacy)**        | `documents/`               | [DOCUMENTS.md](./modules/DOCUMENTS.md)           | Complete | Legacy `Document` schema retained for referential integrity              |
| **Handover**                  | `documents/`               | [HANDOVER.md](./modules/HANDOVER.md)             | Complete | Atomic document handover, proof upload/claiming, IST history             |
| **Clearance**                 | `clearance/`               | [CLEARANCE.md](./modules/CLEARANCE.md)           | Complete | Multi-department No-Dues clearance, Accounts dues, TC locking            |
| **Transfer Certificate (TC)** | `tc/`                      | [TC.md](./modules/TC.md)                         | Complete | TC eligibility, drafts, atomic numbering, approval, Puppeteer PDF, issue |
| **Results**                   | `results/`                 | [RESULTS.md](./modules/RESULTS.md)               | Complete | Student exam results, ATKT/CGPA tracking, status summaries               |
| **Dashboard**                 | `dashboard/`               | [DASHBOARD.md](./modules/DASHBOARD.md)           | Complete | Role-aware KPIs, attention queues, recent inward & issued TCs            |
| **Reports**                   | `reports/`                 | [REPORTS.md](./modules/REPORTS.md)               | Complete | Read-only not-received documents report with IST date-only filtering     |
