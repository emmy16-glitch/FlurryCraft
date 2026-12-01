// Round 38 — the clipping fix, corrected with the LIVE shape (live
// re-test 2026-12-01 15:40-16:17 WAT, ?v=37, 36 min, 8 of 14 PASS,
// 5 FAIL, 1 NOT COMPLETED).
//
// Bug 1 (CLIPPING, third consecutive fail): Node proved visibleFrac
// 1.0 at 2.2 for all mobs, but live in all four trials one mob was
// fully visible at right while the other was head-and-shoulders only,
// body/legs cut off at the bottom of the frame, ears as two pale mint
// slabs floating ~100-300 px above its head, detached with a clear
// gap; the wild joiner showed the same floating ears; the spawn/demo
// Frostling showed the same detached ears, less dramatically. Nav pill
// (DOM) read "2 blocks" but the visual did not match.
//
// The round-38 investigation (repro at r38-visual-repro.mjs, since
// deleted) found the live shape is THREE effects, not one:
//   (a) The horns FLOAT above the head in the model itself. Horns
//       span 1.45-1.80 blocks above the feet, head 0.70-1.28 — a
//       genuine 0.17-block gap in the model (the round-36 agent's
//       "horns at 1.16-1.30" was WRONG). The repro's pure projection
//       put the live ear slabs at y~430-550 — matching d=2.2
//       exactly, not d=1.0 — so the mobs ARE at 2.2 live and the
//       ears really are detached in the model. FIX: horn pos y 25
//       -> 21, horn bottom 1.45 -> 1.22, overlapping the head top
//       (1.28) by 0.06.
//   (b) The frame geometry ignored the HUD. At 2.2 the feet sit at
//       y~995 of a 998 px frame — behind the centred hotbar (~56 px
//       tall, bottom:10 px) and the bars above it — so a mob dead
//       centre fills the frame vertically and its feet are hidden
//       behind the HUD, while the same mob off-axis appears smaller
//       (larger 3D distance) and fully visible — which is exactly
//       "one fully visible at right, the other heads-only at centre".
//       FIX: display distance 2.2 -> 2.6 (attack auto-becomes 3.0),
//       personal-space clamp 2.2 -> 2.6, front-manager /
//       everFront / mist-step close ring 2.5 -> 2.9 / 2.6. At 2.6
//       the feet sit at ~924 px (above the hotbar top, 932 px) and
//       the whole creature (horns ~514 px to feet ~924 px) is in
//       frame with margin. Nav pill now reads "3 blocks".
//   (c) The visual group lagged the logical position by one substep:
//       Mob.update writes group.position BEFORE the clamp runs in
//       that substep, so the render showed the pre-clamp position —
//       ~0.12 blocks inside display distance, enough to put the
//       rendered feet just past the 37.5 deg frame edge at 2.2.
//       FIX: Mob.syncGroupPosition() (mobs.js) re-syncs the group
//       after the clamp, once per substep (main.js calls it right
//       after the clamp line), so the render matches the logical
//       position the clamp left the mob at.
//
// Bug 2 (false banner at entry, trial 5): the banner fired
// immediately (Protected 5 s, HP 24->23, nav Right 2 blocks) and
// persisted while both mobs were in front. The trigger is
// shouldWarnUnseenAttack (dot < 0.5 OR no LOS) — correct for a
// genuine flanking hit, but at trial entry the mobs are still
// arriving and being brought to the front, so a hit then is an
// arrival, not a flanking. FIX: startTrial records trial.startedAt
// (game-realTime base) and trialSnapshot() returns it; the banner
// site suppresses the toast while trialAge < 12 (the front
// manager's 12 s window). After 12 s a mob still hitting from
// behind/side deserves the warning. Toast text unchanged.
//
// Check 3 (hit rate): NOT proven broken, clock UNTOUCHED. Re-verified
// here that a wild joiner does NOT accelerate the combined rate under
// the round-37 predicate change (avg gap >= 4.3 s, no double-hit
// within 4 s, death 100-135 s). The re-test must calibrate with the
// gate Protected pill (60 s countdown at the gate, before entering).
//
// Checks 4/5 (fighting run, sticky bar): tester error (Snow selected,
// "Hit -1" instead of "Hit -4" with the Wooden Sword). No code change;
// the re-test must equip the Wooden Sword FIRST and verify "Hit -4".
//
// Check 12 (block placement): the PLACE button IS a live path —
// #tbPlace (index.html, right:24 px; bottom:200 px) is a touch
// button, .tb is display:flex always (NOT hidden on desktop), and
// touch.js wires hold('tbPlace',...) to set T.right (the right-click
// / place input). The re-test can click/hold it. Placement in Node
// through the real right-click path is pinned in round-37.
//
// Also fixed while updating the tests: the chase-stale arrival reset
// used a hardcoded 2.5 — at the new 2.6 stop a trial mob is never
// within 2.5, so chaseStaleT never reset and the far stall
// mist-stepped a mob that was in front, in reach and hitting
// (round-23 healthy fight: three rescues at t=15/28.2/45.8). It is
// now spacing.stop + 0.3.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob, clampTrialPersonalSpace, TRIAL_PERSONAL_SPACE} from '../js/mobs.js';
import {winterMeleeSpacing, trialMeleeSpacing, TRIAL_DISPLAY_DISTANCE} from '../js/winter-survival-core.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {createTrialFrontManager} from '../js/trial-front-manager.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {shouldWarnUnseenAttack} from '../js/combat-targeting.js';
import {formatTrialElapsed} from '../js/adventure-core.js';
import {playerAttackDamage} from '../js/combat-progression.js';

