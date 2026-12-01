// Round 33 — the round-32 live re-test (2026-12-01 10:10-10:44 WAT,
// ?v=32, 34 min) passed 9 of 11 and failed 2:
//
// Bug 1 — trial engagement, SURVIVAL not positioning. The round-32
// positioning fix WORKS live (runs 3/4/5: both Frostlings point-blank,
// central, side-by-side at 1 block ~10 s after entry). But the two
// clean stand-still runs died ~22-25 s (Run 1) and ~15-18 s (Run 2),
// before the 30 s checkpoint, with hits of -3..-6 HP per drop and a
// combined interval of ~3-5 s (Run 3: 24->21->16->11->6->0 in ~20 s).
// In earlier passing rounds the player survived 30 s+ standing still
// and died ~58-70 s, hits ~2-3 HP every ~5 s combined.
//
//   ROOT CAUSE (Node repro with the real modules at 1.5 fps, yaw
//   -1.429, LV1 24 HP, 2x LV2 trial Frostlings): the take-turns gate
//   WORKS for the trial mobs alone — 24 hits, death 116.7 s, strictly
//   alternating, ~4.96 s apart, 1 HP per hit (raw 1.32, Math.round),
//   HP 21 at 15 s, 18 at 30 s. But EVERY rule in the gate required
//   this.trialId, so a wild Frostling that wanders into an active
//   trial hit on its OWN ~2 s cycle, outside the gate entirely. Wild
//   Frostlings demonstrably loiter at the trial entrance (round 29
//   tracked one across runs 10-16, damaged 12->8): +1 wild cuts the
//   Node death to 51.3 s (avg gap 2.12 s), +2 wild to 42 s (avg gap
//   1.77 s). The live ~15-25 s deaths are that shape with several
//   wild mobs in reach now that the round-32 fix has both trial mobs
//   in reach too. The -3..-6 drops are 3-6 single 1-HP hits landing
//   between the tester's sparse reads, not bigger hits: no Node
//   variant produces a hit larger than 1 HP at LV1/Normal.
//
//   FIX (js/mobs.js): the shared hit clock is the TRIAL's clock, not
//   the trial mobs' clock. While a trial is active (this.trialId OR
//   adventure.isDungeonActive()), every mob that can reach the player
//   shares the one 4 s clock and any mob's landing sets it; the trial
//   mobs keep their turn-taking rules, a wild mob is spaced by the
//   clock alone. Outside a trial nothing changes: wild mobs keep
//   their own cycles. Post-fix Node: +1 wild 116.7 s (avg gap 4.96),
//   +2 wild 114-114.7 s (avg gap 4.87-4.9), baseline unchanged
//   116.7 s; the H/J anomaly (trial mobs going quiet while one wild
//   mob dominated 17-18/24 hits) is gone — per-mob counts are now
//   balanced (11/12/0/1, 11/11/0/2).
//
//   CORRECTED DISCRIMINATOR (honest, from the Node evidence): the old
//   "die by ~70 s" bar was calibrated when only one mob effectively
//   fought and is inconsistent with the design — 24 HP at 1 HP per
//   ~4.5 s hit is ~108 s minimum, ~115-120 s with windup/approach.
//   Stand-still: HP ~18 at 30 s, death ~110-130 s, both mobs central
//   at 15 s and 30 s. Fighting player (the real play): both mobs
//   dead in ~7 s (4 swings each), player takes ~2 HP and survives
//   with 22 HP; +1 wild cleaned up by ~23 s, player at 20 HP.
//
// Bug 2 — minimap vs nav pill distance at flips. Direction agreed in
// EVERY frame live; only distance disagreed by 1 block at boundary
// crossings within one view: entry — DOM pill "3 blocks · Behind" vs
// screenshot pill "2 blocks · Behind" and minimap "↓ 2b"; later —
// minimap "↑ 1b" vs DOM pill "2 blocks · Ahead" (both Ahead),
// resolving to 2b in the next view.
//
//   ROOT CAUSE: NOT two writers. The round-32 fix made
//   updateNavigation the sole writer of all four values from one
//   navDisplay in one call, and the distance is computed ONCE in
//   directionTo as Math.round(Math.hypot(dx,dz)) and passed through
//   navDisplayFromSnapshot unchanged — the pill text, pill aria,
//   minimap label and minimap aria are the SAME number from the SAME
//   bearing. Same-instant values CANNOT disagree. The live reports
//   are STAGGERED reads: the DOM snapshot and the screenshot are
//   captured seconds apart at ~1.5 fps, and the mob crosses the
//   Math.round boundary (1.5, 2.5 blocks) between captures — 2.4
//   blocks rounds to 2, 2.6 to 3. This file proves both halves: the
//   exact live boundary shapes agree at every instant, and staggered
//   reads reproduce the exact live pairs (2,3) and (2,1).
//
//   CORRECTED DISCRIMINATOR: direction must agree; distance must
//   agree within one block at a flip, exact otherwise.
//
// Secondary (from the round-32 live run): the no-save reload
// discriminator assumed a single kill (35/55, 2, 2) but the live run
// double-killed (54/55, 3, 3 preserved exactly). No test hard-coded
// the single-kill numbers as the expected outcome (verified: the
// round-27 discriminator asserts exact preservation of its own
// pre-reload state), and the round-30 sticky-bar test already
// asserts the observable (bar stays on the hit mob) rather than the
// exact click choreography — but the double-kill shape itself was
// unpinned, so this file pins it: a 54/55, 3, 3 save + receipt at
// the same generation restores exactly, and a stale gen-0 receipt
// (51/3/1) cannot resurrect over it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {createTrialFrontManager} from '../js/trial-front-manager.js';
import {trialLocation} from '../js/adventure-core.js';
import {directionTo, navDirection, chooseNavSnapshot, navDisplayFromSnapshot} from '../js/explorer-map-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initExplorerMap} from '../js/explorer-map.js';
import {initAdventure} from '../js/adventure.js';
import {writeProgressReceipt, readProgressReceipt, receiptAppliesToSave, writeLastPlayed, readLastPlayed, claimWorldOwner, claimActiveTab, isActiveTab, ownsWorld} from '../js/progress-receipt.js';
import {saveWorldSafely, loadWorldSafely} from '../js/world-save-guard.js';

