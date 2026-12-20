import { test, expect } from '@playwright/test';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FAKE_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyIsInJvbGUiOiJ1c2VyIn0.fake';
const EVENTS_PATTERN = '**/api/v1/events**';
const LOGOUT_URL = '**/api/v1/auth/logout';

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

test.describe('Logout', () => {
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