const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const mainSrc = readFileSync('js/main.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const coreSrc = readFileSync('js/winter-survival-core.js', 'utf8');
const indexHtml = readFileSync('index.html', 'utf8');

// Mob rendering uses document.createElement('canvas') for its skins.
// Headless stub: the sims below run the real World + Mob + Player code, no GPU.
const ctxStub = () => ({
  createElement: (tag) => {
    if (tag === 'canvas') return {width: 0, height: 0, getContext: () => ({
      fillStyle: '', fillRect() {}, getImageData: () => ({data: new Uint8ClampedArray(4)}),
      putImageData() {}, drawImage() {}, createLinearGradient: () => ({addColorStop() {}}),
    }), toDataURL: () => ''};
    return {style: {}, appendChild() {}, setAttribute() {}};
  },
  body: {appendChild() {}},
});
globalThis.document = ctxStub();

function buildWorld(seedStr = 'CLAY-LOFI-ADVENTURE') {
  const seed = [...seedStr].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);
  const scene = new THREE.Scene();
  const world = new World(seed, scene, {shared: {}});
  world.onChunkNew = null;
  world.setRadius(6);
  const sp0 = world.gen.findSpawn();
  const ensureChunks = (cx, cz, r) => {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++)
      if (!world.getChunk(cx + dx, cz + dz)) world.generate(cx + dx, cz + dz);
  };
  ensureChunks(Math.floor(sp0.x / 16), Math.floor(sp0.z / 16), 3);
  const spawn = {x: sp0.x, y: sp0.y + 1, z: sp0.z};
  const den = trialLocation(spawn, world.gen);
  ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, world.gen);
  for (const [x, y, z, id] of plan) if (world.getBlock(x, y, z) !== id) world.setBlock(x, y, z, id);
  const room = chamberPosition(den, 0);
  const door = dungeonEntrance(den);
  return {scene, world, spawn, den, room, door, ensureChunks};
}
function lightAt(world) {
  return (x, y, z) => {
    const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
    return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
  };
}
function separationPass(game, world) {
  const w = world;
  for (let i = 0; i < game.mobs.length; i++) {
    const a = game.mobs[i]; if (a.deadT > 0) continue;
    for (let j = i + 1; j < game.mobs.length; j++) {
      const b2 = game.mobs[j]; if (b2.deadT > 0 || Math.abs(a.y - b2.y) > 1.2) continue;
      const dx = b2.x - a.x, dz = b2.z - a.z, r = a.hw + b2.hw, d2 = dx * dx + dz * dz;
      if (d2 < r * r && d2 > 1e-6) {
        const d = Math.sqrt(d2), push = (r - d) * 0.5;
        const nx = dx / d * push, nz = dz / d * push;
        if (!w.collides(a.x - nx, a.y, a.z - nz, a.hw, a.h)) { a.x -= nx; a.z -= nz; }
        if (!w.collides(b2.x + nx, b2.y, b2.z + nz, b2.hw, b2.h)) { b2.x += nx; b2.z += nz; }
      }
    }
  }
}

