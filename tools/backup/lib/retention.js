// How long backups are kept. The adult owner decides; see "How long they are kept" in README.md.
export const KEEP = {
    everyOne: 14,   // days: all of them,
    weekly: 28,     // days: then the newest of each week,
    longest: 80,    // days: then the newest of each month, and nothing older. That leaves ten days for a late run: with a
                    // weekly run that is at most three days late, no backup gets older than 90 days.
    always: 2,      // The newest good ones stay, however old they are.
    atOnce: 3,      // Never delete more than this in one go.
    stale: 10       // Delete nothing if the newest good one is older than this many days.
};
const DAY = 86_400_000;
const week = time => `week ${Math.floor((time / DAY + 3) / 7)}`; // Monday to Sunday. 1970 began on a Thursday.
const month = time => `month ${new Date(time).toISOString().slice(0, 7)}`;

// Decides from { id, time, good, problem } alone and deletes nothing itself. Damaged backups are never chosen: a
// person has to look at those.
export function expired(backups, now = Date.now()) {
    const good = backups.filter(b => b.good).sort((a, b) => b.time - a.time);
    if (backups.some(b => b.time > now + DAY / 24)) return { ids: [], refused: "a backup is dated in the future. Is this computer's clock right?" };
    if (!good.length || now - good[0].time > KEEP.stale * DAY) return { ids: [], refused: `there is no good backup from the last ${KEEP.stale} days` };

    const keep = new Set(good.slice(0, KEEP.always).map(b => b.id));
    const seen = new Set();
    for (const { id, time } of good) {
        const age = (now - time) / DAY;
        if (age > KEEP.longest) break;
        const reasons = [month(time), ...age <= KEEP.weekly ? [week(time)] : [], ...age <= KEEP.everyOne ? [id] : []];
        if (reasons.some(reason => !seen.has(reason))) keep.add(id);
        reasons.forEach(reason => seen.add(reason));
    }
    const ids = backups.filter(b => !b.problem && !keep.has(b.id) && (b.good || now - b.time > KEEP.everyOne * DAY))
        .sort((a, b) => a.time - b.time).map(b => b.id);
    return { ids: ids.slice(0, KEEP.atOnce), more: Math.max(0, ids.length - KEEP.atOnce) };
}
