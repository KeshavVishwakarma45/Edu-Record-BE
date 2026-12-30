import { env } from './env.js';

const instituteHeaderParam = { $ref: '#/components/parameters/InstituteIdHeader' };
const idPathParam = {
  in: 'path',
  name: 'id',
  required: true,
  schema: { type: 'string', example: '665f1a2b3c4d5e6f7a8b9c0d' },
};
const pageQueryParams = [
  { in: 'query', name: 'page', schema: { type: 'integer', minimum: 1, default: 1 } },
  {
    in: 'query',
    name: 'limit',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  },
  { in: 'query', name: 'search', schema: { type: 'string' } },
  { in: 'query', name: 'sort', schema: { type: 'string' } },
];

const stdResponses = {
  200: {
    description: 'Success',
    content: { 'application/json': { schema: { $ref: '#/components/schemas/SuccessResponse' } } },
  },
  400: { $ref: '#/components/responses/ValidationError' },
  401: { $ref: '#/components/responses/Unauthorized' },
  403: { $ref: '#/components/responses/Forbidden' },
  404: { $ref: '#/components/responses/NotFound' },
};

function op(
  tag,
  summary,
  {
    auth = true,
    institute = true,
    permission,
    parameters = [],
    requestBody,
    successStatus = 200,
    extraResponses = {},
  } = {},
) {
  const params = [...(institute ? [instituteHeaderParam] : []), ...parameters];
  const permNote = permission ? `\n\n**Required Permission:** \`${permission}\`` : '';
  const scopeNote = institute ? '\n\n**Scope:** Requires `X-Institute-Id` header.' : '';
  const responses = {
    [successStatus]: stdResponses[200],
    ...(auth ? { 401: stdResponses[401], 403: stdResponses[403] } : {}),
    400: stdResponses[400],
    ...extraResponses,
  };

  return {
    tags: [tag],
    summary,
    description: `${summary}${permNote}${scopeNote}`,
    ...(auth ? { security: [{ BearerAuth: [] }] } : { security: [] }),
    ...(params.length ? { parameters: params } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses,
  };
}

const jsonBody = (schema) => ({
  required: true,
  content: { 'application/json': { schema } },
});

const multipartBody = (properties, required = []) => ({
  required: true,
  content: {
    'multipart/form-data': {
      schema: { type: 'object', properties, required },
    },
  },
});

export const swaggerPaths = {
  '/health': {
    get: op('Health', 'API health check', { auth: false, institute: false }),
  },

  // Authentication
  '/auth/login': {
    post: op('Authentication', 'Login with email and password', {
      auth: false,
      institute: false,
      requestBody: jsonBody({ $ref: '#/components/schemas/LoginRequest' }),
      extraResponses: { 429: { description: 'Too many login attempts' } },
    }),
  },
  '/auth/refresh': {
    post: op('Authentication', 'Refresh access token using HTTP-only refresh cookie', {
      auth: false,
      institute: false,
    }),
  },
  '/auth/logout': {
    post: op('Authentication', 'Logout and invalidate active refresh/access tokens', {
      auth: false,
      institute: false,
    }),
  },
  '/auth/me': {
    get: op('Authentication', 'Get current authenticated user and accessible institutes', {
      institute: false,
    }),
  },
  '/auth/setup/{token}': {
    get: op('Authentication', 'Validate invite or password-reset setup link', {
      auth: false,
      institute: false,
      parameters: [{ in: 'path', name: 'token', required: true, schema: { type: 'string' } }],
      extraResponses: { 404: stdResponses[404] },
    }),
    post: op('Authentication', 'Set password using one-time setup token', {
      auth: false,
      institute: false,
      parameters: [{ in: 'path', name: 'token', required: true, schema: { type: 'string' } }],
      requestBody: jsonBody({
        type: 'object',
        required: ['password'],
        properties: { password: { type: 'string', minLength: 8, maxLength: 200 } },
      }),
      extraResponses: { 404: stdResponses[404] },
    }),
  },

  // Users
  '/users': {
    get: op('Users', 'List staff users in current institute or unit', {
      permission: 'users.manage',
      parameters: pageQueryParams,
    }),
  },
  '/users/options': {
    get: op('Users', 'Get roles and departments dropdown options for user forms', {
      permission: 'users.manage',
    }),
  },
  '/users/invite': {
    post: op('Users', 'Invite a new user or grant institute/unit access to an existing user', {
      permission: 'users.manage',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: ['name', 'email', 'roleId'],
        properties: {
          name: { type: 'string', example: 'Neha Verma' },
          email: { type: 'string', format: 'email', example: 'neha@institute.edu' },
          mobile: { type: 'string', example: '9876543210' },
          roleId: { type: 'string' },
          departmentIds: { type: 'array', items: { type: 'string' }, maxItems: 1 },
        },
      }),
      extraResponses: { 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },
  '/users/{id}/access': {
    patch: op('Users', 'Update user role and department assignment', {
      permission: 'users.manage',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['roleId'],
        properties: {
          roleId: { type: 'string' },
          departmentIds: { type: 'array', items: { type: 'string' }, maxItems: 1 },
        },
      }),
      extraResponses: { 404: stdResponses[404] },
    }),
    delete: op('Users', 'Remove user access from current institute or unit', {
      permission: 'users.manage',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
  },
  '/users/{id}/setup-link': {
    post: op('Users', 'Generate new invite or password-reset setup link', {
      permission: 'users.manage',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
  },
  '/users/{id}/disable': {
    post: op('Users', 'Disable user account across all institutes (Super Admin only)', {
      permission: 'users.manage + Super Admin',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
  },
  '/users/{id}/enable': {
    post: op('Users', 'Enable user account (Super Admin only)', {
      permission: 'users.manage + Super Admin',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
  },

  // Roles
  '/roles': {
    get: op('Roles and Permissions', 'List roles in current institute or unit', {
      permission: 'roles.manage',
      parameters: [
        ...pageQueryParams,
        { in: 'query', name: 'instituteId', schema: { type: 'string' } },
      ],
    }),
    post: op('Roles and Permissions', 'Create a custom role', {
      permission: 'roles.manage',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: ['name', 'permissions'],
        properties: {
          name: { type: 'string', example: 'Exam Assistant' },
          description: { type: 'string' },
          permissions: { type: 'array', items: { type: 'string' } },
          instituteIds: { type: 'array', items: { type: 'string' } },
        },
      }),
      extraResponses: { 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },
  '/roles/templates': {
    get: op('Roles and Permissions', 'List built-in role templates', {
      permission: 'roles.manage',
    }),
  },
  '/roles/{id}': {
    patch: op('Roles and Permissions', 'Update role permissions or institute scope', {
      permission: 'roles.manage',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          permissions: { type: 'array', items: { type: 'string' } },
          instituteIds: { type: 'array', items: { type: 'string' } },
        },
      }),
      extraResponses: { 404: stdResponses[404], 409: { $ref: '#/components/responses/Conflict' } },
    }),
    delete: op('Roles and Permissions', 'Delete an unused custom role', {
      permission: 'roles.manage',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404], 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },

  // Organisation & Departments (Super Admin)
  '/organisation': {
    get: op('Institute Management', 'Get organisation overview (institutes, units, departments)', {
      institute: false,
      permission: 'Super Admin',
    }),
  },
  '/organisation/universities': {
    get: op('Institute Management', 'List available universities/boards', {
      institute: false,
      permission: 'Super Admin',
    }),
  },
  '/organisation/institutes': {
    post: op('Institute Management', 'Create a new institute', {
      institute: false,
      permission: 'Super Admin',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: ['name', 'shortCode'],
        properties: {
          name: { type: 'string', example: 'Sample College' },
          shortCode: { type: 'string', example: 'SMPL' },
          address: { type: 'string' },
          website: { type: 'string' },
          principalName: { type: 'string' },
          universityId: { type: 'string', nullable: true },
          affiliatedFrom: { type: 'integer' },
          affiliatedTo: { type: 'integer', nullable: true },
          unitId: { type: 'string', nullable: true },
          defaultDepartments: { type: 'boolean', default: true },
        },
      }),
    }),
  },
  '/organisation/institutes/{id}': {
    patch: op('Institute Management', 'Update institute details and affiliation', {
      institute: false,
      permission: 'Super Admin',
      parameters: [idPathParam],
      requestBody: jsonBody({ type: 'object' }),
      extraResponses: { 404: stdResponses[404] },
    }),
  },
  '/organisation/institutes/{id}/assets/{asset}': {
    post: op(
      'Institute Management',
      'Upload institute asset (logo, sealImage, principalSignature)',
      {
        institute: false,
        permission: 'Super Admin',
        parameters: [
          idPathParam,
          {
            in: 'path',
            name: 'asset',
            required: true,
            schema: { type: 'string', enum: ['logo', 'sealImage', 'principalSignature'] },
          },
        ],
        requestBody: multipartBody({ file: { type: 'string', format: 'binary' } }, ['file']),
      },
    ),
    delete: op('Institute Management', 'Delete institute asset', {
      institute: false,
      permission: 'Super Admin',
      parameters: [
        idPathParam,
        {
          in: 'path',
          name: 'asset',
          required: true,
          schema: { type: 'string', enum: ['logo', 'sealImage', 'principalSignature'] },
        },
      ],
    }),
  },
  '/organisation/institutes/{id}/departments': {
    get: op('Departments', 'List clearance departments for an institute', {
      institute: false,
      permission: 'Super Admin',
      parameters: [idPathParam],
    }),
    post: op('Departments', 'Create clearance department in an institute', {
      institute: false,
      permission: 'Super Admin',
      successStatus: 201,
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', example: 'Library' },
          mandatory: { type: 'boolean', default: true },
          order: { type: 'integer' },
        },
      }),
    }),
  },
  '/organisation/institutes/{id}/departments/{departmentId}': {
    patch: op('Departments', 'Update institute department', {
      institute: false,
      permission: 'Super Admin',
      parameters: [
        idPathParam,
        { in: 'path', name: 'departmentId', required: true, schema: { type: 'string' } },
      ],
      requestBody: jsonBody({ type: 'object' }),
    }),
    delete: op('Departments', 'Delete unreferenced institute department', {
      institute: false,
      permission: 'Super Admin',
      parameters: [
        idPathParam,
        { in: 'path', name: 'departmentId', required: true, schema: { type: 'string' } },
      ],
    }),
  },
  '/organisation/units/preview': {
    post: op('Institute Management', 'Preview combining institutes into a unit', {
      institute: false,
      permission: 'Super Admin',
      requestBody: jsonBody({ type: 'object' }),
    }),
  },
  '/organisation/units': {
    post: op('Institute Management', 'Combine institutes into a shared unit', {
      institute: false,
      permission: 'Super Admin',
      successStatus: 201,
      requestBody: jsonBody({ type: 'object' }),
    }),
  },
  '/organisation/units/{id}': {
    get: op('Institute Management', 'Get unit details', {
      institute: false,
      permission: 'Super Admin',
      parameters: [idPathParam],
    }),
    patch: op('Institute Management', 'Rename a unit', {
      institute: false,
      permission: 'Super Admin',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string' } },
      }),
    }),
  },
  '/organisation/units/{id}/join/preview': {
    post: op('Institute Management', 'Preview joining an institute to a unit', {
      institute: false,
      permission: 'Super Admin',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['instituteId'],
        properties: { instituteId: { type: 'string' } },
      }),
    }),
  },
  '/organisation/units/{id}/join': {
    post: op('Institute Management', 'Join an institute to a unit', {
      institute: false,
      permission: 'Super Admin',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['instituteId'],
        properties: { instituteId: { type: 'string' } },
      }),
    }),
  },
  '/organisation/units/{id}/remove': {
    post: op('Institute Management', 'Remove an institute from a unit', {
      institute: false,
      permission: 'Super Admin',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['instituteId'],
        properties: { instituteId: { type: 'string' } },
      }),
    }),
  },
  '/organisation/units/{id}/separate': {
    post: op('Institute Management', 'Separate all institutes in a unit', {
      institute: false,
      permission: 'Super Admin',
      parameters: [idPathParam],
    }),
  },

  // Courses
  '/courses': {
    get: op('Courses', 'List courses', {
      permission: 'course.read',
      parameters: pageQueryParams,
    }),
    post: op('Courses', 'Create course', {
      permission: 'course.write',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: ['name', 'shortCode', 'pattern', 'duration', 'affiliationId'],
        properties: {
          name: { type: 'string', example: 'B.Tech' },
          shortCode: { type: 'string', example: 'BTECH' },
          pattern: { type: 'string', enum: ['semester', 'year'] },
          duration: { type: 'integer', example: 4 },
          branch: { type: 'string' },
          affiliationId: { type: 'string' },
        },
      }),
      extraResponses: { 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },
  '/courses/options': {
    get: op('Courses', 'Get affiliation options for course creation', {
      permission: 'course.write',
    }),
  },
  '/courses/{id}': {
    get: op('Courses', 'Get course by ID', {
      permission: 'course.read',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
    patch: op('Courses', 'Update course', {
      permission: 'course.write',
      parameters: [idPathParam],
      requestBody: jsonBody({ type: 'object' }),
      extraResponses: { 404: stdResponses[404] },
    }),
    delete: op('Courses', 'Delete unreferenced course', {
      permission: 'course.write',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404], 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },

  // Students
  '/students': {
    get: op('Students', 'List active students', {
      permission: 'student.read',
      parameters: [
        ...pageQueryParams,
        { in: 'query', name: 'courseId', schema: { type: 'string' } },
        { in: 'query', name: 'batch', schema: { type: 'string' } },
        {
          in: 'query',
          name: 'status',
          schema: { type: 'string', enum: ['STUDYING', 'PASSED_OUT', 'LEFT', 'TC_ISSUED'] },
        },
      ],
    }),
    post: op('Students', 'Create a new student', {
      permission: 'student.write',
      successStatus: 201,
      requestBody: jsonBody({ $ref: '#/components/schemas/StudentInput' }),
      extraResponses: { 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },
  '/students/import-template': {
    get: op('Students', 'Download student Excel import template (.xlsx)', {
      permission: 'student.import',
    }),
  },
  '/students/batches': {
    get: op('Students', 'List distinct student batch values', {
      permission: 'student.read',
      parameters: pageQueryParams,
    }),
  },
  '/students/import': {
    post: op('Students', 'Bulk import students from Excel (.xlsx)', {
      permission: 'student.import',
      requestBody: multipartBody({ file: { type: 'string', format: 'binary' } }, ['file']),
      extraResponses: { 429: { description: 'Import rate limit exceeded' } },
    }),
  },
  '/students/{id}': {
    get: op('Students', 'Get student profile by ID', {
      permission: 'student.read',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
    patch: op('Students', 'Update student details', {
      permission: 'student.write',
      parameters: [idPathParam],
      requestBody: jsonBody({ $ref: '#/components/schemas/StudentInput' }),
      extraResponses: { 404: stdResponses[404], 409: { $ref: '#/components/responses/Conflict' } },
    }),
    delete: op('Students', 'Soft-delete an unreferenced student', {
      permission: 'student.write',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404], 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },
  '/students/{studentId}/status': {
    patch: op('Students', 'Update student academic status (STUDYING, PASSED_OUT, LEFT)', {
      permission: 'student.write',
      parameters: [{ in: 'path', name: 'studentId', required: true, schema: { type: 'string' } }],
      requestBody: jsonBody({
        type: 'object',
        required: ['status'],
        properties: { status: { type: 'string', enum: ['STUDYING', 'PASSED_OUT', 'LEFT'] } },
      }),
      extraResponses: { 404: stdResponses[404], 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },
  '/students/{id}/photo': {
    patch: op('Students', 'Upload or replace student photo', {
      permission: 'student.write',
      parameters: [idPathParam],
      requestBody: multipartBody({ photo: { type: 'string', format: 'binary' } }, ['photo']),
      extraResponses: { 404: stdResponses[404] },
    }),
  },
  '/students/{studentId}/tc-eligibility': {
    get: op('Transfer Certificates (TC)', 'Check student TC eligibility', {
      permission: 'tc.apply',
      parameters: [{ in: 'path', name: 'studentId', required: true, schema: { type: 'string' } }],
    }),
  },
  '/students/{studentId}/tc-data': {
    get: op('Transfer Certificates (TC)', 'Get student TC preview data', {
      permission: 'tc.apply',
      parameters: [{ in: 'path', name: 'studentId', required: true, schema: { type: 'string' } }],
    }),
  },

  // Files
  '/files/{id}': {
    get: op('Files', 'Download an uploaded file by ID', {
      permission: 'Any authenticated member of the institute',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
  },

  // Inward
  '/inward-batches/pending': {
    get: op('Inward', 'List pending / missing university documents', {
      permission: 'inward.read',
      parameters: pageQueryParams,
    }),
  },
  '/inward-batches': {
    get: op('Inward', 'List inward batches', {
      permission: 'inward.read',
      parameters: pageQueryParams,
    }),
    post: op('Inward', 'Create a new inward batch', {
      permission: 'inward.manage',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: [
          'universityId',
          'courseId',
          'examTerm',
          'examSession',
          'documentType',
          'receivedDate',
        ],
        properties: {
          universityId: { type: 'string' },
          courseId: { type: 'string' },
          examTerm: { type: 'string', example: '6th Sem' },
          examSession: {
            type: 'object',
            properties: { month: { type: 'integer' }, year: { type: 'integer' } },
          },
          documentType: { type: 'string', example: 'MARKSHEET' },
          receivedDate: { type: 'string', format: 'date' },
          referenceNumber: { type: 'string' },
        },
      }),
    }),
  },
  '/inward-batches/{id}': {
    get: op('Inward', 'Get inward batch by ID', {
      permission: 'inward.read',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
  },
  '/inward-batches/{id}/counts': {
    get: op('Inward', 'Get received and missing counts for a batch', {
      permission: 'inward.read',
      parameters: [idPathParam],
    }),
  },
  '/inward-batches/{id}/students': {
    get: op('Inward', 'List expected students for an inward batch', {
      permission: 'inward.read',
      parameters: [idPathParam],
    }),
  },
  '/inward-batches/{id}/receipts': {
    post: op('Inward', 'Record receipt of a student document in a batch', {
      permission: 'inward.manage',
      successStatus: 201,
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['studentId'],
        properties: {
          studentId: { type: 'string' },
          documentSerialNo: { type: 'string' },
          storageLocation: {
            type: 'object',
            properties: { almirah: { type: 'string' }, fileNo: { type: 'string' } },
          },
        },
      }),
    }),
  },
  '/inward-batches/{id}/receipts/{receiptId}': {
    patch: op('Inward', 'Update received document serial or storage location', {
      permission: 'inward.manage',
      parameters: [
        idPathParam,
        { in: 'path', name: 'receiptId', required: true, schema: { type: 'string' } },
      ],
      requestBody: jsonBody({ type: 'object' }),
    }),
  },
  '/inward-batches/{id}/missing': {
    get: op('Inward', 'List missing documents in a batch', {
      permission: 'inward.read',
      parameters: [idPathParam],
    }),
    post: op('Inward', 'Mark a student document as missing', {
      permission: 'inward.manage',
      successStatus: 201,
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['studentId', 'reason', 'followUpDate'],
        properties: {
          studentId: { type: 'string' },
          reason: { type: 'string' },
          otherReason: { type: 'string' },
          followUpDate: { type: 'string', format: 'date' },
        },
      }),
    }),
  },
  '/inward-batches/{id}/missing/{missingId}': {
    patch: op('Inward', 'Update missing document follow-up details', {
      permission: 'inward.manage',
      parameters: [
        idPathParam,
        { in: 'path', name: 'missingId', required: true, schema: { type: 'string' } },
      ],
      requestBody: jsonBody({ type: 'object' }),
    }),
  },
  '/inward-batches/{newBatchId}/missing/{missingId}/receive': {
    post: op('Inward', 'Receive a previously missing document in a new batch', {
      permission: 'inward.manage',
      parameters: [
        { in: 'path', name: 'newBatchId', required: true, schema: { type: 'string' } },
        { in: 'path', name: 'missingId', required: true, schema: { type: 'string' } },
      ],
      requestBody: jsonBody({ type: 'object' }),
    }),
  },

  // Handover
  '/handover/students/{studentId}/documents': {
    get: op('Handover', 'List in-custody documents ready for handover', {
      permission: 'handover.view',
      parameters: [{ in: 'path', name: 'studentId', required: true, schema: { type: 'string' } }],
    }),
  },
  '/handover/upload-photo': {
    post: op('Handover', 'Upload receiver photo proof', {
      permission: 'handover.issue (not Super Admin)',
      successStatus: 201,
      requestBody: multipartBody(
        { photo: { type: 'string', format: 'binary' }, studentId: { type: 'string' } },
        ['photo', 'studentId'],
      ),
    }),
  },
  '/handover/upload-signature': {
    post: op('Handover', 'Upload signed receipt proof', {
      permission: 'handover.issue (not Super Admin)',
      successStatus: 201,
      requestBody: multipartBody(
        { signature: { type: 'string', format: 'binary' }, studentId: { type: 'string' } },
        ['signature', 'studentId'],
      ),
    }),
  },
  '/handover': {
    post: op('Handover', 'Submit atomic document handover', {
      permission: 'handover.issue (not Super Admin)',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: [
          'studentId',
          'documentIds',
          'receiverType',
          'receiverName',
          'receiverMobile',
          'receiverPhotoId',
          'signedReceiptId',
        ],
        properties: {
          studentId: { type: 'string' },
          documentIds: { type: 'array', items: { type: 'string' } },
          receiverType: { type: 'string', enum: ['SELF', 'PARENT', 'AUTHORIZED'] },
          receiverName: { type: 'string' },
          receiverMobile: { type: 'string' },
          receiverPhotoId: { type: 'string' },
          signedReceiptId: { type: 'string' },
        },
      }),
    }),
  },
  '/handover/history': {
    get: op('Handover', 'List document handover history', {
      permission: 'handover.view',
      parameters: [
        ...pageQueryParams,
        { in: 'query', name: 'studentId', schema: { type: 'string' } },
        { in: 'query', name: 'fromDate', schema: { type: 'string', format: 'date' } },
        { in: 'query', name: 'toDate', schema: { type: 'string', format: 'date' } },
      ],
    }),
  },

  // Clearance & Accounts
  '/clearance/applications': {
    get: op('Clearance', 'List TC clearance applications', {
      permission: 'clearance.view',
      parameters: [
        ...pageQueryParams,
        { in: 'query', name: 'studentId', schema: { type: 'string' } },
      ],
    }),
    post: op('Clearance', 'Create TC clearance application', {
      permission: 'tc.apply',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: [
          'studentId',
          'lastClassAttended',
          'leavingReason',
          'documentsEnclosed',
          'declarations',
        ],
        properties: {
          studentId: { type: 'string' },
          lastClassAttended: { type: 'string' },
          leavingReason: { type: 'string' },
          documentsEnclosed: { type: 'object' },
          declarations: { type: 'object' },
        },
      }),
      extraResponses: { 409: { $ref: '#/components/responses/Conflict' } },
    }),
  },
  '/clearance/applications/{clearanceApplicationId}': {
    get: op('Clearance', 'Get clearance application details', {
      permission: 'clearance.view',
      parameters: [
        { in: 'path', name: 'clearanceApplicationId', required: true, schema: { type: 'string' } },
      ],
    }),
  },
  '/clearance/applications/{clearanceApplicationId}/sync-departments': {
    post: op('Clearance', 'Sync missing mandatory departments to an open clearance application', {
      permission: 'clearance.act',
      parameters: [
        { in: 'path', name: 'clearanceApplicationId', required: true, schema: { type: 'string' } },
      ],
    }),
  },
  '/clearance/students/{studentId}': {
    get: op('Clearance', 'Get student-wise clearance status', {
      permission: 'clearance.view',
      parameters: [{ in: 'path', name: 'studentId', required: true, schema: { type: 'string' } }],
    }),
  },
  '/clearance/queue': {
    get: op('Clearance', 'List department clearance queue', {
      permission: 'clearance.view',
      parameters: [
        ...pageQueryParams,
        {
          in: 'query',
          name: 'status',
          schema: { type: 'string', enum: ['PENDING', 'CLEAR', 'NOT_CLEAR'] },
        },
      ],
    }),
  },
  '/clearance/queue/pending-count': {
    get: op('Clearance', 'Get pending department clearance count', {
      permission: 'clearance.view',
    }),
  },
  '/clearance/history': {
    get: op('Clearance', 'List department clearance history', {
      permission: 'clearance.view',
      parameters: pageQueryParams,
    }),
  },
  '/clearance/items/{itemId}': {
    patch: op('Clearance', 'Update department clearance item status', {
      permission: 'clearance.act OR clearance.accounts.act',
      parameters: [{ in: 'path', name: 'itemId', required: true, schema: { type: 'string' } }],
      requestBody: jsonBody({
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['CLEAR', 'NOT_CLEAR'] },
          remark: { type: 'string' },
          amountDue: { type: 'number', minimum: 0 },
        },
      }),
    }),
  },
  '/clearance/accounts/pending-dues': {
    get: op('Accounts', 'List Accounts pending dues queue', {
      permission: 'clearance.accounts.view',
      parameters: pageQueryParams,
    }),
  },
  '/clearance/accounts/pending-count': {
    get: op('Accounts', 'Get Accounts pending dues count', {
      permission: 'clearance.accounts.view',
    }),
  },
  '/clearance/accounts/history': {
    get: op('Accounts', 'List Accounts dues audit history', {
      permission: 'clearance.accounts.view',
      parameters: pageQueryParams,
    }),
  },
  '/clearance/items/{itemId}/dues': {
    patch: op('Accounts', 'Update Accounts dues amount and remark', {
      permission: 'clearance.accounts.act',
      parameters: [{ in: 'path', name: 'itemId', required: true, schema: { type: 'string' } }],
      requestBody: jsonBody({
        type: 'object',
        required: ['amountDue'],
        properties: {
          amountDue: { type: 'number', minimum: 0, example: 500 },
          remark: { type: 'string', example: 'Library fine pending' },
        },
      }),
    }),
  },

  // Transfer Certificates (TC)
  '/tcs/series': {
    post: op('Transfer Certificates (TC)', 'Create TC numbering series', {
      permission: 'setup.manage',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: ['kind', 'nextNumber'],
        properties: {
          kind: { type: 'string', enum: ['ref', 'serial'] },
          courseShortCode: { type: 'string' },
          year: { type: 'integer', nullable: true },
          nextNumber: { type: 'integer', minimum: 1 },
        },
      }),
    }),
  },
  '/tcs': {
    get: op('Transfer Certificates (TC)', 'List Transfer Certificates', {
      permission: 'tc.read',
      parameters: [
        ...pageQueryParams,
        {
          in: 'query',
          name: 'status',
          schema: {
            type: 'string',
            enum: [
              'draft',
              'submitted',
              'pending_approval',
              'approved',
              'rejected',
              'issued',
              'cancelled',
            ],
          },
        },
      ],
    }),
    post: op('Transfer Certificates (TC)', 'Create TC draft', {
      permission: 'tc.apply',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: ['studentId'],
        properties: {
          studentId: { type: 'string' },
          reasonForLeaving: { type: 'string' },
          conduct: { type: 'string' },
        },
      }),
    }),
  },
  '/tcs/{id}': {
    get: op('Transfer Certificates (TC)', 'Get TC by ID', {
      permission: 'tc.read',
      parameters: [idPathParam],
      extraResponses: { 404: stdResponses[404] },
    }),
    patch: op('Transfer Certificates (TC)', 'Update draft TC', {
      permission: 'tc.draft',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        properties: { reasonForLeaving: { type: 'string' }, conduct: { type: 'string' } },
      }),
    }),
  },
  '/tcs/{id}/preview': {
    get: op('Transfer Certificates (TC)', 'Get read-only HTML preview of TC', {
      permission: 'tc.read',
      parameters: [idPathParam],
    }),
  },
  '/tcs/{id}/submit': {
    post: op('Transfer Certificates (TC)', 'Submit TC draft for Principal approval', {
      permission: 'tc.apply',
      parameters: [idPathParam],
    }),
  },
  '/tcs/{id}/approve': {
    post: op(
      'Transfer Certificates (TC)',
      'Approve TC and generate official reference & serial numbers',
      {
        permission: 'tc.approve',
        parameters: [idPathParam],
      },
    ),
  },
  '/tcs/{id}/reject': {
    post: op('Transfer Certificates (TC)', 'Reject TC with mandatory reason', {
      permission: 'tc.approve',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['rejectionReason'],
        properties: { rejectionReason: { type: 'string', minLength: 3 } },
      }),
    }),
  },
  '/tcs/{id}/pdf': {
    get: op('Transfer Certificates (TC)', 'Generate and download official TC PDF', {
      permission: 'tc.issue',
      parameters: [idPathParam],
    }),
  },
  '/tcs/{id}/issue': {
    post: op('Transfer Certificates (TC)', 'Issue TC with handover photo & receiver signature', {
      permission: 'tc.issue',
      parameters: [idPathParam],
      requestBody: multipartBody(
        {
          receivedBy: { type: 'string' },
          handoverPhoto: { type: 'string', format: 'binary' },
          receiverSignature: { type: 'string', format: 'binary' },
        },
        ['receivedBy', 'handoverPhoto', 'receiverSignature'],
      ),
    }),
  },
  '/tcs/{id}/cancel': {
    post: op('Transfer Certificates (TC)', 'Cancel TC with mandatory reason', {
      permission: 'tc.approve',
      parameters: [idPathParam],
      requestBody: jsonBody({
        type: 'object',
        required: ['cancellationReason'],
        properties: { cancellationReason: { type: 'string', minLength: 3 } },
      }),
    }),
  },
  '/tcs/{id}/history': {
    get: op('Transfer Certificates (TC)', 'Get TC audit history', {
      permission: 'tc.read',
      parameters: [idPathParam],
    }),
  },

  // Results
  '/results': {
    get: op('Results', 'List student examination results', {
      permission: 'student.read + inward.read',
      parameters: pageQueryParams,
    }),
    post: op('Results', 'Create student examination result', {
      permission: 'student.write + inward.manage',
      successStatus: 201,
      requestBody: jsonBody({
        type: 'object',
        required: ['studentId', 'courseId', 'examTerm', 'session', 'resultStatus', 'resultDate'],
        properties: {
          studentId: { type: 'string' },
          courseId: { type: 'string' },
          examTerm: { type: 'string' },
          session: { type: 'string' },
          resultStatus: { type: 'string' },
          atktSubjects: { type: 'array', items: { type: 'string' } },
          division: { type: 'string', nullable: true },
          cgpa: { type: 'number', minimum: 0, nullable: true },
          resultDate: { type: 'string', format: 'date' },
        },
      }),
    }),
  },
  '/results/summary': {
    get: op('Results', 'Get course-wise examination result summary', {
      permission: 'student.read + inward.read',
      parameters: [{ in: 'query', name: 'courseId', schema: { type: 'string' } }],
    }),
  },
  '/results/students/{studentId}': {
    get: op('Results', 'Get results for a student', {
      permission: 'student.read + inward.read',
      parameters: [{ in: 'path', name: 'studentId', required: true, schema: { type: 'string' } }],
    }),
  },
  '/results/{id}': {
    get: op('Results', 'Get single result by ID', {
      permission: 'student.read + inward.read',
      parameters: [idPathParam],
    }),
    patch: op('Results', 'Update examination result', {
      permission: 'student.write + inward.manage',
      parameters: [idPathParam],
      requestBody: jsonBody({ type: 'object' }),
    }),
  },

  // Dashboard
  '/dashboard/summary': {
    get: op('Dashboard', 'Get role-aware dashboard summary counts', {
      permission: 'Any dashboard read permission',
      parameters: [{ in: 'query', name: 'instituteId', schema: { type: 'string' } }],
    }),
  },
  '/dashboard/attention': {
    get: op('Dashboard', 'Get prioritized items needing attention', {
      permission: 'Any dashboard read permission',
      parameters: [
        {
          in: 'query',
          name: 'limit',
          schema: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
        },
        { in: 'query', name: 'instituteId', schema: { type: 'string' } },
      ],
    }),
  },
  '/dashboard/recent-inward': {
    get: op('Dashboard', 'Get recent inward batches', {
      permission: 'inward.read OR report.view',
      parameters: pageQueryParams,
    }),
  },
  '/dashboard/recent-tcs': {
    get: op('Dashboard', 'Get recently issued TCs', {
      permission: 'tc.read OR tc.approve OR tc.issue OR report.view',
      parameters: pageQueryParams,
    }),
  },

  // Reports
  '/reports/not-received': {
    get: op('Reports', 'Get read-only report of not-received university documents', {
      permission: 'report.view',
      parameters: [
        ...pageQueryParams,
        { in: 'query', name: 'courseId', schema: { type: 'string' } },
        { in: 'query', name: 'documentType', schema: { type: 'string' } },
        { in: 'query', name: 'fromDate', schema: { type: 'string', format: 'date' } },
        { in: 'query', name: 'toDate', schema: { type: 'string', format: 'date' } },
      ],
    }),
  },
};

export function getServerUrl() {
  const port = env.PORT || 5001;
  return `http://localhost:${port}/api/v1`;
}
