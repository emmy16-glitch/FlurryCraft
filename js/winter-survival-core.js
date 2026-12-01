// Pure Survival UI and recovery rules. No renderer or storage dependencies.
import {playerMaxHealth,PLAYER_BASE_HEALTH} from './combat-progression.js?v=40';
export const MAX_HEALTH = PLAYER_BASE_HEALTH; // Starting cap, not a permanent ceiling.
export const FROST_RECOVERY_COST = 2;
export const FROST_RECOVERY_HEAL = 6;
export const FROST_RECOVERY_COOLDOWN = 12;

const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;

export function healthLimit(player){
  const explicit=player?.maxHealth;
  return Number.isFinite(explicit)&&explicit>=MAX_HEALTH?
    Math.max(MAX_HEALTH,Math.min(50,Math.floor(explicit))):
    playerMaxHealth(player?.level||1);
}
export function survivalVitals(player) {
  const maxHealth=healthLimit(player);
  const health = Math.max(0, Math.min(maxHealth, finite(player?.health, maxHealth)));
  const hunger = Math.max(0, Math.min(20, finite(player?.hunger, 20)));
  return {
    health, hunger,
    healthLabel: Math.ceil(health) + ' / ' + maxHealth,
    hungerLabel: Math.ceil(hunger) + ' / 20',
    percent: Math.round(100 * health / maxHealth),
    critical: health<=Math.max(6,Math.floor(maxHealth*.25))
  };
}

// The one canonical whole-heart number every HUD rendering must show.
// The vitals text and the heart icons used to round the same fractional
// health independently, so they could disagree (22 vs 20 in the dungeon).
// Both now read this value; damage is quantized to half hearts in
// Player.hurt, so the ceil is exact on the half-heart grid.
export function displayHealth(player) {
  return Math.ceil(survivalVitals(player).health);
}

export function checkFrostRecovery(player, shards, cooldown = 0) {
  if (!player || player.dead || player.creative) return { ok: false, reason: 'Recovery requires a living Survival player' };
  if (!Number.isFinite(player.health) || player.health <= 0) return { ok: false, reason: 'Respawn before recovering' };
  if (player.health >= healthLimit(player)) return { ok: false, reason: 'Health is already full' };
  if (finite(cooldown, 0) > 0) return { ok: false, reason: 'Recovery ready in ' + Math.ceil(cooldown) + 's' };
  if (!Number.isFinite(shards) || shards < FROST_RECOVERY_COST)
    return { ok: false, reason: 'Need 2 Frost Shards' };
  return { ok: true, reason: '' };
}

export function recoveredHealth(health,maxHealth=MAX_HEALTH) {
  const limit=Number.isFinite(maxHealth)?Math.max(MAX_HEALTH,Math.min(50,maxHealth)):MAX_HEALTH;
  return Math.min(limit, Math.max(0, finite(health, 0)) + FROST_RECOVERY_HEAL);
}

/** Comfortable minimum spacing for winter creatures on a first-person phone screen. */
export function winterMeleeSpacing(kind) {
  if(kind==='abyss_keeper')return {stop:3.0,attack:3.5};
  if(kind==='umbral_sentinel')return {stop:2.15,attack:2.55};
  if(kind==='rift_stalker')return {stop:1.9,attack:2.3};
  if(kind==='boreal_sovereign')return {stop:2.8,attack:3.3};
  if(kind==='prism_stalker')return {stop:1.9,attack:2.25};
  if(kind==='aurora_wisp')return {stop:1.9,attack:2.25};
  if (kind === 'glacier_guardian') return { stop: 2.35, attack: 2.85 };
  if (kind === 'snow_prowler') return { stop: 1.65, attack: 1.9 };
  if (kind === 'frostling') return { stop: 1.65, attack: 1.9 };
  return { stop: 1.15, attack: 1.3 };
}

// Display distance (round 36): the distance at which a trial mob is
// FULLY visible in the first-person camera. The camera is 75 degrees
// vertical FOV (main.js), eye 1.62 blocks above the feet (camY), and
// level in the stand-still (pitch 0). A mob's feet enter the frame
// only when d >= 1.62 / tan(37.5 deg) = 2.11 blocks — the feet are at
// ground level for every kind, so 2.11 is kind-independent. At 1.0
// blocks only ~34% of a 1.30-tall Frostling is visible (head and
// shoulders; the feet sit 58 degrees below centre against a 37.5
// degree half-FOV), and at 0.9 blocks only ~29%. The round-35 claim
// that "a mob at 1.0 blocks is big but complete, with a visible
// outline" was wrong, and the live round-35 re-test showed exactly
// that shape: heads-only blue blocks cut off at the bottom of the
// frame, with the near-white horns floating separately in mid-frame.
// Trial mobs therefore fight from 2.6 blocks with an attack range of
// 3.0, so they wind up and land from display distance. The hit clock,
// windup, cooldown and damage are untouched — only where the mob stands
// when it swings. Round 38: 2.2 was NOT enough, even though the frame
// geometry says a Frostling fits at 2.11 — the feet at 2.2 sit at
// y~995 of a 998 px frame, behind the centred hotbar (bottom:10px,
// ~54 px tall) and the bars above it, so live (rounds 36-37) the mob
// still read as head-and-shoulders only, body/legs cut off at the
// bottom. At 2.6 the feet sit at ~924 px — 14 px above the hotbar —
// the body clears the bars, and the whole creature (horns ~514 px to
// feet ~924 px, after the round-38 horn fix) is in frame with margin.
// The nav pill reads Math.round(2.6) = 3 blocks. Kinds whose base stop
// is already >= 2.6 (boreal_sovereign 2.8, abyss_keeper 3.0) keep their
// own spacing; glacier_guardian (2.35) is raised to 2.6 like the rest.
export const TRIAL_DISPLAY_DISTANCE = 2.6;
export function trialMeleeSpacing(kind) {
  const base = winterMeleeSpacing(kind);
  if (base.stop >= TRIAL_DISPLAY_DISTANCE) return base;
  // The attack range is the stop + 0.4, not + 0.2. The margin
  // matters: a mob that starts its windup the instant it is in
  // reach crawls at 0.3x speed while winding up, and the pairwise
  // separation pushes it ~0.2 blocks out — with only a 0.2 margin
  // (attack 2.4) a third trial mob bobbed at 2.38-2.42 blocks,
  // just outside reach, its windup dying at 0.35-0.45 again and
  // again while it never landed (Node: the 3-mob fight never
  // killed the player in 130 s). At 3.0 the mob stays in reach
  // through the windup's crawl and the separation drift, and it
  // still lands from a fully visible distance (3.0 needs only
  // 2.11 for full visibility).
  // Rounded to 2 decimals: 2.6 + 0.4 is 3.0000000000000004 in
  // float arithmetic, and deepEqual in the tests (and any exact
  // comparison) sees the difference.
  return {stop: TRIAL_DISPLAY_DISTANCE, attack: +(Math.max(base.attack, TRIAL_DISPLAY_DISTANCE + 0.4)).toFixed(2)};
}