const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const explorerMapSrc = readFileSync('js/explorer-map.js', 'utf8');
const explorerMapCoreSrc = readFileSync('js/explorer-map-core.js', 'utf8');

// --- Fake DOM (round-23 pattern) --------------------------------------
const ctxStub = () => ({
  fillStyle: '', fillRect() {}, clearRect() {},
  createImageData(w, h) { return {data: new Uint8ClampedArray(w * h * 4), width: w, height: h}; },
  putImageData() {}, getImageData() { return {data: []}; },
  drawImage() {}, save() {}, restore() {}, translate() {}, scale() {},
  beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {},
  setLineDash() {}, fillText() {}, closePath() {}, clip() {}, rotate() {},
});
function fakeElement(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(), children: [], style: {}, dataset: {},
    textContent: '', hidden: false, id: '', type: '', value: '', disabled: false,
    className: '', title: '', _attrs: new Map(), _listeners: new Map(),
    classList: {
      _cls: new Set(),
      add(...c) { for (const x of c) el._cls.add(x); },
      remove(...c) { for (const x of c) el._cls.delete(x); },
      toggle(c, f) { if (f === undefined) f = !el._cls.has(c); if (f) el._cls.add(c); else el._cls.delete(c); return f; },
      contains(c) { return el._cls.has(c); },
    },
    appendChild(child) { el.children.push(child); child.parentNode = el; return child; },
    addEventListener(type, fn) { if (!el._listeners.has(type)) el._listeners.set(type, []); el._listeners.get(type).push(fn); },
    setAttribute(k, v) { el._attrs.set(k, String(v)); },
    getAttribute(k) { return el._attrs.has(k) ? el._attrs.get(k) : null; },
    remove() {},
  };
  return el;
}
globalThis.document = {
  createElement: (tag) => tag === 'canvas'
    ? {width: 0, height: 0, getContext: () => ctxStub()}
    : fakeElement(tag),
  head: fakeElement('head'),
  body: fakeElement('body'),
  getElementById: () => null,
  querySelector: () => null,
  hidden: false,
};
globalThis.requestAnimationFrame = () => 0;

