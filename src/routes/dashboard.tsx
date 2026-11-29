import { Hono, type Handler } from "hono";
import { authMiddleware, memberMiddleware } from "../middleware/auth.ts";
import { db } from "../db/connection.ts";
import { getCurrentMonthUserActivityRank, getUserActivityTotals } from "../lib/activity-calc.ts";
import { getUserTarget, getTodayTilawahTotal, getTodayMurojaahTotal, upsertUserTarget } from "../lib/targets.ts";
import { getUserStreak, getYearActivityHeatmap, getFreezeCreditsLeft, isFrozen, applyFreeze, getFreezeOption } from "../lib/streak.ts";
import { getWibDateYmd, getWibYearMonth } from "../lib/wib-date.ts";
import { parsePage } from "../lib/validation.ts";
import { PAGES_PER_JUZ } from "../lib/format-juz.ts";
import { ACTIVE_MEMBER_ROLES } from "../lib/roles.ts";
import { DashboardPage } from "../views/pages/DashboardPage.tsx";
import { getRandomFastabiqEntry } from "../lib/fastabiq-verses.ts";
import type { Env } from "../types.ts";

const dashboard = new Hono<Env>();

dashboard.use("*", authMiddleware, memberMiddleware);

export type RecentLogEntry = {
  id: number;
  type: "tilawah" | "murojaah";
  date_wib: string;
  juz_amount: number;
  log_unit: string | null;
  log_amount: number | null;
  start_surah: number | null;
  start_ayah: number | null;
  updated_at: string | null;
  end_surah: number | null;
  end_ayah: number | null;
  end_juz: number | null;
  repetition_count: number | null;
  created_at: string;
};

export type HeatmapCell = {
  date: string;
  state: "met" | "logged" | "empty" | "filler" | "frozen";
  count: number;
};

