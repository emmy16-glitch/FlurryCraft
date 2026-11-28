// Pure hotbar-selection rule: the highlight must always sit on a slot
// the player actually holds. A stale save can restore sel onto an empty
// slot (the old empty-slot tap bug saved sel=7), and a fresh demo entry
// must highlight the Wooden Sword, not an empty slot. No DOM, no game.
export function normalizeHotbarSelection(inv, sel) {
  const slots = Array.isArray(inv) ? inv : [];
  const current = Number.isInteger(sel) ? sel : 0;
  if (slots[current]) return current;
  const first = slots.findIndex((s, i) => i < 9 && !!s);
  return first >= 0 ? first : current;
}

// Mouse-wheel selection must cycle only through slots the player
// actually holds. The old handler stepped sel blindly through all nine
// slots, so scrolling — including scrolling to zoom the world map —
// landed the highlight on empty slot 7 with an empty hand, and nothing
// after world load ever moved it back. Returns the next occupied slot
// in the given direction (dir +1 forward, -1 back), wrapping; stays put
// when at most one slot is occupied.
export function cycleHotbarSelection(inv, sel, dir) {
  const slots = Array.isArray(inv) ? inv.slice(0, 9) : [];
  const occupied = slots.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  if (occupied.length <= 1) return normalizeHotbarSelection(inv, sel);
  const current = Number.isInteger(sel) ? sel : occupied[0];
  const step = dir >= 0 ? 1 : -1;
  for (let n = 1; n <= 9; n++) {
    const next = (current + step * n + 9 * 10) % 9;
    if (slots[next]) return next;
  }
  return current;
}
