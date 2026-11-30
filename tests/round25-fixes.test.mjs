// Round 25 — live judge blockers from the round-24 re-test (?v=24, 2026-11-30).
//
// Bug 3 (trial engagement regressed): standing still at the trial
// spawn, mob #1 came 1 block Ahead but mob #2 stayed at Right (1-3
// blocks) the whole run and never came in front; hits landed ~10-15 s
// apart (not ~4.5 s), damage 2-4; death took ~150-180 real seconds
// (not ~70 s). Root cause: the live cloud browser runs ~1.5 fps in
// the trial, not 5-10 fps, and the round-21 fixed-timestep cap
// (0.25 s of game time per frame) ran the fight at 0.38x real time.
// Reproduced in Node (scratch trace): a 1.5 fps door fight lands
// hits 12.0 real seconds apart, game.time 33.8 s after 89.3 real s;
// at 2 fps the gaps are 9.0 s; at 5 fps 4.4 s. The trial front
// manager's 12 s window and the take-turns 4 s gate are both measured
// in game.time, so they stretched by the same factor — the manager's
// first rescue fired at ~32 real seconds, outside the 30 s
// discriminator. The round-23 pass was fps variance (that session's
// browser ran fast enough that the cap did not bind); the manager
// wiring itself is intact (adventure.js:1631, verified).
// Fix: (a) the substep cap is raised to 0.5 s/frame (10 substeps) —
// full speed down to 2 fps; (b) the combat clocks run on REAL time —
// game.realTime, advanced by the frame's real elapsed time in
// main.js — so the take-turns 4 s gate (mobs.js) and the front
// manager's 12 s window / 10 s cooldown (adventure.js) are real
// seconds however slow the simulation runs. The windup itself still
// accumulates in sim dt (~1 real second for a 0.5 s windup at 0.5x),
// inside the 4 s spacing, so the cadence stays ~4.5 real seconds.
// Frostling HP 12 / sword damage 4 unchanged. No Sui/Walrus code.
//
// Bugs 1 + 5 (phantom resume / reload without a manual save): the
// round-24 live re-test reloaded to an older, richer world's 51/3/1
// instead of the fresh world's 16/1/1 (bug 1), and lost a kill made
// with no manual save (bug 5). The exact tester sequences were
// reproduced in Node with the REAL modules and the REAL main.js glue
// (saveGame / startGame-load / Continue) — and they are EXACT in the
// round-24 code: the marker, receipt, world save and index all agree
// on the fresh world, and the kill-only receipt merge holds. The live
// trigger could not be reproduced in Node (the live browser's
// storage state — ~19 worlds — and the re-test tab are outside the
// model). The regression tests below lock in the correct behaviour,
// and the resume path gains a principled hardening: the receipt is
// written on every kill AND every save, so the newest receipt across
// worlds is the most recently played world — a second, independent
// "last played" signal. If the marker ever goes stale, Continue now
// prefers the newer-receipt world (js/resume-world.js cross-check);
// when the marker and the newest receipt agree — the normal case —
// this changes nothing.
// ROUND 26 UPDATE: that cross-check was itself a phantom vector and
// was REMOVED — see tests/round26-fixes.test.mjs. A missing marked
// receipt counted as infinitely old, so a fresh world whose receipt
// write failed lost to EVERY older world, and a background tab's
// autosave stamps a FRESH receipt on an older world. The marker
// decides whenever it resolves; the newest receipt is used ONLY when
// there is no marker at all. The first cross-check test below was
// rewritten to lock in the new rule; the other two are unchanged
// (marker-agrees and no-receiptDate behave the same under both rules).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {CACHE_BUST_VERSION, cacheBustQuery, pinRegex, countPins} from './cache-bust-version.mjs';
import * as THREE from 'three';

// --- Fake DOM (adventure builds HUD/panels at construction; Mob skins need a canvas 2D context) ---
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
      add(...c) { for (const x of c) el._cls.add(x); },
      remove(...c) { for (const x of c) el._cls.delete(x); },
      toggle(c, f) { if (f === undefined) f = !el._cls.has(c); if (f) el._cls.add(c); else el._cls.delete(c); return f; },
      contains(c) { return el._cls.has(c); },
    },
    _cls: new Set(),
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
};
globalThis.requestAnimationFrame = () => 0;

