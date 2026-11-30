// Resume-world resolution (round 24): which world id a resume button
// (Continue / Guided Adventure Demo) should load.
//
// The last-played marker names the world the player was actually in.
// When it names a world, that world — and only that world — is resumed.
// The round-23 live test reloaded to +19 XP / +1 creature / +1 shard
// the player never earned in the world they were playing: the reload
// resumed an OLDER, richer same-seed demo instead of the world just
// saved. The old handlers fell back to the newest-date world whenever
// the marked world was not found in the index — and a failed save
// never updates the index, while a save whose data build throws
// returns before the marker is written, so the marker can point at
// a world the index does not list. Either way the fallback silently
// substituted a different world.
//
// Rules:
// - Marker present: return the marked world if it is in the index
//   (and is a demo, when demoOnly), else probe the save directly —
//   the save may exist even when the index entry is missing — and
//   return the marked id. If neither, return null: the caller shows
//   the world list / starts fresh instead of loading a different
//   world. There is no silent substitute.
// - No marker: the newest world (or newest demo, when demoOnly) is
//   still the best guess, as before.
// - Round 25 cross-check (receiptDate): the receipt is written on
//   every kill AND every save, so the newest receipt across worlds
//   is the most recently played world — a second, independent "last
//   played" signal. The marker is written only on saves; if its
//   write ever fails while a receipt lands (or an older code version
//   wrote the marker under another key), the marker goes stale and
//   Continue would resume an older world — the round-24 live test
//   reloaded to a richer older demo's 51/3/1 instead of the fresh
//   world's 16/1/1 on first resume. So when the marker resolves,
//   but ANOTHER candidate has a strictly newer receipt (and a save),
//   the marker is stale: prefer the newer-receipt world. When the
//   marker and the newest receipt agree — the normal case — this
//   changes nothing. receiptDate is optional; without it the marker
//   decides alone.
export function resolveResumeWorld({index = [], lastPlayedId = null, hasSave = null, demoOnly = false, receiptDate = null} = {}) {
  const list = [...(index || [])].sort((a, b) => (b.date || 0) - (a.date || 0));
  const isDemo = (w) => !!(w && (w.demo || w.name === 'Guided Adventure'));
  const pick = (w) => (w && (!demoOnly || isDemo(w)) ? w.id : null);
  if (lastPlayedId) {
    const marked = list.find((w) => w.id === lastPlayedId);
    if (pick(marked)) {
      if (typeof receiptDate === 'function') {
        const markedDate = receiptDate(marked.id) ?? -Infinity;
        let best = null, bestDate = markedDate;
        for (const w of list) {
          if (w.id === marked.id || !pick(w)) continue;
          const d = receiptDate(w.id) ?? -Infinity;
          if (d > bestDate) { best = w; bestDate = d; }
        }
        if (best) {
          // The newer-receipt world must actually have a save; if
          // the caller cannot probe, the index entry is enough (the
          // index only lists worlds with saves — loadIndex filters
          // by save existence).
          let ok = true;
          if (typeof hasSave === 'function') {
            try { ok = !!hasSave(best.id); } catch { ok = false; }
          }
          if (ok) return best.id;
        }
      }
      return marked.id;
    }
    // Index entry missing, but the save itself may still exist.
    if (typeof hasSave === 'function') {
      try { if (hasSave(lastPlayedId)) return lastPlayedId; } catch { /* treat as no save */ }
    }
    return null;
  }
  return pick(list.find((w) => !demoOnly || isDemo(w))) || null;
}
