// How long backups are kept. The adult owner decides; see "How long they are kept" in README.md.
export const KEEP = {
    days: 80,       // Nothing older. That leaves ten days for a late run: with a weekly run that is at most three days
                    // late, no backup gets older than 90 days.
    always: 2,      // The newest good ones stay, however old they are.
    atOnce: 10,     // Never delete more than this in one go.
    stale: 10       // Delete nothing if the newest good one is older than this many days.
};
const DAY = 86_400_000;

// Decides from { id, time, good, problem } alone and deletes nothing itself. Damaged backups are never chosen: a
// person has to look at those.
export function expired(backups, now = Date.now()) {
    const good = backups.filter(b => b.good).sort((a, b) => b.time - a.time), keep = good.slice(0, KEEP.always);
    if (backups.some(b => b.time > now + DAY / 24)) return { ids: [], refused: "a backup is dated in the future. Is this computer's clock right?" };
    if (!good.length || now - good[0].time > KEEP.stale * DAY) return { ids: [], refused: `there is no good backup from the last ${KEEP.stale} days` };
    const ids = backups.filter(b => !b.problem && !keep.includes(b) && now - b.time > KEEP.days * DAY).sort((a, b) => a.time - b.time).map(b => b.id);
    return { ids: ids.slice(0, KEEP.atOnce), more: Math.max(0, ids.length - KEEP.atOnce) };
}