// --- Bug 1: door fight with the REAL trial front manager ---------------
// The round-32 doorFight, extended with per-hit attribution (which mob
// landed, raw damage), kills, the fighting-player drive
// (updateInteraction hold-to-swing), wild-mob variants, the no-trial
// control, and the stand-still central dots at 15 s / 30 s.
function doorFight33({seedStr = 'CLAY-LOFI-ADVENTURE', yaw = -1.429, seconds = 130, fps = 1.5,
  playerLevel = 1, mobLevel = 2, difficulty = 1, wild = false, wildDist = 3,
  startClose = false, fight = false, wildOnly = 0} = {}) {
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
  const game = {
    scene, world, difficulty, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: playerLevel, mobLevel: () => playerLevel, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}, isDungeonActive: () => !wildOnly},
    lightAt(x, y, z) {
      const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
    },
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: () => {}}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 0, realTime: 0, combatActive: true,
  };
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = yaw; p.pitch = 0; p.health = 24; p.healthCap = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const taken = [];
  const mobs = [];
  if (!wildOnly) {
    for (let index = 0; index < 2; index++) {
      const spot = chooseTrialSpawn(room, B, world, p, index, taken);
      taken.push(spot);
      mobs.push(new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: mobLevel, trialId: 4242}));
    }
  } else {
    // No-trial control: wild mobs only, isDungeonActive false.
    for (let i = 0; i < wildOnly; i++) {
      const off = (i - (wildOnly - 1) / 2) * 0.9;
      mobs.push(new Mob(game, 'frostling', p.x + fwdX * 2 - fwdZ * off, p.y, p.z + fwdZ * 2 + fwdX * off, {level: 1}));
    }
  }
  if (startClose) {
    // Live runs 3/4/5 shape: both trial mobs already at 1 block, central, at entry.
    mobs[0].x = p.x + fwdX * 1.0; mobs[0].z = p.z + fwdZ * 1.0;
    mobs[1].x = p.x + fwdX * 1.0 - fwdZ * 0.5; mobs[1].z = p.z + fwdZ * 1.0 + fwdX * 0.5;
  }
  if (wild) {
    // Wild LV1 frostlings behind the player (wildN of them, wildDist blocks out).
    const n = typeof wild === 'number' ? wild : 1;
    for (let i = 0; i < n; i++) {
      const d = wildDist || 3;
      const side = i % 2 === 0 ? 1 : -1;
      mobs.push(new Mob(game, 'frostling', p.x - fwdX * d + -fwdZ * side * 0.7, p.y, p.z - fwdZ * d + fwdX * side * 0.7, {level: 1}));
    }
  }
  game.mobs = mobs;
  const mgr = createTrialFrontManager();
  const hits = []; // {t, mob, dmg, hpAfter, raw}
  const kills = []; // {t, mob}
  const central = {}; // dot of each trial mob at 15 s / 30 s (stand-still shape)
  const dotTo = (m) => {
    const dx = m.x - p.x, dz = m.z - p.z, len = Math.hypot(dx, dz) || 1;
    return +((dx * -Math.sin(p.yaw) + dz * -Math.cos(p.yaw)) / len).toFixed(3);
  };
  const hitTimes = [];
  const samples = [];
  const rescues = [];
  let deathAt = null, hpAt15 = null, hpAt30 = null, hpAt60 = null, hpAt70 = null;
  let realT = 0;
  const origHurt = p.hurt.bind(p);
  const lastHitAtSeen = mobs.map(() => -1e9);
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) {
      let mob = -1;
      mobs.forEach((m, i) => { if ((m.lastHitAt ?? -1e9) !== lastHitAtSeen[i]) { mob = i; lastHitAtSeen[i] = m.lastHitAt; } });
      hits.push({t: +realT.toFixed(2), mob, dmg: +(before - p.health), hpAfter: p.health, raw: +dmg.toFixed(2)});
      hitTimes.push(+realT.toFixed(1));
    }
    if (p.health <= 0 && deathAt === null) deathAt = +realT.toFixed(1);
  };
  const HALF_H = Math.atan(Math.tan(37.5 * Math.PI / 180) * (1919 / 998));
  const frontAt = (m) => {
    const d = Math.hypot(m.x - p.x, m.z - p.z);
    const dot = d > 1e-6 ? ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / d : 0;
    const los = m.hasMeleeLOS(p);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    const screenFrac = +(Math.tan(ang) / Math.tan(HALF_H)).toFixed(2);
    const fullyVisible = (ang + Math.atan(0.3 / Math.max(d, 0.5))) < HALF_H;
    return {d: +d.toFixed(2), dot: +dot.toFixed(2), los, screenFrac, fullyVisible,
      loose: d < 2.5 && dot > 0.3 && los,
      central: d < 2.9 && dot >= 0.9 && fullyVisible};
  };
  const frameDt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let f = 0; f < frames; f++) {
    realT = f * frameDt;
    const {steps, sdt, simElapsed} = simStepsFor(frameDt);
    game.time += simElapsed;
    game.realTime = (game.realTime || 0) + frameDt;
    if (hpAt15 === null && realT >= 15) hpAt15 = p.health;
    if (hpAt30 === null && realT >= 30) hpAt30 = p.health;
    if (hpAt60 === null && realT >= 60) hpAt60 = p.health;
    if (hpAt70 === null && realT >= 70) hpAt70 = p.health;
    if (!wildOnly) {
      if (!(15 in central) && realT >= 15) central[15] = mobs.slice(0, 2).map(dotTo);
      if (!(30 in central) && realT >= 30) central[30] = mobs.slice(0, 2).map(dotTo);
    }
    if (p.dead) break;
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      if (fight) p.updateInteraction(sdt, {left: true});
      for (let i = 0; i < mobs.length; i++) {
        const m = mobs[i];
        if (m.dead) { if (!kills.some((k) => k.mob === i)) kills.push({t: +realT.toFixed(1), mob: i}); continue; }
        ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
        if (m.dead && !kills.some((k) => k.mob === i)) kills.push({t: +realT.toFixed(1), mob: i});
      }
    }
    const rescued = mgr.check(mobs, p, game.realTime, true);
    for (const m of rescued) rescues.push({t: +realT.toFixed(1), mob: mobs.indexOf(m)});
    if (f % Math.round(fps) === 0 && !wildOnly) {
      samples.push({t: Math.round(realT), m0: frontAt(mobs[0]), m1: frontAt(mobs[1])});
    }
  }
  const gaps = hits.slice(1).map((h, i) => +(h.t - hits[i].t).toFixed(2));
  const perMob = mobs.map((_, i) => hits.filter((h) => h.mob === i).map((h) => h.t));
  const inWindow = (lo, hi) => samples.filter((s) => s.t >= lo && s.t <= hi);
  const bothOnce = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.some((s) => s.m0.central && s.m1.central);
  };
  const noEdge = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.every((s) => s.m0.dot >= 0.7 && s.m1.dot >= 0.7);
  };
  const later = samples.filter((s) => s.t >= 10);
  const bothCentralMostly = later.length > 0
    && later.filter((s) => s.m0.central && s.m1.central).length / later.length > 0.5;
  return {hits, hitTimes, gaps, perMob, deathAt, hp: p.health, hpAt15, hpAt30, hpAt60, hpAt70,
    samples, rescues, kills, central, hitCount: hits.length,
    bothCentralAt15: bothOnce(14, 16) && noEdge(14, 16),
    bothCentralAt30: bothOnce(29, 31) && noEdge(29, 31),
    bothCentralMostly,
    avgGap: gaps.length ? +(gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2) : null,
    minGap: gaps.length ? Math.min(...gaps) : null,
    maxGap: gaps.length ? Math.max(...gaps) : null};
}

