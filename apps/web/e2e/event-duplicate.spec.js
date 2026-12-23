import { test, expect } from '@playwright/test';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FAKE_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyIsInJvbGUiOiJ1c2VyIn0.fake';
const USER_ID  = 'user-123';
const EVENT_ID = 'evt-001';
const NEW_EVENT_ID = 'evt-002';

function makeEvent(overrides = {}) {
  return {
    id:            EVENT_ID,
    ownerId:       USER_ID,
    subject:       'Annual Team Meeting',
    eventDatetime: '2026-06-15T09:00:00.000Z',
    eventTimezone: 'UTC',
    location:      'Conference Room B',
    description:   'Q2 review session',
    status:        'ACTIVE',
    createdAt:     '2026-01-01T00:00:00.000Z',
    myRole:        null,
    reminders:     [],
    subscribers:   [],
    ...overrides,
  };
}

/**
 * Stubs GET /events/:id (and its sub-resource tabs with empty lists so they
 * don't error) and POST /events/:id/duplicate.
 */
async function setup(page, options = {}) {
  const {
    event        = makeEvent(),
    duplicateResponse = null, // null = not stubbed (network error expected not to occur)
    duplicateStatus   = 201,
  } = options;

  await page.addInitScript((t) => localStorage.setItem('rms_token', t), FAKE_TOKEN);

  await page.route(`**/api/v1/events/${EVENT_ID}`, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { event }, error: null }),
    });
  });

  await page.route(`**/api/v1/events/${EVENT_ID}/reminders**`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { reminders: [] }, error: null }) })
  );
  await page.route(`**/api/v1/events/${EVENT_ID}/subscribers**`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { subscribers: [] }, error: null }) })
  );
  await page.route(`**/api/v1/events/${EVENT_ID}/access**`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { grants: [] }, error: null }) })
  );

  if (duplicateResponse) {
    await page.route(`**/api/v1/events/${EVENT_ID}/duplicate`, (route) =>
      route.fulfill({ status: duplicateStatus, contentType: 'application/json', body: JSON.stringify(duplicateResponse) })
    );
  }

  // The page navigates to the new event after a successful duplicate.
  await page.route(`**/api/v1/events/${NEW_EVENT_ID}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { event: makeEvent({ id: NEW_EVENT_ID, subject: 'Annual Team Meeting (copy)' }) }, error: null }),
    })
  );
  for (const sub of ['reminders', 'subscribers', 'access']) {
    await page.route(`**/api/v1/events/${NEW_EVENT_ID}/${sub}**`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { [sub]: sub === 'access' ? undefined : [], grants: sub === 'access' ? [] : undefined }, error: null }) })
    );
  }
}

function successBody(overrides = {}) {
  return {
    success: true,
    error: null,
    data: {
      event: makeEvent({ id: NEW_EVENT_ID, subject: 'Annual Team Meeting', eventDatetime: '2026-12-31T09:00:00.000Z' }),
      skippedReminders: [],
      ...overrides,
    },
  };
}

// ---------------------------------------------------------------------------

test.describe('Event duplication', () => {
  test('Duplicate button is visible to the owner', async ({ page }) => {
    await setup(page);
    await page.goto(`/events/${EVENT_ID}`);
    await expect(page.getByRole('button', { name: 'Duplicate' })).toBeVisible();
  });

  test('Duplicate button is visible to a CONTRIBUTOR', async ({ page }) => {
    await setup(page, { event: makeEvent({ ownerId: 'other-user', myRole: 'CONTRIBUTOR' }) });
    await page.goto(`/events/${EVENT_ID}`);
    await expect(page.getByRole('button', { name: 'Duplicate' })).toBeVisible();
  });

  test('Duplicate button is hidden from a READER', async ({ page }) => {
    await setup(page, { event: makeEvent({ ownerId: 'other-user', myRole: 'READER' }) });
    await page.goto(`/events/${EVENT_ID}`);
    await expect(page.getByRole('button', { name: 'Duplicate' })).not.toBeVisible();
  });

  test('Duplicate button is visible even on a CANCELLED event', async ({ page }) => {
    await setup(page, { event: makeEvent({ status: 'CANCELLED' }) });
    await page.goto(`/events/${EVENT_ID}`);
    await expect(page.getByRole('button', { name: 'Duplicate' })).toBeVisible();
  });

  test('opens a modal pre-filled with subject/location/description, with a blank date', async ({ page }) => {
    await setup(page);
    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();

    await expect(page.getByRole('heading', { name: 'Duplicate event' })).toBeVisible();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Subject')).toHaveValue('Annual Team Meeting');
    await expect(dialog.getByLabel('Location')).toHaveValue('Conference Room B');
    await expect(dialog.getByLabel('Description')).toHaveValue('Q2 review session');
    await expect(dialog.getByLabel('Date & time')).toHaveValue('');
  });

  test('requires a date before submitting', async ({ page }) => {
    await setup(page);
    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();
    await page.getByRole('button', { name: 'Duplicate event' }).click();
    await expect(page.getByText(/date & time is required/i)).toBeVisible();
  });

  test('sends the correct request and navigates to the new event on success', async ({ page }) => {
    let capturedBody = null;
    await setup(page, { duplicateResponse: successBody(), duplicateStatus: 201 });
    await page.route(`**/api/v1/events/${EVENT_ID}/duplicate`, async (route) => {
      capturedBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(successBody()) });
    });

    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();
    await page.getByRole('dialog').getByLabel('Date & time').fill('2026-12-31T09:00');
    await page.getByRole('button', { name: 'Duplicate event' }).click();

    await expect(page).toHaveURL(new RegExp(`/events/${NEW_EVENT_ID}$`));
    expect(capturedBody.eventDatetime).toContain('2026-12-31');
    // The form re-sends the (editable, pre-filled) subject/location/description
    // too -- the backend honours edits to them rather than always re-copying
    // the original's values.
    expect(capturedBody.subject).toBe('Annual Team Meeting');
    expect(capturedBody.location).toBe('Conference Room B');
  });

  test('an edited subject/location is actually sent, not the original\'s', async ({ page }) => {
    let capturedBody = null;
    await setup(page, { duplicateResponse: successBody() });
    await page.route(`**/api/v1/events/${EVENT_ID}/duplicate`, async (route) => {
      capturedBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(successBody()) });
    });

    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Subject').fill('Annual Team Meeting (Q3)');
    await dialog.getByLabel('Location').fill('Room 9');
    await dialog.getByLabel('Date & time').fill('2026-12-31T09:00');
    await page.getByRole('button', { name: 'Duplicate event' }).click();

    await expect(page).toHaveURL(new RegExp(`/events/${NEW_EVENT_ID}$`));
    expect(capturedBody.subject).toBe('Annual Team Meeting (Q3)');
    expect(capturedBody.location).toBe('Room 9');
  });

  test('shows a notice listing any reminders that could not be carried over', async ({ page }) => {
    await setup(page, {
      duplicateResponse: successBody({
        skippedReminders: [{ id: 'rem-1', subjectTemplate: 'Old reminder', reason: 'Would be less than 5 minutes in the future at the new date.' }],
      }),
    });

    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();
    await page.getByRole('dialog').getByLabel('Date & time').fill('2026-12-31T09:00');
    await page.getByRole('button', { name: 'Duplicate event' }).click();

    await expect(page).toHaveURL(new RegExp(`/events/${NEW_EVENT_ID}$`));
    await expect(page.getByRole('status').filter({ hasText: 'Old reminder' })).toBeVisible();
  });

  test('Cancel closes the modal without submitting', async ({ page }) => {
    await setup(page);
    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Timezone-aware date conversion -- the browser's own local timezone must
// not affect what instant gets submitted; only the event's own timezone
// (pre-filled from the original) does.
// ---------------------------------------------------------------------------

test.describe('Event duplication — timezone handling', () => {
  test.use({ timezoneId: 'America/New_York' }); // deliberately different from the event's own Asia/Tokyo

  test('submits the UTC instant for the event\'s own timezone, not the browser\'s', async ({ page }) => {
    let capturedBody = null;
    await setup(page, {
      event: makeEvent({ eventTimezone: 'Asia/Tokyo' }),
      duplicateResponse: successBody(),
    });
    await page.route(`**/api/v1/events/${EVENT_ID}/duplicate`, async (route) => {
      capturedBody = JSON.parse(route.request().postData() ?? '{}');
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(successBody()) });
    });

    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Timezone')).toHaveValue('Asia/Tokyo');
    // Typed as 09:00 -- intended to mean 09:00 in Tokyo, not 09:00 in the
    // browser's forced America/New_York.
    await dialog.getByLabel('Date & time').fill('2026-12-31T09:00');
    await page.getByRole('button', { name: 'Duplicate event' }).click();

    await expect(page).toHaveURL(new RegExp(`/events/${NEW_EVENT_ID}$`));
    // 09:00 JST (UTC+9) = 00:00 UTC the same day.
    expect(capturedBody.eventDatetime).toBe('2026-12-31T00:00:00.000Z');
  });

  test('rejects an invalid timezone instead of silently falling back to the browser\'s', async ({ page }) => {
    let requestMade = false;
    await setup(page);
    await page.route(`**/api/v1/events/${EVENT_ID}/duplicate`, async (route) => {
      requestMade = true;
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(successBody()) });
    });

    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Timezone').fill('Not/AZone');
    await dialog.getByLabel('Date & time').fill('2026-12-31T09:00');
    await page.getByRole('button', { name: 'Duplicate event' }).click();

    await expect(page.getByText(/not a valid timezone/i)).toBeVisible();
    expect(requestMade).toBe(false);
    await expect(dialog).toBeVisible(); // modal stays open, did not navigate away
  });

  test('rejects a local time that does not exist (DST spring-forward gap)', async ({ page }) => {
    let requestMade = false;
    await setup(page, { event: makeEvent({ eventTimezone: 'America/New_York' }) });
    await page.route(`**/api/v1/events/${EVENT_ID}/duplicate`, async (route) => {
      requestMade = true;
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(successBody()) });
    });

    await page.goto(`/events/${EVENT_ID}`);
    await page.getByRole('button', { name: 'Duplicate' }).click();
    const dialog = page.getByRole('dialog');
    // 2026-03-08 02:00-02:59 never happens in America/New_York -- clocks
    // jump straight from 01:59 to 03:00.
    await dialog.getByLabel('Date & time').fill('2026-03-08T02:30');
    await page.getByRole('button', { name: 'Duplicate event' }).click();

    await expect(page.getByText(/does not exist/i)).toBeVisible();
    expect(requestMade).toBe(false);
    await expect(dialog).toBeVisible();
  });
});
