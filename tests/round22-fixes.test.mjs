// Round 22 — the two remaining live judge blockers from the round-21
// re-test (?v=21, 2026-11-30).
//
// Bug 1: the second trial Frostling never engages the front. The round-21
// live test watched mob #1 fight in front from ~15 s while mob #2 stayed
// 10-20 blocks away for 30 s and only closed at ~50-60 s. The Node sim
// could NOT reproduce it: at the real trial spawn/yaw (-1.429), with real
// geometry, dt=1/60, in real time at 2/3/5 fps, with the 6 s grace and
// the pairwise separation pass, both mobs reach the front in 3.2-13 s
// every time (scratch tests/r22-trace*.mjs). The sim is deterministic and
// never fails — so the live mob #2 is on a path the sim never takes:
// slow progress on a long route (a wall-follow detour at ~0.4x speed,
// or similar). The existing rescues never fire for a slow mob: the far
// mist-step needs a full stall (chaseStaleT > 8, no progress), the close
// mist-step needs blocked LOS within 3 blocks, and the front-visibility
// rescue needs in-reach (dist < attack). A mob making slow progress
// trips none of them.
// Fix (bug 1): a convergence watchdog in js/mobs.js. A trial mob that
// has never reached the front (in reach, dot > 0.3, clear swing LOS —
// tracked via a new everFront flag) within 12 game-seconds of updating
// is mist-stepped to a front slot via the existing mistStepToPlayer
// (front-first, clear LOS, distinct from its mate, frost burst).
// Cooldown 20 s; fires at most once per 20 s. The threshold is 12 s
// because normal arrival is 3-6 s (max ~10.4 s for a chamber-1 start),
// leaving ~18 s to walk in from a 3.2-6 block landing — inside the
// 30 s discriminator — and a false positive only teleports a mob that
// would have arrived a few seconds later anyway. The watchdog runs in
// both the chase branch and the wander branch (a mob that cannot chase
// because the player is shielded still counts down to the same rescue),
// and only counts while the mob is actually updating (not frozen).
//
// Bug 2: a false "hit you from behind" banner on every trial entry.
// Root cause: grantTrialGrace() in js/adventure.js sets player.invuln
// = 6 for the first 6 s of the trial, refreshed every frame. A trial
// Frostling spawns ~6.5-8.5 blocks away and walks into melee in ~2 s,
// so its windup completes inside the grace window. In js/mobs.js the
// hit branch calls p.hurt(...) — which returns early with no damage
// while invuln > 0 — but then UNCONDITIONALLY calls showAttacker and
// fires the behind-you toast whenever shouldWarnUnseenAttack(dot, los)
// is true (dot < 0.5 or no LOS; a mob to the Right is off-screen). So
// the banner fires on a swing that dealt zero damage while Protected
// at 24/24 HP.
// Fix (bug 2): the attacker HUD and the warning are gated on actual
// damage — hpBefore is captured before p.hurt(...), and showAttacker
// + the toast only run when p.health < hpBefore. The shared hit clock,
// cooldown and duelT are untouched (a blocked swing still consumes
// its turn like any other swing).
// Frostling HP 12 / sword damage 4 unchanged. No Sui/Walrus code.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';

// Mob rendering uses document.createElement('canvas') for its skins.
// Headless stub: the sims below run the real World + Mob + Player code, no GPU.
const ctxStub = () => ({
  fillStyle: '', fillRect() {}, clearRect() {},
  createImageData(w, h) { return {data: new Uint8ClampedArray(w * h * 4), width: w, height: h}; },
  putImageData() {}, getImageData() { return {data: []}; },
  drawImage() {}, save() {}, restore() {}, translate() {}, scale() {},
  beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {},
  setLineDash() {}, fillText() {}, closePath() {}, clip() {}, rotate() {},
});
globalThis.document = {createElement: (tag) => tag === 'canvas'
  ? {width: 0, height: 0, getContext: () => ctxStub()}
  : {getContext: () => ctxStub()}};
