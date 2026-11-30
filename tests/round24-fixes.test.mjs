// Round 24 — the two remaining live judge blockers from the round-23
// re-test (?v=23, 2026-11-30, 29 min).
//
// Bug 1: a phantom +19 XP / +1 creature / +1 shard credited by a manual
// Save World with no kill between the check and the save (baseline
// LV1 16/55 XP, 1 creature, 1 Frost Shard, HP 24/24 -> reload ->
// 35/55 XP, 2 creatures, 2 shards). The round-23 theory (a real kill
// hidden by the flipping HP bar) is DISPROVEN: the single-world
// sequence is exact in Node — reproduced live-faithfully in the
// scratch trace (tests/r24-trace.mjs, deleted after use) across three
// variants: (a) trial death -> respawn -> save -> reload, (b) the
// same with a real trial kill (+19) before death, (c) a manual save
// mid-trial (trial-restart key) -> death -> reload from that save.
// All three come back identical. The code reading confirms why:
// progress.kills++ exists exactly once (monsterDefeated), called
// only from Mob.die(byPlayer=true); every non-player death
// (wards, lava/fire, falls, stopTrial cleanup, hostile arrows)
// passes byPlayer=false or never calls it; Mob.hurt guards
// dead/deadT so a kill cannot double-fire; the panel builds fresh
// from live progress on open(), so the baseline cannot be stale;
// and the receipt/load max-merge can only resurrect progress that
// was earned in the world being loaded. The +19 can therefore only
// surface when the reload resumes a DIFFERENT (richer) world than
// the one just saved — and the resume paths did exactly that: both
// Continue and Guided Adventure Demo fell back to the newest-date
// world whenever the last-played world was not found in the index,
// and a failed save never updates the index (while a save whose
// data build throws returns before the marker is written, leaving
// the marker pointing at the previous world). Several same-seed
// demo worlds share the name "Guided Adventure", so the substitute
// is indistinguishable. Fix: js/resume-world.js — the marked world,
// and only that world, is resumed (probed directly by id when its
// index entry is missing); with no resolvable marked world the
// answer is null instead of a silent substitute. And saveGame now
// writes the last-played marker with the receipt, before the data
// build, so a build throw cannot leave it stale.
// Frostling HP 12 / sword damage 4 unchanged. No Sui/Walrus code.
//
// Bug 2: gate regen does not work. At the dungeon gate HP stayed
// 11/24 for ~34 s (Protected pill counting 55 s -> 14 s) while the
// same HP rose 11 -> 13 within seconds at spawn. Root cause: regen
// was frozen at the gate by TWO mechanisms — player.js zeroed
// regenT while the entrance zone was armed and the player was at
// the door, and adventure.update() zeroed it again every frame in
// the entrance-zone branch. The freeze dates from round 9 and was a
// misdiagnosis: the real bug then was the reload restoring the wrong
// HP (fixed since), and the round-19 tests only ever stubbed
// graceInfo with entranceSafe:false, so no test covered the armed
// zone at the door. Fix: the entrance zone (60 s, gold pill) still
// refreshes invulnerability at the door but no longer freezes regen;
// the 6 s post-entry trial grace (grace.seconds > 0) still freezes
// it, and the trial regen pause (20 s post-damage / trial mob within
// 6 blocks inside the dungeon) still applies.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {CACHE_BUST_VERSION, cacheBustQuery, pinRegex, countPins} from './cache-bust-version.mjs';
import * as THREE from 'three';

// --- Fake DOM (copied from round-23 tests) ---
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
// Simulated wall clock: the grace / entrance-zone deadlines are
// performance.now()-based, and this file drives tens of game-seconds
// in a fraction of a real second — without it the 6 s trial grace
// and 60 s zone never expire in-sim.
let simNowMs = 0;
try { globalThis.performance.now = () => simNowMs; } catch {}

import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {dungeonEntrance} from '../js/frost-dungeon.js';
import {initAdventure} from '../js/adventure.js';
import {resolveResumeWorld} from '../js/resume-world.js';

const CH = 96, SEA = 30;
const isTree = (b) => b === B.LEAVES || b === B.LOG || b === B.SPRUCE_LOG || b === B.BIRCH_LOG;

// --- Real demo world, seed CLAY-LOFI-ADVENTURE (from round-23 tests) ---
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
  const toasts = [];
  const teleports = [];
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1, tod: 0.25},
    player, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    lightAt(x, y, z) {
      const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
    },
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, isOpen: false, toast: (m) => toasts.push(m), serialize: () => ({}), restore() {}},
    spawnItem() {}, onPlayerDeath() {}, onGet() {}, achieve() {},
    state: 'play', paused: false, tourActive: false, combatActive: true, time: 0,
    tp(x, y, z) { player.x = x; player.y = y; player.z = z; teleports.push([+x.toFixed(1), +y.toFixed(1), +z.toFixed(1)]); },
    clearTrialRestartKey() {},
    persistProgressReceipt: null, saveGame: null,
    flurry: null, rewards: null,
  };
  return {world, game, player, toasts, teleports, ensureChunks};
}

