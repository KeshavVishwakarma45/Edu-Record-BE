// Login, refresh cookie, logout and the login rate limit.
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { User } from '../src/modules/users/user.model.js';
import { USER_STATUSES } from '../src/constants/statuses.js';
import { startDb, stopDb } from './helpers/db.js';
import { createWorld, PASSWORD } from './helpers/fixtures.js';

const app = createApp();
let world;

beforeAll(async () => {
  await startDb();
  world = await createWorld();
});
afterAll(stopDb);

const refreshCookie = (res) => res.headers['set-cookie'].find((c) => c.startsWith('refreshToken='));

test('login returns an access token, the user and their institutes, and sets the refresh cookie', async () => {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: world.users.admin.email, password: PASSWORD });

  expect(res.status).toBe(200);
  expect(res.body.data.accessToken).toEqual(expect.any(String));
  expect(res.body.data.user).not.toHaveProperty('passwordHash');
  expect(res.body.data.institutes.map((i) => i.shortCode).sort()).toEqual(['SSEC', 'SSISM']);

  const cookie = refreshCookie(res);
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
  expect(cookie).toMatch(/SameSite=Lax/);
});

test('an SSISM-only user only sees SSISM in /me', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: world.users.ssismPrincipal.email, password: PASSWORD });
  const res = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${login.body.data.accessToken}`);

  expect(res.status).toBe(200);
  expect(res.body.data.institutes).toEqual([
    expect.objectContaining({
      shortCode: 'SSISM',
      roleName: 'Principal',
      permissions: expect.arrayContaining(['course.write', 'tc.approve']),
    }),
  ]);
});

test('refresh works with the cookie and stops working after logout', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: world.users.ssismTcClerk.email, password: PASSWORD });
  const cookie = refreshCookie(login).split(';')[0];

  const refreshed = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
  expect(refreshed.status).toBe(200);
  expect(refreshed.body.data.accessToken).toEqual(expect.any(String));

  expect((await request(app).post('/api/v1/auth/logout').set('Cookie', cookie)).status).toBe(200);
  expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
});

test('wrong password and unknown email give the same 401', async () => {
  const wrongPassword = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: world.users.admin.email, password: 'wrong' });
  const unknownMobile = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'nobody@singaji.test', password: 'wrong' });

  expect(wrongPassword.status).toBe(401);
  expect(unknownMobile.status).toBe(401);
  expect(wrongPassword.body.error).toEqual(unknownMobile.body.error);
});

test('login is blocked after 5 failed attempts for the same email', async () => {
  const attempt = (email, password = 'wrong') =>
    request(app).post('/api/v1/auth/login').send({ email, password });
  const email = world.users.ssismPrincipal.email;

  for (let i = 0; i < 5; i += 1) {
    expect((await attempt(email)).status).toBe(401);
  }
  const blocked = await attempt(email, PASSWORD); // even the right password waits now
  expect(blocked.status).toBe(429);
  expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');

  // Other email addresses are not affected
  expect((await attempt(world.users.admin.email, PASSWORD)).status).toBe(200);
});

test('email login ignores upper/lower case and spaces', async () => {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: `  ${world.users.admin.email.toUpperCase()} `, password: PASSWORD });
  expect(res.status).toBe(200);
  expect(res.body.data.user.email).toBe(world.users.admin.email);
});

test('an invalid email is a 400 on the email field', async () => {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'not-an-email', password: PASSWORD });
  expect(res.status).toBe(400);
  expect(res.body.error.details).toEqual([
    { field: 'email', message: 'Enter a valid email address' },
  ]);
});

test('full refresh token flow: login, protected API, expired access token, refresh, protected API, logout', async () => {
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: world.users.ssismTcClerk.email, password: PASSWORD });
  expect(login.status).toBe(200);
  const cookie = refreshCookie(login).split(';')[0];

  // Protected API works with initial access token
  const me1 = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${login.body.data.accessToken}`);
  expect(me1.status).toBe(200);

  // Expired access token is rejected with 401
  const expiredAccess = jwt.sign(
    {
      sub: String(world.users.ssismTcClerk._id),
      tenantId: String(world.tenantId),
      version: world.users.ssismTcClerk.tokenVersion,
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: -10 },
  );
  const meExpired = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${expiredAccess}`);
  expect(meExpired.status).toBe(401);

  // Refresh with cookie yields a working new access token
  const refreshed = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
  expect(refreshed.status).toBe(200);
  const newToken = refreshed.body.data.accessToken;
  expect(newToken).toEqual(expect.any(String));

  const me2 = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${newToken}`);
  expect(me2.status).toBe(200);

  // Logout invalidates the session
  const logoutRes = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
  expect(logoutRes.status).toBe(200);
  const clearedCookie = refreshCookie(logoutRes);
  expect(clearedCookie).toMatch(/refreshToken=;/);

  const afterLogout = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
  expect(afterLogout.status).toBe(401);
});

test('refresh rejects expired token, mismatched tokenVersion, and disabled user', async () => {
  const user = world.users.ssismPrincipal;
  const expiredRefresh = jwt.sign(
    { sub: String(user._id), tenantId: String(world.tenantId), version: user.tokenVersion },
    env.JWT_REFRESH_SECRET,
    { expiresIn: -10 },
  );
  expect(
    (
      await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', `refreshToken=${expiredRefresh}`)
    ).status,
  ).toBe(401);

  const wrongVersion = jwt.sign(
    { sub: String(user._id), tenantId: String(world.tenantId), version: user.tokenVersion + 99 },
    env.JWT_REFRESH_SECRET,
    { expiresIn: '1d' },
  );
  expect(
    (await request(app).post('/api/v1/auth/refresh').set('Cookie', `refreshToken=${wrongVersion}`))
      .status,
  ).toBe(401);

  await User.updateOne(
    { _id: user._id, tenantId: world.tenantId },
    { $set: { status: USER_STATUSES.DISABLED } },
  );
  const validRefresh = jwt.sign(
    { sub: String(user._id), tenantId: String(world.tenantId), version: user.tokenVersion },
    env.JWT_REFRESH_SECRET,
    { expiresIn: '1d' },
  );
  expect(
    (await request(app).post('/api/v1/auth/refresh').set('Cookie', `refreshToken=${validRefresh}`))
      .status,
  ).toBe(401);

  await User.updateOne(
    { _id: user._id, tenantId: world.tenantId },
    { $set: { status: USER_STATUSES.ACTIVE } },
  );
});