// --- Bug 1: the shared hit clock is the trial's clock ------------------
// Round 36: checkpoint HP is asserted +/-1, not exact. The hit
// clock is unchanged (gaps >= 4 s, death in the 100-130 s window),
// but the 2.2 display distance moved the first hit by a couple of
// seconds, so a checkpoint snapshot catches one hit more or fewer
// than the round-33/34/35 measurement. The settled live range
// (HP ~19 at 30 s, ~13 at 60 s) is what the +/-1 band pins.
test('round-33 bug 1 — +1 wild Frostling during a trial shares the clock: death ~117 s, not ~51 s', () => {
  const r = doorFight33({wild: 1});
  assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 130,
    'death at ~117 s with 1 wild mob in the trial (got ' + r.deathAt + ' s; pre-fix Node death was 51.3 s)');
  assert.ok(r.avgGap >= 4.5, 'combined hit gap ~5 s (got avg ' + r.avgGap + ', min ' + r.minGap + ')');
  assert.ok(r.minGap >= 4.0, 'no two hits closer than 4 s (got min gap ' + r.minGap + ')');
  assert.ok(r.perMob[2].length <= 3, 'the wild mob lands at most a few of the hits (got ' + r.perMob[2].length + ' of ' + r.hitCount + ')');
  assert.deepEqual([...new Set(r.hits.map((h) => h.dmg))], [1],
    'every hit is 1 HP — the live -3..-6 drops are several 1-HP hits between reads, not bigger hits');
  assert.ok(r.hpAt15 >= 20 && r.hpAt15 <= 22, 'HP 21 at 15 s (round 36: +/-1 — got ' + r.hpAt15 + ')');
  assert.ok(r.hpAt30 >= 17 && r.hpAt30 <= 19, 'HP 18 at 30 s — the player survives the checkpoint (round 36: +/-1 — got ' + r.hpAt30 + ')');
});

test('round-33 bug 1 — +2 wild Frostlings at the door (6 blocks) share the clock: death ~115 s, not ~44 s', () => {
  const r = doorFight33({wild: 2, wildDist: 6});
  assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 130,
    'death at ~115 s with 2 wild mobs at the door (got ' + r.deathAt + ' s; pre-fix Node death was 44 s)');
  assert.ok(r.avgGap >= 4.5, 'combined hit gap ~5 s (got avg ' + r.avgGap + ', min ' + r.minGap + ')');
  assert.ok(r.minGap >= 4.0, 'no two hits closer than 4 s (got min gap ' + r.minGap + ')');
});

test('round-33 bug 1 — baseline unchanged: 2 trial mobs alone, death ~117 s, strictly alternating, ~5 s gaps', () => {
  const r = doorFight33({});
  assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 130,
    'baseline death ~117 s (got ' + r.deathAt + ')');
  assert.ok(r.avgGap >= 4.5, 'combined gap ~5 s (got avg ' + r.avgGap + ')');
  assert.ok(r.minGap >= 4.0, 'no two hits closer than 4 s (got min gap ' + r.minGap + ')');
  assert.ok(r.perMob[0].length >= 8 && r.perMob[1].length >= 8,
    'both trial mobs share the fight (got ' + r.perMob[0].length + ' / ' + r.perMob[1].length + ' hits)');
  assert.ok(r.hpAt15 >= 20 && r.hpAt15 <= 22, 'HP 21 at 15 s (round 36: +/-1 — got ' + r.hpAt15 + ')');
  assert.ok(r.hpAt30 >= 17 && r.hpAt30 <= 19, 'HP 18 at 30 s (round 36: +/-1 — got ' + r.hpAt30 + ')');
  assert.ok(r.hpAt60 >= 12 && r.hpAt60 <= 14, 'HP 13 at 60 s (round 36: +/-1 — got ' + r.hpAt60 + ')');
});

test('round-33 bug 1 — stand-still shape: both trial mobs CENTRAL (dot >= 0.9) at 15 s and 30 s', () => {
  const r = doorFight33({});
  assert.ok(r.central[15] && r.central[15].every((d) => d >= 0.9),
    'both mobs central at 15 s in the stand-still run (dots ' + JSON.stringify(r.central[15]) + ')');
  assert.ok(r.central[30] && r.central[30].every((d) => d >= 0.9),
    'both mobs central at 30 s in the stand-still run (dots ' + JSON.stringify(r.central[30]) + ')');
  assert.ok(r.bothCentralAt15, 'window rule: both central at 15 s');
  assert.ok(r.bothCentralAt30, 'window rule: both central at 30 s');
  assert.ok(r.bothCentralMostly, 'both central in over half the samples from 10 s on');
});

test('round-33 bug 1 — fighting player: both trial mobs dead in ~7 s, player takes ~2 HP and survives', () => {
  const r = doorFight33({startClose: true, fight: true, seconds: 90});
  assert.equal(r.kills.length, 2, 'both trial mobs die (kills ' + JSON.stringify(r.kills) + ')');
  assert.ok(r.kills.every((k) => k.t <= 15), 'both dead within 15 s of entry (kills ' + JSON.stringify(r.kills) + ')');
  assert.ok(r.hp >= 18, 'the fighting player survives with HP >= 18 (got ' + r.hp + ')');
  assert.ok(r.hitCount <= 4, 'the player takes at most 4 hits before both mobs die (got ' + r.hitCount + ')');
  assert.equal(r.deathAt, null, 'the fighting player does not die');
});