// requestAnimationFrame never fires in Node: an async minimap job that
// only schedules a frame never publishes, which is exactly the
// round-14 behaviour the first-paint fix must beat.
globalThis.requestAnimationFrame = () => 0;

import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {chooseLofiSpot} from '../js/lofi-spot.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';

const CH = 96, SEA = 30;
const isTree = (b) => b === B.LEAVES || b === B.LOG || b === B.SPRUCE_LOG || b === B.BIRCH_LOG;

// --- Real demo world, seed CLAY-LOFI-ADVENTURE, as the judge demo builds it ---
// (copied from the round-21 harness; the adventure stub gains a
// recording showAttacker for the bug-2 tests.)
function buildDemoWorld() {
  const seedStr = 'CLAY-LOFI-ADVENTURE';
  const seed = [...seedStr].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);
  const scene = new THREE.Scene();
  const world = new World(seed, scene, {shared: {}});
  world.onChunkNew = null;
  world.setRadius(6);
  const ensureChunks = (cx, cz, r) => {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++)
      if (!world.getChunk(cx + dx, cz + dz)) world.generate(cx + dx, cz + dz);
  };
  const sp0 = world.gen.findSpawn();
  ensureChunks(Math.floor(sp0.x / 16), Math.floor(sp0.z / 16), 3);
  let player = {x: sp0.x, y: sp0.y, z: sp0.z};
  {
    const cx0 = Math.floor(player.x), cz0 = Math.floor(player.z);
    let best = null;
    search: for (let r = 0; r < 14; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const x = cx0 + dx, z = cz0 + dz; let y = CH - 1;
      while (y > 0 && !world.getBlock(x, y, z)) y--;
      const top = world.getBlock(x, y, z);
      if (isTree(top) || top === B.WATER || top === B.ICE || top === B.CACTUS || y <= SEA + 1) continue;
      if (B.SHAPE[top] === 1) { y--; }
      let cramped = false;
      for (let ax = -2; ax <= 2 && !cramped; ax++) for (let az = -2; az <= 2 && !cramped; az++) for (let ay = 1; ay <= 4; ay++) {
        if (isTree(world.getBlock(x + ax, y + ay, z + az))) { cramped = true; break; }
      }
      if (cramped) continue;
      let pit = false;
      for (let px = -3; px <= 3 && !pit; px++) for (let pz = -3; pz <= 3 && !pit; pz++) {
        let gy = y + 2;
        while (gy > y - 12 && !world.getBlock(x + px, gy, z + pz)) gy--;
        if (y - gy > 3) pit = true;
      }
      if (pit) continue;
      best = {x: x + 0.5, y: y + 1, z: z + 0.5}; break search;
    }
    if (best) player = best;
  }
  player.spawn = {x: player.x, y: player.y, z: player.z};
  player.hw = 0.3; player.h = 1.8; player.dead = false; player.creative = false;
  player.health = 24;
  player.hurt = function (dmg) { this.health -= dmg; };
  const baseX = Math.floor(player.spawn.x) + 8, baseZ = Math.floor(player.spawn.z) + 3;
  const baseY = Math.max(2, Math.min(115, world.gen.column(baseX, baseZ).h + 1));
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) {
    world.setBlock(baseX + x, baseY - 1, baseZ + z, B.SPRUCE_PLANKS);
    world.setBlock(baseX + x, baseY + 4, baseZ + z, B.SNOW);
  }
  for (let y = 0; y < 4; y++) for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) {
    if (Math.abs(x) !== 2 && Math.abs(z) !== 2) continue;
    const door = z === -2 && x === 0 && y < 2;
    const win = y === 2 && ((Math.abs(x) === 2 && z === 0) || (Math.abs(z) === 2 && Math.abs(x) === 1));
    world.setBlock(baseX + x, baseY + y, baseZ + z, door ? B.AIR : (win ? B.GLASS : B.SPRUCE_PLANKS));
  }
  const lofi = chooseLofiSpot({world, spawn: player.spawn, shack: {x: baseX, z: baseZ}});
  player.yaw = lofi ? Math.atan2(-(lofi.x - player.x), -(lofi.z - player.z)) : 0;
  player.pitch = 0;
  const toasts = [];
  const attackerCalls = [];
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false,
      monsterDefeated() {}, hitFeedback() {},
      showAttacker: (m) => attackerCalls.push(m)},
    lightAt(x, y, z) {
      const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
    },
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: (m) => toasts.push(m)}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
  };
  return {world, game, player, baseX, baseZ, lofi, toasts, attackerCalls, ensureChunks};
}

