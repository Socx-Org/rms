const request = require('supertest');
const path = require('path');
const dotenv = require('dotenv');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const { startServer, stopServer } = require('../test_helpers/server');

describe('POST /events/:id/duplicate', () => {
  const WORKER_ID = process.env.JEST_WORKER_ID ? parseInt(process.env.JEST_WORKER_ID, 10) : 0;
  const EXPECTED_PORT = 3000 + WORKER_ID;
  process.env.PORT = '0';
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  let serverInfo;
  let baseUrl;
  const prisma = new PrismaClient();

  try {
    const rootEnv = path.resolve(__dirname, '..', '..', '..', '..', '.env.dev');
    if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv, override: true });
  } catch (e) {}

  async function createVerifiedUser(suffix) {
    const email = `evdup+${suffix}@example.com`;
    const pw = 'Password01';
    await request(baseUrl)
      .post('/api/v1/auth/register')
      .send({ firstname: 'Dup', lastname: 'Test', email, password: pw, timezone: 'UTC' })
      .set('Accept', 'application/json');
    const rec = await prisma.user.findUnique({ where: { email } });
    await prisma.user.update({ where: { id: rec.id }, data: { emailVerified: true, emailVerifiedAt: new Date() } });
    const token = jwt.sign({ sub: rec.id, role: 'user' }, process.env.JWT_SECRET, { expiresIn: '7d' });
    return { userId: rec.id, email, token };
  }

  /** Create event with eventDatetime a fixed number of hours from now. */
  async function createEvent(token, offsetHours = 48, overrides = {}) {
    const dt = new Date(Date.now() + offsetHours * 3600 * 1000).toISOString();
    const r = await request(baseUrl)
      .post('/api/v1/events')
      .set('Authorization', `Bearer ${token}`)
      .send({ subject: 'Original Event', description: 'Original description', eventDatetime: dt, eventTimezone: 'UTC', location: 'Room 1', ...overrides })
      .set('Accept', 'application/json');
    return r.body.data.event;
  }

  /** remind_at a fixed number of hours before the given event's datetime. */
  function remindAtHoursBefore(eventDatetime, hoursBefore) {
    return new Date(new Date(eventDatetime).getTime() - hoursBefore * 3600 * 1000).toISOString();
  }

  async function createReminder(token, eventId, overrides = {}) {
    return request(baseUrl)
      .post(`/api/v1/events/${eventId}/reminders`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        remind_at:        new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        subject_template: 'Reminder: {{event_subject}}',
        body_template:    '<p>Hi {{subscriber_firstname}}</p>',
        channels:         ['email'],
        ...overrides,
      });
  }

  async function createSubscriber(token, eventId, overrides = {}) {
    return request(baseUrl)
      .post(`/api/v1/events/${eventId}/subscribers`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        firstname: 'Alice',
        lastname:  'Subscriber',
        contacts:  [{ channel: 'email', contact_value: `alice-${Date.now()}@example.com`, is_primary: true }],
        ...overrides,
      });
  }

  beforeAll(async () => {
    serverInfo = await startServer(EXPECTED_PORT, { timeout: 15000 });
    baseUrl = serverInfo.baseUrl;
  }, 20000);

  afterAll(async () => {
    await prisma.$disconnect();
    await stopServer(serverInfo);
  });

  test('copies details, reminders (lead time preserved), and subscribers onto a new event', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-full`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48); // 48h from now

    const remindAt = remindAtHoursBefore(original.eventDatetime, 24); // 24h lead
    const remResp = await createReminder(token, original.id, { remind_at: remindAt, recurrence: 'weekly' });
    expect(remResp.status).toBe(201);

    const subResp = await createSubscriber(token, original.id, {
      contacts: [
        { channel: 'email', contact_value: `alice-${suffix}@example.com`, is_primary: true },
        { channel: 'sms', contact_value: '+15551234567', is_primary: false, label: 'Mobile' },
      ],
    });
    expect(subResp.status).toBe(201);

    const newEventDatetime = new Date(Date.now() + 240 * 3600 * 1000).toISOString(); // 10 days out
    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventDatetime: newEventDatetime })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    const newEvent = dup.body.data.event;
    expect(newEvent.id).not.toBe(original.id);
    expect(newEvent.subject).toBe('Original Event');
    expect(newEvent.description).toBe('Original description');
    expect(newEvent.location).toBe('Room 1');
    expect(newEvent.eventTimezone).toBe('UTC');
    expect(newEvent.status).toBe('ACTIVE');
    expect(new Date(newEvent.eventDatetime).toISOString()).toBe(newEventDatetime);

    expect(dup.body.data.skippedReminders).toEqual([]);
    expect(newEvent.reminders).toHaveLength(1);
    const newReminder = newEvent.reminders[0];
    expect(newReminder.subjectTemplate).toBe('Reminder: {{event_subject}}');
    expect(newReminder.recurrence).toBe('WEEKLY');
    expect(newReminder.status).toBe('SCHEDULED');
    expect(newReminder.occurrenceCount).toBe(0);
    // 24h lead preserved relative to the NEW event date
    const expectedRemindAt = new Date(new Date(newEventDatetime).getTime() - 24 * 3600 * 1000).getTime();
    expect(new Date(newReminder.remindAt).getTime()).toBe(expectedRemindAt);

    expect(newEvent.subscribers).toHaveLength(1);
    const newSub = newEvent.subscribers[0];
    expect(newSub.firstname).toBe('Alice');
    expect(newSub.lastname).toBe('Subscriber');
    expect(newSub.status).toBe('ACTIVE');
    expect(newSub.contacts).toHaveLength(2);
    const emailContact = newSub.contacts.find(c => c.channel === 'EMAIL');
    const smsContact   = newSub.contacts.find(c => c.channel === 'SMS');
    expect(emailContact.contactValue).toBe(`alice-${suffix}@example.com`);
    expect(emailContact.isPrimary).toBe(true);
    expect(smsContact.label).toBe('Mobile');
    expect(smsContact.isPrimary).toBe(false);
  }, 30000);

  test('honours subject/description/location overrides instead of always re-copying the original', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-override`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString(),
        subject: 'Original Event (Q3)',
        description: 'Updated description',
        location: 'Room 9',
      })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    expect(dup.body.data.event.subject).toBe('Original Event (Q3)');
    expect(dup.body.data.event.description).toBe('Updated description');
    expect(dup.body.data.event.location).toBe('Room 9');

    // The original itself is untouched
    const unchanged = await request(baseUrl)
      .get(`/api/v1/events/${original.id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'application/json');
    expect(unchanged.body.data.event.subject).toBe('Original Event');
  }, 30000);

  test('an empty/blank subject override falls back to the original\'s subject rather than saving blank', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-blanksubject`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString(), subject: '   ' })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    expect(dup.body.data.event.subject).toBe('Original Event');
  }, 30000);

  test('an explicit empty string for description/location clears them rather than keeping the original\'s', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-clearfields`;
    const { token } = await createVerifiedUser(suffix);
    // original has description: 'Original description', location: 'Room 1' (see createEvent())
    const original = await createEvent(token, 48);

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString(),
        description: '',
        location: '',
      })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    expect(dup.body.data.event.description).toBe('');
    expect(dup.body.data.event.location).toBe('');
  }, 30000);

  test('preserves a contact\'s INACTIVE status rather than reactivating it', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-inactivecontact`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);

    const subResp = await createSubscriber(token, original.id, {
      contacts: [
        { channel: 'email', contact_value: `active-${suffix}@example.com`, is_primary: true },
        { channel: 'email', contact_value: `disabled-${suffix}@example.com`, is_primary: false },
      ],
    });
    const subId = subResp.body.data.subscriber.id;
    const inactiveContactId = subResp.body.data.subscriber.contacts
      .find(c => c.contactValue === `disabled-${suffix}@example.com`).id;

    // An event manager deliberately disables this one contact method.
    const patch = await request(baseUrl)
      .patch(`/api/v1/events/${original.id}/subscribers/${subId}/contacts/${inactiveContactId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'inactive' });
    expect(patch.status).toBe(200);
    expect(patch.body.data.contact.status).toBe('INACTIVE');

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    const newContacts = dup.body.data.event.subscribers[0].contacts;
    const newActive = newContacts.find(c => c.contactValue === `active-${suffix}@example.com`);
    const newInactive = newContacts.find(c => c.contactValue === `disabled-${suffix}@example.com`);
    expect(newActive.status).toBe('ACTIVE');
    expect(newInactive.status).toBe('INACTIVE');
  }, 30000);

  test('preserves an unsubscribed subscriber\'s status rather than resetting it', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-unsub`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);

    const subResp = await createSubscriber(token, original.id, {
      contacts: [{ channel: 'email', contact_value: `bob-${suffix}@example.com` }],
    });
    const subId = subResp.body.data.subscriber.id;
    await request(baseUrl)
      .post(`/api/v1/events/${original.id}/subscribers/${subId}/unsubscribe`)
      .set('Authorization', `Bearer ${token}`);

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    expect(dup.body.data.event.subscribers).toHaveLength(1);
    expect(dup.body.data.event.subscribers[0].status).toBe('UNSUBSCRIBED');
  }, 30000);

  test('skips a reminder whose recalculated lead time would be in the past, without failing the whole duplicate', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-skip`;
    const { token } = await createVerifiedUser(suffix);
    // Original event only 1 hour out, reminder 30 min before it
    const original = await createEvent(token, 1);
    const remindAt = remindAtHoursBefore(original.eventDatetime, 0.5);
    const remResp = await createReminder(token, original.id, { remind_at: remindAt });
    expect(remResp.status).toBe(201);
    const reminderId = remResp.body.data.reminder.id;

    // Duplicate to a new event only 10 minutes out -- the preserved 30-minute
    // lead time would land in the past relative to now.
    const newEventDatetime = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventDatetime: newEventDatetime })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    expect(dup.body.data.event.reminders).toHaveLength(0);
    expect(dup.body.data.skippedReminders).toHaveLength(1);
    expect(dup.body.data.skippedReminders[0].id).toBe(reminderId);
    expect(dup.body.data.skippedReminders[0].reason).toMatch(/5 minutes/i);
  }, 30000);

  test('does not copy dispatch or report history', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-nohist`;
    const { token, userId } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);
    const remindAt = remindAtHoursBefore(original.eventDatetime, 1);
    const remResp = await createReminder(token, original.id, { remind_at: remindAt });
    const reminderId = remResp.body.data.reminder.id;

    const subResp = await createSubscriber(token, original.id, {
      contacts: [{ channel: 'email', contact_value: `carl-${suffix}@example.com` }],
    });
    const subscriberId = subResp.body.data.subscriber.id;
    const contactId = subResp.body.data.subscriber.contacts[0].id;

    // Fabricate a dispatch row directly, as if this reminder had already fired once.
    await prisma.reminderDispatch.create({
      data: {
        reminderId, subscriberId, subscriberContactId: contactId,
        channel: 'EMAIL', renderedBody: 'hi', status: 'SENT', sentAt: new Date(),
      },
    });

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    const newReminderId = dup.body.data.event.reminders[0].id;
    const dispatches = await prisma.reminderDispatch.findMany({ where: { reminderId: newReminderId } });
    expect(dispatches).toHaveLength(0);
  }, 30000);

  test('does not copy event sharing (access grants) to the new event', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-noaccess`;
    const { token: ownerToken } = await createVerifiedUser(`${suffix}-owner`);
    const { userId: contributorId, token: contributorToken } = await createVerifiedUser(`${suffix}-contrib`);
    const original = await createEvent(ownerToken, 48);

    await request(baseUrl)
      .post(`/api/v1/events/${original.id}/access`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: contributorId, role: 'CONTRIBUTOR' });

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    const newEventId = dup.body.data.event.id;

    // The contributor on the original has no access to the new event at all
    const asContributor = await request(baseUrl)
      .get(`/api/v1/events/${newEventId}`)
      .set('Authorization', `Bearer ${contributorToken}`)
      .set('Accept', 'application/json');
    expect(asContributor.status).toBe(403);
  }, 30000);

  test('rejects duplication without eventDatetime', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-noDate`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .set('Accept', 'application/json');

    expect(dup.status).toBe(400);
    expect(dup.body.error.code).toBe('INVALID_PAYLOAD');
  });

  test('a user with no access to the event cannot duplicate it', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-forbidden`;
    const { token: ownerToken } = await createVerifiedUser(`${suffix}-owner`);
    const { token: strangerToken } = await createVerifiedUser(`${suffix}-stranger`);
    const original = await createEvent(ownerToken, 48);

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(403);
  });

  test('a READER (not contributor/owner) cannot duplicate the event', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-reader`;
    const { token: ownerToken } = await createVerifiedUser(`${suffix}-owner`);
    const { userId: readerId, token: readerToken } = await createVerifiedUser(`${suffix}-reader`);
    const original = await createEvent(ownerToken, 48);

    await request(baseUrl)
      .post(`/api/v1/events/${original.id}/access`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: readerId, role: 'READER' });

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${readerToken}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(403);
  });

  test('duplicating a CANCELLED event is allowed and produces an ACTIVE new event', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-cancelled`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);
    const cancel = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/cancel`)
      .set('Authorization', `Bearer ${token}`);
    expect(cancel.status).toBe(200);

    // The owner must still be able to view their own cancelled event -- the
    // detail page (and its Duplicate button) would otherwise be unreachable
    // for a real, non-admin user, even though the endpoint below has no
    // status restriction.
    const get = await request(baseUrl)
      .get(`/api/v1/events/${original.id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'application/json');
    expect(get.status).toBe(200);

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    expect(dup.body.data.event.status).toBe('ACTIVE');
  }, 30000);

  test('an ARCHIVED (soft-deleted) event still 404s for a non-admin owner -- CANCELLED visibility fix must not loosen this', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-archived`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);

    const del = await request(baseUrl)
      .delete(`/api/v1/events/${original.id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'application/json');
    expect(del.status).toBe(200);
    expect(del.body.data.event.status).toBe('ARCHIVED');

    const get = await request(baseUrl)
      .get(`/api/v1/events/${original.id}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'application/json');
    expect(get.status).toBe(404);
  }, 30000);

  test('the duplicate endpoint itself has no status restriction, even for ARCHIVED -- only the detail-page view does', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-archdup`;
    const { token } = await createVerifiedUser(suffix);
    const original = await createEvent(token, 48);
    const del = await request(baseUrl)
      .delete(`/api/v1/events/${original.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(del.status).toBe(200);

    // A caller who already knows the id (an admin, or a direct API/tooling
    // call) can still duplicate an archived event -- the endpoint deliberately
    // carries no status check. Ordinary non-admin users just can't discover
    // this path through the UI, because they can't load an archived event's
    // page at all (soft-delete semantics, see the test above).
    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');
    expect(dup.status).toBe(201);
    expect(dup.body.data.event.status).toBe('ACTIVE');
  }, 30000);

  test('duplicate is owned by the duplicating user, even if they are not the original owner', async () => {
    const suffix = `${Date.now() % 100000}-w${WORKER_ID}-newowner`;
    const { token: ownerToken } = await createVerifiedUser(`${suffix}-owner`);
    const { userId: contributorId, token: contributorToken } = await createVerifiedUser(`${suffix}-contrib`);
    const original = await createEvent(ownerToken, 48);

    await request(baseUrl)
      .post(`/api/v1/events/${original.id}/access`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: contributorId, role: 'CONTRIBUTOR' });

    const dup = await request(baseUrl)
      .post(`/api/v1/events/${original.id}/duplicate`)
      .set('Authorization', `Bearer ${contributorToken}`)
      .send({ eventDatetime: new Date(Date.now() + 240 * 3600 * 1000).toISOString() })
      .set('Accept', 'application/json');

    expect(dup.status).toBe(201);
    expect(dup.body.data.event.ownerId).toBe(contributorId);
  }, 30000);
});
