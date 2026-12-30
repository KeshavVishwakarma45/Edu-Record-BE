import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';

import { env } from './config/env.js';
import { swaggerSpec } from './config/swagger.js';
import { SWAGGER_RESPONSE_TIME_SCRIPT } from './config/swaggerTimingScript.js';
import './config/models.js';

import { responseTime } from './middleware/responseTime.js';
import { notFound, errorHandler } from './middleware/error.js';
import { sendSuccess } from './utils/response.js';

import authRoutes from './modules/auth/auth.routes.js';
import courseRoutes from './modules/courses/course.routes.js';
import studentRoutes from './modules/students/student.routes.js';
import fileRoutes from './modules/files/file.routes.js';
import organisationRoutes from './modules/organisation/organisation.routes.js';
import roleRoutes from './modules/roles/role.routes.js';
import userRoutes from './modules/users/user.routes.js';
import handoverRoutes from './modules/documents/handover.routes.js';
import inwardRoutes, { pendingRouter } from './modules/inward/inward.routes.js';
import reportRoutes from './modules/reports/report.routes.js';
import clearanceRoutes from './modules/clearance/clearance.routes.js';
import tcRoutes from './modules/tc/tc.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import resultRoutes from './modules/results/result.routes.js';
// Builds the Express app. server.js starts it; tests use it directly with Supertest.
export function createApp() {
  const app = express();

  // Trust proxy in production
  if (env.isProduction) {
    app.set('trust proxy', 1);
  }

  // Security and request middleware
  const allowedOrigins = env.CLIENT_URL.split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin.replace(/\/+$/, ''))) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true,
      exposedHeaders: ['X-Response-Time'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(responseTime);

  if (env.isDevelopment) {
    app.use(morgan('dev'));
  }

  // All API routes live under /api/v1
  const api = express.Router();

  // Prevent caching of API responses
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // Health check
  api.get('/health', (_req, res) => sendSuccess(res, { status: 'ok' }));

  // Module routes
  api.use('/auth', authRoutes);
  api.use('/courses', courseRoutes);
  api.use('/students', studentRoutes);
  api.use('/clearance', clearanceRoutes);
  api.use('/files', fileRoutes);
  api.use('/organisation', organisationRoutes);
  api.use('/roles', roleRoutes);
  api.use('/users', userRoutes);
  api.use('/handover', handoverRoutes);
  api.use('/inward-batches/pending', pendingRouter);
  api.use('/inward-batches', inwardRoutes);
  api.use('/reports', reportRoutes);
  api.use('/results', resultRoutes);
  api.use('/tcs', tcRoutes);
  api.use('/dashboard', dashboardRoutes);

  // Mount API router only once
  app.use('/api/v1', api);

  // Interactive OpenAPI documentation (disabled in production unless ENABLE_SWAGGER=true)
  if (!env.isProduction || process.env.ENABLE_SWAGGER === 'true') {
    app.get('/api-docs.json', (_req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json(swaggerSpec);
    });
    app.get('/api-docs/response-time.js', (_req, res) => {
      res.type('application/javascript').send(SWAGGER_RESPONSE_TIME_SCRIPT);
    });
    app.use(
      '/api-docs',
      swaggerUi.serve,
      swaggerUi.setup(swaggerSpec, {
        explorer: true,
        customJs: '/api-docs/response-time.js',
        swaggerOptions: {
          persistAuthorization: true,
          displayRequestDuration: true,
          url: '/api-docs.json',
        },
      }),
    );
  }

  // Error handling
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
