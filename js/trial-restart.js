// FlurryCraft dungeon trial restart record.
// A trial saved mid-run must survive the reload even when the world save
// that loads is NOT the mid-trial one. Live round 7: the tester saved
// mid-trial at 20 HP, reloaded, and came back at spawn with 24/24 and no
// restart toast — the state of a world save written AFTER the trial had
// ended (death/respawn, then the 30 s autosave or the beforeunload save
// overwriting the manual save with trial:null, full HP, spawn position).
// The world save alone cannot distinguish "saved mid-trial" from "saved
// after the trial ended", so the trial record lives in its own per-world
// key, written ONLY by a MANUAL save made while a trial is active and
// cleared only by a manual save made with no trial active, by finishing
// the trial, or by being consumed on load. Round 10: background saves
// (30 s autosave, beforeunload) must never touch it at all — a
// background save made after the trial ended overwrote the manual
// save's HP in the round-8/9 live tests. On load the restart is armed
// from this key first, and from the world save's trial field when the
// key is empty — with the HP the player had when the trial was last
// saved manually, so a reload restores the saved state instead of
// silently healing to full.
export const TRIAL_RESTART_KEY_PREFIX = 'flurrycraft_trial_v1_';

export function trialRestartKey(worldId) {
  return TRIAL_RESTART_KEY_PREFIX + String(worldId ?? '');
}

function finiteNum(v) { return Number.isFinite(v) ? v : null; }

// Snapshot: {chapter, wave, hp, x, y, z}. hp/position are the player's
// state at save time; chapter/wave restart the trial from Wave 1.
// A record without a usable HP is refused outright: storing it would
// leave a restart that either heals silently or restores a stale
// position with the wrong HP.
export function writeTrialRestart(storage, worldId, snapshot) {
  if (!storage || worldId === undefined || worldId === null) return false;
  if (!snapshot || typeof snapshot !== 'object') return false;
  const chapter = ['frost', 'storm', 'aurora', 'abyss'].includes(snapshot.chapter)
    ? snapshot.chapter : null;
  if (!chapter) return false;
  const hp = Number(snapshot.hp);
  if (!Number.isFinite(hp) || hp <= 0 || hp > 100) return false;
  const x = Number(snapshot.x), y = Number(snapshot.y), z = Number(snapshot.z);
  if (![x, y, z].every(Number.isFinite)) return false;
  const record = {
    chapter,
    wave: Math.max(0, Math.floor(Number(snapshot.wave) || 0)),
    hp, x, y, z,
    savedAt: Date.now(),
  };
  try { storage.setItem(trialRestartKey(worldId), JSON.stringify(record)); return true; }
  catch { return false; }
}

export function readTrialRestart(storage, worldId) {
  if (!storage || worldId === undefined || worldId === null) return null;
  let raw = null;
  try { raw = storage.getItem(trialRestartKey(worldId)); } catch { return null; }
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    if (!['frost', 'storm', 'aurora', 'abyss'].includes(data.chapter)) return null;
    // A record older than an hour is stale: a trial left for that long is
    // not resurrected on a later reload.
    if (Number.isFinite(data.savedAt) && Date.now() - data.savedAt > 3600e3) return null;
    const hp = Number(data.hp);
    if (!Number.isFinite(hp) || hp <= 0 || hp > 100) return null;
    return {
      chapter: data.chapter,
      wave: Math.max(0, Math.floor(Number(data.wave) || 0)),
      hp,
      x: finiteNum(data.x), y: finiteNum(data.y), z: finiteNum(data.z),
    };
  } catch { return null; }
}

export function clearTrialRestart(storage, worldId) {
  if (!storage || worldId === undefined || worldId === null) return;
  try { storage.removeItem(trialRestartKey(worldId)); } catch {}
}