const renderDashboard: Handler<Env> = (c) => {
  const user = c.get("user");
  const lang = c.get("lang");
  const todayWib = getWibDateYmd();
  const target = getUserTarget(user.id);
  const todayTilawah = getTodayTilawahTotal(user.id, todayWib);
  const todayMurojaah = getTodayMurojaahTotal(user.id, todayWib);
  const streak = getUserStreak(user.id, todayWib);
  const activityTotals = getUserActivityTotals(user.id);
  const monthlyRank = getCurrentMonthUserActivityRank(user.id);

  // Freeze credits
  const { year: wy, month: wm } = getWibYearMonth();
  const yearMonth = `${wy}-${String(wm).padStart(2, "0")}`;
  const todayFrozen = isFrozen(user.id, todayWib);
  const yesterday = new Date(new Date(`${todayWib}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  const yesterdayFrozen = isFrozen(user.id, yesterday);
  const freezeOption = getFreezeOption(user.id, todayWib);
  const freezeCreditMonth = freezeOption?.slice(0, 7) ?? yearMonth;
  const freezeCreditsLeft = getFreezeCreditsLeft(user.id, freezeCreditMonth);

  // Annual heatmap: selected year from ?year= (clamped to available years), default current year
  const currentYear = parseInt(todayWib.slice(0, 4), 10);
  const earliestYearRow = db
    .prepare(
      `SELECT MIN(y) AS y FROM (
         SELECT substr(date_wib, 1, 4) AS y FROM tilawah_logs WHERE user_id = ?
         UNION ALL
         SELECT substr(date_wib, 1, 4) AS y FROM murojaah_logs WHERE user_id = ?
         UNION ALL
         SELECT substr(date_wib, 1, 4) AS y FROM streak_freezes WHERE user_id = ?
       )`
    )
    .get(user.id, user.id, user.id) as { y: string | null };
  const earliestYear = earliestYearRow.y ? parseInt(earliestYearRow.y, 10) : null;
  const minYear = earliestYear ?? currentYear;

  const yearOptions: number[] = [];
  for (let y = minYear; y <= currentYear; y++) yearOptions.push(y);

  const qYear = parseInt(c.req.query("year") || "", 10);
  const selectedYear = Number.isInteger(qYear) && qYear >= minYear && qYear <= currentYear ? qYear : currentYear;

  const heatmapRaw = getYearActivityHeatmap(user.id, selectedYear);

  // Build full calendar-year grid (Jan 1 -> Dec 31, oldest → newest), padded to start on Sunday
  const metSet = new Set(heatmapRaw.filter((e) => e.met_target).map((e) => e.date));
  const countByDate = new Map(heatmapRaw.map((e) => [e.date, e.total_juz]));
  const frozenSet = new Set(heatmapRaw.filter((e) => e.frozen).map((e) => e.date));

  const [yearUtc, monthUtc] = [selectedYear, 0];
  const yearStartMs = Date.UTC(yearUtc, monthUtc, 1);
  const yearEndMs = Date.UTC(yearUtc, 11, 31);
  const numYearDays = Math.round((yearEndMs - yearStartMs) / 86400000) + 1;
  const yearDays: HeatmapCell[] = [];
  for (let i = 0; i < numYearDays; i++) {
    const ms = yearStartMs + i * 86400000;
    const cellDate = new Date(ms);
    const ymd = cellDate.toISOString().slice(0, 10);
    const count = countByDate.get(ymd) ?? 0;
    const frozen = frozenSet.has(ymd);
    yearDays.push({
      date: ymd,
      state: metSet.has(ymd) ? "met" : count > 0 ? "logged" : frozen ? "frozen" : "empty",
      count,
    });
  }

  // Pad front with filler cells so grid starts on Sunday
  const firstDow = new Date(yearDays[0]!.date + "T00:00:00Z").getDay();
  const heatmap: HeatmapCell[] = [
    ...Array.from({ length: firstDow }, () => ({ date: "", state: "filler" as const, count: 0 })),
    ...yearDays,
  ];

  const view = c.req.path.endsWith("/progress") ? "progress" : c.req.path.endsWith("/history") ? "history" : "today";
  const kind = c.req.query("kind") === "murojaah" ? "murojaah" : "tilawah";
  const rawFilter = c.req.query("kind");
  const historyFilter = rawFilter === "tilawah" || rawFilter === "murojaah" ? rawFilter : "all";
  const filter = view === "history" ? historyFilter : "all";
  const union = `SELECT 'tilawah' AS type, id, date_wib, juz_amount, log_unit, log_amount,
      start_surah, start_ayah, end_surah, end_ayah, end_juz, NULL AS repetition_count, created_at, updated_at
      FROM tilawah_logs WHERE user_id = ?
    UNION ALL
    SELECT 'murojaah' AS type, id, date_wib, juz_amount, log_unit, log_amount,
      start_surah, start_ayah, end_surah, end_ayah, end_juz, repetition_count, created_at, updated_at
      FROM murojaah_logs WHERE user_id = ?`;
  const historyCount = (db.prepare(`SELECT COUNT(*) AS count FROM (${union}) WHERE (? = 'all' OR type = ?)`)
    .get(user.id, user.id, filter, filter) as {count:number}).count;
  const historyPage = Math.min(parsePage(c.req.query("page")), Math.max(1,Math.ceil(historyCount/20)));
  const recentLogs = db.prepare(`SELECT * FROM (${union}) WHERE (? = 'all' OR type = ?)
      ORDER BY date_wib DESC, created_at DESC, type, id DESC LIMIT ? OFFSET ?`)
    .all(user.id,user.id,filter,filter,view === "history" ? 20 : 8,view === "history" ? (historyPage-1)*20 : 0) as RecentLogEntry[];
  const lastPositions = ["tilawah", "murojaah"].map(type => db.prepare(`SELECT * FROM (${union})
      WHERE type = ? AND end_surah IS NOT NULL AND end_ayah IS NOT NULL
      ORDER BY date_wib DESC, created_at DESC, id DESC LIMIT 1`).get(user.id,user.id,type))
    .filter(Boolean) as RecentLogEntry[];
  // Endpoint counts identify recorded juz; they do not prove complete coverage.
  const coverageRows = db.prepare(`SELECT end_juz, COUNT(*) AS count FROM (${union})
      WHERE type = ? AND date_wib LIKE ? AND end_juz IS NOT NULL GROUP BY end_juz`)
    .all(user.id,user.id,kind,`${todayWib.slice(0,7)}-%`) as {end_juz:number;count:number}[];
  const coverage = Object.fromEntries(coverageRows.map(row=>[row.end_juz,row.count]));
  const firstDay = new Date(todayWib+"T00:00:00Z"); firstDay.setUTCDate(firstDay.getUTCDate()-6);
  const firstYmd = firstDay.toISOString().slice(0,10);
  const weekRows = db.prepare(`SELECT date_wib, type, SUM(juz_amount) AS total FROM (${union})
      WHERE date_wib >= ? AND date_wib <= ? GROUP BY date_wib, type`)
    .all(user.id,user.id,firstYmd,todayWib) as {date_wib:string;type:"tilawah"|"murojaah";total:number}[];
  const week = Array.from({length:7},(_,i)=>{
    const date = new Date(firstDay); date.setUTCDate(date.getUTCDate()+i);
    const ymd=date.toISOString().slice(0,10);
    return {date:ymd, tilawah:weekRows.find(r=>r.date_wib===ymd && r.type==="tilawah")?.total ?? 0,
      murojaah:weekRows.find(r=>r.date_wib===ymd && r.type==="murojaah")?.total ?? 0};
  });

  // Khatam count from khatam_events (position-verified)
  const khatamRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM khatam_events WHERE user_id = ? AND type = 'tilawah'")
    .get(user.id) as { cnt: number };

  // Total active (non-suspended) members for rank context
  const rolesSql = ACTIVE_MEMBER_ROLES.map((r) => `'${r}'`).join(", ");
  const totalActiveUsers = (db
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role IN (${rolesSql}) AND suspended_at IS NULL`)
    .get() as { cnt: number }).cnt;

  const fastabiqEntry = getRandomFastabiqEntry();

  return c.html(
    <DashboardPage
      user={user}
      view={view} kind={kind} coverage={coverage} week={week} lastPositions={lastPositions}
      historyCount={historyCount} historyPage={historyPage} historyFilter={historyFilter}
      lang={lang}
      todayWib={todayWib}
      target={target}
      todayTilawah={todayTilawah}
      todayMurojaah={todayMurojaah}
      streak={streak}
      activityTotals={activityTotals}
      monthlyRank={monthlyRank}
      heatmap={heatmap}
      heatmapYear={selectedYear}
      heatmapYears={yearOptions}
      recentLogs={recentLogs}
      fastabiqEntry={fastabiqEntry}
      totalKhatam={khatamRow.cnt}
      totalActiveUsers={totalActiveUsers}
      freezeCreditsLeft={freezeCreditsLeft}
      todayFrozen={todayFrozen}
      yesterdayFrozen={yesterdayFrozen}
      freezeOption={freezeOption}
      freezeCreditMonth={freezeCreditMonth}
      success={c.req.query("success")}
      error={c.req.query("error")}
    />
  );
};
dashboard.get("/", renderDashboard);
dashboard.get("/progress", renderDashboard);
dashboard.get("/history", renderDashboard);

