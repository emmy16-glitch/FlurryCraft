// Round 37 — Bug 4: the New Demo first-Continue discriminator.
//
// The round-36 live re-test (14:38-15:15 WAT, ?v=36) marked check 7
// FAIL on the numeric restore: the first Continue after a New Demo
// restored LV1 0/55 XP, HP 24/24, Food 20/20, 0 Frost Shards — not
// the stated "16/1/1". That is a procedure difference, not a game
// bug: the tester did NOT kill the demo Frostling before Continuing
// (the small blue creature by Lofi was alive and passive), so 0/0
// is the correct restore for an unkilled demo. The toast
// (…4ry1ad, match), "World saved", and no-live-Frostling parts all
// passed. The discriminator now distinguishes the two cases:
//   - demo Frostling alive at save time  -> Continue restores 0/0/0
//   - demo Frostling killed before saving -> Continue restores 16/1/1
// The harness below is the round-26 glue (fresh demo + populated
// storage + reload + Continue), reused so the two cases are proven
// through the same resume path.
// Round 26 — fix the four round-25 live failures (live re-test
// 2026-11-30 16:58-17:40 WAT, ?v=25, 42 min, 6 trial runs).
//
// Bug 1 (phantom resume, STILL failing): fresh New Demo world, killed
// the demo Frostling (16/1/1), Menu Save World (Load Game count
// 19->20), reload, Continue -> 51/55 XP (+35), 3 creatures (+2), 1
// shard, killed Frostling alive again — an OLDER, richer world's
// progress. The round-25 receipt-date cross-check did NOT fire.
// Investigation (populated-storage trace with 18 old worlds, quota
// traces at unlimited / 5 MB / 2 MB / 1 MB) found the clean-storage,
// populated-storage and quota repros ALL PASS in Node — quota is NOT
// the live trigger (one played world save is 19 KB; 18 old worlds +
// backups ~677 KB). The real holes, all fixed this round:
//   (a) the cross-check treated a missing marked receipt as
//       -Infinity, so ANY other world's receipt won — a fresh world
//       whose receipt is absent loses to every older world, and a
//       background tab's autosave forges a newer receipt for an older
//       world. DECISION: REMOVE the receipt-date override; the marker
//       decides; newest-receipt fallback ONLY when there is no marker.
//   (b) saveGame wrote receipt+marker BEFORE the world write, while
//       the world write frees space via backup removal only afterwards
//       — a quota-hit receipt/marker write failed silently and was
//       never retried. Fix: retry receipt+marker after the world write.
//   (c) No session ownership: a stale tab sharing a world id can
//       overwrite the live tab's save+receipt (the bug-2 mechanism).
//       Fix: per-tab owner token (vc_owner_<id>), claimed on startGame,
//       checked on save; fail-open when no owner is recorded.
//   (d) A hidden tab's autosave/visibilitychange save moves the shared
//       last-played marker to a world the user left. Fix: hidden tabs
//       skip receipt+marker writes (world save still lands).
//   (e) Marker not written at world creation/load for non-demo worlds.
//       Fix: write the marker in startGame after currentId is set.
//   (f) No observability. Fix: Continue/demo toast (world name + id
//       suffix + fallback note) + console detail + the #fcSaveWarn
//       banner now also covers receipt/marker write failures.
// Bug 2 (reload without manual save, STILL failing): kill (LV2 12/76,
// 4 creatures, 2 shards) -> reload with no save -> reverted to the
// last manual-save snapshot (51/3/1). Same root-cause family as bug 1
// — the round-21 receipt merge does not hold live. Fixed together
// with bug 1; the resume path applies the receipt merge for the
// resolved world (tested here through the real glue).
// Bug 3 (trial engagement, faster but still not at spec): the second
// Frostling was clearly front in only 1 of 6 runs; hits ~7-8 s apart,
// not ~4.5 s. The manager's rescue does not HOLD mob #2 in front: it
// mist-steps the mob to a front slot and the mob's own AI
// (orbit/separation) walks it back to the flank, with the 10 s
// cooldown leaving gaps. Fix: hold-front after a rescue
// (mob.frontHoldUntil = now + 15 real seconds; separation dampened
// x0.25 while held in mobs.js); manager re-rescue window 4 s while
// held (instead of 12 s) and 4 s cooldown (instead of 10 s); failed
// mist-step retries after 2 s instead of burning the 10 s cooldown.
// Bug 4 (NEW minor): minimap vs nav pill disagree on direction inside
// the trial (minimap "↑ 1b Ahead" vs nav pill "1-2 blocks Right" at
// the same moments, runs 3/5/6) while agreeing at spawn. Cause: both
// compute directionTo fresh from liveTarget() (nearest trial mob) at
// different times — pill every frame, minimap every 0.22 s — and with
// two mobs at ~1-2 blocks the nearest flips between samples. Fix:
// drawMini reuses the pill's lastTarget + lastBearing via the new pure
// helper chooseNavSnapshot (js/explorer-map-core.js).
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
  // Mutable: the visibility tests flip this to model a hidden tab.
  hidden: false,
};
globalThis.requestAnimationFrame = () => 0;

