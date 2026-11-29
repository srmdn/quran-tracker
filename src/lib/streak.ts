import { db } from "../db/connection.ts";
import { getUserTarget } from "./targets.ts";
import { getWibDateYmd } from "./wib-date.ts";
import { isActiveMemberRole } from "./roles.ts";

export type UserStreak = {
  current_streak: number;
  longest_streak: number;
  last_active_date: string | null;
};

export type HeatmapEntry = {
  date: string;
  met_target: boolean;
  total_juz: number;
  frozen: boolean;
};

function ymdToEpochDay(ymd: string): number {
  const [year, month, day] = ymd.split("-").map(Number);
  return Math.floor(Date.UTC(year!, month! - 1, day!) / 86400000);
}

export function getUserStreak(userId: number, todayWib?: string): UserStreak {
  const row = db
    .prepare("SELECT current_streak, longest_streak, last_active_date FROM user_streaks WHERE user_id = ?")
    .get(userId) as UserStreak | null;
  const stored = row ?? { current_streak: 0, longest_streak: 0, last_active_date: null };

  // A missed, unprotected calendar day makes the effective streak zero.
  if (todayWib && stored.last_active_date && stored.current_streak > 0) {
    const gap = ymdToEpochDay(todayWib) - ymdToEpochDay(stored.last_active_date);
    if (gap >= 2) {
      return { ...stored, current_streak: 0 };
    }
  }

  return stored;
}

// Returns true if the streak is currently active (last active date is within 1 day of today)
export function isStreakActive(lastActiveDate: string | null, todayWib: string): boolean {
  if (!lastActiveDate) return false;
  return ymdToEpochDay(todayWib) - ymdToEpochDay(lastActiveDate) < 2;
}

// Returns the new streak value if it changed, 0 if no change (already counted today or no activity)
export function checkAndUpdateStreak(userId: number, todayWib: string, allowAutomatic = true): number {
  const target = getUserTarget(userId);
  if (!target) return 0;

  const hasActivity = db.prepare(`
    SELECT 1 FROM (
      SELECT date_wib FROM tilawah_logs WHERE user_id = ? AND date_wib = ?
      UNION ALL
      SELECT date_wib FROM murojaah_logs WHERE user_id = ? AND date_wib = ?
    ) LIMIT 1
  `).get(userId, todayWib, userId, todayWib);
  if (!hasActivity) return 0;

  const autoProtected = allowAutomatic && applyAutomaticFreezeForUser(userId, todayWib);
  const existing = getUserStreak(userId, todayWib);
  if (autoProtected && existing.last_active_date === todayWib) return existing.current_streak;
  const todayEpoch = ymdToEpochDay(todayWib);

  let newCurrent = existing.current_streak;

  if (existing.last_active_date === todayWib) {
    // Already counted today — no change needed
    return 0;
  } else if (existing.last_active_date) {
    const lastEpoch = ymdToEpochDay(existing.last_active_date);
    const gap = todayEpoch - lastEpoch;

    if (gap === 1) {
      // A reading on the next calendar day extends the streak
      newCurrent = hasStoredReadingAnchor(userId, existing) ? existing.current_streak + 1 : 1;
    } else {
      // A missed day breaks the streak until it is protected
      newCurrent = 1;
    }
  } else {
    // First ever active day
    newCurrent = 1;
  }

  const newLongest = Math.max(newCurrent, existing.longest_streak);

  db.prepare(`
    INSERT INTO user_streaks (user_id, current_streak, longest_streak, last_active_date, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      current_streak   = excluded.current_streak,
      longest_streak   = excluded.longest_streak,
      last_active_date = excluded.last_active_date,
      updated_at       = datetime('now')
  `).run(userId, newCurrent, newLongest, todayWib);

  return newCurrent;
}

export const FREEZE_CREDITS_PER_MONTH = 4;

export function getFreezeCreditsLeft(userId: number, yearMonth: string): number {
  const used = (db
    .prepare("SELECT COUNT(*) AS cnt FROM streak_freezes WHERE user_id = ? AND date_wib LIKE ?")
    .get(userId, `${yearMonth}-%`) as { cnt: number }).cnt;
  return Math.max(0, FREEZE_CREDITS_PER_MONTH - used);
}