import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor, FIXED_STEP_MAX, FIXED_STEP_MAX_PER_FRAME} from '../js/fixed-timestep.js';
import {createTrialFrontManager} from '../js/trial-front-manager.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initAdventure} from '../js/adventure.js';
import {resolveResumeWorld} from '../js/resume-world.js';
import {writeProgressReceipt, readProgressReceipt, readProgressReceiptDate, writeLastPlayed, readLastPlayed} from '../js/progress-receipt.js';
import {saveWorldSafely, loadWorldSafely} from '../js/world-save-guard.js';

const mainSrc = readFileSync('js/main.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const html = readFileSync('index.html', 'utf8');

const CH = 96, SEA = 30;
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

// --- Door fight in REAL time at a given fps, with the REAL frame-loop timing ---
// One frame per 1/fps real seconds. game.time advances by simElapsed
// (the substep cap); game.realTime advances by the frame's real
// elapsed time — exactly as main.js frame() does. Hit times and front
// arrivals are recorded in REAL seconds, the units the live tester
// measures. The take-turns gate reads game.realTime (round-25 fix).
function doorFightRealTime(fps, seconds) {
  const {world, spawn, ensureChunks} = buildDemoWorld();
  const scene = new THREE.Scene();
  const den = trialLocation(spawn, world.gen);
  ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, world.gen);
  for (const [x, y, z, id] of plan) if (world.getBlock(x, y, z) !== id) world.setBlock(x, y, z, id);
  const room = chamberPosition(den, 0);
  const door = dungeonEntrance(den);
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}},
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
  p.yaw = 0; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  const taken = [];
  const mobs = [0, 1].map((index) => {
    const spot = chooseTrialSpawn(room, B, world, p, index, taken);
    taken.push(spot);
    return new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: 2, trialId: 4242});
  });
  game.mobs = mobs;
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const firstFront = mobs.map(() => null);
  const hitTimes = [];
  let deathAt = null, hpAt30 = null, aliveAt30 = null;
  let realT = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => { const before = p.health; origHurt(dmg, ...rest); if (p.health < before) hitTimes.push(realT); if (p.health <= 0 && deathAt === null) deathAt = realT; };
  const frameDt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let f = 0; f < frames; f++) {
    realT = f * frameDt;
    const {steps, sdt, simElapsed} = simStepsFor(frameDt);
    game.time += simElapsed;
    game.realTime = (game.realTime || 0) + frameDt;
    if (hpAt30 === null && realT >= 30) { hpAt30 = p.health; aliveAt30 = !p.dead; }
    if (p.dead) break;
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      for (let i = 0; i < mobs.length; i++) {
        const m = mobs[i];
        if (m.dead) continue;
        ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
        const d = Math.hypot(m.x - p.x, m.z - p.z);
        if (firstFront[i] === null && d <= 2.5) {
          const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
          if (dot > 0.3 && m.hasMeleeLOS(p)) firstFront[i] = realT;
        }
      }
    }
  }
  return {hitTimes, hp: p.health, dead: p.dead, deathAt, hpAt30, aliveAt30, firstFront,
    gameTime: game.time, realTime: game.realTime};
}
function assertRealTimeFight(sim, label) {
  assert.ok(sim.firstFront[0] !== null && sim.firstFront[0] <= 30,
    label + ': mob 0 reaches the front within 30 real s, got ' + sim.firstFront[0]);
  assert.ok(sim.firstFront[1] !== null && sim.firstFront[1] <= 30,
    label + ': mob 1 reaches the front within 30 real s, got ' + sim.firstFront[1]);
  assert.ok(sim.hitTimes.length >= 8, label + ': hits land ~4.5 real s apart, got ' + sim.hitTimes.length + ' hits: ' + JSON.stringify(sim.hitTimes.map(t => +t.toFixed(1))));
  for (let i = 1; i < sim.hitTimes.length; i++) {
    const gap = sim.hitTimes[i] - sim.hitTimes[i - 1];
    assert.ok(gap >= 3.9 && gap <= 8, label + ': hits stay ~4.5 real s apart, gap ' + gap.toFixed(2) + ' s');
  }
  assert.ok(sim.hpAt30 !== null && sim.hpAt30 < 24 && sim.aliveAt30,
    label + ': the player survives 30 real s (HP ' + sim.hpAt30 + ' at 30 s) and is taking damage');
  assert.ok(sim.hp < 24, label + ': the player actually takes damage, HP ' + sim.hp);
}

