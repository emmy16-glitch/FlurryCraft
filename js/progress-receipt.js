// Per-world progress receipt (round 18): a tiny record of the last
// attempted save's adventure progress — level, XP, kills and Frost
// Shard count — kept in a few dozen bytes of localStorage, separate
// from the multi-hundred-KB world save. The round-17 live test earned
// shards/XP in the trial and twice reloaded to an older, frozen save
// (shards 2→0, XP 38→35, then 1→0, 54→35, creatures 3→2, HP exactly
// 24/24 both times): whatever made the world save stale — storage
// quota, a validation failure, a backup fallback — the big save stops
// landing while the game keeps playing. The receipt is written on
// EVERY save attempt, even a failed one, because it is small enough to
// land when the world save cannot; on load, progress merges upward
// from it, so a reload restores what the last save carried instead of
// an older frozen snapshot. It never resurrects spent progress: the
// receipt is written from the same in-memory state as the world save
// it accompanies, so it can only ever agree with — or be newer than —
// the last attempted save, never newer than the player's real state.
// Also the last-played marker: the world the player was actually in,
// so Continue / Guided Adventure Demo resume THAT world instead of
// whichever same-named demo has the freshest index date.
import {xpToNext} from './adventure-core.js?v=25';

export const PROGRESS_RECEIPT_PREFIX = 'vc_receipt_';
export const LAST_PLAYED_KEY = 'vc_last_played_v1';
const MAX_KILLS = 100000, MAX_SHARDS = 9999, MAX_LEVEL = 100;

function clampInt(v, low, high, otherwise) {
  return Number.isFinite(v) ? Math.max(low, Math.min(high, Math.floor(v))) : otherwise;
}
function validReceipt(r) {
  if (!r || typeof r !== 'object') return null;
  const level = clampInt(r.level, 1, MAX_LEVEL, null);
  if (level === null) return null;
  const xp = clampInt(r.xp, 0, Math.max(0, xpToNext(level) - 1), null);
  if (xp === null) return null;
  const kills = clampInt(r.kills, 0, MAX_KILLS, null);
  if (kills === null) return null;
  // Shards default to 0: a receipt written before shards existed, or
  // a merge call that only cares about progress, must not be rejected
  // for a missing shard count.
  const shards = clampInt(r.shards, 0, MAX_SHARDS, 0);
  return {level, xp, kills, shards};
}
// Total progress, for comparing (level, xp) pairs: XP is per-level, so
// a bare xp comparison across levels is meaningless — a level-2 player
// with 5 XP is further along than a level-1 player with 50.
export function totalProgressXP(level, xp) {
  let total = clampInt(xp, 0, 1e9, 0);
  for (let l = 1; l < clampInt(level, 1, MAX_LEVEL, 1); l++) total += xpToNext(l);
  return total;
}
// Merge a saved adventure state upward from a receipt: the (level, xp)
// pair with the greater total progress wins as a pair (never mix one
// side's level with the other's xp), kills only ever increase.
export function mergeProgressReceipt(saved, receipt) {
  const r = validReceipt(receipt);
  if (!r) return null;
  const s = validReceipt({level: saved?.level, xp: saved?.xp, kills: saved?.kills, shards: 0});
  if (!s) return {level: r.level, xp: r.xp, kills: r.kills};
  const useReceipt = totalProgressXP(r.level, r.xp) > totalProgressXP(s.level, s.xp);
  return {
    level: useReceipt ? r.level : s.level,
    xp: useReceipt ? r.xp : s.xp,
    kills: Math.max(s.kills, r.kills),
  };
}
export function writeProgressReceipt(storage, worldId, progress) {
  if (!storage || !worldId) return false;
  const r = validReceipt(progress);
  if (!r) return false;
  try { storage.setItem(PROGRESS_RECEIPT_PREFIX + worldId, JSON.stringify({...r, date: Date.now()})); return true; }
  catch { return false; }
}
export function readProgressReceipt(storage, worldId) {
  if (!storage || !worldId) return null;
  try {
    const raw = storage.getItem(PROGRESS_RECEIPT_PREFIX + worldId);
    if (!raw) return null;
    return validReceipt(JSON.parse(raw));
  } catch { return null; }
}
// The receipt's write date: the last time this world earned progress
// (a kill) or was saved. The newest receipt across worlds is the most
// recently played world — a second, independent "last played" signal
// for the resume path (see js/resume-world.js): if the last-played
// marker ever goes stale, the receipt date still says which world
// the player was actually in.
export function readProgressReceiptDate(storage, worldId) {
  if (!storage || !worldId) return null;
  try {
    const raw = storage.getItem(PROGRESS_RECEIPT_PREFIX + worldId);
    if (!raw) return null;
    const d = JSON.parse(raw).date;
    return Number.isFinite(d) ? d : null;
  } catch { return null; }
}
export function clearProgressReceipt(storage, worldId) {
  if (!storage || !worldId) return;
  try { storage.removeItem(PROGRESS_RECEIPT_PREFIX + worldId); } catch {}
}
export function writeLastPlayed(storage, worldId) {
  if (!storage || !worldId) return false;
  try { storage.setItem(LAST_PLAYED_KEY, String(worldId)); return true; }
  catch { return false; }
}
export function readLastPlayed(storage) {
  if (!storage) return null;
  try { return storage.getItem(LAST_PLAYED_KEY) || null; }
  catch { return null; }
}
