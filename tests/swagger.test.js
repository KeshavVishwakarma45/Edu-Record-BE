import request from 'supertest';
import { createApp } from '../src/app.js';
import { startDb, stopDb } from './helpers/db.js';
import { createWorld, PASSWORD } from './helpers/fixtures.js';

const app = createApp();

describe('Swagger OpenAPI documentation', () => {
  let world;

  beforeAll(async () => {
    await startDb();
    world = await createWorld();
  });

  afterAll(stopDb);

  test('GET /api-docs.json returns OpenAPI 3.0.3 spec with BearerAuth and all module tags', async () => {
    const res = await request(app).get('/api-docs.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.0.3');
    expect(res.body.info.title).toBe('Edu-Record API');
    expect(res.body.components.securitySchemes.BearerAuth).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    });
    expect(res.body.components.parameters.InstituteIdHeader).toMatchObject({
      in: 'header',
      name: 'X-Institute-Id',
    });
    expect(Object.keys(res.body.paths).length).toBeGreaterThanOrEqual(80);
    expect(res.body.paths['/auth/login']).toBeDefined();
    expect(res.body.paths['/students']).toBeDefined();
    expect(res.body.paths['/tcs/{id}/preview']).toBeDefined();
  });

  test('GET /api-docs/ serves Swagger UI HTML', async () => {
    const res = await request(app).get('/api-docs/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Swagger UI');
  });

  test('Login + JWT Bearer authorization + 401/403 enforcement remain intact', async () => {
    // 1. Unauthenticated request returns 401
    const unauth = await request(app).get('/api/v1/students');
    expect(unauth.status).toBe(401);

    // 2. Login via documented /api/v1/auth/login endpoint
    const loginRes = await request(app).post('/api/v1/auth/login').send({
      email: world.users.ssismAdmin.email,
      password: PASSWORD,
    });
    expect(loginRes.status).toBe(200);
    const token = loginRes.body.data.accessToken;
    expect(token).toBeTruthy();

    // 3. Authorized request with Bearer token + X-Institute-Id succeeds
    const okRes = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Institute-Id', String(world.institutes.ssism._id));
    expect(okRes.status).toBe(200);

    // 4. User without roles.manage still gets 403
    const clerkLogin = await request(app).post('/api/v1/auth/login').send({
      email: world.users.ssismTcClerk.email,
      password: PASSWORD,
    });
    const clerkRes = await request(app)
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${clerkLogin.body.data.accessToken}`)
      .set('X-Institute-Id', String(world.institutes.ssism._id));
    expect(clerkRes.status).toBe(403);
  });
});
