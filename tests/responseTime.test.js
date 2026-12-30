import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createResponseTimeMiddleware } from '../src/middleware/responseTime.js';
import { startDb, stopDb } from './helpers/db.js';
import { createWorld, PASSWORD } from './helpers/fixtures.js';

const app = createApp();

describe('API Response-Time Monitoring & Swagger Integration', () => {
  let world;

  beforeAll(async () => {
    await startDb();
    world = await createWorld();
  });

  afterAll(stopDb);

  test('successful API requests include valid X-Response-Time header and unchanged body', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { status: 'ok' } });
    expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{2}ms$/);
  });

  test('error API requests (401 and 404) also include X-Response-Time header', async () => {
    const unauth = await request(app).get('/api/v1/students');
    expect(unauth.status).toBe(401);
    expect(unauth.headers['x-response-time']).toMatch(/^\d+\.\d{2}ms$/);

    const notFound = await request(app).get('/api/v1/does-not-exist');
    expect(notFound.status).toBe(404);
    expect(notFound.headers['x-response-time']).toMatch(/^\d+\.\d{2}ms$/);
  });

  test('measures actual backend processing time and logs slow API warning without leaking secrets', async () => {
    const mockLogger = { info: jest.fn(), warn: jest.fn() };
    const testApp = express();
    testApp.use(
      createResponseTimeMiddleware({
        slowThresholdMs: 25,
        logger: mockLogger,
        enableInfoLog: true,
      }),
    );
    testApp.get('/fast', (_req, res) => res.json({ ok: true }));
    testApp.get('/slow', (_req, res) => {
      setTimeout(() => res.json({ ok: true }), 40);
    });
    testApp.get('/boom', (_req, res) => res.status(500).json({ ok: false }));

    const fastRes = await request(testApp).get('/fast?token=secretQuery');
    expect(fastRes.status).toBe(200);
    expect(mockLogger.info).toHaveBeenCalledTimes(1);
    expect(mockLogger.warn).not.toHaveBeenCalled();
    const fastLog = JSON.parse(mockLogger.info.mock.calls[0][0]);
    expect(fastLog.method).toBe('GET');
    expect(fastLog.path).toBe('/fast');
    expect(fastLog.statusCode).toBe(200);
    expect(mockLogger.info.mock.calls[0][0]).not.toContain('secretQuery');

    const slowRes = await request(testApp)
      .get('/slow')
      .set('Authorization', 'Bearer super-secret-jwt');
    expect(slowRes.status).toBe(200);
    const measured = parseFloat(slowRes.headers['x-response-time']);
    expect(measured).toBeGreaterThanOrEqual(25);
    expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    const warnPayload = mockLogger.warn.mock.calls[0][0];
    expect(warnPayload).toContain('"event":"slow_api_request"');
    expect(warnPayload).not.toContain('super-secret-jwt');

    const boomRes = await request(testApp).get('/boom');
    expect(boomRes.status).toBe(500);
    expect(boomRes.headers['x-response-time']).toMatch(/^\d+\.\d{2}ms$/);
  });

  test('Swagger UI serves response-time enhancement script and JWT auth stays intact', async () => {
    const uiRes = await request(app).get('/api-docs/');
    expect(uiRes.status).toBe(200);
    expect(uiRes.text).toContain('/api-docs/response-time.js');

    const scriptRes = await request(app).get('/api-docs/response-time.js');
    expect(scriptRes.status).toBe(200);
    expect(scriptRes.headers['content-type']).toMatch(/javascript/);
    expect(scriptRes.text).toContain('X-Response-Time');

    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: world.users.ssismAdmin.email,
      password: PASSWORD,
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers['x-response-time']).toMatch(/^\d+\.\d{2}ms$/);

    const studentsRes = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${loginRes.body.data.accessToken}`)
      .set('X-Institute-Id', String(world.institutes.ssism._id));
    expect(studentsRes.status).toBe(200);
    expect(studentsRes.headers['x-response-time']).toMatch(/^\d+\.\d{2}ms$/);
  });
});