import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {createTrialFrontManager} from '../js/trial-front-manager.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initAdventure} from '../js/adventure.js';
import {resolveResumeWorld} from '../js/resume-world.js';
import {writeProgressReceipt, readProgressReceipt, readProgressReceiptDate, writeLastPlayed, readLastPlayed, claimWorldOwner, readWorldOwner, ownsWorld} from '../js/progress-receipt.js';
import {saveWorldSafely, loadWorldSafely} from '../js/world-save-guard.js';
import {directionTo, navDirection, chooseNavSnapshot} from '../js/explorer-map-core.js';

const mainSrc = readFileSync('js/main.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const managerSrc = readFileSync('js/trial-front-manager.js', 'utf8');
const resumeWorldSrc = readFileSync('js/resume-world.js', 'utf8');
const progressReceiptSrc = readFileSync('js/progress-receipt.js', 'utf8');
const explorerMapSrc = readFileSync('js/explorer-map.js', 'utf8');
const explorerMapCoreSrc = readFileSync('js/explorer-map-core.js', 'utf8');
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

// --- Bug 3: door fight with the REAL trial front manager wired in ---
// One frame per 1/fps real seconds; game.time advances by simElapsed,
// game.realTime by the frame's real elapsed time — exactly as main.js
// frame() does. The manager runs once per frame, as adventure.update()
// calls it. Front status is sampled every real second: the live
// discriminator observes the mobs at the 15 s / 30 s points, so the
// test measures front status AT those points (not just first arrival).
function doorFightWithManager(fps, seconds, yaw) {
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
  p.yaw = yaw; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  const taken = [];
  const mobs = [0, 1].map((index) => {
    const spot = chooseTrialSpawn(room, B, world, p, index, taken);
    taken.push(spot);
    return new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: 2, trialId: 4242});
  });
  game.mobs = mobs;
  const mgr = createTrialFrontManager();
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const frontAt = (m) => {
    const d = Math.hypot(m.x - p.x, m.z - p.z);
    const dot = d > 1e-6 ? ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / d : 0;
    return {d, dot, front: d < 2.5 && dot > 0.3 && m.hasMeleeLOS(p)};
  };
  const hitTimes = [];
  const samples = []; // {t, bothFront} per real second
  const rescues = [];
  let deathAt = null;
  const origHurt = p.hurt.bind(p);
  let realT = 0;
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) hitTimes.push(+realT.toFixed(1));
    if (p.health <= 0 && deathAt === null) deathAt = +realT.toFixed(1);
  };
  const frameDt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let f = 0; f < frames; f++) {
    realT = f * frameDt;
    const {steps, sdt, simElapsed} = simStepsFor(frameDt);
    game.time += simElapsed;
    game.realTime = (game.realTime || 0) + frameDt;
    if (p.dead) break;
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      for (const m of mobs) {
        if (m.dead) continue;
        ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
      }
    }
    const rescued = mgr.check(mobs, p, game.realTime, true);
    for (const m of rescued) rescues.push({t: +realT.toFixed(1), mob: mobs.indexOf(m)});
    if (f % Math.round(fps) === 0) {
      const a = frontAt(mobs[0]), b = frontAt(mobs[1]);
      samples.push({t: Math.round(realT), bothFront: a.front && b.front});
    }
  }
  const inWindow = (lo, hi) => samples.filter((s) => s.t >= lo && s.t <= hi);
  const bothFrontIn = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.every((s) => s.bothFront);
  };
  const firstBothFront = (samples.find((s) => s.bothFront) || {}).t ?? null;
  return {hitTimes, deathAt, hp: p.health, samples, rescues, firstBothFront,
    bothFrontAt15: bothFrontIn(14, 16), bothFrontAt30: bothFrontIn(29, 31)};
}