test('round-33 bug 1 — fighting player + 1 wild at 3 blocks: trial mobs die fast, the wild one is cleaned up, player survives', () => {
  const r = doorFight33({startClose: true, fight: true, wild: 1, seconds: 90});
  assert.equal(r.kills.length, 3, 'all three mobs die (kills ' + JSON.stringify(r.kills) + ')');
  assert.ok(r.kills.filter((k) => k.mob < 2).every((k) => k.t <= 15),
    'both trial mobs dead within 15 s (kills ' + JSON.stringify(r.kills) + ')');
  assert.ok(r.hp >= 18, 'the fighting player survives with HP >= 18 (got ' + r.hp + ')');
  assert.equal(r.deathAt, null, 'the fighting player does not die');
});

test('round-33 bug 1 — CONTROL: with NO trial the shared clock does NOT gate wild mobs (own ~2 s cycles)', () => {
  const r = doorFight33({wildOnly: 2, seconds: 90});
  assert.ok(r.avgGap !== null && r.avgGap < 3,
    'outside a trial two wild mobs hit at ~2 s combined (got avg gap ' + r.avgGap + ')');
  assert.ok(r.minGap !== null && r.minGap < 3,
    'outside a trial hits land closer than 4 s (got min gap ' + r.minGap + ')');
  assert.ok(r.hitCount >= 6, 'wild mobs still fight outside a trial (got ' + r.hitCount + ' hits)');
});

test('round-33 bug 1 — source: the shared clock and the landing both key on inTrialFight (trialId OR an active trial), not on trialId alone', () => {
  assert.ok(mobsSrc.includes('const inTrialFight = this.trialId || g.adventure?.isDungeonActive?.();'),
    'inTrialFight is trialId OR an active trial');
  assert.ok(mobsSrc.includes('const sharedHitHot = inTrialFight && (trialNow - (g.lastTrialHitAt ?? -1e9)) < 4;'),
    'the shared clock is hot while a trial is active, for any mob');
  assert.ok(mobsSrc.includes('const busyShared = inTrialFight && sharedHitHot;'),
    'busyShared gates any mob in a trial fight');
  assert.ok(mobsSrc.includes('if (inTrialFight) g.lastTrialHitAt = trialNow;'),
    'any mob landing a hit during a trial sets the shared clock');
  assert.ok(!mobsSrc.includes('const sharedHitHot = this.trialId && (trialNow'),
    'the old trialId-only shared clock is gone');
  assert.ok(!mobsSrc.includes('if (this.trialId) g.lastTrialHitAt = trialNow;'),
    'the old trialId-only landing is gone');
  assert.ok(!mobsSrc.includes('const busyShared = this.trialId && sharedHitHot;'),
    'the old trialId-only busyShared is gone');
});