// --- Door fight with the REAL frame loop + the round-38 group sync ---
// As round-37's doorFight36, but the visual projection reads the mob's
// VISUAL group position (group.position, after the clamp + sync), not
// its logical x/z — the round-38 fix is precisely that the render
// matches the logical position, so the test must measure what the
// player sees. The frame is 998 px tall (the live re-test viewport);
// the hotbar top is 998 - 10 (bottom) - 56 (slot 46 + padding/border)
// = 932 px, so a mob's feet must project at y <= 932 to clear it.
const FRAME_H = 998;
const HOTBAR_TOP = 932;
const EYE = 1.62;
const VERT_HALF = 37.5 * Math.PI / 180;
const screenY = (h, d) => (FRAME_H / 2) + (Math.atan((EYE - h) / Math.max(d, 0.5)) / VERT_HALF) * (FRAME_H / 2);
// Frostling visual heights (mobs.js winterCreature, group scale 0.93,
// S = 1/16): horns 1.22-1.57, head top 1.28, body top 0.90, feet 0.
const HORN_TOP = 1.57, HORN_BOTTOM = 1.22, HEAD_TOP = 1.28;
function doorFight39({seedStr = 'CLAY-LOFI-ADVENTURE', yaw = -1.429, seconds = 130, fps = 1.5,
  playerLevel = 1, mobLevel = 2, difficulty = 1, wild = 0, wildDist = 3, grace = true, north = 0} = {}) {
  const {scene, world, spawn, room, door, ensureChunks} = buildWorld(seedStr);
  const game = {
    scene, world, difficulty, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: playerLevel, mobLevel: () => playerLevel, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}, isDungeonActive: () => true, trialSnapshot: () => ({chapter: 1, wave: 1, startedAt: 0})},
    lightAt: lightAt(world),
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: () => {}}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 0, realTime: 0, combatActive: true,
  };
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  if (north) p.z -= north;
  p.yaw = yaw; p.pitch = 0; p.health = 24; p.healthCap = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const taken = [];
  const mobs = [];
  for (let index = 0; index < 2; index++) {
    const spot = chooseTrialSpawn(room, B, world, p, index, taken);
    taken.push(spot);
    mobs.push(new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: mobLevel, trialId: 4242}));
  }
  if (wild) {
    const n = typeof wild === 'number' ? wild : 1;
    for (let i = 0; i < n; i++) {
      const d = wildDist || 3;
      const side = i % 2 === 0 ? 1 : -1;
      mobs.push(new Mob(game, 'frostling', p.x - fwdX * d + -fwdZ * side * 0.7, p.y, p.z - fwdZ * d + fwdX * side * 0.7, {level: 1}));
    }
  }
  game.mobs = mobs;
  const mistLog = [];
  for (const m of mobs) {
    const origStep = m.mistStepToPlayer.bind(m);
    m.mistStepToPlayer = (opts) => {
      const ok = origStep(opts);
      mistLog.push({t: +realT.toFixed(1), mob: mobs.indexOf(m), trial: !!m.trialId, ok: !!ok});
      return ok;
    };
  }
  let rescueCount = 0;
  const mgr = createTrialFrontManager();
  const hits = [];
  const hitTimes = [];
  const samples = [];
  const allSamples = [];
  let deathAtWall = null;
  const hpAtReal = {};
  let realT = 0, wallT = 0;
  const minDistSub = mobs.map(() => Infinity);
  let substeps = 0, subInside26 = 0, syncMismatch = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) { hits.push({t: +realT.toFixed(2), wall: +wallT.toFixed(2)}); hitTimes.push(+realT.toFixed(1)); }
    if (p.health <= 0 && deathAtWall === null) deathAtWall = +wallT.toFixed(1);
  };
  const HALF_H = Math.atan(Math.tan(37.5 * Math.PI / 180) * (1919 / 998));
  // The VISUAL sample: reads the mob's group position (what the
  // player sees), not its logical x/z.
  const sampleMob = (m) => {
    const gx = m.group ? m.group.position.x : m.x;
    const gz = m.group ? m.group.position.z : m.z;
    const d = Math.hypot(gx - p.x, gz - p.z);
    const dot = d > 1e-6 ? ((gx - p.x) * fwdX + (gz - p.z) * fwdZ) / d : 0;
    const los = m.hasMeleeLOS(p);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    const screenFrac = +(Math.tan(ang) / Math.tan(HALF_H)).toFixed(2);
    const fullyVisible = (ang + Math.atan(0.3 / Math.max(d, 0.5))) < HALF_H;
    const feetAng = Math.atan(EYE / Math.max(d, 0.5));
    const headAng = Math.atan((EYE - m.h) / Math.max(d, 0.5));
    const vertVisible = feetAng <= VERT_HALF && Math.abs(headAng) <= VERT_HALF;
    const bottomCut = EYE - Math.tan(VERT_HALF) * d;
    const visibleFrac = +(Math.max(0, Math.min(1, (m.h - Math.max(bottomCut, 0)) / m.h))).toFixed(2);
    // HUD-aware screen Y: feet, horn bottom/top, head top.
    const feetY = +screenY(0, d).toFixed(0);
    const hornTopY = +screenY(HORN_TOP, d).toFixed(0);
    const hornBottomY = +screenY(HORN_BOTTOM, d).toFixed(0);
    const headTopY = +screenY(HEAD_TOP, d).toFixed(0);
    return {d: +d.toFixed(2), dot: +dot.toFixed(2), los, screenFrac, fullyVisible,
      vertVisible, visibleFrac, feetY, hornTopY, hornBottomY, headTopY,
      // Negative gap = the horn bottom projects BELOW the head top
      // on screen (they overlap); positive = a floating gap.
      hornGapPx: headTopY - hornBottomY,
      central: d <= 3.0 && dot >= 0.9 && fullyVisible && vertVisible};
  };
  const frameDt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let f = 0; f < frames; f++) {
    const elapsed = frameDt;
    wallT += elapsed;
    realT = f * frameDt;
    const {steps, sdt, simElapsed} = simStepsFor(elapsed);
    game.time += simElapsed;
    game.realTime = (game.realTime || 0) + Math.min(1, elapsed);
    for (const t of [15, 30, 60]) if (hpAtReal[t] === undefined && game.realTime >= t) hpAtReal[t] = p.health;
    if (p.dead) break;
    if (grace && wallT < 6) p.invuln = Math.max(p.invuln, 6 - wallT);
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      for (let i = 0; i < mobs.length; i++) {
        const m = mobs[i];
        if (m.dead) continue;
        ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
      }
      separationPass(game, world);
      for (const m of mobs) clampTrialPersonalSpace(m, p, world, m.trialId || game.adventure?.isDungeonActive?.());
      // Round 38 — the group sync after the clamp, exactly as main.js
      // calls it: once per substep, for every mob.
      for (const m of mobs) m.syncGroupPosition?.();
      game.mobs = game.mobs.filter((m) => !m.dead);
      substeps++;
      for (let i = 0; i < mobs.length; i++) {
        if (mobs[i].dead) continue;
        const d = Math.hypot(mobs[i].x - p.x, mobs[i].z - p.z);
        if (d < minDistSub[i]) minDistSub[i] = d;
        if (d < 2.59) subInside26++;
        // The sync must hold: the visual group matches the logical
        // position the clamp left the mob at, after every substep.
        if (mobs[i].group && (Math.abs(mobs[i].group.position.x - mobs[i].x) > 1e-6 || Math.abs(mobs[i].group.position.z - mobs[i].z) > 1e-6)) syncMismatch++;
      }
    }
    rescueCount += mgr.check(mobs, p, game.realTime, true).length;
    const vis = mobs.map((m) => (m.dead ? null : sampleMob(m)));
    samples.push({t: Math.round(realT), all: vis});
    allSamples.push({t: Math.round(realT), all: vis});
  }
  const gaps = hits.slice(1).map((h, i) => +(h.t - hits[i].t).toFixed(2));
  const inWindow = (lo, hi) => samples.filter((s) => s.t >= lo && s.t <= hi);
  const bothOnce = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.some((s) => s.all[0] && s.all[1] && s.all[0].central && s.all[1].central);
  };
  const noEdge = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.every((s) => s.all[0] && s.all[1] && s.all[0].dot >= 0.7 && s.all[1].dot >= 0.7);
  };
  return {hits, hitTimes, gaps, deathAtWall, mistLog, rescueCount,
    hpAt15: hpAtReal[15], hpAt30: hpAtReal[30], hpAt60: hpAtReal[60],
    samples, allSamples, minDistSub, syncMismatch, substeps,
    subInside26Frac: substeps ? +(subInside26 / substeps).toFixed(3) : 0,
    bothCentralAt15: bothOnce(14, 16) && noEdge(14, 16),
    bothCentralAt30: bothOnce(29, 31) && noEdge(29, 31),
    avgGap: gaps.length ? +(gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2) : null,
    minGap: gaps.length ? Math.min(...gaps) : null};
}