export function isFrozen(userId: number, dateWib: string): boolean {
  return !!db.prepare("SELECT 1 FROM streak_freezes WHERE user_id = ? AND date_wib = ?").get(userId, dateWib);
}

function previousDate(date: string, days = 1): string {
  return new Date((ymdToEpochDay(date) - days) * 86400000).toISOString().slice(0, 10);
}

export function hasReading(userId: number, date: string): boolean {
  return !!db.prepare(`SELECT 1 FROM tilawah_logs WHERE user_id = ? AND date_wib = ?
    UNION ALL SELECT 1 FROM murojaah_logs WHERE user_id = ? AND date_wib = ? LIMIT 1`)
    .get(userId, date, userId, date);
}

// Recover the old streak after today's first reading replaced a broken streak.
// Only consecutive reading or freeze dates continue a streak.
function streakThrough(userId: number, lastDate: string): number {
  const dates = db.prepare(`SELECT DISTINCT date_wib FROM (
    SELECT date_wib FROM tilawah_logs WHERE user_id = ?
    UNION ALL SELECT date_wib FROM murojaah_logs WHERE user_id = ?
    UNION ALL SELECT date_wib FROM streak_freezes WHERE user_id = ?
  ) WHERE date_wib <= ? ORDER BY date_wib DESC`).all(userId, userId, userId, lastDate) as { date_wib: string }[];
  if (dates[0]?.date_wib !== lastDate) return 0;
  let count = 1;
  for (let i = 1; i < dates.length; i++) {
    if (ymdToEpochDay(dates[i - 1]!.date_wib) - ymdToEpochDay(dates[i]!.date_wib) > 1) break;
    count++;
  }
  while (count > 0 && !hasReading(userId, dates[count - 1]!.date_wib)) count--;
  return count;
}

// Legacy counts may contain one-day gaps, but must include a real reading.
function hasStoredReadingAnchor(userId: number, stored: UserStreak, excludeDate?: string): boolean {
  if (!stored.last_active_date || stored.current_streak <= 0) return false;
  if (stored.last_active_date !== excludeDate && hasReading(userId, stored.last_active_date)) return true;
  const rows = db.prepare(`SELECT date_wib, MAX(reading) AS reading FROM (
    SELECT date_wib, 1 AS reading FROM tilawah_logs WHERE user_id = ? AND date_wib <= ?
    UNION ALL SELECT date_wib, 1 FROM murojaah_logs WHERE user_id = ? AND date_wib <= ?
    UNION ALL SELECT date_wib, 0 FROM streak_freezes WHERE user_id = ? AND date_wib <= ?
  ) GROUP BY date_wib ORDER BY date_wib DESC`).all(userId, stored.last_active_date, userId, stored.last_active_date, userId, stored.last_active_date) as {date_wib:string; reading:number}[];
  if (rows[0]?.date_wib !== stored.last_active_date) return false;
  let prior = stored.last_active_date;
  for (const row of rows.slice(0, stored.current_streak)) {
    if (ymdToEpochDay(prior) - ymdToEpochDay(row.date_wib) > 2) break;
    if (row.reading && row.date_wib !== excludeDate) return true;
    prior = row.date_wib;
  }
  return false;
}

// Yesterday takes priority if it is the missing link to a previous streak.
export function getFreezeOption(userId: number, today: string): string | null {
  const yesterday = previousDate(today);
  const before = previousDate(today, 2);
  const stored = getUserStreak(userId);
  if (!getUserTarget(userId)) return null;
  if (!hasReading(userId, yesterday) && !isFrozen(userId, yesterday) &&
      getFreezeCreditsLeft(userId, yesterday.slice(0, 7)) > 0 &&
      ((stored.last_active_date === before && hasStoredReadingAnchor(userId, stored)) ||
       (stored.last_active_date === today && hasReading(userId, today) && streakThrough(userId, before) > 0))) {
    return yesterday;
  }
  if (stored.last_active_date === yesterday && hasStoredReadingAnchor(userId, stored) &&
      !hasReading(userId, today) && !isFrozen(userId, today) &&
      getFreezeCreditsLeft(userId, today.slice(0, 7)) > 0) return today;
  return null;
}