dashboard.post("/set-target", async (c) => {
  const user = c.get("user");
  const lang = c.get("lang");
  const body = await c.req.parseBody();

  // Each target: amount in the chosen unit + unit ('juz' | 'pages'), converted to juz.
  // Pages: 604 pages = 30 juz (Medina Mushaf).
  function parseTarget(raw: string, unit: string): number {
    if (!/^(\d+(\.\d{1,2})?)$/.test(raw)) return NaN;
    const amount = parseFloat(raw);
    if (!Number.isFinite(amount) || amount <= 0) return NaN;
    if (unit === "pages") {
      if (amount > 604) return NaN;
      return amount / PAGES_PER_JUZ;
    }
    if (amount > 30) return NaN;
    return amount;
  }

  const tilawahUnit = (body.tilawah_unit as string) === "pages" ? "pages" : "juz";
  const murojaahUnit = (body.murojaah_unit as string) === "pages" ? "pages" : "juz";

  const tilawah = parseTarget(((body.tilawah_juz_daily as string) || "").trim(), tilawahUnit);
  const murojaah = parseTarget(((body.murojaah_juz_daily as string) || "").trim(), murojaahUnit);

  if (!Number.isFinite(tilawah) || tilawah <= 0) {
    return c.redirect(`/dashboard?error=${encodeURIComponent(t(lang, "dailyTilawahTargetError"))}`);
  }
  if (!Number.isFinite(murojaah) || murojaah <= 0) {
    return c.redirect(`/dashboard?error=${encodeURIComponent(t(lang, "dailyMurojaahTargetError"))}`);
  }

  upsertUserTarget(user.id, tilawah, murojaah, tilawahUnit, murojaahUnit);
  return c.redirect(`/dashboard?success=${encodeURIComponent(t(lang, "targetSaved"))}`);
});

import { t } from "../lib/i18n.ts";

dashboard.post("/freeze", async (c) => {
  const user = c.get("user");
  const lang = c.get("lang");
  const todayWib = getWibDateYmd();
  const body = await c.req.parseBody();
  const date = typeof body.date === "string" ? body.date : todayWib;
  const result = applyFreeze(user.id, date, todayWib);

  if (!result.ok) {
    const msgKey = result.error === "no_credits" ? "freezeNoCredits"
      : result.error === "already_frozen" ? "freezeAlready"
      : "freezeUnavailable";
    return c.redirect(`/dashboard?error=${encodeURIComponent(t(lang, msgKey))}`);
  }

  return c.redirect(`/dashboard?success=${encodeURIComponent(t(lang, "freezeAppliedDate").replace("{date}", date))}`);
});

export { dashboard as dashboardRoutes };