// --- The door fight in REAL time at a given fps (round-21 harness) -------
// One frame per 1/fps real seconds, substepped by simStepsFor (the round-21
// fix). game.time follows real time, because the take-turns clock reads
// it. Hit times and front arrivals are recorded in REAL seconds.
// opts.slowSecond: pin mob #2 to a slow path that advances only 0.015
// blocks/frame toward the player (simulating the live mob on a long
// route at ~0.4x speed) until it is within 6.5 blocks, then let it walk
// in normally. The pin happens AFTER each frame's substeps, so the mob's
// own update still moves it ~0.5 blocks/frame toward the player and
// registers progress — the stall-based rescues stay quiet, exactly as
// they do for a live slow mob. The pin stops the moment the mob is
// within 6.5 blocks, so it never yanks a mob back after the watchdog
// mist-steps it to a front slot.
// opts.shieldUntil: the player is shielded (isShielded true, so canSee
// is false and trial mobs wander instead of chasing) until this many
// real seconds, then the shield drops.
function doorFightRealTime(fps, substep, opts = {}) {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  if (opts.shieldUntil != null) {
    game.adventure.isShielded = () => game.time < opts.shieldUntil;
  }
  const den = trialLocation(ctx.player.spawn, ctx.world.gen);
  ctx.ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, ctx.world.gen);
  for (const [x, y, z, id] of plan) if (ctx.world.getBlock(x, y, z) !== id) ctx.world.setBlock(x, y, z, id);
  const room = chamberPosition(den, 0);
  const door = dungeonEntrance(den);
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = ctx.player.yaw; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: ctx.player.spawn.x, y: ctx.player.spawn.y, z: ctx.player.spawn.z};
  game.time = 0;
  const taken = [];
  const mobs = [0, 1].map((index) => {
    const spot = chooseTrialSpawn(room, B, ctx.world, p, index, taken);
    taken.push(spot);
    return new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: 2, trialId: 4242});
  });
  game.mobs = mobs;
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const firstFront = mobs.map(() => null);
  const hitTimes = [];
  let realT = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => { const before = p.health; origHurt(dmg, ...rest); if (p.health < before) hitTimes.push(realT); };
  const frameDt = 1 / fps;
  const frames = 60 * fps;
  let slowX = mobs[1].x, slowZ = mobs[1].z, slowY = mobs[1].y, slowDone = false;
  for (let f = 0; f < frames; f++) {
    realT = f * frameDt;
    game.time = substep ? realT : f * 0.05;
    if (p.dead) break;
    const {steps, sdt} = substep ? simStepsFor(frameDt) : {steps: 1, sdt: 0.05};
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      for (let i = 0; i < mobs.length; i++) {
        const m = mobs[i];
        if (m.dead) continue;
        ctx.ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
        const d = Math.hypot(m.x - p.x, m.z - p.z);
        if (firstFront[i] === null && d <= 2.5) {
          const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
          if (dot > 0.3 && m.hasMeleeLOS(p)) firstFront[i] = realT;
        }
      }
    }
    if (opts.slowSecond && !slowDone) {
      const m2 = mobs[1];
      const d2 = Math.hypot(m2.x - p.x, m2.z - p.z);
      if (d2 <= 6.5) slowDone = true;
      else {
        const dx = p.x - slowX, dz = p.z - slowZ;
        const len = Math.hypot(dx, dz) || 1;
        slowX += (dx / len) * 0.015; slowZ += (dz / len) * 0.015;
        m2.x = slowX; m2.y = slowY; m2.z = slowZ;
        m2.vx = 0; m2.vy = 0; m2.vz = 0;
      }
    }
  }
  return {hitTimes, hp: p.health, dead: p.dead, firstFront,
    final: mobs.map(m => {
      const d = Math.hypot(m.x - p.x, m.z - p.z);
      const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
      return {d: +d.toFixed(2), dot: +dot.toFixed(2), los: m.hasMeleeLOS(p)};
    })};
}
function assertRealTimeFight(sim, label) {
  assert.ok(sim.firstFront[0] !== null && sim.firstFront[0] <= 30,
    label + ': mob 0 reaches the front within 30 real s, got ' + sim.firstFront[0]);
  assert.ok(sim.firstFront[1] !== null && sim.firstFront[1] <= 30,
    label + ': mob 1 reaches the front within 30 real s, got ' + sim.firstFront[1]);
  assert.ok(sim.hitTimes.length >= 8, label + ': hits land ~4.5 s apart in real time, got ' + sim.hitTimes.length + ' hits: ' + JSON.stringify(sim.hitTimes.map(t => +t.toFixed(1))));
  for (let i = 1; i < sim.hitTimes.length; i++) {
    const gap = sim.hitTimes[i] - sim.hitTimes[i - 1];
    assert.ok(gap >= 3.9 && gap <= 8, label + ': hits stay ~4.5 real s apart, gap ' + gap.toFixed(2) + ' s');
  }
  assert.ok(!sim.dead, label + ': the player survives 60 real s, HP ' + sim.hp);
  assert.ok(sim.hp < 24, label + ': the player actually takes damage, HP ' + sim.hp);
  for (let i = 0; i < 2; i++) {
    assert.ok(sim.final[i].d <= 2.9, label + ': mob ' + i + ' ends in reach, dist ' + sim.final[i].d);
    assert.ok(sim.final[i].dot > 0.3, label + ': mob ' + i + ' ends IN FRONT of the player, dot ' + sim.final[i].dot);
    assert.ok(sim.final[i].los, label + ': mob ' + i + ' ends with a clear melee line of sight');
  }
}

