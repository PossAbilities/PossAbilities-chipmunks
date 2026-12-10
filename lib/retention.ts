import fs from 'node:fs';
import path from 'node:path';
import { getDb, UPLOADS_DIR } from '@/lib/db';

/**
 * Data retention: children's bookings are deleted automatically 12 months
 * after the last club day they were booked on (agreed by Ryan Bott, 10 Dec 2026,
 * and recorded in the Digital Hub app register).
 *
 * A booking goes with everything linked to it: the child's details, health
 * notes, address, contacts, photo, signature, collectors (and their photos),
 * the days booked, and the emails sent about it. Expired sign-in links go too.
 * Runs at start-up and then once a day (see instrumentation.ts).
 */
export const KEEP_MONTHS = 12;

function removeUpload(name: string): boolean {
  if (!name) return false;
  // Only ever delete a plain file name inside the uploads folder.
  const base = path.basename(name);
  if (base !== name || base.startsWith('.')) return false;
  const file = path.join(UPLOADS_DIR, base);
  try {
    fs.unlinkSync(file);
    return true;
  } catch {
    return false; // already gone
  }
}

export function runRetention(now: Date = new Date()): { bookings: number; files: number; emails: number; links: number } {
  const db = getDb();
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - KEEP_MONTHS);
  const cutoffDay = cutoff.toISOString().slice(0, 10); // YYYY-MM-DD
  const cutoffTime = cutoff.toISOString().replace('T', ' ').slice(0, 19); // SQLite datetime()

  // The last club day for each booking; a booking with no days falls back to
  // the date it was made.
  const expired = db
    .prepare(
      `SELECT b.id, b.photo, b.signature
         FROM bookings b
         LEFT JOIN booking_days bd ON bd.booking_id = b.id
         LEFT JOIN sessions s ON s.id = bd.session_id
        GROUP BY b.id
       HAVING COALESCE(MAX(s.date), substr(b.created_at, 1, 10)) < ?`,
    )
    .all(cutoffDay) as { id: number; photo: string; signature: string }[];

  let files = 0;
  let emails = 0;
  if (expired.length) {
    const collectorPhotos = db.prepare('SELECT photo FROM booking_collectors WHERE booking_id = ?');
    const deleteEmails = db.prepare('DELETE FROM emails WHERE booking_id = ?');
    const deleteBooking = db.prepare('DELETE FROM bookings WHERE id = ?');
    const toRemove: string[] = [];
    db.transaction(() => {
      for (const b of expired) {
        toRemove.push(b.photo, b.signature);
        for (const c of collectorPhotos.all(b.id) as { photo: string }[]) toRemove.push(c.photo);
        emails += deleteEmails.run(b.id).changes;
        deleteBooking.run(b.id); // cascades to booking_days and booking_collectors
      }
    })();
    // Files only after the rows are gone, so a failure never leaves a row
    // pointing at a missing photo.
    for (const name of toRemove) if (removeUpload(name)) files++;
  }

  // Emails no longer tied to a booking (e.g. old staff emails) after the same period.
  emails += db.prepare('DELETE FROM emails WHERE booking_id IS NULL AND created_at < ?').run(cutoffTime).changes;

  // Sign-in links are only useful for 15 minutes; keep a month for rate limiting.
  const linkCutoff = new Date(now.getTime() - 30 * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);
  const links = db.prepare('DELETE FROM magic_links WHERE created_at < ?').run(linkCutoff).changes;

  return { bookings: expired.length, files, emails, links };
}

let started = false;

/** Run now, then every 24 hours, inside the server process. */
export function startRetention(): void {
  if (started) return;
  started = true;
  const tick = () => {
    try {
      const r = runRetention();
      console.log(
        `[retention] removed ${r.bookings} booking(s) older than ${KEEP_MONTHS} months, ${r.files} file(s), ${r.emails} email(s), ${r.links} old sign-in link(s)`,
      );
    } catch (e) {
      console.error('[retention] failed:', (e as Error)?.message ?? e);
    }
  };
  tick();
  setInterval(tick, 24 * 60 * 60 * 1000).unref();
}
