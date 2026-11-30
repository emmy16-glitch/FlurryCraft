// Resume-world resolution (round 24): which world id a resume button
// (Continue / Guided Adventure Demo) should load.
//
// The last-played marker names the world the player was actually in.
// When it names a world, that world — and only that world — is resumed.
// The round-23 live test reloaded to +19 XP / +1 creature / +1 shard
// the player never earned in the world it was playing: the reload
// resumed an OLDER, richer same-seed demo instead of the world just
// saved. The old handlers fell back to the newest-date world whenever
// the marked world was not found in the index — and a failed save
// never updates the index, while a save whose data build throws
// returns before the marker is written, so the marker can point at
// a world the index does not list. Either way the fallback silently
// substituted a different world.
//
// Rules (round 26 — the round-25 receipt-date override is REMOVED):
// - Marker present: return the marked world if it is in the index
//   (and is a demo, when demoOnly), else probe the save directly —
//   the save may exist even when the index entry is missing — and
//   return the marked id. If neither, return null: the caller shows
//   the world list / starts fresh instead of loading a different
//   world. There is no silent substitute.
// - The round-25 cross-check (prefer another world whose receipt is
//   strictly newer than the marked world's) is gone, deliberately:
//   it was itself a phantom vector. A missing marked receipt was
//   treated as infinitely old (?? -Infinity), so a fresh world whose
//   receipt write failed or was skipped lost to EVERY older world —
//   exactly the live symptom. And a background tab's 30 s autosave
//   writes a FRESH receipt date for its older world, so "newest
//   receipt" means "most recently autosaved by any tab", not "most
//   recently played by the user". The marker is the primary signal;
//   the receipt date is only a fallback when there is NO marker at
//   all (first play, or a cleared marker), where it is the best
//   available guess for the last-played world.
// - No marker: the world with the newest receipt (a kill-or-save
//   signal, fresher than the index date, which is save-only) wins;
//   worlds without receipts fall back to the newest index date.
export function resolveResumeWorld({index = [], lastPlayedId = null, hasSave = null, demoOnly = false, receiptDate = null} = {}) {
  const list = [...(index || [])].sort((a, b) => (b.date || 0) - (a.date || 0));
  const isDemo = (w) => !!(w && (w.demo || w.name === 'Guided Adventure'));
  const pick = (w) => (w && (!demoOnly || isDemo(w)) ? w.id : null);
  if (lastPlayedId) {
    const marked = list.find((w) => w.id === lastPlayedId);
    if (pick(marked)) return marked.id;
    // Index entry missing, but the save itself may still exist.
    if (typeof hasSave === 'function') {
      try { if (hasSave(lastPlayedId)) return lastPlayedId; } catch { /* treat as no save */ }
    }
    return null;
  }
  // No marker: newest receipt wins when the caller can compare them.
  if (typeof receiptDate === 'function') {
    let best = null, bestDate = -Infinity;
    for (const w of list) {
      if (!pick(w)) continue;
      let d = null;
      try { d = receiptDate(w.id); } catch { d = null; }
      if (Number.isFinite(d) && d > bestDate) { best = w; bestDate = d; }
    }
    if (best) return best.id;
  }
  return pick(list.find((w) => !demoOnly || isDemo(w))) || null;
}
