import swaggerJsdoc from 'swagger-jsdoc';
import { getServerUrl, swaggerPaths } from './swaggerPaths.js';

const options = {
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'Edu-Record API',
      version: '0.1.0',
      description:
        'Multi-tenant institute record management API for Edu-Record.\n\n' +
        '### Authentication\n' +
        'Use `POST /auth/login` to obtain an `accessToken`, then click **Authorize** and enter `Bearer <accessToken>` (or paste the token directly).\n\n' +
        '### Multi-Tenant & Institute Isolation\n' +
        'All institute-scoped endpoints require the `X-Institute-Id` header containing a valid institute ObjectId (or `all` for Super Admin read-only `GET` requests).',
    },
    servers: [
      {
        url: getServerUrl(),
        description: 'Local development server',
      },
    ],
    tags: [
      { name: 'Health', description: 'Service availability' },
      { name: 'Authentication', description: 'Login, refresh, logout, and password setup' },
      { name: 'Users', description: 'Staff invitations, roles, and access control' },
      { name: 'Roles and Permissions', description: 'RBAC role management and templates' },
      {
        name: 'Institute Management',
        description: 'Super Admin organisation, institutes, and units',
      },
      { name: 'Departments', description: 'Institute clearance departments' },
      { name: 'Courses', description: 'Academic courses and affiliations' },
      { name: 'Students', description: 'Student master CRUD, Excel import, and photo upload' },
      { name: 'Files', description: 'Authenticated private file downloads' },
      {
        name: 'Inward',
        description: 'University document batches, receipts, and missing tracking',
      },
      { name: 'Handover', description: 'Atomic document handover and proof uploads' },
      { name: 'Clearance', description: 'Multi-department No-Dues clearance workflow' },
      { name: 'Accounts', description: 'Accounts dues verification and updates' },
      {
        name: 'Transfer Certificates (TC)',
        description: 'TC eligibility, drafts, approval, PDF, and issuance',
      },
      { name: 'Results', description: 'Student examination results and summaries' },
      { name: 'Dashboard', description: 'Role-aware KPIs and recent activity' },
      { name: 'Reports', description: 'Read-only operational reports' },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'JWT access token returned by POST /auth/login',
        },
      },
      parameters: {
        InstituteIdHeader: {
          in: 'header',
          name: 'X-Institute-Id',
          required: true,
          schema: { type: 'string', example: '665f1a2b3c4d5e6f7a8b9c0d' },
          description:
            'Active institute ObjectId (or "all" for Super Admin read-only GET endpoints)',
        },
      },
      schemas: {
        SuccessResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: { type: 'object' },
            meta: {
              type: 'object',
              properties: {
                page: { type: 'integer', example: 1 },
                limit: { type: 'integer', example: 20 },
                total: { type: 'integer', example: 42 },
              },
            },
          },
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string', example: 'VALIDATION_ERROR' },
                message: { type: 'string', example: 'Please correct the highlighted fields' },
                details: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      field: { type: 'string' },
                      message: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
        LoginRequest: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email', example: 'admin@institute.edu' },
            password: { type: 'string', format: 'password', example: 'YourPassword123' },
          },
        },
        StudentInput: {
          type: 'object',
          required: [
            'scholarNo',
            'name',
            'fatherName',
            'dob',
            'gender',
            'category',
            'admissionDate',
            'courseId',
          ],
          properties: {
            scholarNo: { type: 'string', example: '2026-001' },
            enrollmentNo: { type: 'string', nullable: true, example: 'ENR-2026-001' },
            rollNo: { type: 'string', example: '101' },
            name: { type: 'string', example: 'Aarav Sharma' },
            fatherName: { type: 'string', example: 'Rajesh Sharma' },
            motherName: { type: 'string', example: 'Sunita Sharma' },
            dob: { type: 'string', format: 'date', example: '2004-05-15' },
            gender: { type: 'string', enum: ['Male', 'Female', 'Other'] },
            category: { type: 'string', enum: ['GEN', 'OBC', 'SC', 'ST', 'EWS'] },
            mobile: { type: 'string', example: '9876543210' },
            admissionDate: { type: 'string', format: 'date', example: '2022-07-15' },
            courseId: { type: 'string' },
            branch: { type: 'string', example: 'CSE' },
            track: { type: 'string', example: 'Harda' },
            semester: { type: 'integer', nullable: true, example: 3 },
            academicYear: { type: 'integer', nullable: true, example: null },
            batch: { type: 'string', example: '2022-2026' },
          },
        },
      },
      responses: {
        ValidationError: {
          description: 'Validation error (400)',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } },
          },
        },
        Unauthorized: {
          description: 'Authentication required or token invalid (401)',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } },
          },
        },
        Forbidden: {
          description: 'Insufficient permissions or cross-institute access denied (403)',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } },
          },
        },
        NotFound: {
          description: 'Record not found in current institute scope (404)',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } },
          },
        },
        Conflict: {
          description: 'Duplicate or conflicting state (409)',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } },
          },
        },
      },
    },
    paths: swaggerPaths,
  },
  apis: ['./src/modules/**/*.routes.js'],
};

export const swaggerSpec = swaggerJsdoc(options);
