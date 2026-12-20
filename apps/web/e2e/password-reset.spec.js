import { test, expect } from '@playwright/test';

// ---------------------------------------------------------------------------
// API stubs
// ---------------------------------------------------------------------------

const API_REQUEST_RESET = '**/api/v1/auth/request-password-reset';
const API_RESET         = '**/api/v1/auth/reset-password';

async function mockRequestResetSuccess(page) {
  await page.route(API_REQUEST_RESET, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { message: 'If an account exists for that email, a password reset link was sent.' },
        error: null,
      }),
    })
  );
}

async function mockResetSuccess(page) {
  await page.route(API_RESET, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { message: 'Password reset successfully. Please sign in with your new password.' },
        error: null,
      }),
    })
  );
}

async function mockResetExpired(page) {
  await page.route(API_RESET, route =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        data: null,
        error: { code: 'TOKEN_EXPIRED', message: 'Password reset token has expired.' },
      }),
    })
  );
}

async function mockResetUsed(page) {
  await page.route(API_RESET, route =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        data: null,
        error: { code: 'TOKEN_USED', message: 'This password reset token has already been used.' },
      }),
    })
  );
}

async function mockResetInvalid(page) {
  await page.route(API_RESET, route =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        data: null,
        error: { code: 'INVALID_TOKEN', message: 'Password reset token is invalid.' },
      }),
    })
  );
}

// ---------------------------------------------------------------------------
// Forgot password page
// ---------------------------------------------------------------------------

test.describe('Forgot password page', () => {
  test('is reachable at /forgot-password', async ({ page }) => {
    await page.goto('/forgot-password');
    await expect(page.getByRole('heading', { name: /reset your password/i })).toBeVisible();
  });

  test('can be reached via "Forgot password?" link on the login page', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: /forgot password/i }).click();
    await expect(page).toHaveURL(/\/forgot-password/);
    await expect(page.getByRole('heading', { name: /reset your password/i })).toBeVisible();
  });

  test('shows validation error when email is empty', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByRole('button', { name: /send reset link/i }).click();
    await expect(page.getByText(/enter a valid email address/i)).toBeVisible();
  });

  test('shows success banner after submitting a valid email', async ({ page }) => {
    await mockRequestResetSuccess(page);
    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill('alice@example.com');
    await page.getByRole('button', { name: /send reset link/i }).click();
    await expect(page.getByRole('status')).toContainText(/check your inbox/i);
  });

  test('sends correct JSON body to POST /auth/request-password-reset', async ({ page }) => {
    let capturedBody = null;
    await page.route(API_REQUEST_RESET, async route => {
      capturedBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { message: 'ok' }, error: null }),
      });
    });

    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill('bob@example.com');
    await page.getByRole('button', { name: /send reset link/i }).click();
    await expect(page.getByRole('status')).toBeVisible();
    expect(capturedBody).toEqual({ email: 'bob@example.com' });
  });

  test('shows the same success banner for an unregistered email (no enumeration)', async ({ page }) => {
    await mockRequestResetSuccess(page);
    await page.goto('/forgot-password');
    await page.getByLabel('Email address').fill('not-registered@example.com');
    await page.getByRole('button', { name: /send reset link/i }).click();
    await expect(page.getByRole('status')).toContainText(/check your inbox/i);
  });

  test('"Sign in" footer link navigates to /login', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByRole('link', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});

// ---------------------------------------------------------------------------
// Reset password page
// ---------------------------------------------------------------------------

test.describe('Reset password page', () => {
  test('shows "invalid link" when no token query param is present', async ({ page }) => {
    await page.goto('/reset-password');
    await expect(page.getByRole('heading', { name: /invalid link/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /request a new reset link/i })).toBeVisible();
  });

  test('shows validation error when new password is too short', async ({ page }) => {
    await page.goto('/reset-password?token=abc123');
    await page.getByLabel('New password', { exact: true }).fill('short');
    await page.getByLabel('Confirm new password').fill('short');
    await page.getByRole('button', { name: /reset password/i }).click();
    await expect(page.getByText(/at least 8 characters/i)).toBeVisible();
  });

  test('shows validation error when passwords do not match', async ({ page }) => {
    await page.goto('/reset-password?token=abc123');
    await page.getByLabel('New password', { exact: true }).fill('Password01');
    await page.getByLabel('Confirm new password').fill('Password02');
    await page.getByRole('button', { name: /reset password/i }).click();
    await expect(page.getByText(/passwords do not match/i)).toBeVisible();
  });

  test('shows success message and sign-in link after a valid token', async ({ page }) => {
    await mockResetSuccess(page);
    await page.goto('/reset-password?token=valid-token-abc');
    await page.getByLabel('New password', { exact: true }).fill('NewPassword01');
    await page.getByLabel('Confirm new password').fill('NewPassword01');
    await page.getByRole('button', { name: /reset password/i }).click();
    await expect(page.getByRole('status')).toContainText(/password has been reset/i);
    await expect(page.getByRole('link', { name: /sign in/i })).toBeVisible();
  });

  test('sends correct JSON body to POST /auth/reset-password', async ({ page }) => {
    let capturedBody = null;
    await page.route(API_RESET, async route => {
      capturedBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { message: 'ok' }, error: null }),
      });
    });

    await page.goto('/reset-password?token=my-special-token');
    await page.getByLabel('New password', { exact: true }).fill('NewPassword01');
    await page.getByLabel('Confirm new password').fill('NewPassword01');
    await page.getByRole('button', { name: /reset password/i }).click();
    await expect(page.getByRole('status')).toBeVisible();
    expect(capturedBody).toEqual({ token: 'my-special-token', newPassword: 'NewPassword01' });
  });

  test('shows expired error and "request a new link" when token is expired', async ({ page }) => {
    await mockResetExpired(page);
    await page.goto('/reset-password?token=expired-token');
    await page.getByLabel('New password', { exact: true }).fill('NewPassword01');
    await page.getByLabel('Confirm new password').fill('NewPassword01');
    await page.getByRole('button', { name: /reset password/i }).click();
    await expect(page.getByRole('alert')).toContainText(/expired/i);
    await expect(page.getByRole('link', { name: /request a new reset link/i })).toBeVisible();
  });

  test('shows already-used error and "request a new link" when token was already used', async ({ page }) => {
    await mockResetUsed(page);
    await page.goto('/reset-password?token=used-token');
    await page.getByLabel('New password', { exact: true }).fill('NewPassword01');
    await page.getByLabel('Confirm new password').fill('NewPassword01');
    await page.getByRole('button', { name: /reset password/i }).click();
    await expect(page.getByRole('alert')).toContainText(/already been used/i);
    await expect(page.getByRole('link', { name: /request a new reset link/i })).toBeVisible();
  });

  test('shows generic error without a "request a new link" action for an invalid token', async ({ page }) => {
    await mockResetInvalid(page);
    await page.goto('/reset-password?token=garbage');
    await page.getByLabel('New password', { exact: true }).fill('NewPassword01');
    await page.getByLabel('Confirm new password').fill('NewPassword01');
    await page.getByRole('button', { name: /reset password/i }).click();
    await expect(page.getByRole('alert')).toContainText(/invalid/i);
    await expect(page.getByRole('link', { name: /request a new reset link/i })).not.toBeVisible();
  });

  test('"Back to sign in" link navigates to /login', async ({ page }) => {
    await page.goto('/reset-password?token=abc123');
    await page.getByRole('link', { name: /back to sign in/i }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});