export function applyFreeze(userId: number, dateWib: string, todayWib = getWibDateYmd()): { ok: boolean; error?: string } {
  return db.transaction(() => {
    if (dateWib !== todayWib && dateWib !== previousDate(todayWib)) return { ok: false, error: "unavailable" };
    if (isFrozen(userId, dateWib)) return { ok: false, error: "already_frozen" };
    if (getFreezeCreditsLeft(userId, dateWib.slice(0, 7)) <= 0) return { ok: false, error: "no_credits" };
    if (getFreezeOption(userId, todayWib) !== dateWib) return { ok: false, error: "unavailable" };

    const stored = getUserStreak(userId);
    const before = previousDate(dateWib);
    const previous = stored.last_active_date === before ? stored.current_streak : streakThrough(userId, before);
    const todayLogged = dateWib !== todayWib && hasReading(userId, todayWib);
    const current = previous + 1 + (todayLogged ? 1 : 0);
    const lastDate = todayLogged ? todayWib : dateWib;
    db.prepare("INSERT INTO streak_freezes (user_id, date_wib) VALUES (?, ?)").run(userId, dateWib);
    db.prepare(`UPDATE user_streaks SET current_streak = ?, longest_streak = ?, last_active_date = ?, updated_at = datetime('now') WHERE user_id = ?`)
      .run(current, Math.max(current, stored.longest_streak), lastDate, userId);
    return { ok: true };
  }).immediate();
}

// Apply only the immediately preceding missed day. Older broken streaks are
// not resurrected when automatic protection is first enabled or after downtime.
export function applyAutomaticFreezeForUser(userId: number, todayWib: string): boolean {
  const user = db.prepare("SELECT role, suspended_at FROM users WHERE id = ?").get(userId) as { role: string; suspended_at: string | null } | null;
  if (!user || !isActiveMemberRole(user.role) || user.suspended_at) return false;
  const stored = getUserStreak(userId);
  if (stored.current_streak <= 0 ||
      (stored.last_active_date !== previousDate(todayWib, 2) &&
       !(stored.last_active_date === todayWib && stored.current_streak === 1))) return false;
  const yesterday = previousDate(todayWib);
  return applyFreeze(userId, yesterday, todayWib).ok;
}

export function applyAutomaticFreezes(todayWib = getWibDateYmd()): number {
  const users = db.prepare("SELECT user_id FROM user_streaks WHERE current_streak > 0 AND (last_active_date = ? OR (last_active_date = ? AND current_streak = 1))")
    .all(previousDate(todayWib, 2), todayWib) as { user_id: number }[];
  let applied = 0;
  for (const user of users) {
    if (applyAutomaticFreezeForUser(user.user_id, todayWib)) applied++;
  }
  return applied;
}

// Called inside the log insertion transaction to reconcile a reading and freeze.
export function reconcileReading(userId: number, dateWib: string, todayWib: string): void {
  if (dateWib !== todayWib && dateWib !== previousDate(todayWib)) throw new Error("Invalid reading date");
  const stored = getUserStreak(userId);
  if (isFrozen(userId, dateWib)) {
    db.prepare("DELETE FROM streak_freezes WHERE user_id = ? AND date_wib = ?").run(userId, dateWib);
    if (!hasStoredReadingAnchor(userId, stored, dateWib) || stored.current_streak <= 0 || !stored.last_active_date || stored.last_active_date < dateWib ||
        (dateWib !== todayWib && stored.last_active_date === todayWib && stored.current_streak === 1)) {
      rebuildStreak(userId, todayWib);
    }
    return;
  }
  if (dateWib === todayWib) return;
  if (stored.last_active_date === todayWib) {
    const count = db.prepare(`SELECT (SELECT COUNT(*) FROM tilawah_logs WHERE user_id = ? AND date_wib = ?) +
      (SELECT COUNT(*) FROM murojaah_logs WHERE user_id = ? AND date_wib = ?) AS n`)
      .get(userId, dateWib, userId, dateWib) as {n:number};
    if (count.n > 1) return;
    if (stored.current_streak > 1 && (hasReading(userId, previousDate(dateWib)) || isFrozen(userId, previousDate(dateWib)))) {
      db.prepare("UPDATE user_streaks SET current_streak = current_streak + 1, longest_streak = MAX(longest_streak, current_streak + 1), updated_at = datetime('now') WHERE user_id = ?").run(userId);
    } else {
      rebuildStreak(userId, todayWib);
    }
  } else {
    checkAndUpdateStreak(userId, dateWib, false);
  }
}