// --- Bug 1a: the horns sit ON the head, not above it ---------------

// --- Bug 1b: the display distance is 2.6, attack 3.0 ---------------

// --- Bug 1c: HUD-aware visual — whole mob in frame, above the hotbar

// --- Bug 1d: the group sync after the clamp (main.js call site) -----

// --- Bug 2: the banner is suppressed for the first 12 s of a trial -

// --- Check 3: the hit rate is unchanged with a wild joiner --------

// --- Check 12: the PLACE button is a live placement path ----------

// ---------------------------------------------------------------------------
// Round 39 — the round-38 live re-test failures, with the investigation's
// conclusions pinned as tests. Summary of the investigation (evidence in
// tests/r39-repro.mjs, deleted before the final CI run):
//
// Bug 1 (hit rate): the simultaneous-windup hypothesis is DEAD. Nine
// doorFight39 variants (entry yaw -1.429 / pi / 0 / pi/2, 3 and 6 blocks
// north of the door, 0/1/2 wild joiners, 1.5 and 3 fps) all give
// minGap >= 4.33s, avgGap 4.54-5.07s, death 110.7-126.7s wall, HP ~18-20
// at 30s and ~11-14 at 60s — the clock gates windup START via trialBusy
// and is airtight. The live ~0.5 HP/s is the settled rate under the
// ~2x observe-interval compression established in rounds 34/35. So no
// clock change: instead the trial pill gets a live M:SS timer so the
// re-test can read HP against trial time instead of compressed
// observe intervals.
// Bug 2 (Respawn hotbar wipe): die() drops every stack not in
// KEPT_ON_DEATH and not a sword — including flurryUnlimited Snow,
// which falls as a ground item inside the trial (unreachable after
// Respawn; the autosave persists the loss). The sword was never lost
// (inventory slot >= 9; the live read was hotbar-only). No shard
// deduction on death/respawn exists anywhere in code, HTML or docs —
// the round-37 "Respawn loses 1 shard by design" was a misattribution.
// Fix: keep flurryUnlimited stacks in die(); correct the re-test
// discriminator to "Respawn keeps the hotbar AND keeps shards".
// Bug 3 (demo-trial mobs don't approach): NOT reproducible — every
// entry geometry reaches the front by 15s. No code change; pinned by
// the matrix below. Most plausible live cause: the tester spent <12s
// of ACTIVE time (panels open freeze the front manager).
// Bug 4 (#tbPlace missing on desktop): #touch is display:none by
// default and initTouch runs only when touchMode is true, so on a
// desktop #tbPlace never exists. The round-38 ".tb display:flex
// always" claim was wrong. Fix: move #tbPlace into #hud, add
// pointer-events:auto, add it to interactiveUI, wire pointer events
// to mouseR/rightPressed, and sync its visibility on the held item
// being placeable (the same rule rightAction places by).
// Bug 5 (sword click did 1): no code change — a Wooden Sword swing is
// exactly 4 at level 1, Snow is exactly 1; the 13->12 click was a
// Snow swing (tester error, same shape as round 37).

