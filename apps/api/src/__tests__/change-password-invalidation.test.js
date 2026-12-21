const request = require('supertest');

describe('POST /users/:id/change-password session invalidation', () => {
  const WORKER_ID = process.env.JEST_WORKER_ID ? parseInt(process.env.JEST_WORKER_ID, 10) : 0;
  const EXPECTED_PORT = 3000 + WORKER_ID;
  process.env.PORT = '0';
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  let baseUrl = `http://localhost:${EXPECTED_PORT}`;
  let serverInfo;
  const { startServer, stopServer } = require('../test_helpers/server');

  beforeAll(async () => {
    serverInfo = await startServer(EXPECTED_PORT, { timeout: 15000 });
    baseUrl = serverInfo.baseUrl;
  }, 20000);

  afterAll(async () => {
    await stopServer(serverInfo);
  });

  async function setupVerifiedUser(email) {
    const pw = 'Password01';
    const reg = await request(baseUrl).post('/api/v1/auth/register')
      .send({ firstname: 'Change', lastname: 'User', email, password: pw, timezone: 'UTC' })
      .set('Accept', 'application/json');
    expect(reg.status).toBe(201);
    const { PrismaClient } = require('@prisma/client');
    const prisma = new PrismaClient();
    try {
      const rec = await prisma.user.findUnique({ where: { email } });
      await prisma.user.update({ where: { id: rec.id }, data: { emailVerified: true, emailVerifiedAt: new Date() } });
      return { userId: rec.id, pw };
    } finally { await prisma.$disconnect(); }
  }

  test('changing the password via the authenticated profile route invalidates other sessions, not just this one', async () => {
    const suffix = `${Date.now() % 100000}-cp-${WORKER_ID}`;
    const email = `changepw+${suffix}@example.com`;
    const { userId, pw } = await setupVerifiedUser(email);

    // "Device A" and "device B" both log in before the change
    const loginA = await request(baseUrl).post('/api/v1/auth/login').send({ email, password: pw });
    const loginB = await request(baseUrl).post('/api/v1/auth/login').send({ email, password: pw });
    expect([200, 201]).toContain(loginA.status);
    expect([200, 201]).toContain(loginB.status);
    const tokenA = loginA.body.data.token;
    const tokenB = loginB.body.data.token;

    // Device A changes the password
    const change = await request(baseUrl).post(`/api/v1/users/${userId}/change-password`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPassword: pw, newPassword: 'BrandNewPassword01' })
      .set('Accept', 'application/json');
    expect(change.status).toBe(200);
    expect(change.body.data).toHaveProperty('token');
    const freshTokenA = change.body.data.token;

    // Device B's old token (issued before the change) must now be rejected
    const bAfter = await request(baseUrl).get(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .set('Accept', 'application/json');
    expect(bAfter.status).toBe(401);
    expect(bAfter.body.error.code).toBe('TOKEN_INVALIDATED');

    // Device A's OWN old token (the one used to make the change-password
    // request itself) is also invalidated -- same rule, no special case.
    const aOldAfter = await request(baseUrl).get(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Accept', 'application/json');
    expect(aOldAfter.status).toBe(401);
    expect(aOldAfter.body.error.code).toBe('TOKEN_INVALIDATED');

    // But the fresh token returned in the response works, so device A's
    // own session isn't broken by its own password change.
    const aFreshAfter = await request(baseUrl).get(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${freshTokenA}`)
      .set('Accept', 'application/json');
    expect(aFreshAfter.status).toBe(200);
  }, 30000);
});
