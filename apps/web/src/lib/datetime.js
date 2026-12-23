import { DateTime, IANAZone } from 'luxon';

/** Whether `tz` is a timezone name Intl/Luxon actually recognize. Callers
 * should check this before `localInputToIso` -- the timezone field is a
 * freeform text input, so a typo must surface as a form error, not get
 * silently reinterpreted in the browser's own zone (which would desync the
 * stored instant from the displayed/stored timezone label, and later break
 * any timezone-aware rendering of this event). */
export function isValidTimezone(tz) {
  return typeof tz === 'string' && tz.length > 0 && IANAZone.isValidZone(tz);
}

/**
 * Converts a `datetime-local` input value (a bare wall-clock string with no
 * offset, e.g. "2026-12-31T09:00") into a UTC ISO string, treating that
 * wall-clock time as being in `timezone` -- not the browser's own timezone.
 * `new Date(value).toISOString()` interprets the string in the browser's
 * local zone, which silently produces the wrong instant whenever the
 * event's own timezone differs from the browser's (e.g. a form pre-filled
 * with a duplicated event's original timezone).
 *
 * Throws if `timezone` isn't valid -- callers must check `isValidTimezone`
 * first and surface a form error instead of reaching this.
 */
export function localInputToIso(value, timezone) {
  const dt = DateTime.fromISO(value, { zone: timezone || 'UTC' });
  if (!dt.isValid) throw new Error(`Invalid date/timezone (${dt.invalidReason}): ${dt.invalidExplanation}`);
  return dt.toUTC().toISO();
}
