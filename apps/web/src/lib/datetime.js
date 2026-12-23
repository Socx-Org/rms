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
 * Whether `value` (a bare "datetime-local" wall-clock string, e.g.
 * "2026-03-08T02:30") actually exists in `timezone`. During a
 * daylight-saving "spring forward" transition, the clock skips an hour --
 * e.g. in America/New_York on 2026-03-08, 02:00-02:59 never happens.
 * Luxon normalizes a value that falls in that gap to the next valid
 * instant (02:30 becomes 03:30) rather than marking it invalid, so this
 * checks that formatting the parsed result back out reproduces the exact
 * input; a mismatch means the requested local time doesn't exist. Assumes
 * `timezone` has already been checked with `isValidTimezone`.
 */
export function isExistingLocalTime(value, timezone) {
  const dt = DateTime.fromISO(value, { zone: timezone || 'UTC' });
  if (!dt.isValid) return false;
  return dt.toFormat("yyyy-MM-dd'T'HH:mm") === value;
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
 * Throws if `timezone` isn't valid, or if `value` doesn't exist in it (a
 * DST gap) -- callers must check `isValidTimezone` and `isExistingLocalTime`
 * first and surface a form error instead of reaching this.
 */
export function localInputToIso(value, timezone) {
  const dt = DateTime.fromISO(value, { zone: timezone || 'UTC' });
  if (!dt.isValid) throw new Error(`Invalid date/timezone (${dt.invalidReason}): ${dt.invalidExplanation}`);
  if (dt.toFormat("yyyy-MM-dd'T'HH:mm") !== value) throw new Error(`"${value}" does not exist in the ${timezone} timezone (likely a daylight-saving clock change).`);
  return dt.toUTC().toISO();
}
