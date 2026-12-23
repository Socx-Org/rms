import React, { useEffect, useRef, useState } from 'react';
import { localInputToIso, isValidTimezone, isExistingLocalTime } from '../lib/datetime.js';

/**
 * Shared event create/duplicate form. `initialValues` pre-fills
 * subject/description/location/timezone (used by duplicate); the date
 * field always starts blank, since a copied literal datetime is almost
 * always wrong (already in the past, or needs to be chosen deliberately).
 */
export default function EventFormModal({
  onClose,
  onSubmit,
  title = 'Create event',
  submitLabel = 'Create event',
  submittingLabel = 'Creating…',
  initialValues = {},
}) {
  const [subject, setSubject]       = useState(initialValues.subject ?? '');
  const [datetime, setDatetime]     = useState('');
  const [timezone, setTimezone]     = useState(() =>
    initialValues.eventTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC'
  );
  const [location, setLocation]     = useState(initialValues.location ?? '');
  const [description, setDesc]      = useState(initialValues.description ?? '');
  const [error, setError]           = useState(null);
  const [saving, setSaving]         = useState(false);
  const firstRef                    = useRef(null);

  useEffect(() => { firstRef.current?.focus(); }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    if (!subject.trim()) { setError('Subject is required.'); return; }
    if (!datetime)        { setError('Date & time is required.'); return; }
    if (!isValidTimezone(timezone)) { setError(`"${timezone}" is not a valid timezone (e.g. "Europe/Berlin").`); return; }
    if (!isExistingLocalTime(datetime, timezone)) { setError(`"${datetime}" does not exist in the ${timezone} timezone (likely a daylight-saving clock change) -- please choose a different time.`); return; }

    setSaving(true);
    try {
      await onSubmit({
        subject: subject.trim(),
        // The input is a bare wall-clock string ("2026-12-31T09:00") --
        // interpret it as being in the selected timezone, not the browser's.
        eventDatetime: localInputToIso(datetime, timezone),
        eventTimezone: timezone,
        // Sent as real strings (not `|| undefined`) so clearing a pre-filled
        // field in the duplicate form actually clears it -- the duplicate
        // endpoint treats an omitted field as "no opinion, keep the
        // original" but a present empty string as "clear it".
        location:      location.trim(),
        description:   description.trim(),
      });
      onClose();
    } catch (err) {
      setError(
        err?.response?.data?.error?.message ?? err?.message ?? 'Failed to save event.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-form-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <h2 id="event-form-heading" className="text-base font-semibold text-gray-900 mb-4">
          {title}
        </h2>

        {error && (
          <div role="alert" className="mb-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label htmlFor="ev-subject" className="block text-sm font-medium text-gray-700 mb-1">
              Subject <span aria-hidden className="text-red-500">*</span>
            </label>
            <input
              ref={firstRef}
              id="ev-subject"
              type="text"
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder="e.g. Annual team meeting"
              className="block w-full rounded-md border-0 px-3 py-2 text-sm text-gray-900 outline outline-1 -outline-offset-1 outline-gray-300 focus:outline-2 focus:-outline-offset-2 focus:outline-indigo-600"
            />
          </div>

          <div>
            <label htmlFor="ev-datetime" className="block text-sm font-medium text-gray-700 mb-1">
              Date &amp; time <span aria-hidden className="text-red-500">*</span>
            </label>
            <input
              id="ev-datetime"
              type="datetime-local"
              value={datetime}
              onChange={e => setDatetime(e.target.value)}
              className="block w-full rounded-md border-0 px-3 py-2 text-sm text-gray-900 outline outline-1 -outline-offset-1 outline-gray-300 focus:outline-2 focus:-outline-offset-2 focus:outline-indigo-600"
            />
          </div>

          <div>
            <label htmlFor="ev-timezone" className="block text-sm font-medium text-gray-700 mb-1">
              Timezone
            </label>
            <input
              id="ev-timezone"
              type="text"
              value={timezone}
              onChange={e => setTimezone(e.target.value)}
              placeholder="e.g. Europe/Berlin"
              className="block w-full rounded-md border-0 px-3 py-2 text-sm text-gray-900 outline outline-1 -outline-offset-1 outline-gray-300 focus:outline-2 focus:-outline-offset-2 focus:outline-indigo-600"
            />
          </div>

          <div>
            <label htmlFor="ev-location" className="block text-sm font-medium text-gray-700 mb-1">
              Location
            </label>
            <input
              id="ev-location"
              type="text"
              value={location}
              onChange={e => setLocation(e.target.value)}
              placeholder="e.g. Conference Room B"
              className="block w-full rounded-md border-0 px-3 py-2 text-sm text-gray-900 outline outline-1 -outline-offset-1 outline-gray-300 focus:outline-2 focus:-outline-offset-2 focus:outline-indigo-600"
            />
          </div>

          <div>
            <label htmlFor="ev-description" className="block text-sm font-medium text-gray-700 mb-1">
              Description
            </label>
            <textarea
              id="ev-description"
              rows={3}
              value={description}
              onChange={e => setDesc(e.target.value)}
              placeholder="Optional details…"
              className="block w-full rounded-md border-0 px-3 py-2 text-sm text-gray-900 outline outline-1 -outline-offset-1 outline-gray-300 focus:outline-2 focus:-outline-offset-2 focus:outline-indigo-600 resize-none"
            />
          </div>

          <div className="flex justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-4 py-2 text-sm font-medium text-gray-700 bg-white ring-1 ring-inset ring-gray-300 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              aria-label={submitLabel}
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
            >
              {saving ? submittingLabel : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
