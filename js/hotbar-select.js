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