// --- Bug 3: the substep cap ---
test('round-25 cap — simStepsFor tracks real time up to 0.5 s/frame (10 substeps)', () => {
  assert.deepEqual(simStepsFor(0.2), {steps: 4, sdt: 0.05, simElapsed: 0.2});
  assert.deepEqual(simStepsFor(0.5), {steps: 10, sdt: 0.05, simElapsed: 0.5});
  assert.deepEqual(simStepsFor(1.0), {steps: 10, sdt: 0.05, simElapsed: 0.5});
  assert.deepEqual(simStepsFor(1 / 60), {steps: 1, sdt: 1 / 60, simElapsed: 1 / 60});
  assert.equal(FIXED_STEP_MAX, 0.05);
  assert.equal(FIXED_STEP_MAX_PER_FRAME, 0.5);
});

// --- Bug 3: the combat clocks are real time ---
test('round-25 wiring — the take-turns gate and the front manager read game.realTime', () => {
  assert.ok(mobsSrc.includes('g.realTime'), 'mobs.js take-turns gate reads g.realTime');
  assert.ok(mobsSrc.includes('typeof g.realTime'), 'mobs.js falls back to g.time when realTime is absent');
  assert.ok(adventureSrc.includes('game.realTime'), 'adventure.js passes game.realTime to the front manager');
  assert.ok(mainSrc.includes('game.realTime'), 'main.js maintains game.realTime');
  assert.ok(mainSrc.includes('game.realTime = 0'), 'main.js resets game.realTime per world load');
  assert.ok(mainSrc.includes('Math.min(1, Math.max(0, elapsed))'), 'main.js caps the real-time increment per frame');
});

test('round-25 door fight at 1.5 fps real time: both Frostlings front within 30 s, hits ~4.5 s apart', () => {
  // The round-24 live failure, reproduced in Node before the fix:
  // hits 12.0 real seconds apart, game.time 33.8 s after 89.3 real s.
  assertRealTimeFight(doorFightRealTime(1.5, 60), 'door, 1.5 fps, real-time clocks');
});

test('round-25 door fight at 2 fps real time: both Frostlings front within 30 s, hits ~4.5 s apart', () => {
  assertRealTimeFight(doorFightRealTime(2, 60), 'door, 2 fps, real-time clocks');
});

test('round-25 door fight at 5 fps real time: no regression at the fps the round-21 fix already covered', () => {
  assertRealTimeFight(doorFightRealTime(5, 60), 'door, 5 fps, real-time clocks');
});

test('round-25 door fight at 1.5 fps: the player dies standing still (Node damage is 1 HP/hit, so ~120 s; live hits are 2-4 HP, ~45-60 s)', () => {
  const sim = doorFightRealTime(1.5, 150);
  assert.ok(sim.dead, 'standing still, the player dies, HP ' + sim.hp);
  assert.ok(sim.deathAt !== null && sim.deathAt >= 30, 'death is not instant, at ' + sim.deathAt + ' real s');
  assert.ok(sim.deathAt <= 140, 'death arrives in ~120 real s at Node damage, got ' + sim.deathAt);
});

// --- Bug 3: the front manager fires on REAL seconds ---
function stubMob(x, z, {los = true, moveToFront = false} = {}) {
  const m = {x, z, dead: false, mistCalls: 0,
    hasMeleeLOS: () => los,
    mistStepToPlayer() {
      this.mistCalls++;
      if (moveToFront) { this.x = 2; this.z = 0; }
      return true;
    }};
  return m;
}
const eastPlayer = {x: 0, z: 0, yaw: -1.429}; // facing east