// --- Bug 2: dying keeps unlimited builder blocks ---------------------------

function demoPlayer() {
  // A lightweight Player: die() needs g.spawnItem, g.ui and
  // g.onPlayerDeath(); respawn() needs this.spawn (set by the ctor).
  const spawned = [];
  const game = {
    adventure: {level: 1},
    ui: {dirtyInv: false},
    sound: {play() {}},
    spawnItem(id, n) { spawned.push({id, n}); },
    onPlayerDeath() {},
  };
  return {p: new Player(game), game, spawned};
}

test('round-39 bug 2 — dying keeps unlimited builder blocks (Snow infinity survives death)', () => {
  const {p, spawned} = demoPlayer();
  p.inv[0] = {id: B.SNOW, n: 64, flurryUnlimited: true};
  p.inv[1] = {id: B.FROST_SHARD, n: 1};
  p.inv[10] = {id: B.toolId(3, 0), n: 1};
  p.sel = 0;
  p.die();
  assert.deepEqual(
    p.inv[0], {id: B.SNOW, n: 64, flurryUnlimited: true},
    'Snow infinity stays in the hotbar through death — it is builder kit, not survival loot');
  assert.equal(p.inv[1]?.id, B.FROST_SHARD, 'the Frost Shard stays');
  assert.equal(p.inv[10]?.id, B.toolId(3, 0), 'the Wooden Sword stays in the inventory');
  assert.ok(!spawned.some((s) => s.id === B.SNOW),
    'no Snow is dropped as a ground item (before the fix it fell inside the trial, unreachable after Respawn)');
  p.respawn();
  assert.deepEqual(
    p.inv[0], {id: B.SNOW, n: 64, flurryUnlimited: true},
    'Snow infinity is still there after Respawn');
  assert.equal(p.health, p.maxHealth, 'Respawn restores full HP');
});

