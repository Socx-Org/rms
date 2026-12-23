import { DateTime } from 'luxon';

/**
 * Converts a `datetime-local` input value (a bare wall-clock string with no
 * offset, e.g. "2026-12-31T09:00") into a UTC ISO string, treating that
 * wall-clock time as being in `timezone` -- not the browser's own timezone.
 * `new Date(value).toISOString()` interprets the string in the browser's
 * local zone, which silently produces the wrong instant whenever the
 * event's own timezone differs from the browser's (e.g. a form pre-filled
 * with a duplicated event's original timezone).
 */
export function localInputToIso(value, timezone) {
  const dt = DateTime.fromISO(value, { zone: timezone || 'UTC' });
  if (!dt.isValid) return new Date(value).toISOString();
  return dt.toUTC().toISO();
}
