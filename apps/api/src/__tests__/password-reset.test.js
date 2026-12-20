const request = require('supertest');
const path = require('path');
const dotenv = require('dotenv');
const fs = require('fs');
const { PrismaClient } = require('@prisma/client');

describe('Auth password reset', () => {
  const WORKER_ID = process.env.JEST_WORKER_ID ? parseInt(process.env.JEST_WORKER_ID, 10) : 0;
  const EXPECTED_PORT = 3000 + WORKER_ID;
  process.env.PORT = '0';
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  let baseUrl = `http://localhost:${EXPECTED_PORT}`;
  let serverInfo;
  const { startServer, stopServer } = require('../test_helpers/server');

  try {
    const rootEnv = path.resolve(__dirname, '..', '..', '..', '..', '.env.dev');
    if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv, override: true });
  } catch (e) {}

  beforeAll(async () => {
    serverInfo = await startServer(EXPECTED_PORT, { timeout: 15000 });
    baseUrl = serverInfo.baseUrl;
  }, 20000);

  afterAll(async () => {
    await stopServer(serverInfo);
  });

  async function setupVerifiedUser(prisma, email) {
    const pw = 'Password01';
    const reg = await request(baseUrl).post('/api/v1/auth/register')
      .send({ firstname: 'Reset', lastname: 'User', email, password: pw, timezone: 'UTC' })
      .set('Accept', 'application/json');
    expect(reg.status).toBe(201);
    const rec = await prisma.user.findUnique({ where: { email } });
    await prisma.user.update({ where: { id: rec.id }, data: { emailVerified: true, emailVerifiedAt: new Date() } });
    return { userId: rec.id, pw };
  }

  async function extractResetToken(prisma, email) {
    await new Promise(r => setTimeout(r, 400));
    const outboxRow = await prisma.emailOutbox.findFirst({ where: { to: email }, orderBy: { createdAt: 'desc' } });
    expect(outboxRow).not.toBeNull();
    const html = (outboxRow.bodyHtml || '').trim();
    const m = html.match(/reset-password\?token=([0-9a-fA-F]+)/);
    expect(m).not.toBeNull();
    return m[1];
  }

  test('request-password-reset for a known email enqueues a reset email, and the token resets the password', async () => {
    const prisma = new PrismaClient();
    const suffix = `${Date.now() % 100000}-pr-${WORKER_ID}`;
    try {
      const email = `pwreset+${suffix}@example.com`;
      const { userId, pw } = await setupVerifiedUser(prisma, email);
      const newPw = 'NewPassword02';

      const reqReset = await request(baseUrl).post('/api/v1/auth/request-password-reset')
        .send({ email })
        .set('Accept', 'application/json');
      expect(reqReset.status).toBe(200);
      expect(reqReset.body.success).toBe(true);

      const token = await extractResetToken(prisma, email);

      const reset = await request(baseUrl).post('/api/v1/auth/reset-password')
        .send({ token, newPassword: newPw })
        .set('Accept', 'application/json');
      expect(reset.status).toBe(200);
      expect(reset.body.success).toBe(true);

      // Old password no longer works
      const loginOld = await request(baseUrl).post('/api/v1/auth/login')
        .send({ email, password: pw })
        .set('Accept', 'application/json');
      expect(loginOld.status).toBe(401);

      // New password works
      const loginNew = await request(baseUrl).post('/api/v1/auth/login')
        .send({ email, password: newPw })
        .set('Accept', 'application/json');
      expect([200, 201]).toContain(loginNew.status);
      expect(loginNew.body.data).toHaveProperty('token');

      const rec = await prisma.user.findUnique({ where: { id: userId } });
      expect(rec.passwordChangedAt).not.toBeNull();
    } finally { await prisma.$disconnect(); }
  }, 30000);

  test('a session token issued before the reset is rejected afterwards (other sessions invalidated)', async () => {
    const prisma = new PrismaClient();
    const suffix = `${Date.now() % 100000}-pr2-${WORKER_ID}`;
    try {
      const email = `pwreset2+${suffix}@example.com`;
      const { userId, pw } = await setupVerifiedUser(prisma, email);

      // Log in on "device A" before the reset
      const loginA = await request(baseUrl).post('/api/v1/auth/login')
        .send({ email, password: pw })
        .set('Accept', 'application/json');
      expect([200, 201]).toContain(loginA.status);
      const tokenA = loginA.body.data.token;

      // Token works before the reset
      const before = await request(baseUrl).get(`/api/v1/users/${userId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Accept', 'application/json');
      expect(before.status).toBe(200);

      await request(baseUrl).post('/api/v1/auth/request-password-reset').send({ email });
      const token = await extractResetToken(prisma, email);
      const reset = await request(baseUrl).post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'AnotherNewPw03' })
        .set('Accept', 'application/json');
      expect(reset.status).toBe(200);

      // Device A's pre-reset session token must now be rejected
      const after = await request(baseUrl).get(`/api/v1/users/${userId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Accept', 'application/json');
      expect(after.status).toBe(401);
      expect(after.body.error.code).toBe('TOKEN_INVALIDATED');

      // Refreshing that same stale token must also be rejected, not mint a fresh valid one
      const refresh = await request(baseUrl).post('/api/v1/auth/refresh')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('Accept', 'application/json');
      expect(refresh.status).toBe(401);
      expect(refresh.body.error.code).toBe('TOKEN_INVALIDATED');
    } finally { await prisma.$disconnect(); }
  }, 30000);

  test('request-password-reset for an unknown email returns the same generic response (no enumeration)', async () => {
    const known = await request(baseUrl).post('/api/v1/auth/request-password-reset')
      .send({ email: 'definitely-not-registered-xyz@example.com' })
      .set('Accept', 'application/json');
    expect(known.status).toBe(200);
    expect(known.body.success).toBe(true);
    expect(known.body.data.message).toMatch(/if an account exists/i);
  });

  test('request-password-reset without email returns 400', async () => {
    const resp = await request(baseUrl).post('/api/v1/auth/request-password-reset')
      .send({})
      .set('Accept', 'application/json');
    expect(resp.status).toBe(400);
    expect(resp.body.error.code).toBe('INVALID_PAYLOAD');
  });

  test('reset-password with an invalid token returns 400 INVALID_TOKEN', async () => {
    const resp = await request(baseUrl).post('/api/v1/auth/reset-password')
      .send({ token: 'not-a-real-token', newPassword: 'ValidPassword09' })
      .set('Accept', 'application/json');
    expect(resp.status).toBe(400);
    expect(resp.body.error.code).toBe('INVALID_TOKEN');
  });

  test('reset-password with a weak password returns 400 WEAK_PASSWORD', async () => {
    const prisma = new PrismaClient();
    const suffix = `${Date.now() % 100000}-pr3-${WORKER_ID}`;
    try {
      const email = `pwreset3+${suffix}@example.com`;
      await setupVerifiedUser(prisma, email);
      await request(baseUrl).post('/api/v1/auth/request-password-reset').send({ email });
      const token = await extractResetToken(prisma, email);

      const resp = await request(baseUrl).post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'short' })
        .set('Accept', 'application/json');
      expect(resp.status).toBe(400);
      expect(resp.body.error.code).toBe('WEAK_PASSWORD');
    } finally { await prisma.$disconnect(); }
  }, 30000);

  test('reset-password with an already-used token returns 400 TOKEN_USED', async () => {
    const prisma = new PrismaClient();
    const suffix = `${Date.now() % 100000}-pr4-${WORKER_ID}`;
    try {
      const email = `pwreset4+${suffix}@example.com`;
      await setupVerifiedUser(prisma, email);
      await request(baseUrl).post('/api/v1/auth/request-password-reset').send({ email });
      const token = await extractResetToken(prisma, email);

      const first = await request(baseUrl).post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'FirstNewPassword1' })
        .set('Accept', 'application/json');
      expect(first.status).toBe(200);

      const second = await request(baseUrl).post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'SecondNewPassword2' })
        .set('Accept', 'application/json');
      expect(second.status).toBe(400);
      expect(second.body.error.code).toBe('TOKEN_USED');
    } finally { await prisma.$disconnect(); }
  }, 30000);

  test('two concurrent requests for the same token: exactly one succeeds, the other sees TOKEN_USED', async () => {
    const prisma = new PrismaClient();
    const suffix = `${Date.now() % 100000}-pr5-${WORKER_ID}`;
    try {
      const email = `pwreset5+${suffix}@example.com`;
      await setupVerifiedUser(prisma, email);
      await request(baseUrl).post('/api/v1/auth/request-password-reset').send({ email });
      const token = await extractResetToken(prisma, email);

      const [a, b] = await Promise.all([
        request(baseUrl).post('/api/v1/auth/reset-password').send({ token, newPassword: 'ConcurrentPw01' }).set('Accept', 'application/json'),
        request(baseUrl).post('/api/v1/auth/reset-password').send({ token, newPassword: 'ConcurrentPw02' }).set('Accept', 'application/json'),
      ]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([200, 400]);
      const loser = a.status === 400 ? a : b;
      expect(loser.body.error.code).toBe('TOKEN_USED');
    } finally { await prisma.$disconnect(); }
  }, 30000);

  test('two concurrent resets via two DIFFERENT outstanding tokens for the same account: exactly one succeeds', async () => {
    const prisma = new PrismaClient();
    const suffix = `${Date.now() % 100000}-pr5b-${WORKER_ID}`;
    try {
      const email = `pwreset5b+${suffix}@example.com`;
      await setupVerifiedUser(prisma, email);

      await request(baseUrl).post('/api/v1/auth/request-password-reset').send({ email });
      const tokenA = await extractResetToken(prisma, email);
      await new Promise(r => setTimeout(r, 50));
      await request(baseUrl).post('/api/v1/auth/request-password-reset').send({ email });
      const tokenB = await extractResetToken(prisma, email);
      expect(tokenB).not.toBe(tokenA);

      // Each token independently passes its own atomic per-token claim --
      // the thing that must stop both from succeeding is the user-row lock,
      // since the token rows themselves are distinct.
      const [a, b] = await Promise.all([
        request(baseUrl).post('/api/v1/auth/reset-password').send({ token: tokenA, newPassword: 'ViaTokenA001' }).set('Accept', 'application/json'),
        request(baseUrl).post('/api/v1/auth/reset-password').send({ token: tokenB, newPassword: 'ViaTokenB002' }).set('Accept', 'application/json'),
      ]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([200, 400]);
      const loser = a.status === 400 ? a : b;
      expect(loser.body.error.code).toBe('TOKEN_USED');
    } finally { await prisma.$disconnect(); }
  }, 30000);

  test('request-password-reset with a numeric email does not crash the real rate-limiter keyGenerator', async () => {
    // JEST_WORKER_ID makes passwordResetRequestLimiter a no-op (see
    // middleware/rateLimiter.js) so other tests in this file aren't flaky
    // under parallel runs -- but that also means this specific input never
    // exercises the real keyGenerator. Temporarily clear it so this one
    // request goes through the actual production middleware path.
    const saved = process.env.JEST_WORKER_ID;
    delete process.env.JEST_WORKER_ID;
    try {
      const resp = await request(baseUrl).post('/api/v1/auth/request-password-reset')
        .send({ email: 12345 })
        .set('Accept', 'application/json');
      expect(resp.status).toBe(400);
      expect(resp.body.error.code).toBe('INVALID_PAYLOAD');
    } finally {
      process.env.JEST_WORKER_ID = saved;
    }
  });

  test('resetting via one of several outstanding links invalidates the others too', async () => {
    const prisma = new PrismaClient();
    const suffix = `${Date.now() % 100000}-pr6-${WORKER_ID}`;
    try {
      const email = `pwreset6+${suffix}@example.com`;
      await setupVerifiedUser(prisma, email);

      await request(baseUrl).post('/api/v1/auth/request-password-reset').send({ email });
      const tokenOld = await extractResetToken(prisma, email);
      await new Promise(r => setTimeout(r, 50));
      await request(baseUrl).post('/api/v1/auth/request-password-reset').send({ email });
      const tokenNew = await extractResetToken(prisma, email);
      expect(tokenNew).not.toBe(tokenOld);

      const reset = await request(baseUrl).post('/api/v1/auth/reset-password')
        .send({ token: tokenNew, newPassword: 'FromNewerLink01' })
        .set('Accept', 'application/json');
      expect(reset.status).toBe(200);

      // The older, still-unexpired link must no longer work
      const resetOld = await request(baseUrl).post('/api/v1/auth/reset-password')
        .send({ token: tokenOld, newPassword: 'FromOlderLink02' })
        .set('Accept', 'application/json');
      expect(resetOld.status).toBe(400);
      expect(resetOld.body.error.code).toBe('TOKEN_USED');
    } finally { await prisma.$disconnect(); }
  }, 30000);

  test('non-string email/token/newPassword return 400 INVALID_PAYLOAD, not a 500', async () => {
    const badEmail = await request(baseUrl).post('/api/v1/auth/request-password-reset')
      .send({ email: 12345 })
      .set('Accept', 'application/json');
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.error.code).toBe('INVALID_PAYLOAD');

    const badToken = await request(baseUrl).post('/api/v1/auth/reset-password')
      .send({ token: { nested: true }, newPassword: 'ValidPassword09' })
      .set('Accept', 'application/json');
    expect(badToken.status).toBe(400);
    expect(badToken.body.error.code).toBe('INVALID_PAYLOAD');

    const badPassword = await request(baseUrl).post('/api/v1/auth/reset-password')
      .send({ token: 'some-token', newPassword: 12345678 })
      .set('Accept', 'application/json');
    expect(badPassword.status).toBe(400);
    expect(badPassword.body.error.code).toBe('INVALID_PAYLOAD');
  });
});