test('round-25 front manager — rescues after 12 REAL seconds even when game.time advanced only ~4 s', () => {
  // The round-24 live failure: game.time ran at 0.38x, so the
  // manager's 12 game-second window was ~32 real seconds. The
  // manager takes `now` — the caller passes game.realTime — so drive
  // it with a real-time clock while game.time crawls at 0.33x.
  const mgr = createTrialFrontManager();
  const behind = stubMob(-2, 0, {moveToFront: true});
  const front = stubMob(2, 0, {moveToFront: true});
  // Real seconds 0..12, game.time 0..4 (0.33x): no rescue before 12 real s.
  let rescued = mgr.check([behind, front], eastPlayer, 0, true);
  assert.deepEqual(rescued, []);
  rescued = mgr.check([behind, front], eastPlayer, 6, true);
  assert.deepEqual(rescued, []);
  rescued = mgr.check([behind, front], eastPlayer, 11.9, true);
  assert.deepEqual(rescued, []);
  // 12 real seconds: rescued — even though only ~4 game-seconds passed.
  rescued = mgr.check([behind, front], eastPlayer, 12.1, true);
  assert.deepEqual(rescued, [behind]);
  assert.equal(behind.mistCalls, 1);
  assert.equal(front.mistCalls, 0);
});

// --- Bugs 1 + 5: resume regression tests (real modules + real main.js glue) ---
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
// main.js saveGame, replicated in effect (receipt first, marker with
// the receipt, data build, world write, index).
function glueSaveGame(ctx, storage, currentId, currentName, manual) {
  const {game, world, player, adv} = ctx;
  if (!game.world || !currentId) return false;
  const trialSnap = adv.trialSnapshot?.() || null;
  try {
    const a = adv.serialize?.() || {};
    writeProgressReceipt(storage, currentId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
      shards: Number(player.countItem?.(B.FROST_SHARD) || 0)});
  } catch {}
  try { writeLastPlayed(storage, currentId); } catch {}
  let data;
  try {
    const edits = {}; for (const [k, m] of world.edits) { const arr = []; for (const [i, v] of m) arr.push(i, v); edits[k] = arr; }
    data = {
      seed: world.seed, mode: 's', diff: 1, tod: 0.25, edits, containers: {},
      player: {x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch,
        health: player.health, healthCap: player.maxHealth, hunger: player.hunger, sat: player.sat,
        inv: player.inv, sel: player.sel, spawn: player.spawn, flying: player.flying, armor: player.armor},
      adv: [...game.adv], adventure: adv.serialize(), rewards: null,
      trial: trialSnap, tour: null, journal: null, winterLandmarks: null, exploration: null, played: 0,
    };
  } catch (e) { return false; }
  let worldOk = false;
  try { saveWorldSafely(storage, currentId, data); worldOk = true; } catch {}
  if (worldOk) {
    const idx = loadIndex(storage).filter((w) => w.id !== currentId);
    idx.push({id: currentId, name: currentName, date: Date.now(), mode: 's', played: 0, demo: currentName === 'Guided Adventure'});
    saveIndex(storage, idx);
  }
  return worldOk;
}
function gluePersistReceipt(ctx, storage, currentId) {
  const {player, adv} = ctx;
  if (!currentId) return;
  try {
    const a = adv.serialize?.() || {};
    writeProgressReceipt(storage, currentId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
      shards: Number(player.countItem?.(B.FROST_SHARD) || 0)});
  } catch {}
}
// main.js Continue handler + startGame load, replicated (fresh module
// instance = page reload).
function glueContinue(storage) {
  const last = readLastPlayed(storage);
  const id = resolveResumeWorld({index: loadIndex(storage), lastPlayedId: last,
    hasSave: (wid) => { try { return !!loadWorldSafely(storage, wid).world; } catch { return false; } },
    receiptDate: (wid) => readProgressReceiptDate(storage, wid)});
  if (!id) return {id: null};
  const {world: save} = loadWorldSafely(storage, id);
  const receipt = readProgressReceipt(storage, id);
  const {world} = buildDemoWorld();
  const {game} = makeGameStub(world, null);
  game.worldId = id;
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  if (save?.player?.inv) { player.inv = save.player.inv; if (Number.isFinite(save.player.sel)) player.sel = save.player.sel; }
  const adv = makeAdventure(game);
  adv.load(save?.adventure, receipt);
  const s = adv.serialize();
  return {id, level: s.level, xp: s.xp, kills: s.kills, shards: Number(player.countItem?.(B.FROST_SHARD) || 0)};
}
function progressOf(adv, player) {
  const s = adv.serialize();
  return {level: s.level, xp: s.xp, kills: s.kills, shards: Number(player.countItem?.(B.FROST_SHARD) || 0)};
}
function seedOldWorld(storage) {
  const {world} = buildDemoWorld();
  const {game} = makeGameStub(world, null);
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  const adv = makeAdventure(game);
  adv.load(null, null);
  const s = adv.serialize();
  s.level = 1; s.xp = 51; s.kills = 3;
  player.inv[1] = {id: B.FROST_SHARD, n: 1};
  const save = {
    seed: world.seed, mode: 's', diff: 1, tod: 0.25, edits: {}, containers: {},
    player: {x: 0, y: 60, z: 0, yaw: 0, pitch: 0, health: 24, healthCap: 24, hunger: 20, sat: 20,
      inv: player.inv, sel: 0, spawn: {x: 0, y: 60, z: 0}, flying: false, armor: {}},
    adv: [], adventure: s, rewards: null, trial: null, tour: null, journal: null,
    winterLandmarks: null, exploration: null, played: 0,
  };
  saveWorldSafely(storage, 'wOLD', save);
  writeProgressReceipt(storage, 'wOLD', {level: 1, xp: 51, kills: 3, shards: 1});
  saveIndex(storage, [{id: 'wOLD', name: 'Guided Adventure', date: 1000, mode: 's', played: 0, demo: true}]);
  writeLastPlayed(storage, 'wOLD');
}
function startFreshDemo(storage) {
  const {world} = buildDemoWorld();
  const {game} = makeGameStub(world, null);
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  const adv = makeAdventure(game);
  game.worldId = 'w' + Date.now().toString(36);
  game.worldName = 'Guided Adventure';
  adv.load(null, null);
  const ctx = {world, game, player, adv};
  game.saveGame = () => glueSaveGame(ctx, storage, game.worldId, 'Guided Adventure', false);
  game.persistProgressReceipt = () => gluePersistReceipt(ctx, storage, game.worldId);
  game.saveGame(); // judgeDemoRequested: save at world start
  return ctx;
}
function killDemoFrostling(ctx) {
  ctx.adv.monsterDefeated({sp: {iceNative: true}, kind: 'frostling', level: 1, trialId: null}, true);
}