// --- Bug 2: minimap vs nav pill at the rounding boundary -------------
// Fake DOM for initExplorerMap (round-29 El pattern). A FRESH document
// per harness: initExplorerMap appends the nav beacon and minimap
// button to document.body, so sharing one body across harnesses makes
// findById return the FIRST harness's (stale) elements.
class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.textContent = '';
    this.className = ''; this.style = {}; this.listeners = {}; this.disabled = false;
    this.attributes = {}; this.dataset = {}; this.hidden = false; this.id = '';
    this.parentNode = null;
    this.classList = {toggle() {}, add() {}, remove() {}, contains() { return false; }};
    this.isConnected = true;
  }
  appendChild(e) { this.children.push(e); e.parentNode = this; return e; }
  removeChild(e) { const i = this.children.indexOf(e); if (i >= 0) this.children.splice(i, 1); return e; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  getContext() { if (!this._ctx) this._ctx = ctxStub(); return this._ctx; }
  toDataURL() { return 'data:image/png;base64,x'; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  findById(id) { if (this.id === id) return this; for (const child of this.children) { const f = child.findById(id); if (f) return f; } return null; }
  get renderedText() { return this.textContent + ' ' + this.children.map((x) => x.renderedText).join(' '); }
}
function createMapHarness() {
  const priorDoc = globalThis.document;
  const document = {head: new El('head'), body: new El('body'),
    createElement: (tag) => new El(tag)};
  document.getElementById = (id) => document.body.findById(id);
  globalThis.document = document;
  const game = {
    state: 'play', paused: false, worldId: 'r33-nav',
    world: {seed: 7, gen: {column(x, z) { return {h: 42, biome: 3}; }}},
    player: {x: 0, y: 43, z: 0, yaw: 0, dead: false},
    mobs: [
      {kind: 'frostling', x: 2.4, z: 0, trialId: 4242, dead: false, deadT: 0, sp: {passive: false}},
      {kind: 'frostling', x: 20, z: 0, trialId: 4242, dead: false, deadT: 0, sp: {passive: false}},
    ],
    adventure: {isDungeonActive: () => true, serialize: () => ({})},
    ui: {isOpen: false}, sound: {play() {}},
  };
  const panel = new El('section');
  const explorer = initExplorerMap({game, panel,
    openDialog: () => {}, closeDialog: () => {},
    notify: () => {}, dialogOpen: () => false, isBlocked: () => false});
  const nav = document.body.findById('fcNavBeacon');
  const mini = document.body.findById('fcMiniMap');
  const miniLabel = mini.children.find((c) => c.className === 'fc-mini-label');
  return {game, explorer, nav, mini, miniLabel,
    restore: () => { globalThis.document = priorDoc; }};
}
const parsePill = (t) => { const m = String(t).match(/(\d+) blocks · (\w+)/); return m ? {d: +m[1], turn: m[2]} : null; };
const parseAria = (a) => { const m = String(a || '').match(/(\d+) blocks?(?: away)?, (\w+)/); return m ? {d: +m[1], turn: m[2]} : null; };
const parseMini = (t) => { const m = String(t).match(/· ([←→↑↓]) (\d+)b/); return m ? {d: +m[2], arrow: m[1]} : null; };
const read4 = (h) => ({
  pill: parsePill(h.nav.renderedText),
  pillAria: parseAria(h.nav.getAttribute('aria-label')),
  miniAria: parseAria(h.mini.getAttribute('aria-label')),
  mini: parseMini(h.miniLabel.textContent),
});
const turnOf = (arrow) => arrow === '→' ? 'Right' : arrow === '←' ? 'Left' : arrow === '↓' ? 'Behind' : 'Ahead';
const agree4 = (r) => r.pill && r.pillAria && r.miniAria && r.mini
  && r.pill.d === r.pillAria.d && r.pill.turn === r.pillAria.turn
  && r.pill.d === r.miniAria.d && r.pill.turn === r.miniAria.turn
  && r.pill.d === r.mini.d && r.pill.turn === turnOf(r.mini.arrow);

test('round-33 bug 2 — same-instant agreement across the 2.5-block boundary BEHIND (the live entry shape: pill 3 vs 2, minimap ↓ 2b)', () => {
  const h = createMapHarness();
  try {
    const mob = h.game.mobs[0];
    // Behind the player (yaw 0 faces -Z): +Z is behind.
    let checked = 0;
    for (let d = 2.4; d <= 2.6; d += 0.05) {
      mob.x = 0; mob.z = d;
      h.explorer.update(0.05);
      const r = read4(h);
      assert.ok(agree4(r), 'at ' + d.toFixed(2) + ' blocks Behind all four agree — got ' + JSON.stringify(r));
      checked++;
    }
    assert.ok(checked >= 4, 'crossed the 2.5 boundary (' + checked + ' steps)');
    // The endpoints: 2.4 rounds to 2, 2.6 rounds to 3.
    mob.x = 0; mob.z = 2.4; h.explorer.update(0.05);
    assert.deepEqual(read4(h).pill, {d: 2, turn: 'Behind'}, 'pill at 2.4 blocks reads 2 Behind');
    assert.deepEqual(read4(h).mini, {d: 2, arrow: '↓'}, 'minimap at 2.4 blocks reads ↓ 2b');
    mob.x = 0; mob.z = 2.6; h.explorer.update(0.05);
    assert.deepEqual(read4(h).pill, {d: 3, turn: 'Behind'}, 'pill at 2.6 blocks reads 3 Behind');
    assert.deepEqual(read4(h).mini, {d: 3, arrow: '↓'}, 'minimap at 2.6 blocks reads ↓ 3b');
  } finally { h.restore(); }
});

test('round-33 bug 2 — same-instant agreement across the 1.5-block boundary AHEAD (the live later shape: minimap ↑ 1b vs pill 2)', () => {
  const h = createMapHarness();
  try {
    const mob = h.game.mobs[0];
    // Ahead of the player: -Z.
    let checked = 0;
    for (let d = 1.6; d >= 1.4; d -= 0.05) {
      mob.x = 0; mob.z = -d;
      h.explorer.update(0.05);
      const r = read4(h);
      assert.ok(agree4(r), 'at ' + d.toFixed(2) + ' blocks Ahead all four agree — got ' + JSON.stringify(r));
      checked++;
    }
    assert.ok(checked >= 4, 'crossed the 1.5 boundary (' + checked + ' steps)');
    mob.x = 0; mob.z = -1.6; h.explorer.update(0.05);
    assert.deepEqual(read4(h).pill, {d: 2, turn: 'Ahead'}, 'pill at 1.6 blocks reads 2 Ahead');
    assert.deepEqual(read4(h).mini, {d: 2, arrow: '↑'}, 'minimap at 1.6 blocks reads ↑ 2b');
    mob.x = 0; mob.z = -1.4; h.explorer.update(0.05);
    assert.deepEqual(read4(h).pill, {d: 1, turn: 'Ahead'}, 'pill at 1.4 blocks reads 1 Ahead');
    assert.deepEqual(read4(h).mini, {d: 1, arrow: '↑'}, 'minimap at 1.4 blocks reads ↑ 1b');
  } finally { h.restore(); }
});

test('round-33 bug 2 — STAGGERED reads reproduce the live reports exactly: the values agree in one frame and disagree one frame apart', () => {
  const h = createMapHarness();
  try {
    const mob = h.game.mobs[0];
    // Live entry: DOM pill "3 blocks · Behind" vs screenshot pill
    // "2 blocks · Behind" and minimap "↓ 2b". The screenshot caught
    // the mob at 2.4 blocks (rounds to 2); the DOM snapshot, seconds
    // later at ~1.5 fps, caught it at 2.6 (rounds to 3).
    mob.x = 0; mob.z = 2.4; h.explorer.update(0.05);
    const shot = read4(h);
    assert.deepEqual(shot.pill, {d: 2, turn: 'Behind'}, 'screenshot at 2.4 blocks reads 2 Behind');
    assert.deepEqual(shot.mini, {d: 2, arrow: '↓'}, 'screenshot minimap reads ↓ 2b');
    assert.ok(agree4(shot), 'at 2.4 blocks all four agree in the same instant');
    mob.x = 0; mob.z = 2.6; h.explorer.update(0.05);
    const dom = read4(h);
    assert.deepEqual(dom.pill, {d: 3, turn: 'Behind'}, 'DOM snapshot one frame later reads 3 Behind');
    assert.ok(agree4(dom), 'at 2.6 blocks all four agree in the same instant');
    assert.notEqual(shot.pill.d, dom.pill.d, 'one frame apart the two reads disagree on distance — the live entry report, reproduced');
    // Live later: minimap "↑ 1b" vs DOM pill "2 blocks · Ahead".
    // The screenshot caught the closing mob at 1.4 blocks (rounds
    // to 1); the DOM snapshot caught it at 1.6 (rounds to 2).
    mob.x = 0; mob.z = -1.4; h.explorer.update(0.05);
    const shot2 = read4(h);
    assert.deepEqual(shot2.mini, {d: 1, arrow: '↑'}, 'screenshot minimap at 1.4 blocks reads ↑ 1b');
    assert.ok(agree4(shot2), 'at 1.4 blocks all four agree in the same instant');
    mob.x = 0; mob.z = -1.6; h.explorer.update(0.05);
    const dom2 = read4(h);
    assert.deepEqual(dom2.pill, {d: 2, turn: 'Ahead'}, 'DOM snapshot one frame later reads 2 Ahead');
    assert.ok(agree4(dom2), 'at 1.6 blocks all four agree in the same instant');
    assert.notEqual(shot2.mini.d, dom2.pill.d, 'one frame apart the two reads disagree on distance — the live later report, reproduced');
  } finally { h.restore(); }
});

test('round-33 bug 2 — rounding: ONE Math.round, passed through unchanged — navDisplay.distance IS bearing.distance', () => {
  // directionTo computes Math.round(Math.hypot(dx,dz)) once;
  // navDisplayFromSnapshot passes that number through without
  // recomputing it, so no path can round up while another rounds
  // down at the boundary.
  for (const [d, expected] of [[1.49, 1], [1.51, 2], [2.49, 2], [2.51, 3], [0.4, 0], [3.5, 4]]) {
    const bearing = directionTo(0, 0, 0, -d, 0);
    assert.equal(bearing.distance, expected, 'directionTo at ' + d + ' blocks rounds to ' + expected);
    const display = navDisplayFromSnapshot({target: {name: 'Frostling'}, bearing});
    assert.equal(display.distance, bearing.distance,
      'navDisplay.distance === bearing.distance at ' + d + ' blocks (no second rounding)');
    assert.equal(display.dir.turn, 'Ahead', 'a mob at -Z is Ahead');
  }
  // The same bearing object feeds the pill, its aria-label, the
  // minimap label and its aria-label — explorer-map.js renders all
  // four from the one navDisplay in one updateNavigation call.
  assert.ok(explorerMapSrc.includes('navDisplay=navDisplayFromSnapshot({target,bearing});'),
    'updateNavigation builds one navDisplay per frame');
  assert.ok(explorerMapSrc.includes("navDistance.textContent=navDisplay.distance+' blocks · '+dir.turn;"),
    'the pill renders navDisplay.distance');
  assert.ok(explorerMapSrc.includes("const miniText=(target.name||active?.name||'')+' · '+dir.arrow+' '+navDisplay.distance+'b';"),
    'the minimap label renders the same navDisplay.distance');
  assert.ok(!explorerMapSrc.includes('miniLabel.textContent=miniText') || explorerMapSrc.includes("if(miniLabel.textContent!==miniText)miniLabel.textContent=miniText;"),
    'the minimap label is written only from the shared display');
  assert.ok(!/miniLabel\.textContent\s*=\s*[^;]*navDisplayFromSnapshot/.test(explorerMapSrc),
    'drawMini never writes the minimap label from its own snapshot');
});

// --- Secondary: the live double-kill shape (54/55, 3, 3) -------------
// Minimal copy of the round-27 reload glue (fake storage, demo world,
// game stub, adventure, load path). The round-27 discriminator already
// proves exact preservation of ITS pre-reload state (32/2/2); this
// pins the round-32 live shape itself: demo kill (16 XP) + two trial
// kills (19 XP each) = 54/55, 3 kills, 3 shards.
function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
const IDX_KEY = 'vc_index_v1';
function loadIndex(storage) {
  let a = []; try { a = JSON.parse(storage.getItem(IDX_KEY) || '[]'); } catch {}
  return a.filter((w) => storage.getItem('vc_world_' + w.id));
}
function saveIndex(storage, a) { storage.setItem(IDX_KEY, JSON.stringify(a)); }
function buildDemoWorld() {
  const seedStr = 'CLAY-LOFI-ADVENTURE';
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
  return {world, seed, spawn: {x: sp0.x, y: sp0.y + 1, z: sp0.z}, ensureChunks};
}
function makeGameStub(world, player) {
  const toasts = [];
  const game = {
    scene: new THREE.Scene(), world, difficulty: 1, env: {day: 1, dayLight: 1, tod: 0.25},
    player, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    lightAt(x, y, z) {
      const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
    },
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, isOpen: false, toast: (m) => toasts.push(m), serialize: () => ({}), restore() {}},
    spawnItem() {}, onPlayerDeath() {}, onGet() {}, achieve() {},
    state: 'play', paused: false, tourActive: false, combatActive: true, time: 0, realTime: 0,
    tp(x, y, z) { player.x = x; player.y = y; player.z = z; },
    clearTrialRestartKey() {},
    persistProgressReceipt: null, saveGame: null,
    flurry: null, rewards: null, adv: new Set(),
    worldId: null, worldName: null,
    saveGen: 0, demoFrostlingDead: false,
  };
  return {game, toasts};
}
function makeAdventure(game) {
  const panel = fakeElement('div');
  const adv = initAdventure({game, B, openDialog: () => {}, closeDialog: () => {}, panel,
    notify: (g, m) => {}, explorer: {guideTo() {}}, isInterfaceBusy: () => false});
  game.adventure = adv;
  return adv;
}
function makePlayer(game, spawn) {
  const p = new Player(game);
  p.x = spawn.x; p.y = spawn.y; p.z = spawn.z;
  p.spawn = {...spawn};
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.health = 24;
  game.player = p;
  return p;
}
function progressOf(adv, player) {
  const s = adv.serialize();
  return {level: s.level, xp: s.xp, kills: s.kills, shards: Number(player.countItem?.(B.FROST_SHARD) || 0)};
}
// main.js startGame load (round 27): claim ownership + active tab,
// marker at load (visible tabs only), generation-scoped receipt merge,
// demo-dead + saveGen restore, post-merge receipt rewrite.
function glueLoadWorld33(storage, worldId, tabToken) {
  claimWorldOwner(storage, worldId, tabToken);
  claimActiveTab(storage, tabToken);
  if (!globalThis.document.hidden) writeLastPlayed(storage, worldId);
  const {world: save} = loadWorldSafely(storage, worldId);
  if (!save) return null;
  let receipt = readProgressReceipt(storage, worldId);
  if (receipt && !receiptAppliesToSave(receipt, save.gen)) receipt = null;
  const {world} = buildDemoWorld();
  const {game, toasts} = makeGameStub(world, null);
  game.worldId = worldId;
  game.worldName = 'Guided Adventure';
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  if (save?.player?.inv) { player.inv = save.player.inv; if (Number.isFinite(save.player.sel)) player.sel = save.player.sel; }
  const adv = makeAdventure(game);
  adv.load(save?.adventure, receipt);
  game.demoFrostlingDead = save ? (save.demoFrostlingDead === true || receipt?.demoDead === true) : false;
  game.saveGen = save ? (Number.isFinite(save.gen) ? save.gen : 0) : 0;
  if (!globalThis.document.hidden && isActiveTab(storage, tabToken)) {
    try {
      const a = adv.serialize?.() || {};
      writeProgressReceipt(storage, worldId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: save.gen || 0});
    } catch {}
  }
  return {world, game, player, adv, toasts};
}
// Seed the round-32 live double-kill state: a gen-2 save at 54/55,
// 3 kills, 3 shards (demo kill 16 XP + two trial kills 19 XP each),
// plus a receipt — the caller chooses which receipt the load sees.
function seedDoubleKill(storage, id, receipt) {
  const inv = new Array(36).fill(null);
  inv[0] = {id: B.toolId(3, 0), n: 1};
  inv[1] = {id: B.FROST_SHARD, n: 3};
  const save = {
    seed: 7, mode: 's', diff: 1, tod: 0.25, edits: {}, containers: {},
    player: {x: 0, y: 60, z: 0, yaw: 0, pitch: 0, health: 24, healthCap: 24, hunger: 20, sat: 20,
      inv, sel: 0, spawn: {x: 0, y: 60, z: 0}, flying: false, armor: {}},
    adv: [], adventure: {level: 1, xp: 54, kills: 3, shards: 3}, rewards: null, trial: null, tour: null, journal: null,
    winterLandmarks: null, exploration: null, played: 0, gen: 2, demoFrostlingDead: true,
  };
  saveWorldSafely(storage, id, save);
  if (receipt) writeProgressReceipt(storage, id, receipt);
  const idx = loadIndex(storage).filter((w) => w.id !== id);
  idx.push({id, name: 'Guided Adventure', date: 1000, mode: 's', played: 0, demo: true});
  saveIndex(storage, idx);
  writeLastPlayed(storage, id);
}