// --- Bug 3: forced rescue — mob 1 starts 25 blocks away, so the
// manager MUST rescue it at ~12 s; measure how long it stays front
// after the mist-step (front dwell) and whether both mobs are front
// at the 15 s / 30 s observation points.
function forcedRescueFight(fps, seconds, yaw) {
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
  p.yaw = yaw; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  const taken = [];
  const spot0 = chooseTrialSpawn(room, B, world, p, 0, taken);
  taken.push(spot0);
  const m0 = new Mob(game, 'frostling', spot0.x, spot0.y, spot0.z, {level: 2, trialId: 4242});
  const m1 = new Mob(game, 'frostling', door.x + 25, door.y, door.z, {level: 2, trialId: 4242});
  const mobs = [m0, m1];
  game.mobs = mobs;
  const mgr = createTrialFrontManager();
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const frontAt = (m) => {
    const d = Math.hypot(m.x - p.x, m.z - p.z);
    const dot = d > 1e-6 ? ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / d : 0;
    return {d, dot, front: d < 2.5 && dot > 0.3 && m.hasMeleeLOS(p)};
  };
  const hitTimes = [];
  const samples = [];
  const rescues = [];
  const dwell = [];
  let deathAt = null;
  let realT = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) hitTimes.push(+realT.toFixed(1));
    if (p.health <= 0 && deathAt === null) deathAt = +realT.toFixed(1);
  };
  let tracking = null;
  const frameDt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let f = 0; f < frames; f++) {
    realT = f * frameDt;
    const {steps, sdt, simElapsed} = simStepsFor(frameDt);
    game.time += simElapsed;
    game.realTime = (game.realTime || 0) + frameDt;
    if (p.dead) break;
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      for (const m of mobs) {
        if (m.dead) continue;
        ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
      }
    }
    const rescued = mgr.check(mobs, p, game.realTime, true);
    for (const m of rescued) {
      const i = mobs.indexOf(m);
      rescues.push({t: +realT.toFixed(1), mob: i});
      if (i === 1) tracking = {since: realT, frontSince: null, lastFront: null};
    }
    if (tracking) {
      const fa = frontAt(mobs[1]);
      if (fa.front) {
        if (tracking.frontSince === null) tracking.frontSince = realT;
        tracking.lastFront = realT;
      } else if (tracking.frontSince !== null) {
        dwell.push({rescueAt: +tracking.since.toFixed(1), frontDwell: +(tracking.lastFront - tracking.frontSince).toFixed(1)});
        tracking = null;
      }
    }
    if (f % Math.round(fps) === 0) {
      const a = frontAt(mobs[0]), b = frontAt(mobs[1]);
      samples.push({t: Math.round(realT), bothFront: a.front && b.front});
    }
  }
  if (tracking && tracking.frontSince !== null) dwell.push({rescueAt: +tracking.since.toFixed(1), frontDwell: +(tracking.lastFront - tracking.frontSince).toFixed(1), open: true});
  const inWindow = (lo, hi) => samples.filter((s) => s.t >= lo && s.t <= hi);
  const bothFrontIn = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.every((s) => s.bothFront);
  };
  return {hitTimes, deathAt, hp: p.health, samples, rescues, dwell,
    bothFrontAt15: bothFrontIn(14, 16), bothFrontAt30: bothFrontIn(29, 31)};
}