// --- Bug 1: the convergence watchdog --------------------------------------
// A mist-step spy: mistStepToPlayer is the rescue the watchdog (and the
// older stall rescues) call, so counting its calls — and when they
// happen — proves which rescue fired.
function spyMistSteps() {
  const calls = [];
  const orig = Mob.prototype.mistStepToPlayer;
  Mob.prototype.mistStepToPlayer = function (...args) {
    calls.push({time: this.game ? this.game.time : null});
    return orig.apply(this, args);
  };
  return {calls, restore: () => { Mob.prototype.mistStepToPlayer = orig; }};
}

// A SINGLE trial Frostling pinned to a slow path (0.01 blocks/frame =
// 0.05 blocks/s toward the player) at the door, 30 real seconds at
// 5 fps. No mate, so no mate-separation pushes it around: it makes
// slow STEADY progress toward the player, improving its best distance
// by 0.2 every ~4 s. That keeps the old stall rescues quiet — the far
// mist-step needs 8 s with no 0.2 improvement — but it arrives after
// 30 s. This is the live shape the watchdog is for: a mob on a long
// route at a fraction of full speed, tripping none of the old rescues.
function slowSingleMobFight() {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const den = trialLocation(ctx.player.spawn, ctx.world.gen);
  ctx.ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, ctx.world.gen);
  for (const [x, y, z, id] of plan) if (ctx.world.getBlock(x, y, z) !== id) ctx.world.setBlock(x, y, z, id);
  const room = chamberPosition(den, 0);
  const door = dungeonEntrance(den);
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = ctx.player.yaw; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: ctx.player.spawn.x, y: ctx.player.spawn.y, z: ctx.player.spawn.z};
  game.time = 0;
  const taken = [];
  const spot = chooseTrialSpawn(room, B, ctx.world, p, 1, taken);
  const mob = new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: 2, trialId: 4242});
  game.mobs = [mob];
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  let firstFront = null;
  const frameDt = 0.2, frames = 30 * 5;
  let slowX = mob.x, slowZ = mob.z, slowY = mob.y, slowDone = false;
  let realT = 0;
  for (let f = 0; f < frames; f++) {
    realT = f * frameDt;
    game.time = realT;
    if (p.dead) break;
    const {steps, sdt} = simStepsFor(frameDt);
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      if (mob.dead) continue;
      ctx.ensureChunks(Math.floor(mob.x / 16), Math.floor(mob.z / 16), 1);
      mob.update(sdt);
      const d = Math.hypot(mob.x - p.x, mob.z - p.z);
      if (firstFront === null && d <= 2.5) {
        const dot = ((mob.x - p.x) * fwdX + (mob.z - p.z) * fwdZ) / (d || 1);
        if (dot > 0.3 && mob.hasMeleeLOS(p)) firstFront = realT;
      }
    }
    if (!slowDone) {
      const d2 = Math.hypot(mob.x - p.x, mob.z - p.z);
      if (d2 <= 6.5) slowDone = true;
      else {
        const dx = p.x - slowX, dz = p.z - slowZ;
        const len = Math.hypot(dx, dz) || 1;
        slowX += (dx / len) * 0.01; slowZ += (dz / len) * 0.01;
        mob.x = slowX; mob.y = slowY; mob.z = slowZ;
        mob.vx = 0; mob.vy = 0; mob.vz = 0;
      }
    }
  }
  return {firstFront, hp: p.health, dead: p.dead};
}

