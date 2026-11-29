import { strict as assert } from 'node:assert';
import { initializeDatabase } from '../../src/db/schema.ts';
import { db } from '../../src/db/connection.ts';
import { applyFreeze, applyAutomaticFreezes, checkAndUpdateStreak, reconcileReading, reconcileDeletedReading, rebuildStreak, getFreezeCreditsLeft, getFreezeOption, getUserStreak } from '../../src/lib/streak.ts';
initializeDatabase();
db.exec("INSERT INTO users (id,google_id,email,name) VALUES (1,'fixture','fixture@example.test','Fixture')");
db.exec("UPDATE users SET role='santri' WHERE id=1");
db.exec('INSERT INTO user_targets (user_id,tilawah_juz_daily,murojaah_juz_daily) VALUES (1,1,1)');
function reset() { db.exec('DELETE FROM tilawah_logs; DELETE FROM murojaah_logs; DELETE FROM streak_freezes; DELETE FROM user_streaks'); }
function log(date:string) { db.prepare('INSERT INTO tilawah_logs (user_id,date_wib,juz_amount) VALUES (1,?,1)').run(date); }
function streak(n:number,date:string) { db.prepare('INSERT INTO user_streaks (user_id,current_streak,longest_streak,last_active_date) VALUES (1,?,?,?)').run(n,n,date); }
reset(); log('2026-11-28'); streak(242,'2026-11-28');
assert.equal(getFreezeOption(1,'2026-11-30'),'2026-11-29');
assert.equal(applyFreeze(1,'2026-11-29','2026-11-30').ok,true);
assert.deepEqual(getUserStreak(1,'2026-11-30'),{current_streak:243,longest_streak:243,last_active_date:'2026-11-29'});
assert.equal(applyFreeze(1,'2026-11-29','2026-11-30').ok,false);
log('2026-11-30'); assert.equal(checkAndUpdateStreak(1,'2026-11-30'),244);
reset(); log('2026-11-27'); log('2026-11-28'); log('2026-11-30'); streak(1,'2026-11-30');
assert.equal(getFreezeOption(1,'2026-11-30'),'2026-11-29');
assert.equal(applyFreeze(1,'2026-11-29','2026-11-30').ok,true);
assert.equal(getUserStreak(1).current_streak,4);
reset(); log('2026-11-29'); streak(8,'2026-11-29');
assert.equal(getFreezeOption(1,'2026-11-30'),'2026-11-30');
assert.equal(applyFreeze(1,'2026-11-30','2026-11-30').ok,true);
assert.equal(getUserStreak(1).current_streak,9);
reset(); log('2026-11-29'); streak(8,'2026-11-29');
assert.equal(getFreezeOption(1,'2026-12-01'),'2026-11-30');
assert.equal(applyFreeze(1,'2026-11-30','2026-12-01').ok,true);
assert.equal(getFreezeCreditsLeft(1,'2026-11'),3); assert.equal(getFreezeCreditsLeft(1,'2026-12'),4);
assert.equal(applyFreeze(1,'2026-11-28','2026-12-01').ok,false);
reset(); log('2026-11-28'); log('2026-11-29'); streak(2,'2026-11-29');
assert.equal(applyFreeze(1,'2026-11-29','2026-11-30').ok,false);
assert.equal((db.query('SELECT count(*) AS n FROM streak_freezes').get() as {n:number}).n,0);

reset(); log('2026-11-28'); streak(8,'2026-11-28');
db.exec("INSERT INTO streak_freezes(user_id,date_wib) VALUES(1,'2026-11-03'),(1,'2026-11-05'),(1,'2026-11-07'),(1,'2026-11-09')");
assert.equal(getFreezeOption(1,'2026-11-30'),null);
assert.equal(applyFreeze(1,'2026-11-29','2026-11-30').ok,false);
assert.equal(getUserStreak(1).current_streak,8);
assert.equal(applyFreeze(1,'2026-12-01','2026-11-30').ok,false);