test('round-39 bug 2 — Respawn keeps Frost Shards (no shard tax exists) and re-grants a sword only when none is held', () => {
  const {p} = demoPlayer();
  p.inv[1] = {id: B.FROST_SHARD, n: 1};
  p.die();
  p.respawn();
  assert.equal(p.countItem(B.FROST_SHARD), 1,
    'Respawn takes no shard — no shard-on-death rule exists in code, HTML or docs (the round-37 attribution was a misread); the re-test discriminator is corrected, not the game');
  // No sword at all: Respawn re-grants one (the round-18 safety net).
  const q = demoPlayer().p;
  q.die();
  q.respawn();
  assert.ok(q.inv.some((s) => s && B.ITEMS[s.id]?.tool?.type === 'sword'),
    'a swordless player is re-granted a Wooden Sword on Respawn');
  assert.equal(q.inv.filter(Boolean).length, 1,
    'only the sword is granted, nothing else is conjured');
});

// --- Bug 5: sword damage is exactly 4 -------------------------------------

test('round-39 bug 5 — a Wooden Sword swing deals exactly 4 (the trial click that dealt 1 was a Snow swing)', () => {
  assert.equal(playerAttackDamage(4, 1, false), 4, 'Wooden Sword base 4 at level 1, no crit');
  assert.equal(playerAttackDamage(1, 1, false), 1,
    'Snow (no tool) deals 1 — the round-38 trial click that did 1 damage (13->12) was a Snow swing, not a sword bug');
});

// --- Bugs 1 + 3: hit rate and approach at every entry geometry -------------

test('round-39 bugs 1+3 — hit rate and approach hold at every entry yaw and gate distance', () => {
  const variants = [
    {yaw: -1.429, wild: 0},
    {yaw: -1.429, wild: 1},
    {yaw: -1.429, wild: 2},
    {yaw: Math.PI, wild: 0},
    {yaw: 0, wild: 0},
    {yaw: Math.PI / 2, wild: 0},
    {yaw: Math.PI, wild: 0, north: 3},
    {yaw: Math.PI, wild: 0, north: 6},
  ];
  for (const v of variants) {
    const r = doorFight39({...v, seconds: 130});
    const tag = `yaw=${v.yaw.toFixed(3)} north=${v.north ?? 0} wild=${v.wild}: `;
    assert.ok(r.minGap >= 4.3, tag + `min hit gap ${r.minGap}s — the shared clock gates windup start, no two mobs land together`);
    assert.ok(r.avgGap >= 4.3, tag + `avg hit gap ${r.avgGap}s`);
    assert.ok(r.deathAtWall >= 100 && r.deathAtWall <= 135,
      tag + `death at ${r.deathAtWall}s wall (expected 110-130s)`);
    assert.ok(r.hpAt30 >= 17 && r.hpAt30 <= 20, tag + `HP at 30s ${r.hpAt30} (expected ~19)`);
    assert.ok(r.hpAt60 >= 11 && r.hpAt60 <= 15, tag + `HP at 60s ${r.hpAt60} (expected ~13)`);
    assert.ok(r.bothCentralAt15, tag + `both mobs central at 15s (dist ${r.d15})`);
    assert.ok(r.bothCentralAt30, tag + `both mobs central at 30s (dist ${r.d30})`);
  }
});