test('bug 1 — a slow-but-steady single Frostling (0.05 blocks/s) is rescued to the front within 30 real s', () => {
  // Without the watchdog this fails: the mob makes steady progress
  // (0.2 every ~4 s), so the stall rescues stay quiet, and at
  // 0.05 blocks/s it is still ~7.7 blocks out at 30 s. With the
  // watchdog it fires at 12 s, mist-steps the mob to a front slot,
  // and the mob walks in by ~15 s.
  const spy = spyMistSteps();
  try {
    const sim = slowSingleMobFight();
    assert.ok(spy.calls.length >= 1,
      'the watchdog mist-stepped the slow mob, got ' + JSON.stringify(spy.calls));
    assert.ok(spy.calls[0].time <= 13,
      'the watchdog fires at ~12 s, got ' + spy.calls[0].time);
    assert.ok(sim.firstFront !== null && sim.firstFront <= 30,
      'the slow mob reaches the front within 30 real s, got ' + sim.firstFront);
    assert.ok(!sim.dead, 'the player survives 30 real s, HP ' + sim.hp);
    assert.ok(sim.hp < 24, 'the mob actually engages and hits, HP ' + sim.hp);
  } finally { spy.restore(); }
});

test('bug 1 — shielded Frostlings (wandering, cannot chase) are mist-stepped to the front while still shielded', () => {
  // The wander arm of the watchdog: with the player shielded for the
  // first 15 s the trial mobs cannot chase (canSee false) and wander
  // instead — the chase-branch rescues never run. The watchdog fires
  // at 12 s anyway, mist-stepping both mobs to front slots; when the
  // shield drops at 15 s they chase in from ~4 blocks. The mist-step
  // assertion is the regression: at the round-21 baseline NO rescue
  // fires while wandering, so no mist-step happens before the shield
  // drops. (The front assertion passes at baseline too — the wander
  // does not carry the mobs far — so it is not the discriminator.)
  const spy = spyMistSteps();
  try {
    const sim = doorFightRealTime(5, true, {shieldUntil: 15});
    const duringShield = spy.calls.filter(c => c.time !== null && c.time < 15);
    assert.ok(duringShield.length >= 1,
      'a watchdog mist-step fires while the mobs are still shielded, got ' + JSON.stringify(spy.calls));
    assert.ok(sim.firstFront[0] !== null && sim.firstFront[0] <= 30,
      'mob 0 reaches the front within 30 real s, got ' + sim.firstFront[0]);
    assert.ok(sim.firstFront[1] !== null && sim.firstFront[1] <= 30,
      'mob 1 reaches the front within 30 real s, got ' + sim.firstFront[1]);
    assert.ok(!sim.dead, 'the player survives 60 real s, HP ' + sim.hp);
  } finally { spy.restore(); }
});