// --- Bugs 1 + 2: resume regression tests (real modules + real main.js glue, round-26 rules) ---
function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
// Storage that throws QuotaExceededError the FIRST time a receipt or
// marker key is written, then succeeds — models a quota-hit write
// before the world write frees space via backup removal.
function failOnceStorage(base) {
  const failed = new Set();
  return {
    getItem: (k) => base.getItem(k),
    setItem: (k, v) => {
      if ((k.startsWith('vc_receipt_') || k === 'vc_last_played_v1') && !failed.has(k)) {
        failed.add(k);
        throw new Error('QuotaExceededError');
      }
      base.setItem(k, v);
    },
    removeItem: (k) => base.removeItem(k),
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
// main.js saveGame (round 26), replicated in effect: ownership gate,
// foreground-only receipt+marker, receipt+marker written first, data
// build, world write, RETRY of receipt+marker after the world write,
// index on success. Returns the outcome so tests can assert which
// part failed, instead of a bare boolean.
function glueSaveGame26(ctx, storage, currentId, currentName, manual, tabToken) {
  const {game, world, player, adv} = ctx;
  if (!game.world || !currentId) return {ok: false, reason: 'no-world'};
  if (!ownsWorld(storage, currentId, tabToken)) return {ok: false, reason: 'not-owner'};
  const foreground = !globalThis.document.hidden;
  const trialSnap = adv.trialSnapshot?.() || null;
  let receiptOk = false;
  if (foreground) {
    try {
      const a = adv.serialize?.() || {};
      writeProgressReceipt(storage, currentId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0)});
      receiptOk = true;
    } catch { receiptOk = false; }
  }
  let markerOk = false;
  if (foreground) {
    try { writeLastPlayed(storage, currentId); markerOk = true; } catch { markerOk = false; }
  }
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
  } catch (e) { return {ok: false, reason: 'build', receiptOk, markerOk}; }
  let worldOk = false;
  try { saveWorldSafely(storage, currentId, data); worldOk = true; } catch {}
  if (foreground && (!receiptOk || !markerOk)) {
    try {
      const a = adv.serialize?.() || {};
      if (!receiptOk) writeProgressReceipt(storage, currentId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0)});
      if (!markerOk) writeLastPlayed(storage, currentId);
      receiptOk = true; markerOk = true;
    } catch {}
  }
  if (worldOk) {
    const idx = loadIndex(storage).filter((w) => w.id !== currentId);
    idx.push({id: currentId, name: currentName, date: Date.now(), mode: 's', played: 0, demo: currentName === 'Guided Adventure'});
    saveIndex(storage, idx);
  }
  const saveOk = worldOk && (!foreground || (receiptOk && markerOk));
  return {ok: saveOk, worldOk, receiptOk, markerOk, reason: saveOk ? null : 'receipt-marker'};
}
// main.js persistProgressReceipt (round 26): ownership + visibility.
function gluePersistReceipt26(ctx, storage, currentId, tabToken) {
  const {player, adv} = ctx;
  if (!currentId) return;
  if (!ownsWorld(storage, currentId, tabToken)) return;
  if (globalThis.document.hidden) return;
  try {
    const a = adv.serialize?.() || {};
    writeProgressReceipt(storage, currentId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
      shards: Number(player.countItem?.(B.FROST_SHARD) || 0)});
  } catch {}
}
// main.js startGame load (round 26): claim ownership + write the
// marker after currentId is set, then load the world + receipt merge.
function glueLoadWorld26(storage, worldId, tabToken) {
  claimWorldOwner(storage, worldId, tabToken);
  writeLastPlayed(storage, worldId);
  const {world: save} = loadWorldSafely(storage, worldId);
  if (!save) return null;
  const receipt = readProgressReceipt(storage, worldId);
  const {world} = buildDemoWorld();
  const {game} = makeGameStub(world, null);
  game.worldId = worldId;
  game.worldName = 'Guided Adventure';
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  if (save?.player?.inv) { player.inv = save.player.inv; if (Number.isFinite(save.player.sel)) player.sel = save.player.sel; }
  const adv = makeAdventure(game);
  adv.load(save?.adventure, receipt);
  const ctx = {world, game, player, adv};
  game.saveGame = (manual) => glueSaveGame26(ctx, storage, worldId, 'Guided Adventure', !!manual, tabToken);
  game.persistProgressReceipt = () => gluePersistReceipt26(ctx, storage, worldId, tabToken);
  return ctx;
}
// main.js Continue handler + startGame load, replicated (fresh module
// instance = page reload). The tab token is the new page load's token.
function glueContinue26(storage, tabToken) {
  const last = readLastPlayed(storage);
  const id = resolveResumeWorld({index: loadIndex(storage), lastPlayedId: last,
    hasSave: (wid) => { try { return !!loadWorldSafely(storage, wid).world; } catch { return false; } },
    receiptDate: (wid) => readProgressReceiptDate(storage, wid)});
  if (!id) return {id: null};
  const ctx = glueLoadWorld26(storage, id, tabToken);
  if (!ctx) return {id: null};
  const s = progressOf(ctx.adv, ctx.player);
  return {id, ...s};
}
function progressOf(adv, player) {
  const s = adv.serialize();
  return {level: s.level, xp: s.xp, kills: s.kills, shards: Number(player.countItem?.(B.FROST_SHARD) || 0)};
}
let freshCounter = 0;
function startFreshDemo26(storage, tabToken, {saveAtStart = true} = {}) {
  const {world} = buildDemoWorld();
  const {game} = makeGameStub(world, null);
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  const adv = makeAdventure(game);
  game.worldId = 'w' + Date.now().toString(36) + (freshCounter++).toString(36);
  game.worldName = 'Guided Adventure';
  adv.load(null, null);
  // startGame (round 26): claim ownership + write the marker at
  // creation, before any save.
  claimWorldOwner(storage, game.worldId, tabToken);
  writeLastPlayed(storage, game.worldId);
  const ctx = {world, game, player, adv};
  game.saveGame = (manual) => glueSaveGame26(ctx, storage, game.worldId, 'Guided Adventure', !!manual, tabToken);
  game.persistProgressReceipt = () => gluePersistReceipt26(ctx, storage, game.worldId, tabToken);
  if (saveAtStart) game.saveGame(false);
  return ctx;
}
function killDemoFrostling(ctx) {
  ctx.adv.monsterDefeated({sp: {iceNative: true}, kind: 'frostling', level: 1, trialId: null}, true);
}
// Seed an older demo world directly (no World build — the save object
// is the shape loadWorldSafely validates). All seeds share the name
// 'Guided Adventure' and the demo seed, like the live storage: the
// resume path must tell them apart by id + marker, never by name.
const DEMO_SEED = [...'CLAY-LOFI-ADVENTURE'].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);
function seedOldWorldLite(storage, id, {xp = 51, kills = 3, shards = 1, level = 1, date = 1000, receiptDate = null} = {}) {
  // validateWorldSave requires a 36-slot inventory.
  const inv = new Array(36).fill(null);
  inv[0] = {id: B.toolId(3, 0), n: 1};
  if (shards > 0) inv[1] = {id: B.FROST_SHARD, n: shards};
  const save = {
    seed: DEMO_SEED, mode: 's', diff: 1, tod: 0.25, edits: {}, containers: {},
    player: {x: 0, y: 60, z: 0, yaw: 0, pitch: 0, health: 24, healthCap: 24, hunger: 20, sat: 20,
      inv, sel: 0, spawn: {x: 0, y: 60, z: 0}, flying: false, armor: {}},
    adv: [], adventure: {level, xp, kills, shards}, rewards: null, trial: null, tour: null, journal: null,
    winterLandmarks: null, exploration: null, played: 0,
  };
  saveWorldSafely(storage, id, save);
  if (receiptDate !== null) {
    storage.setItem('vc_receipt_' + id, JSON.stringify({level, xp, kills, shards, date: receiptDate}));
  } else {
    writeProgressReceipt(storage, id, {level, xp, kills, shards});
  }
  const idx = loadIndex(storage).filter((w) => w.id !== id);
  idx.push({id, name: 'Guided Adventure', date, mode: 's', played: 0, demo: true});
  saveIndex(storage, idx);
}
function seedOldWorlds(storage, count) {
  // The richest old demo first (51/3/1 — the round-25 live phantom),
  // then progressively poorer ones. Live storage had ~19 worlds.
  for (let i = 0; i < count; i++) {
    seedOldWorldLite(storage, 'wOLD' + i, {
      xp: i === 0 ? 51 : Math.max(0, 40 - i * 3),
      kills: i === 0 ? 3 : Math.max(0, 3 - Math.floor(i / 6)),
      shards: i === 0 ? 1 : 0,
      date: 1000 + i,
    });
  }
  writeLastPlayed(storage, 'wOLD0');
}