// Called inside the deletion transaction after the final reading on a date is removed.
// Preserve the stored legacy count when the removed date cannot affect its recent tail.
export function reconcileDeletedReading(userId: number, dateWib: string, todayWib = getWibDateYmd()): void {
  if (hasReading(userId, dateWib)) return;
  const stored = getUserStreak(userId);
  const last = stored.last_active_date;
  if (!last || stored.current_streak <= 0 || dateWib > last) return;

  // The stored legacy count can include one-day gaps. Walk no further than
  // that count, so an unrelated older date cannot change the current streak.
  const rows = db.prepare(`SELECT date_wib, MAX(reading) AS reading FROM (
    SELECT date_wib, 1 AS reading FROM tilawah_logs WHERE user_id = ? AND date_wib <= ?
    UNION ALL SELECT date_wib, 1 FROM murojaah_logs WHERE user_id = ? AND date_wib <= ?
    UNION ALL SELECT date_wib, 0 FROM streak_freezes WHERE user_id = ? AND date_wib <= ?
  ) GROUP BY date_wib ORDER BY date_wib DESC`).all(userId, last, userId, last, userId, last) as {date_wib:string; reading:number}[];
  if (!rows.some(row => row.date_wib === dateWib)) rows.push({date_wib:dateWib, reading:0});
  rows.sort((a,b) => b.date_wib.localeCompare(a.date_wib));
  const counted: typeof rows = [];
  for (const row of rows) {
    if (counted.length >= stored.current_streak) break;
    if (counted.length && ymdToEpochDay(counted[counted.length - 1]!.date_wib) - ymdToEpochDay(row.date_wib) > 2) break;
    counted.push(row);
  }
  const index = counted.findIndex(row => row.date_wib === dateWib);
  if (index < 0) return;
  if (isFrozen(userId, dateWib)) {
    // A freeze only remains counted if a reading still anchors the older part.
    if (counted.slice(index + 1).some(row => row.reading)) return;
  } else if (dateWib === previousDate(todayWib) && (last === todayWib || last === dateWib) &&
      getFreezeCreditsLeft(userId, dateWib.slice(0, 7)) > 0 &&
      counted.slice(index + 1).some(row => row.reading)) {
    db.prepare("INSERT INTO streak_freezes (user_id, date_wib) VALUES (?, ?)").run(userId, dateWib);
    return;
  }

  if (index === 0) {
    const remaining = counted.slice(1);
    while (remaining.length && !remaining[remaining.length - 1]!.reading) remaining.pop();
    const next = remaining[0]?.date_wib ?? null;
    const current = next ? Math.min(stored.current_streak - 1, remaining.length) : 0;
    db.prepare("UPDATE user_streaks SET current_streak = ?, last_active_date = ?, updated_at = datetime('now') WHERE user_id = ?")
      .run(current, next, userId);
    return;
  }
  const newer = counted.slice(0, index);
  while (newer.length && !newer[newer.length - 1]!.reading) newer.pop();
  db.prepare("UPDATE user_streaks SET current_streak = ?, last_active_date = ?, updated_at = datetime('now') WHERE user_id = ?")
    .run(newer.length, newer[0]?.date_wib ?? null, userId);
}