test('round-25 bug 1 — fresh demo, kill, Menu Save World, reload, Continue keeps 16/1/1 (no older-world substitute)', () => {
  const storage = fakeStorage();
  seedOldWorld(storage); // a pre-existing richer demo: 51/3/1
  const ctx = startFreshDemo(storage);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 0, kills: 0, shards: 0});
  killDemoFrostling(ctx);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 16, kills: 1, shards: 1});
  assert.equal(glueSaveGame(ctx, storage, ctx.game.worldId, 'Guided Adventure', true), true); // Menu -> Save World
  const resumed = glueContinue(storage);
  assert.equal(resumed.id, ctx.game.worldId, 'Continue resolves the fresh world, not the older demo');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 16, kills: 1, shards: 1});
});

test('round-25 bug 5 — kill with no manual save survives a reload via the receipt merge', () => {
  const storage = fakeStorage();
  seedOldWorld(storage);
  // The player is in the older world (51/3/1) after Continue:
  const first = glueContinue(storage);
  assert.deepEqual({level: first.level, xp: first.xp, kills: first.kills, shards: first.shards},
    {level: 1, xp: 51, kills: 3, shards: 1});
  const {world: save} = loadWorldSafely(storage, 'wOLD');
  const {world} = buildDemoWorld();
  const {game} = makeGameStub(world, null);
  game.worldId = 'wOLD'; game.worldName = 'Guided Adventure';
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  if (save?.player?.inv) { player.inv = save.player.inv; }
  const adv = makeAdventure(game);
  adv.load(save?.adventure, readProgressReceipt(storage, 'wOLD'));
  const ctx = {world, game, player, adv};
  game.saveGame = () => glueSaveGame(ctx, storage, 'wOLD', 'Guided Adventure', false);
  game.persistProgressReceipt = () => gluePersistReceipt(ctx, storage, 'wOLD');
  killDemoFrostling(ctx); // +16 XP -> LV2 12/76, 4 creatures, 2 shards
  assert.deepEqual(progressOf(adv, player), {level: 2, xp: 12, kills: 4, shards: 2});
  // Reload with NO manual save: the kill exists only in the receipt.
  const resumed = glueContinue(storage);
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 2, xp: 12, kills: 4, shards: 2});
});