reset(); log('2026-11-28'); streak(10,'2026-11-28');
assert.equal(applyAutomaticFreezes('2026-11-30'),1);
assert.equal(applyAutomaticFreezes('2026-11-30'),0);
assert.equal(getUserStreak(1).current_streak,11);
assert.equal(getFreezeCreditsLeft(1,'2026-11'),3);
reset(); log('2026-11-28'); streak(10,'2026-11-28'); log('2026-11-30');
assert.equal(checkAndUpdateStreak(1,'2026-11-30'),12);
assert.equal(getUserStreak(1).last_active_date,'2026-11-30');
reset(); log('2026-11-20'); streak(10,'2026-11-20');
for (const day of ['2026-11-22','2026-11-23','2026-11-24','2026-11-25']) assert.equal(applyAutomaticFreezes(day),1);
assert.equal(getFreezeCreditsLeft(1,'2026-11'),0);
assert.equal(applyAutomaticFreezes('2026-11-26'),0);
assert.equal(getUserStreak(1).current_streak,14);
reset(); log('2026-11-29'); streak(10,'2026-11-29');
assert.equal(applyAutomaticFreezes('2026-12-01'),1);
assert.equal(getFreezeCreditsLeft(1,'2026-11'),3);
assert.equal(getFreezeCreditsLeft(1,'2026-12'),4);
reset(); log('2026-11-28'); streak(10,'2026-11-28');
db.exec("INSERT INTO streak_freezes(user_id,date_wib) VALUES(1,'2026-11-03'),(1,'2026-11-05'),(1,'2026-11-07'),(1,'2026-11-09')");
assert.equal(applyAutomaticFreezes('2026-11-30'),0);
assert.equal(getUserStreak(1).current_streak,10);
reset(); log('2026-11-27'); streak(10,'2026-11-27');
assert.equal(applyAutomaticFreezes('2026-11-30'),0);
reset(); log('2026-11-28'); streak(10,'2026-11-28');
db.exec("UPDATE users SET suspended_at='2026-11-29' WHERE id=1");
assert.equal(applyAutomaticFreezes('2026-11-30'),0);
// Backdated readings before and after the automatic sweep preserve the streak.
db.exec("UPDATE users SET suspended_at=NULL WHERE id=1");
reset(); log('2026-11-28'); streak(10,'2026-11-28');
db.transaction(() => { log('2026-11-29'); reconcileReading(1,'2026-11-29','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,11);
assert.equal(applyAutomaticFreezes('2026-11-30'),0);
reset(); log('2026-11-28'); streak(10,'2026-11-28');
assert.equal(applyAutomaticFreezes('2026-11-30'),1);
db.transaction(() => { log('2026-11-29'); reconcileReading(1,'2026-11-29','2026-11-30'); }).immediate();
assert.equal(getFreezeCreditsLeft(1,'2026-11'),4);
assert.equal(getUserStreak(1).current_streak,11);
// Rebuilding never bridges a missing date or turns a freeze into a seed.
reset(); log('2026-11-28'); log('2026-11-30'); streak(10,'2026-11-30');
rebuildStreak(1,'2026-11-30'); assert.equal(getUserStreak(1).current_streak,1);
reset(); log('2026-11-28'); streak(10,'2026-11-28');
assert.equal(applyAutomaticFreezes('2026-11-30'),1);
db.exec('DELETE FROM tilawah_logs WHERE user_id=1');
rebuildStreak(1,'2026-11-30'); assert.equal(getUserStreak(1).current_streak,0);
assert.equal(applyAutomaticFreezes('2026-12-01'),0);
// After today's reading, yesterday's later entry joins consecutive history.
reset(); log('2026-11-28'); log('2026-11-30'); streak(1,'2026-11-30');
db.transaction(() => { log('2026-11-29'); reconcileReading(1,'2026-11-29','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,3);
// A newly missing yesterday stays recoverable after deleting its reading.
reset(); log('2026-11-28'); log('2026-11-29'); streak(2,'2026-11-29');
db.exec("DELETE FROM tilawah_logs WHERE user_id=1 AND date_wib='2026-11-29'");
rebuildStreak(1,'2026-11-30');
assert.equal(getUserStreak(1).current_streak,1);
assert.equal(applyAutomaticFreezes('2026-11-30'),1);
// Orphan freezes before the oldest reading cannot start a streak.
reset(); log('2026-11-28'); streak(1,'2026-11-28');
assert.equal(applyAutomaticFreezes('2026-11-30'),1);
db.exec("DELETE FROM tilawah_logs WHERE user_id=1");
rebuildStreak(1,'2026-11-30'); log('2026-11-30');
checkAndUpdateStreak(1,'2026-11-30'); rebuildStreak(1,'2026-11-30');
assert.equal(getUserStreak(1).current_streak,1);
// Reading on a manually frozen day refunds its credit without double-counting.
reset(); log('2026-11-29'); streak(7,'2026-11-29');
assert.equal(applyFreeze(1,'2026-11-30','2026-11-30').ok,true);
db.transaction(() => { log('2026-11-30'); reconcileReading(1,'2026-11-30','2026-11-30'); }).immediate();
assert.equal(checkAndUpdateStreak(1,'2026-11-30'),0);
assert.equal(getUserStreak(1).current_streak,8);
assert.equal(getFreezeCreditsLeft(1,'2026-11'),4);
// Refunding an orphan freeze must include the newly backdated reading.
reset(); log('2026-11-28'); streak(1,'2026-11-28');
assert.equal(applyAutomaticFreezes('2026-11-30'),1);
db.exec("DELETE FROM tilawah_logs WHERE user_id=1");
rebuildStreak(1,'2026-11-30'); log('2026-11-30'); checkAndUpdateStreak(1,'2026-11-30');
db.transaction(() => { log('2026-11-29'); reconcileReading(1,'2026-11-29','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,2);
// Deleting yesterday after reading today still triggers automatic protection.
reset(); log('2026-11-28'); log('2026-11-29'); log('2026-11-30'); streak(3,'2026-11-30');
db.exec("DELETE FROM tilawah_logs WHERE user_id=1 AND date_wib='2026-11-29'");
rebuildStreak(1,'2026-11-30');
assert.equal(applyAutomaticFreezes('2026-11-30'),1);
assert.equal(getUserStreak(1).current_streak,3);
// A historical gap outside the affected recent tail must not erase earned counts.
reset(); for (const day of ['2026-11-24','2026-11-27','2026-11-29','2026-11-30']) log(day);
streak(3,'2026-11-30');
db.transaction(() => { db.exec("DELETE FROM tilawah_logs WHERE date_wib='2026-11-24'"); reconcileDeletedReading(1,'2026-11-24','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,3);
// Removing the latest day preserves an older stored prefix rather than recalculating it.
db.transaction(() => { db.exec("DELETE FROM tilawah_logs WHERE date_wib='2026-11-30'"); reconcileDeletedReading(1,'2026-11-30','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,2);
assert.equal(getUserStreak(1).last_active_date,'2026-11-29');
// Removing yesterday after a reading today consumes one credit and preserves the legacy count.
reset(); for (const day of ['2026-11-27','2026-11-28','2026-11-29','2026-11-30']) log(day);
streak(243,'2026-11-30');
db.transaction(() => { db.exec("DELETE FROM tilawah_logs WHERE date_wib='2026-11-29'"); reconcileDeletedReading(1,'2026-11-29','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,243);
assert.equal(getFreezeCreditsLeft(1,'2026-11'),3);
// A deleted legacy-counted date across a one-day historical gap is removed.
reset(); for (const day of ['2026-11-27','2026-11-29','2026-11-30']) log(day);
streak(3,'2026-11-30');
db.transaction(() => { db.exec("DELETE FROM tilawah_logs WHERE date_wib='2026-11-27'"); reconcileDeletedReading(1,'2026-11-27','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,2);
// Adding a missed day to an already-counted legacy streak cannot shorten it.
reset(); for (const day of ['2026-11-21','2026-11-23','2026-11-25','2026-11-26','2026-11-27','2026-11-28','2026-11-30']) log(day);
streak(7,'2026-11-30');
db.transaction(() => { log('2026-11-29'); reconcileReading(1,'2026-11-29','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,8);
// A previously frozen day anchors the credited legacy prefix when backfilling.
reset(); for (const day of ['2026-11-21','2026-11-23','2026-11-25','2026-11-26','2026-11-27','2026-11-30']) log(day);
db.exec("INSERT INTO streak_freezes(user_id,date_wib) VALUES(1,'2026-11-28')"); streak(7,'2026-11-30');
db.transaction(() => { log('2026-11-29'); reconcileReading(1,'2026-11-29','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,8);
// A pre-existing orphan freeze cannot seed a new automatic or manual freeze.
reset(); db.exec("INSERT INTO streak_freezes(user_id,date_wib) VALUES(1,'2026-11-29')"); streak(1,'2026-11-29');
assert.equal(applyAutomaticFreezes('2026-12-01'),0);
assert.equal(getFreezeOption(1,'2026-11-30'),null);
// The first reading after an orphan freeze starts a new streak.
reset(); db.exec("INSERT INTO streak_freezes(user_id,date_wib) VALUES(1,'2026-11-29')"); streak(1,'2026-11-29');
log('2026-11-30'); assert.equal(checkAndUpdateStreak(1,'2026-11-30'),1);
assert.equal(getUserStreak(1).current_streak,1);
// Refunding a reading on an orphan freeze trims older freeze-only days.
reset(); db.exec("INSERT INTO streak_freezes(user_id,date_wib) VALUES(1,'2026-11-28'),(1,'2026-11-29')"); streak(2,'2026-11-29');
db.transaction(() => { log('2026-11-29'); reconcileReading(1,'2026-11-29','2026-11-30'); }).immediate();
assert.equal(getUserStreak(1).current_streak,1);
console.log('freeze integration checks passed');
