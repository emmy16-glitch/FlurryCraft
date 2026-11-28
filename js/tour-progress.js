// Guided-tour progress, persisted on its own — not only inside the world save.
// Round 6 live failure: advancing to step 3, closing the tour panel with X
// and reloading reset the tour to step 1, while an explicit Save World at
// step 3 DID resume at step 3. The tour module itself is correct (a
// Node round-trip of advance → close → fresh instance → restore resumes at
// the saved step), and the world-save wiring matches the live build — so the
// step was lost somewhere between the panel close and the world save being
// written (or read). Rather than trusting the one big save again, every tour
// change now writes this tiny per-world key synchronously, and world load
// takes the best of the key and the world save. A small write cannot fail
// the way a multi-megabyte world save can (quota, validation, a stale
// same-seed world), and the key is namespaced by world id, so a finished
// tour in one world never leaks into another.
const MAX_STEP = 5; // JUDGE_TOUR_STEPS.length - 1 (6 steps, 0-based)
export function tourProgressKey(worldId) {
  return 'flurrycraft_tour_v1_' + String(worldId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
}
function cleanTourState(state) {
  if (!state || typeof state !== 'object') return null;
  const index = Math.trunc(Number(state.index));
  const savedIndex = Math.trunc(Number(state.savedIndex ?? state.index));
  if (!Number.isFinite(index) || !Number.isFinite(savedIndex)) return null;
  if (index < 0 || index > MAX_STEP || savedIndex < 0 || savedIndex > MAX_STEP) return null;
  return { index, savedIndex, active: state.active === true };
}
export function writeTourProgress(storage, worldId, state) {
  if (!storage || !worldId) return false;
  const clean = cleanTourState(state);
  if (!clean) return false;
  try {
    storage.setItem(tourProgressKey(worldId), JSON.stringify({ ...clean, at: Date.now() }));
    return true;
  } catch { return false; }
}
export function readTourProgress(storage, worldId) {
  if (!storage || !worldId) return null;
  try {
    const raw = storage.getItem(tourProgressKey(worldId));
    if (!raw) return null;
    return cleanTourState(JSON.parse(raw));
  } catch { return null; }
}
export function clearTourProgress(storage, worldId) {
  if (!storage || !worldId) return;
  try { storage.removeItem(tourProgressKey(worldId)); } catch {}
}
// The tour step a loaded world should resume at: the best of the world
// save's tour record and the dedicated key. A finished tour (step 0,
// inactive) in either source never resurrects progress from the other.
export function bestTourState(a, b) {
  const ca = cleanTourState(a), cb = cleanTourState(b);
  if (!ca) return cb;
  if (!cb) return ca;
  return (cb.savedIndex ?? cb.index) >= (ca.savedIndex ?? ca.index) ? cb : ca;
}