// A harness with the REAL Player and REAL adventure, dungeon built.
function buildGateHarness() {
  const ctx = buildDemoWorld();
  const {world, game} = ctx;
  const p = new Player(game);
  p.x = ctx.player.x; p.y = ctx.player.y; p.z = ctx.player.z;
  p.spawn = {...ctx.player.spawn};
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  game.player = p;
  game.tp = (x, y, z) => { p.x = x; p.y = y; p.z = z; ctx.teleports.push([+x.toFixed(1), +y.toFixed(1), +z.toFixed(1)]); };
  game.Mob = Mob;
  const panel = fakeElement('div');
  const adv = initAdventure({game, B, openDialog: () => {}, closeDialog: () => {}, panel,
    notify: (g, m) => ctx.toasts.push(m), explorer: {guideTo() {}}, isInterfaceBusy: () => false});
  game.adventure = adv;
  adv.load(null, null);
  adv.resetWorld(true);
  let built = false;
  for (let f = 0; f < 4000 && !built; f++) {
    game.time += 0.05; simNowMs += 50;
    adv.update(0.05);
    if (ctx.toasts.some((t) => t.includes('Frost Ruins ready'))) built = true;
  }
  assert.ok(built, 'dungeon builds');
  return {ctx, world, game, p, adv};
}

// --- Bug 1: the phantom is a wrong-world resume, not a save bug ---
// The old Continue expression (round 23): last-played id not in the
// index -> fall back to the newest-date world.
function oldContinuePick(index, last) {
  const sorted = [...index].sort((a, b) => b.date - a.date);
  return (last && sorted.find((w) => w.id === last)) || sorted[0];
}
const RICH_DEMO = {id: 'wOLD', name: 'Guided Adventure', demo: true, date: 1000}; // 35/2/2 in an earlier session
const CURRENT_DEMO = {id: 'wNEW', name: 'Guided Adventure', demo: true, date: 2000}; // 16/1/1, just saved
const CURRENT_WORLD = {id: 'wCUR', name: 'Survival Adventure', demo: false, date: 2000};

test('round-24 phantom: the old Continue fallback resumes the older, richer demo (the bug)', () => {
  // The marked world (wNEW, just saved, 16/1/1) is NOT in the index —
  // its save never updated the index — so the old code falls back to
  // the newest-date entry: the older demo wOLD, which holds 35/2/2
  // from an earlier session. That is the phantom +19/+1/+1.
  const picked = oldContinuePick([RICH_DEMO], CURRENT_DEMO.id);
  assert.equal(picked.id, 'wOLD', 'old fallback picks the older, richer demo world');
});

test('round-24 phantom: resolveResumeWorld never substitutes a different world for the marked one', () => {
  // Marked world missing from the index and no save for it: null,
  // not the richer demo. The caller shows the world list instead.
  assert.equal(
    resolveResumeWorld({index: [RICH_DEMO], lastPlayedId: CURRENT_DEMO.id, hasSave: () => false}),
    null, 'unresolvable marked world -> null, never the other demo');
  // Marked world missing from the index but its save exists: the
  // marked id itself (the save may exist even when the index entry
  // does not — a failed save never updates the index).
  assert.equal(
    resolveResumeWorld({index: [RICH_DEMO], lastPlayedId: CURRENT_DEMO.id, hasSave: (id) => id === CURRENT_DEMO.id}),
    'wNEW', 'marked world with a save resolves by id');
  // Marked world in the index: it wins over a newer entry.
  assert.equal(
    resolveResumeWorld({index: [RICH_DEMO, CURRENT_DEMO], lastPlayedId: CURRENT_DEMO.id, hasSave: () => false}),
    'wNEW', 'marked world in the index is resumed');
  // No marker at all: the newest world is still the best guess.
  assert.equal(
    resolveResumeWorld({index: [RICH_DEMO, CURRENT_WORLD], lastPlayedId: null, hasSave: () => false}),
    'wCUR', 'no marker -> newest world');
  assert.equal(
    resolveResumeWorld({index: [RICH_DEMO, CURRENT_WORLD], lastPlayedId: null, hasSave: () => false, demoOnly: true}),
    'wOLD', 'no marker, demo only -> newest demo');
  // Marker points at a non-demo world but demoOnly is set: null,
  // not the other demo.
  assert.equal(
    resolveResumeWorld({index: [RICH_DEMO, CURRENT_WORLD], lastPlayedId: CURRENT_WORLD.id, hasSave: () => false, demoOnly: true}),
    null, 'demo-only resume with a non-demo marker -> null');
});