test('bug 1 (robustness) — slow-path second Frostling (0.015 blocks/frame) still ends up fighting in front', () => {
  // The two-mob shape with the second mob pinned to a slow path.
  // This passes at the round-21 baseline too, via the FAR mist-step:
  // the mate-separation pushes the pinned mob around so it makes no
  // net progress, its stall timer reaches 8 s, and the far mist-step
  // rescues it at ~8 s. It is kept as a robustness check that the
  // watchdog does not break the two-mob fight — the watchdog's own
  // regression coverage is the single-mob test above (slow steady
  // progress, stall rescues quiet).
  assertRealTimeFight(doorFightRealTime(5, true, {slowSecond: true}), 'slow-path, 5 fps, substepped');
});

// --- Bug 2: the behind-you warning is gated on real damage ---------------
// One trial Frostling 1.2 blocks BEHIND a stationary player (yaw 0,
// facing -z, so the mob at +z is dot ~-1, off-screen). The mob winds
// up in ~0.5 s and swings; the orbit (1.41 blocks/s tangentially)
// only turns it ~35 degrees in that time, so the swing still lands
// from off-screen (dot ~-0.8) — the shape that fired the false banner
// live. Run 2 real seconds at 5 fps with substepping.
function behindHitScenario(invuln) {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const p = new Player(game);
  game.player = p;
  p.x = ctx.player.x; p.y = ctx.player.y; p.z = ctx.player.z;
  p.yaw = 0; p.pitch = 0; p.health = 24;
  p.invuln = invuln;
  game.time = 0;
  const mob = new Mob(game, 'frostling', p.x, p.y + 0.05, p.z + 1.2, {trialId: 4242});
  game.mobs = [mob];
  let realT = 0;
  const frames = 2 * 5;
  for (let f = 0; f < frames; f++) {
    realT = f * 0.2;
    game.time = realT;
    const {steps, sdt} = simStepsFor(0.2);
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      ctx.ensureChunks(Math.floor(mob.x / 16), Math.floor(mob.z / 16), 1);
      mob.update(sdt);
    }
  }
  return {toasts: ctx.toasts, attackerCalls: ctx.attackerCalls, hp: p.health};
}

test('bug 2 — a swing blocked by invulnerability fires no behind-you toast and no attacker HUD', () => {
  // The trial-grace shape: the player is Protected (invuln 60) and
  // the Frostling's swing is blocked — zero damage. At the round-21
  // baseline the banner fired anyway, on the blocked swing.
  const r = behindHitScenario(60);
  assert.equal(r.hp, 24, 'the blocked swing deals no damage, HP ' + r.hp);
  assert.ok(!r.toasts.some(m => /hit you from behind/.test(m)),
    'no false banner during the grace, got: ' + JSON.stringify(r.toasts));
  assert.equal(r.attackerCalls.length, 0,
    'showAttacker is not called for a blocked swing, got ' + r.attackerCalls.length + ' calls');
});

test('bug 2 (guard) — a real hit from behind still fires the warning toast and the attacker HUD', () => {
  // The same shape with no invulnerability: the warning must survive
  // the gate, or the fix would silence a real unseen attack.
  const r = behindHitScenario(0);
  assert.ok(r.hp < 24, 'the Frostling reached the player and hit them, HP ' + r.hp);
  assert.ok(r.toasts.some(m => /hit you from behind/.test(m)),
    'warning toast fired on the real hit, got: ' + JSON.stringify(r.toasts));
  assert.ok(r.attackerCalls.length >= 1, 'showAttacker called on the real hit');
});