// Recalculate from all recorded reading and freeze dates.
export function rebuildStreak(userId: number, todayWib = getWibDateYmd()): void {
  const target = getUserTarget(userId);
  if (!target) return;

  const activityDates = db
    .prepare(
      `SELECT DISTINCT date_wib FROM (
         SELECT date_wib FROM tilawah_logs WHERE user_id = ?
         UNION ALL
         SELECT date_wib FROM murojaah_logs WHERE user_id = ?
         UNION ALL
         SELECT date_wib FROM streak_freezes WHERE user_id = ?
       )
       WHERE date_wib <= ?
       ORDER BY date_wib DESC`
    )
    .all(userId, userId, userId, todayWib) as Array<{ date_wib: string }>;

  const dates = activityDates;

  const metDates = dates.map((r) => r.date_wib);

  if (metDates.length === 0) {
    const existing = getUserStreak(userId, todayWib);
    db.prepare(
      `INSERT INTO user_streaks (user_id, current_streak, longest_streak, last_active_date, updated_at)
       VALUES (?, 0, ?, NULL, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         current_streak   = 0,
         last_active_date = NULL,
         updated_at       = datetime('now')`
    ).run(userId, existing.longest_streak);
    return;
  }

  const todayEpoch = ymdToEpochDay(todayWib);
  const mostRecentEpoch = ymdToEpochDay(metDates[0]!);

  // If last active day is too far in the past, streak is 0
  if (todayEpoch - mostRecentEpoch > 2) {
    const existing = getUserStreak(userId, todayWib);
    db.prepare(
      `INSERT INTO user_streaks (user_id, current_streak, longest_streak, last_active_date, updated_at)
       VALUES (?, 0, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         current_streak   = 0,
         last_active_date = excluded.last_active_date,
         updated_at       = datetime('now')`
    ).run(userId, existing.longest_streak, metDates[0]);
    return;
  }

  // Walk back through consecutive active and protected dates
  let streak = 1;
  for (let i = 1; i < metDates.length; i++) {
    const gap = ymdToEpochDay(metDates[i - 1]!) - ymdToEpochDay(metDates[i]!);
    if (gap === 1) {
      streak++;
    } else {
      break;
    }
  }

  while (streak > 0 && !hasReading(userId, metDates[streak - 1]!)) streak--;
  const existing = getUserStreak(userId, todayWib);
  const newLongest = Math.max(streak, existing.longest_streak);

  db.prepare(
    `INSERT INTO user_streaks (user_id, current_streak, longest_streak, last_active_date, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       current_streak   = excluded.current_streak,
       longest_streak   = excluded.longest_streak,
       last_active_date = excluded.last_active_date,
       updated_at       = datetime('now')`
  ).run(userId, streak, newLongest, metDates[0]);
}

// Calendar-year activity heatmap rows (from-01-01 up to to-12-31).
export function getYearActivityHeatmap(userId: number, year: number): HeatmapEntry[] {
  const todayWib = getWibDateYmd();
  const target = getUserTarget(userId);

  const from = `${year}-01-01`;
  const to = `${year}-12-31`;

  const tilawahRows = db
    .prepare(
      `SELECT date_wib, SUM(juz_amount) AS total
       FROM tilawah_logs
       WHERE user_id = ? AND date_wib BETWEEN ? AND ?
       GROUP BY date_wib`
    )
    .all(userId, from, to) as Array<{ date_wib: string; total: number }>;

  const murojaahRows = db
    .prepare(
      `SELECT date_wib, SUM(juz_amount) AS total
       FROM murojaah_logs
       WHERE user_id = ? AND date_wib BETWEEN ? AND ?
       GROUP BY date_wib`
    )
    .all(userId, from, to) as Array<{ date_wib: string; total: number }>;

  const freezeRows = db
    .prepare("SELECT date_wib FROM streak_freezes WHERE user_id = ? AND date_wib BETWEEN ? AND ?")
    .all(userId, from, to) as Array<{ date_wib: string }>;

  const tilawahByDate = new Map<string, number>();
  const murojaahByDate = new Map<string, number>();
  const frozenDates = new Set<string>();

  for (const r of tilawahRows) tilawahByDate.set(r.date_wib, r.total);
  for (const r of murojaahRows) murojaahByDate.set(r.date_wib, r.total);
  for (const r of freezeRows) frozenDates.add(r.date_wib);

  const allDates = new Set([...tilawahByDate.keys(), ...murojaahByDate.keys(), ...frozenDates]);

  return [...allDates].sort().map((date) => {
    const t = tilawahByDate.get(date) ?? 0;
    const m = murojaahByDate.get(date) ?? 0;
    return {
      date,
      total_juz: Math.round((t + m) * 100) / 100,
      met_target: target ? t >= target.tilawah_juz_daily && m >= target.murojaah_juz_daily : false,
      frozen: frozenDates.has(date) && t === 0 && m === 0,
    };
  });
}