test('round-33 secondary — the live double-kill shape (54/55, 3, 3) survives a reload exactly, with no manual save', () => {
  const storage = fakeStorage();
  // The live round-32 run: demo kill + two trial kills, no manual
  // save after them — the receipt (same generation as the save)
  // carries the state, exactly as the round-27 mechanism intends.
  seedDoubleKill(storage, 'wDOUBLE', {level: 1, xp: 54, kills: 3, shards: 3, gen: 2});
  const ctx = glueLoadWorld33(storage, 'wDOUBLE', 'tabB');
  assert.ok(ctx, 'the world loads');
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 54, kills: 3, shards: 3},
    'the double kill survives the reload exactly — not 35/55, 2, 2 (single kill) and not 16/55, 1, 1');
  assert.equal(ctx.game.demoFrostlingDead, true, 'the demo kill stays dead');
  assert.equal(ctx.game.saveGen, 2, 'the save generation is restored');
});

test('round-33 secondary — a stale gen-0 receipt (51/3/1) cannot resurrect over the double-kill save', () => {
  const storage = fakeStorage();
  seedDoubleKill(storage, 'wDOUBLE', null);
  // An earlier session's receipt, still in storage for this id.
  storage.setItem('vc_receipt_wDOUBLE',
    JSON.stringify({level: 1, xp: 51, kills: 3, shards: 1, gen: 0, date: 1000}));
  const ctx = glueLoadWorld33(storage, 'wDOUBLE', 'tabB');
  assert.ok(ctx, 'the world loads');
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 54, kills: 3, shards: 3},
    'the stale gen-0 receipt is ignored; the gen-2 save carries 54/3/3');
});
