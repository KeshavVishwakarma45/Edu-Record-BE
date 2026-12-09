# TC PDF HTML templates

Copy `tc-ssism.html` and `tc-ssec.html` into `src/templates/`.

## Template contract

The templates use the exact `{{key}}` placeholder format consumed by
`replaceTemplateValues(html, pdfData)`.

Placeholders currently mapped by the TC `buildPdfData()` discussed in this task:

- instituteName, instituteAddress
- universityName, universityShortCode, enrollmentLabel
- studentName, fatherName, motherName, address, mobile, category
- enrollmentNo, scholarNo, rollNo, dob, admissionDate
- courseName, branch
- reasonForLeaving, conduct
- refNo, bookSerial, approvedAt

The current HTML uses the fields needed for the two supplied paper samples and leaves out
fields that are not currently present in the described `buildPdfData()` mapping, such as
last examination, result status, division, result date, last fees paid and pending fees.
Do not invent those values. Add them only after the approved snapshot/data source is confirmed.

## Visual notes

- SSISM uses a pink paper background and maroon/navy-style ink.
- SSEC uses an off-white paper background and dark blue ink.
- Both certificates are laid out as one A4 page with the College Leaving Certificate
  and Character Certificate together.

## Before production

- The supplied photos do not include clean logo/seal/signature image assets. The templates
  therefore use a simple text monogram and printed signature labels; replace these with
  approved institute assets when available.
- Character Certificate wording is a clean draft based on the supplied physical samples.
  Confirm the exact approved SRS/institute wording before production issue.
- Verify actual A4 output with Puppeteer and adjust spacing only after rendering.
- Ensure local Noto fonts are installed/available in the deployment image if those fonts
  are required by the institute.
