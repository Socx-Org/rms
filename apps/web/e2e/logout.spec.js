import { test, expect } from '@playwright/test';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FAKE_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyIsInJvbGUiOiJ1c2VyIn0.fake';
const USER_ID = 'user-123';
const EVENT_ID = 'evt-001';
const EVENTS_PATTERN = '**/api/v1/events**';
const LOGOUT_URL = '**/api/v1/auth/logout';

const MOCK_PROFILE = {
  id: USER_ID,
  firstname: 'Alice',
  lastname: 'Smith',
  email: 'alice@example.com',
  timezone: 'Europe/London',
  emailVerified: true,
  systemRole: 'USER',
  status: 'ACTIVE',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const MOCK_ADMIN_PROFILE = { ...MOCK_PROFILE, systemRole: 'SYSTEM_ADMIN' };

const MOCK_EVENT = {
  id: EVENT_ID,
  ownerId: USER_ID,
  subject: 'Annual Team Meeting',
  eventDatetime: '2026-06-15T09:00:00.000Z',
  eventTimezone: 'UTC',
  location: 'Conference Room B',
  description: 'Q2 review session',
  status: 'ACTIVE',
  createdAt: '2026-01-01T00:00:00.000Z',
};

function jsonRoute(body, status = 200) {
  return (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/** Set up an authenticated session landing on /events, with an empty events list. */
async function setupAuthenticated(page) {
  await page.addInitScript((t) => localStorage.setItem('rms_token', t), FAKE_TOKEN);
  await page.route(EVENTS_PATTERN, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [], error: null }),
    })
  );
}

// Each authenticated page's minimal route setup, just enough to mount
// without an error/loading state so the Logout control can be asserted.
const PAGES = [
  {
    path: '/events',
    setup: async (page) => {
      await page.route(EVENTS_PATTERN, jsonRoute({ success: true, data: [], error: null }));
    },
  },
  {
    path: `/events/${EVENT_ID}`,
    setup: async (page) => {
      await page.route(
        `**/api/v1/events/${EVENT_ID}`,
        jsonRoute({ success: true, data: { event: MOCK_EVENT }, error: null })
      );
    },
  },
  {
    path: '/profile',
    setup: async (page) => {
      await page.route(
        `**/api/v1/users/${USER_ID}`,
        jsonRoute({ success: true, data: { user: MOCK_PROFILE }, error: null })
      );
    },
  },
  {
    path: '/api-keys',
    // Reached via client-side navigation from /profile, not page.goto --
    // a direct/hard navigation to /api-keys hits an unrelated, pre-existing
    // dev-proxy bug (vite.config.js's bare '/api' prefix also matches
    // '/api-keys', so it gets proxied to the backend and 502s instead of
    // serving the SPA shell). Out of scope for logout; flagged separately.
    viaProfileLink: 'Manage API keys',
    setup: async (page) => {
      await page.route(
        `**/api/v1/users/${USER_ID}`,
        jsonRoute({ success: true, data: { user: MOCK_PROFILE }, error: null })
      );
      await page.route(
        `**/api/v1/users/${USER_ID}/api-keys`,
        jsonRoute({ success: true, data: { api_keys: [] }, error: null })
      );
    },
  },
  {
    path: '/email-branding',
    setup: async (page) => {
      await page.route(`**/api/v1/users/${USER_ID}/email-wrapper`, (route) =>
        route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, data: null, error: { code: 'NOT_FOUND', message: 'Not configured.' } }),
        })
      );
    },
  },
  {
    path: '/admin',
    setup: async (page) => {
      await page.route(
        `**/api/v1/users/${USER_ID}`,
        jsonRoute({ success: true, data: { user: MOCK_ADMIN_PROFILE }, error: null })
      );
      await page.route('**/api/v1/admin/users**', jsonRoute({ success: true, data: { users: [] }, error: null }));
      await page.route('**/api/v1/admin/settings**', jsonRoute({ success: true, data: { settings: [] }, error: null }));
      await page.route('**/api/v1/admin/events**', jsonRoute({ success: true, data: { events: [] }, error: null }));
      await page.route('**/api/v1/admin/audit-logs**', jsonRoute({ success: true, data: { logs: [] }, error: null }));
    },
  },
];

test.describe('Logout', () => {
  for (const target of PAGES) {
    test(`Logout control is visible on ${target.path}`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('rms_token', t), FAKE_TOKEN);
      await target.setup(page);

      if (target.viaProfileLink) {
        await page.goto('/profile');
        await page.getByRole('link', { name: target.viaProfileLink }).click();
        await page.waitForURL(target.path);
      } else {
        await page.goto(target.path);
      }
      await expect(page.getByRole('button', { name: /log out/i })).toBeVisible();
    });
  }

  test('is reachable from every authenticated page and ends the session', async ({ page }) => {
    await setupAuthenticated(page);

    let logoutCalled = false;
    let capturedAuthHeader = null;
    await page.route(LOGOUT_URL, (route) => {
      logoutCalled = true;
      capturedAuthHeader = route.request().headers()['authorization'];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { message: 'Logged out.' }, error: null }),
      });
    });

    await page.goto('/events');
    await page.getByRole('button', { name: /log out/i }).click();

    await page.waitForURL(/\/login/);
    expect(page.url()).toContain('/login');

    expect(logoutCalled).toBe(true);
    // Proves the logout request actually carried the session's own token --
    // not a bare, unauthenticated POST that would revoke nothing real.
    expect(capturedAuthHeader).toBe(`Bearer ${FAKE_TOKEN}`);

    const token = await page.evaluate(() => localStorage.getItem('rms_token'));
    expect(token).toBeNull();
  });

  test('still clears the session and navigates to /login even if the server call fails', async ({ page }) => {
    // An explicit logout action must end the local session even when the
    // network/server call itself didn't succeed -- staying "logged in" on
    // failure is the wrong default for something the user explicitly asked
    // for (LogoutButton.jsx's own documented reasoning).
    await setupAuthenticated(page);
    await page.route(LOGOUT_URL, (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, data: null, error: { code: 'INTERNAL_ERROR', message: 'Something broke.' } }),
      })
    );

    await page.goto('/events');
    await page.getByRole('button', { name: /log out/i }).click();

    await page.waitForURL(/\/login/);
    expect(page.url()).toContain('/login');

    const token = await page.evaluate(() => localStorage.getItem('rms_token'));
    expect(token).toBeNull();
  });

  test('shows a pending state while the logout request is in flight', async ({ page }) => {
    await setupAuthenticated(page);
    await page.route(LOGOUT_URL, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { message: 'Logged out.' }, error: null }),
      });
    });

    await page.goto('/events');
    await page.getByRole('button', { name: /log out/i }).click();

    await expect(page.getByRole('button', { name: /signing out/i })).toBeVisible();
    await page.waitForURL(/\/login/);
  });
});