// --- Round-25 receipt-date cross-check (rule changed in round 26: the marker decides) ---
test('round-26 marker-decides — the marker wins even when another world has a strictly newer receipt', () => {
  const storage = fakeStorage();
  seedOldWorld(storage); // wOLD: receipt date ~now (seeded just now)
  // A fresh world saved AFTER wOLD, so its receipt is newer — but the
  // marker was never updated (stale: still wOLD).
  const ctx = startFreshDemo(storage);
  killDemoFrostling(ctx);
  glueSaveGame(ctx, storage, ctx.game.worldId, 'Guided Adventure', true);
  writeLastPlayed(storage, 'wOLD'); // simulate the lost marker write
  const id = resolveResumeWorld({index: loadIndex(storage), lastPlayedId: 'wOLD',
    hasSave: (wid) => { try { return !!loadWorldSafely(storage, wid).world; } catch { return false; } },
    receiptDate: (wid) => readProgressReceiptDate(storage, wid)});
  // Round 26: the marker DECIDES. The round-25 cross-check preferred
  // the newer-receipt world here, but that was itself a phantom
  // vector — a missing marked receipt counted as infinitely old, so a
  // fresh world whose receipt write failed lost to every older world,
  // and a background tab's autosave stamps a FRESH receipt on an older
  // world. The marker is the primary signal; the receipt date is only
  // a fallback when there is no marker at all.
  assert.equal(id, 'wOLD', 'the marked world wins even when another world has a newer receipt');
});

test('round-25 cross-check — when marker and newest receipt agree, the marker decides (no change)', () => {
  const storage = fakeStorage();
  seedOldWorld(storage);
  const ctx = startFreshDemo(storage);
  killDemoFrostling(ctx);
  glueSaveGame(ctx, storage, ctx.game.worldId, 'Guided Adventure', true);
  const id = resolveResumeWorld({index: loadIndex(storage), lastPlayedId: ctx.game.worldId,
    hasSave: (wid) => { try { return !!loadWorldSafely(storage, wid).world; } catch { return false; } },
    receiptDate: (wid) => readProgressReceiptDate(storage, wid)});
  assert.equal(id, ctx.game.worldId);
});

test('round-25 cross-check — without a receiptDate function the marker decides alone (backward compatible)', () => {
  const storage = fakeStorage();
  seedOldWorld(storage);
  const id = resolveResumeWorld({index: loadIndex(storage), lastPlayedId: 'wOLD',
    hasSave: (wid) => { try { return !!loadWorldSafely(storage, wid).world; } catch { return false; } }});
  assert.equal(id, 'wOLD');
});

test('round-25 cross-check — readProgressReceiptDate returns the write date, null when absent', () => {
  const storage = fakeStorage();
  assert.equal(readProgressReceiptDate(storage, 'wNOPE'), null);
  const before = Date.now();
  writeProgressReceipt(storage, 'wX', {level: 1, xp: 16, kills: 1, shards: 1});
  const d = readProgressReceiptDate(storage, 'wX');
  assert.ok(Number.isFinite(d) && d >= before && d <= Date.now(), 'receipt date is a real timestamp, got ' + d);
});

// --- Cache-bust: every pin equals the version derived from index.html (round 26: the round-25
// test hard-coded '25' here and would fail on every later bump — the structural rule is that
// tests derive the version, never hard-code it; see tests/cache-bust-version.mjs) ---
test('round-25 cache-bust — every ?v pin in index.html + js/*.js equals the entry pin', () => {
  const entry = html.match(/js\/main\.js\?v=(\d+)/);
  assert.ok(entry, 'index.html pins js/main.js?v=N');
  assert.equal(CACHE_BUST_VERSION, entry[1], 'the helper derives the entry version');
  let pins = 0;
  const stale = new Set();
  const files = ['index.html', ...readdirSync('js').filter((f) => f.endsWith('.js')).map((f) => 'js/' + f)];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    pins += countPins(src);
    for (const m of src.matchAll(/\?v=(\d+)/g)) if (m[1] !== CACHE_BUST_VERSION) stale.add(`${f}: ?v=${m[1]}`);
  }
  assert.ok(pins > 100, `expected >100 ${cacheBustQuery} pins, got ${pins}`);
  assert.deepEqual([...stale], [], 'no pin disagrees with the entry version');
  assert.equal(countPins(mainSrc), (mainSrc.match(/\?v=\d+/g) || []).length, 'main.js pins are all at the current version');
});
