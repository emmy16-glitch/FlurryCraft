// Fixed-timestep substepping for the simulation (round 21).
//
// The frame loop clamps dt to 0.05 s so a long frame cannot destabilise
// physics — but on a heavy page that clamp silently throws away real
// time. The live cloud browser runs ~5-10 fps under software
// rendering, so at 5 fps each 0.2 s frame advanced the game only
// 0.05 s: the whole fight ran at 0.25x real time. The round-20 live
// test is the proof — mobs that close in ~3 game-seconds needed 13-23
// real seconds, hits landed ~10-20 real seconds apart (the shared
// 4.5 s hit clock is 18 real seconds at 0.25x), and the 6 s entry
// invulnerability (player.invuln, dt-decayed in Player.update) lasted
// ~24 real seconds. The Node sims never saw it because they ran in
// game-time, never real time at low fps: a door fight that passes at
// dt=1/60 fails at 5 fps real time (see tests/round21-fixes.test.mjs,
// which drives the real fight at 5 fps both ways).
//
// The fix: split each frame's real elapsed time into substeps of at
// most 0.05 s and run the simulation once per substep, so game time
// tracks real time up to the 0.5 s/frame cap (10 substeps). Movement
// stays stable because World.moveEntity already substeps every
// displacement into <=0.3-block increments internally; the 0.5 s cap
// bounds the work after a tab stall so a long pause cannot spiral
// into many substeps. Rendering, camera, HUD, weather and the sky
// keep the clamped single dt — only the simulation is substepped.
//
// Round 25: the 0.25 s/frame cap (5 substeps) was not enough. The
// live cloud browser runs ~1.5 fps in the trial, not 5-10 fps, so
// each 0.67 s frame advanced the game only 0.25 s — the fight ran
// at 0.38x real time (reproduced in Node: a 1.5 fps door fight lands
// hits 12 real seconds apart, game.time 33.8 s after 89.3 real s).
// The cap is now 0.5 s/frame (10 substeps): full speed down to 2 fps.
// Below that the combat clocks carry the pacing instead — the
// take-turns hit gate and the trial front manager run on the game's
// real-time clock (game.realTime, advanced by the frame's real
// elapsed time in main.js), not on game.time, so a hit lands ~4.5
// real seconds after the last one and a laggard is mist-stepped
// after 12 real seconds even when the simulation itself runs slow.
//
// This module is pure (no DOM, no game state) so the round-21 tests
// can drive the real door fight at 5 fps real time through it.
export const FIXED_STEP_MAX = 0.05; // s — the old dt clamp, now the substep size
export const FIXED_STEP_MAX_PER_FRAME = 0.5; // s — at most 10 substeps per frame
export const FIXED_STEP_MAX_COUNT = 10;
export function simStepsFor(elapsed) {
  const simElapsed = Math.min(FIXED_STEP_MAX_PER_FRAME,
    Math.max(0, Number.isFinite(elapsed) ? elapsed : 0));
  const steps = Math.max(1, Math.min(FIXED_STEP_MAX_COUNT,
    Math.ceil(simElapsed / FIXED_STEP_MAX)));
  return { steps, sdt: simElapsed / steps, simElapsed };
}