test('round-24 phantom: saveGame writes the last-played marker with the receipt, before the data build', () => {
  const mainSrc = readFileSync('js/main.js', 'utf8');
  const receiptAt = mainSrc.indexOf('writeProgressReceipt(localStorage, currentId');
  const markerAt = mainSrc.indexOf('writeLastPlayed(localStorage, currentId)');
  const buildAt = mainSrc.indexOf('let data;', receiptAt);
  assert.ok(receiptAt > 0 && markerAt > 0 && buildAt > 0, 'saveGame has receipt, marker and data build');
  assert.ok(markerAt > receiptAt, 'marker is written after the receipt');
  assert.ok(markerAt < buildAt, 'marker is written BEFORE the data build, so a build throw cannot leave it stale');
  // Round 26: the marker is written in three places by design — first
  // in saveGame before the data build (above), retried after the world
  // write (a quota-hit write failed silently and was never retried),
  // and in startGame at world load/create (the round-25 live phantom
  // was a fresh demo whose marker was never written at creation) — so
  // the old exactly-once assertion is gone.
  assert.ok(mainSrc.includes('Retry the receipt + marker after the world write'),
    'a quota-hit marker write is retried after the world write (round 26)');
  assert.ok(mainSrc.includes('written at world load/create'),
    'the marker is also written at world load/create (round 26)');
});

// --- Bug 2: gate regen ---
test('round-24 gate regen: HP rises at the dungeon gate with the Protected pill counting down', () => {
  const {game, p, adv} = buildGateHarness();
  const door = dungeonEntrance(adv.den);
  game.tp(door.x, door.y, door.z);
  p.yaw = -1.429; p.pitch = 0;
  for (let f = 0; f < 20; f++) { game.time += 0.05; simNowMs += 50; adv.update(0.05); }
  assert.equal(adv.graceInfo().entranceSafe, true, 'the entrance zone is armed at the gate');
  assert.equal(adv.graceInfo().atDoor, true, 'the player is at the door');
  assert.equal(adv.graceInfo().seconds, 0, 'no trial grace is active at the gate');
  p.health = 11; p.hunger = 20; p.regenT = 0; p.invuln = 0;
  const frameDt = 0.2;
  for (let f = 0; f < 30 * 5; f++) {
    game.time += frameDt; simNowMs += frameDt * 1000;
    const {steps, sdt} = simStepsFor(frameDt);
    for (let s = 0; s < steps; s++) p.update(sdt, {fwd: 0, strafe: 0});
    adv.update(0.05);
  }
  assert.ok(adv.graceInfo().entranceSafe, 'the zone is still armed after 30 s at the gate');
  assert.ok(p.health > 11, 'HP regenerates at the gate with the pill counting down, HP ' + p.health);
});

test('round-24 gate regen: the 6 s trial grace still freezes regen (regression guard)', () => {
  const {game, p} = buildGateHarness();
  // A trial grace in progress (seconds > 0): regen must stay frozen
  // even though the entrance zone no longer freezes it.
  game.adventure = {graceInfo: () => ({entranceSafe: true, atDoor: true, seconds: 5}),
    isDungeonActive: () => false, atDungeonGate: () => false};
  p.health = 11; p.hunger = 20; p.regenT = 0; p.invuln = 0;
  const frameDt = 0.2;
  for (let f = 0; f < 10 * 5; f++) {
    const {steps, sdt} = simStepsFor(frameDt);
    for (let s = 0; s < steps; s++) p.update(sdt, {fwd: 0, strafe: 0});
  }
  assert.equal(p.health, 11, 'HP does not regenerate during the 6 s trial grace');
});

test('round-24 gate regen: the trial pause still holds inside the dungeon (regression guard)', () => {
  const {game, p} = buildGateHarness();
  // Inside a trial with a recent hit: the 20 s post-damage pause
  // must still freeze regen — the gate fix must not leak into it.
  game.adventure = {graceInfo: () => ({entranceSafe: false, atDoor: false, seconds: 0}),
    isDungeonActive: () => true, atDungeonGate: () => false};
  game.mobs = [];
  p.health = 11; p.hunger = 20; p.regenT = 0; p.invuln = 0; p.recentHurtT = 20;
  const frameDt = 0.2;
  for (let f = 0; f < 10 * 5; f++) {
    const {steps, sdt} = simStepsFor(frameDt);
    for (let s = 0; s < steps; s++) p.update(sdt, {fwd: 0, strafe: 0});
  }
  assert.equal(p.health, 11, 'HP does not regenerate in a trial shortly after taking damage');
});

// --- Cache-bust ?v=24 (version derived from index.html) ---
test('round-24 cache bust: every ?v pin in index.html + js/*.js equals the entry pin', () => {
  const html = readFileSync('index.html', 'utf8');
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
  // The new resume-world module is imported at the current pin.
  const mainSrc = readFileSync('js/main.js', 'utf8');
  assert.match(mainSrc, pinRegex("from './resume-world.js", "'"),
    'main.js imports the resume-world helper at the current pin');
});
