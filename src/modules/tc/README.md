# Transfer Certificate workflow

The controller keeps its public imports through `tc.service.js`, which re-exports the smaller
services. Keep each business area isolated:

- `tc.drafts.service.js`: eligibility, preview, draft creation, listing and editing.
- `tc.workflow.service.js`: submit, reject, series setup, cancellation and history.
- `tc.approval.service.js`: Principal approval and atomic number allocation.
- `tc.issue.service.js`: final hand-over and Student Master update.
- `tc.pdf.service.js`: safe, rate-limited PDF generation.
- `tc.helpers.js`: scoped lookups, clearance checks and HTML-safe template rendering.

## Number series setup

A user with `setup.manage` configures the next value in the physical register using
`POST /api/v1/tcs/series`. For a Ref series, provide `kind: "ref"` and the institute's course
short code. For a book serial, provide `kind: "serial"`. `nextNumber` means the **next value to
allocate**, not the last value already printed. `year: null` means a continuous series.

The seed script inserts only the values confirmed in the supplied review: SSISM B.Com Ref 496,
SSISM book serial 1305, and SSEC book serial 53. It uses `$setOnInsert`, so rerunning the seed
never resets a live counter. Other course Ref series must be configured from the physical books
before those courses can be approved.

## Cancellation

`POST /api/v1/tcs/:id/cancel` requires `tc.approve` and a cancellation reason. Approved and issued
TCs can be cancelled. The TC's Ref number and book serial remain on the cancelled record and are
never returned to the counter. If an issued TC is cancelled, the student's previous status is
restored from the approval snapshot only when the Student Master still points to that exact TC.

## PDF templates

`src/templates/tc-ssism.html` and `src/templates/tc-ssec.html` use local Noto fonts. The renderer
uses Puppeteer's headless shell with its sandbox enabled, JavaScript disabled, and all network
requests blocked. The PDF route requires `tc.issue`, is rate-limited, reuses one sandboxed browser, runs at most two jobs concurrently and caps the waiting queue at ten jobs. The install config skips the full Chrome download and keeps Puppeteer's headless shell.

The Character Certificate paragraph in the starter templates is provisional. Replace it with the
exact approved SRS section 6 wording and verify the physical book layout, logo, seal and Principal
signature with the institute before production issue.

## Code-review migration

Before deploying the TC numeric `bookSerial` field and the active-TC / inward expected-row unique indexes, back up the database and run `npm run migrate:shivam-fixes` against staging. The migration refuses to renumber duplicate official records; duplicate groups must be reviewed manually.