// --- Bugs 1 + 2: resume (marker decides, ownership, visibility, retry) ---

// --- Bug 4: the first-Continue discriminator ---------------------------
test('round-37 demo — first Continue after a New Demo with the demo Frostling STILL ALIVE restores 0/0/0, not 16/1/1', () => {
  // The round-36 live re-test marked this FAIL: the first Continue
  // restored LV1 0/55 XP, HP 24/24, Food 20/20, 0 Frost Shards —
  // not the stated "16/1/1". That is the CORRECT restore for an
  // unkilled demo: the tester did not kill the demo Frostling before
  // Continuing (the small blue creature by Lofi was alive and
  // passive). 16/1/1 is only for a killed demo Frostling.
  const storage = fakeStorage();
  seedOldWorlds(storage, 18); // the live browser's ~19-world state, richest old demo 51/3/1
  const ctx = startFreshDemo26(storage, 'tabA');
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 0, kills: 0, shards: 0});
  // NO kill — the demo Frostling stays alive by Lofi.
  const saved = ctx.game.saveGame(true); // Menu -> Save World
  assert.equal(saved.ok, true, 'Menu Save World succeeds: ' + JSON.stringify(saved));
  assert.equal(saved.receiptOk, true, 'receipt written on the save');
  assert.equal(saved.markerOk, true, 'marker written on the save');
  // Reload = a fresh page load (new tab token) + Continue.
  const resumed = glueContinue26(storage, 'tabB');
  assert.equal(resumed.id, ctx.game.worldId, 'Continue resolves the NEW demo world, not the older 51/3/1 demo');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 0, kills: 0, shards: 0}, 'an unkilled demo restores 0/0/0 — 16/1/1 is only for a killed demo Frostling');
});

test('round-37 demo — first Continue after a New Demo with the demo Frostling KILLED still restores 16/1/1', () => {
  // The other side of the discriminator: kill the demo Frostling
  // first, and the same path restores 16/1/1 (the round-26 case,
  // re-pinned here so the two cases are proven side by side).
  const storage = fakeStorage();
  seedOldWorlds(storage, 18);
  const ctx = startFreshDemo26(storage, 'tabA');
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 0, kills: 0, shards: 0});
  killDemoFrostling(ctx);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 16, kills: 1, shards: 1});
  const saved = ctx.game.saveGame(true); // Menu -> Save World
  assert.equal(saved.ok, true, 'Menu Save World succeeds: ' + JSON.stringify(saved));
  const resumed = glueContinue26(storage, 'tabB');
  assert.equal(resumed.id, ctx.game.worldId, 'Continue resolves the fresh world, not the older 51/3/1 demo');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 16, kills: 1, shards: 1}, 'the killed demo Frostling stays dead, no phantom +35 XP');
});