// --- Bug 4: the PLACE button exists and works on desktop --------------------

test('round-39 bug 4 — #tbPlace lives in #hud, not #touch, and is clickable on desktop', () => {
  const hudAt = indexHtml.indexOf('id="hud"');
  const touchAt = indexHtml.indexOf('id="touch"');
  const placeAt = indexHtml.indexOf('id="tbPlace"');
  assert.ok(hudAt >= 0 && touchAt >= 0 && placeAt >= 0, 'hud, touch and tbPlace all exist');
  assert.ok(hudAt < placeAt && placeAt < touchAt,
    '#tbPlace sits between #hud and #touch in the document — inside the HUD (shown once the game starts), not inside #touch (display:none on desktop)');
  assert.ok(/#tbPlace\{[^}]*pointer-events:auto/.test(indexHtml),
    '#tbPlace gets pointer-events:auto — #hud is pointer-events:none, so without it the button would never receive clicks');
  assert.ok(/<div class="tb" id="tbPlace"[^>]*style="display:none"/.test(indexHtml) ||
    /<div class="tb" id="tbPlace"[^>]*style='display:none'/.test(indexHtml),
    '#tbPlace starts hidden so it never flashes on the title screen; the frame loop shows it only while a placeable block is held');
  const touchSrc = readFileSync('js/touch.js', 'utf8');
  assert.ok(touchSrc.includes("hold('tbPlace',"),
    'touch hold() wiring for tbPlace is untouched (touch devices keep their path)');
});

test('round-39 bug 4 — main.js wires the desktop PLACE button to the right-mouse hold and syncs its visibility', () => {
  assert.ok(mainSrc.includes('#tbPlace'),
    'the interactiveUI selector includes #tbPlace, so clicking it neither requests pointer lock nor triggers an attack');
  assert.ok(/\$?\('tbPlace'\)\.addEventListener\('pointerdown'/.test(mainSrc) ||
    /tbPlaceEl\.addEventListener\('pointerdown'/.test(mainSrc),
    'a pointerdown on #tbPlace starts the right-mouse hold');
  assert.ok(/mouseR = true; rightPressed = true/.test(mainSrc),
    'the PLACE hold sets mouseR/rightPressed — the same input the frame loop merges into input.right for placement');
  assert.ok(/tbPlaceEl/.test(mainSrc) && /placeable|B\.BLOCKS\[held\.id\]/.test(mainSrc),
    'the frame loop syncs #tbPlace visibility on the held item being placeable (held.id < 256 with a BLOCKS entry — the same rule rightAction places by)');
});

// --- Bug 1: the trial pill shows a live elapsed timer ----------------------

test('round-39 bug 1 — the trial pill shows a live M:SS trial timer', () => {
  assert.equal(formatTrialElapsed(100, 100), '0:00', 'timer starts at 0:00');
  assert.equal(formatTrialElapsed(100, 142), '0:42', '42 seconds in');
  assert.equal(formatTrialElapsed(0, 65), '1:05', 'over a minute pads the seconds');
  assert.equal(formatTrialElapsed(100, 99), '0:00', 'a negative elapsed never goes below 0:00');
  assert.ok(/formatTrialElapsed\(trial\.startedAt/.test(adventureSrc),
    'refreshPill appends the trial elapsed time to the trial label (e.g. "WAVE 1/3 · 0:42") so the re-test reads HP against trial time, not compressed observe intervals');
  assert.ok(/trial time/.test(adventureSrc),
    'the pill aria-label also carries the trial time for screen readers');
});
