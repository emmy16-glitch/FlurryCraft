// Round 27 — fix the three round-26 live failures (live re-test
// 2026-11-30 18:35-19:06 WAT, ?v=26, 30 min).
//
// Bug 1 (demo Frostling respawns on every resume, farmable +16 XP):
// fresh New Demo world, killed the demo Frostling (12->8->4->0, +16
// XP, 16/1/1), Menu Save World (Load Game 20->21), reload, Continue
// -> values exact (16/1/1) BUT a full-HP 12/12 Frostling was alive at
// the demo spawn on every resume; the tester re-killed it twice for
// +16 XP each time. Root cause: mobs are NOT in the world save, and
// flurry.js onWorldReady (re)places the demo Frostling on EVERY load
// of a demo world with no near hostile — the kill was never persisted
// anywhere. Fix: a player-killed demo Frostling sets
// game.demoFrostlingDead (Mob.die, demo:true flag), persisted in the
// world save AND in the progress receipt (the only record of the kill
// when the world save has not landed), and onWorldReady never places
// one while the flag is set. Trial mobs are unaffected: they spawn
// fresh per trial run in adventure.js, not here.
//
// Bug 2 (reload WITHOUT a manual save resurrects stale 51/3/1):
// after check 1, the tester killed the respawned demo Frostling again
// (32/2/2, no save), reload, Continue (same …3juwl2 toast) -> 51/55
// XP (+19), 3 creatures (+1), 1 shard (-1). Neither exact
// preservation (32/2/2) nor a revert to the manual save (16/1/1) —
// the SAME 51/3/1 phantom from rounds 24/25, in the same browser
// profile. Root cause (two holes, both fixed):
//   (a) The receipt max-merges FOREVER: it is never consumed or
//       scoped, so a receipt written in an earlier session (51/3/1)
//       resurrects over every later save. Fix: the receipt is scoped
//       to the save generation — it carries the generation it was
//       written against (`gen`), the load ignores a receipt older than
//       the world save it would merge over (receiptAppliesToSave),
//       and after a load+merge the receipt is rewritten to the merged
//       values at the save's generation, so stale progress cannot
//       re-apply on the next reload.
//   (b) Session ownership is PER WORLD, but the last-played marker
//       and the receipt-date fallback are GLOBAL keys: a stale tab
//       holding a DIFFERENT (older, richer) world passes the
//       per-world ownership check for its own id, so its autosave
//       still moves the marker to its world and stamps a fresh receipt
//       date on it. Fix: an ACTIVE-TAB token (vc_active_tab_v1),
//       claimed by the tab that most recently started a game — only
//       that tab may write the marker or a receipt. Fail-open when no
//       token is recorded. The world-data write itself is NOT gated:
//       a stale tab still saves its own world's data.
//   Also: New Demo now toasts the new world's id (same shape as the
//   Continue toast), so the next live re-test can confirm the fresh
//   demo's id matches the id Continue resolves.
//
// Bug 3 (minimap vs nav pill, ONE boundary disagreement, 1 in 9
// readings): run 1 ~35s, same screenshot — centre nav pill
// "Frostling 1 blocks · Ahead" vs minimap "Frostling · → 1b"
// (Right); the page text said Right/Right — the mob was crossing the
// Ahead/Right boundary. Root cause: the pill computes its bearing
// live every frame while the minimap reads the pill's snapshot at a
// different moment, so the two can sample opposite sides of the
// -0.22 rad sector boundary. Fix: ONE shared display object
// (navDisplay), computed once per frame by updateNavigation from the
// pill's live bearing via navDisplayFromSnapshot, and rendered by
// BOTH the pill and the minimap (ring + label) — never recomputed.
// A mob on the boundary still flips the label over time, but the pill
// and the minimap always flip TOGETHER.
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
  // Mutable: the visibility / active-tab tests flip this to model a hidden tab.
  hidden: false,
};
globalThis.requestAnimationFrame = () => 0;

import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {initAdventure} from '../js/adventure.js';
import {resolveResumeWorld} from '../js/resume-world.js';
import {writeProgressReceipt, readProgressReceipt, readProgressReceiptDate, writeLastPlayed, readLastPlayed, claimWorldOwner, readWorldOwner, ownsWorld, receiptAppliesToSave, claimActiveTab, readActiveTab, isActiveTab} from '../js/progress-receipt.js';
import {saveWorldSafely, loadWorldSafely} from '../js/world-save-guard.js';
import {directionTo, navDirection, chooseNavSnapshot, navDisplayFromSnapshot} from '../js/explorer-map-core.js';

const mainSrc = readFileSync('js/main.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const flurrySrc = readFileSync('js/flurry.js', 'utf8');
const receiptSrc = readFileSync('js/progress-receipt.js', 'utf8');
const explorerMapSrc = readFileSync('js/explorer-map.js', 'utf8');
const explorerMapCoreSrc = readFileSync('js/explorer-map-core.js', 'utf8');
const html = readFileSync('index.html', 'utf8');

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
function fakeStorage() {
  const m = new Map();
  return {
    getItem: (k) => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
// Storage that rejects BIG writes (the multi-KB world save) while
// small writes (receipt, marker, index) land — models the live
// autosave-after-a-kill whose world write did not land, so only the
// receipt carries the kill. Toggleable per step via `blockBig`.
function quotaStorage(base) {
  const wrap = {
    blockBig: false,
    getItem: (k) => base.getItem(k),
    setItem: (k, v) => {
      if (wrap.blockBig && String(v).length > 200) throw new Error('QuotaExceededError');
      base.setItem(k, v);
    },
    removeItem: (k) => base.removeItem(k),
  };
  return wrap;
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

// --- Round-27 glue: main.js saveGame / persistProgressReceipt /
// startGame load / Continue, replicated in effect (round-27 rules:
// generation-scoped receipt, active-tab gate on the shared signals,
// demo-dead flag in save + receipt, post-merge receipt rewrite). ---
function glueSaveGame27(ctx, storage, currentId, currentName, manual, tabToken) {
  const {game, world, player, adv} = ctx;
  if (!game.world || !currentId) return {ok: false, reason: 'no-world'};
  if (!ownsWorld(storage, currentId, tabToken)) return {ok: false, reason: 'not-owner'};
  const foreground = !globalThis.document.hidden;
  const writesSignals = foreground && isActiveTab(storage, tabToken);
  const trialSnap = adv.trialSnapshot?.() || null;
  let receiptOk = false;
  if (writesSignals) {
    try {
      const a = adv.serialize?.() || {};
      writeProgressReceipt(storage, currentId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: game.saveGen || 0});
      receiptOk = true;
    } catch { receiptOk = false; }
  }
  let markerOk = false;
  if (writesSignals) {
    try { writeLastPlayed(storage, currentId); markerOk = true; } catch { markerOk = false; }
  }
  const nextGen = (game.saveGen || 0) + 1;
  let data;
  try {
    const edits = {}; for (const [k, m] of world.edits) { const arr = []; for (const [i, v] of m) arr.push(i, v); edits[k] = arr; }
    data = {
      seed: world.seed, mode: 's', diff: 1, tod: 0.25, edits, containers: {},
      player: {x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch,
        health: player.health, healthCap: player.maxHealth, hunger: player.hunger, sat: player.sat,
        inv: player.inv, sel: player.sel, spawn: player.spawn, flying: player.flying, armor: player.armor},
      adv: [...game.adv], adventure: adv.serialize(), rewards: null,
      gen: nextGen, demoFrostlingDead: game.demoFrostlingDead === true,
      trial: trialSnap, tour: null, journal: null, winterLandmarks: null, exploration: null, played: 0,
    };
  } catch (e) { return {ok: false, reason: 'build', receiptOk, markerOk}; }
  let worldOk = false;
  try { saveWorldSafely(storage, currentId, data); worldOk = true; game.saveGen = nextGen; } catch {}
  if (writesSignals && (!receiptOk || !markerOk)) {
    try {
      const a = adv.serialize?.() || {};
      if (!receiptOk) writeProgressReceipt(storage, currentId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: game.saveGen || 0});
      if (!markerOk) writeLastPlayed(storage, currentId);
      receiptOk = true; markerOk = true;
    } catch {}
  }
  if (worldOk) {
    const idx = loadIndex(storage).filter((w) => w.id !== currentId);
    idx.push({id: currentId, name: currentName, date: Date.now(), mode: 's', played: 0, demo: currentName === 'Guided Adventure'});
    saveIndex(storage, idx);
  }
  const saveOk = worldOk && (!writesSignals || (receiptOk && markerOk));
  return {ok: saveOk, worldOk, receiptOk, markerOk, reason: saveOk ? null : 'receipt-marker', gen: game.saveGen};
}
function gluePersistReceipt27(ctx, storage, currentId, tabToken) {
  const {game, player, adv} = ctx;
  if (!currentId) return;
  if (!ownsWorld(storage, currentId, tabToken)) return;
  if (globalThis.document.hidden) return;
  if (!isActiveTab(storage, tabToken)) return;
  try {
    const a = adv.serialize?.() || {};
    writeProgressReceipt(storage, currentId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
      shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: game.saveGen || 0});
  } catch {}
}
// main.js startGame load (round 27): claim ownership + active tab,
// marker at load (visible tabs only), generation-scoped receipt merge,
// demo-dead + saveGen restore, post-merge receipt rewrite.
function glueLoadWorld27(storage, worldId, tabToken) {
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
  // Post-merge rewrite: the merged state is the new baseline.
  if (!globalThis.document.hidden && isActiveTab(storage, tabToken)) {
    try {
      const a = adv.serialize?.() || {};
      writeProgressReceipt(storage, worldId, {level: a.level || 1, xp: a.xp || 0, kills: a.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: save.gen || 0});
    } catch {}
  }
  const ctx = {world, game, player, adv, toasts};
  game.saveGame = (manual) => glueSaveGame27(ctx, storage, worldId, 'Guided Adventure', !!manual, tabToken);
  game.persistProgressReceipt = () => gluePersistReceipt27(ctx, storage, worldId, tabToken);
  return ctx;
}
// main.js Continue handler + startGame load, replicated (fresh module
// instance = page reload). The tab token is the new page load's token.
function glueContinue27(storage, tabToken) {
  const last = readLastPlayed(storage);
  const id = resolveResumeWorld({index: loadIndex(storage), lastPlayedId: last,
    hasSave: (wid) => { try { return !!loadWorldSafely(storage, wid).world; } catch { return false; } },
    receiptDate: (wid) => readProgressReceiptDate(storage, wid)});
  if (!id) return {id: null};
  const ctx = glueLoadWorld27(storage, id, tabToken);
  if (!ctx) return {id: null};
  const s = progressOf(ctx.adv, ctx.player);
  return {id, demoDead: ctx.game.demoFrostlingDead, saveGen: ctx.game.saveGen, ...s};
}
let freshCounter = 0;
function startFreshDemo27(storage, tabToken, {saveAtStart = true} = {}) {
  const {world} = buildDemoWorld();
  const {game, toasts} = makeGameStub(world, null);
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  const adv = makeAdventure(game);
  game.worldId = 'w' + Date.now().toString(36) + (freshCounter++).toString(36);
  game.worldName = 'Guided Adventure';
  adv.load(null, null);
  game.demoFrostlingDead = false;
  game.saveGen = 0;
  // startGame (round 26/27): claim ownership + active tab + write the
  // marker at creation, before any save.
  claimWorldOwner(storage, game.worldId, tabToken);
  claimActiveTab(storage, tabToken);
  if (!globalThis.document.hidden) writeLastPlayed(storage, game.worldId);
  const ctx = {world, game, player, adv, toasts};
  game.saveGame = (manual) => glueSaveGame27(ctx, storage, game.worldId, 'Guided Adventure', !!manual, tabToken);
  game.persistProgressReceipt = () => gluePersistReceipt27(ctx, storage, game.worldId, tabToken);
  // New Demo toasts its new world id (round 27), like Continue does.
  toasts.push('New demo world "Guided Adventure" …' + String(game.worldId).slice(-6) +
    ' (marker …' + String(readLastPlayed(storage) || '').slice(-6) + ')');
  if (saveAtStart) game.saveGame(false);
  return ctx;
}
// A REAL demo Frostling (leashed, level 1, demo:true) at the spawn,
// killed the way the player kills it: sword damage through Mob.hurt.
function spawnDemoMob(ctx) {
  const {game, player} = ctx;
  const mob = new Mob(game, 'frostling', player.spawn.x + 3, player.spawn.y + 1, player.spawn.z,
    {level: 1, demo: true, leash: {x: player.spawn.x + 3, z: player.spawn.z, r: 6}});
  game.mobs.push(mob);
  return mob;
}
function killMob(mob, byPlayer) {
  mob.hurt(99, mob.x, mob.z, byPlayer);
}
// Adventure-only kill (no Mob instance): the round-26 helper.
function killDemoFrostling(ctx) {
  ctx.adv.monsterDefeated({sp: {iceNative: true}, kind: 'frostling', level: 1, trialId: null}, true);
}
// Seed an older demo world directly (no World build — the save object
// is the shape loadWorldSafely validates). All seeds share the name
// 'Guided Adventure' and the demo seed, like the live storage: the
// resume path must tell them apart by id + marker, never by name.
const DEMO_SEED = [...'CLAY-LOFI-ADVENTURE'].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);
function seedOldWorldLite(storage, id, {xp = 51, kills = 3, shards = 1, level = 1, date = 1000, receiptDate = null, gen = null, demoDead = null} = {}) {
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
  if (gen !== null) save.gen = gen;
  if (demoDead !== null) save.demoFrostlingDead = demoDead;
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

// --- Bug 2: receipt generation scoping ---
test('round-27 receiptAppliesToSave — a receipt only covers progress earned since the last save', () => {
  assert.equal(receiptAppliesToSave({gen: 3}, 3), true, 'same generation applies (a kill after that save)');
  assert.equal(receiptAppliesToSave({gen: 4}, 3), true, 'a newer receipt applies (the save it accompanies failed to land)');
  assert.equal(receiptAppliesToSave({gen: 2}, 3), false, 'an older receipt is stale and must be ignored');
  assert.equal(receiptAppliesToSave({gen: 0}, 3), false, 'an earlier session’s receipt (51/3/1) never resurrects over a gen-3 save');
  assert.equal(receiptAppliesToSave({}, 0), true, 'legacy receipts and legacy saves both carry gen 0 — old saves keep merging');
  assert.equal(receiptAppliesToSave({}, 1), false, 'a legacy receipt is stale against a gen-1 save');
  assert.equal(receiptAppliesToSave(null, 1), false, 'no receipt means no merge');
  assert.equal(receiptAppliesToSave({gen: 1}, undefined), true, 'a receipt against a legacy (gen-less) save applies');
});

test('round-27 bug 2 — a stale receipt (51/3/1, gen 0) is ignored over a current save (16/1/1, gen 1)', () => {
  const storage = fakeStorage();
  seedOldWorldLite(storage, 'wDEMO', {xp: 16, kills: 1, shards: 1, gen: 1});
  // The earlier session's receipt, still in storage: 51/3/1, gen 0.
  storage.setItem('vc_receipt_wDEMO', JSON.stringify({level: 1, xp: 51, kills: 3, shards: 1, gen: 0, date: 1000}));
  writeLastPlayed(storage, 'wDEMO');
  const ctx = glueLoadWorld27(storage, 'wDEMO', 'tabA');
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 16, kills: 1, shards: 1},
    'the stale 51/3/1 receipt must not resurrect over the gen-1 save');
  // The post-merge rewrite consumed the stale receipt: it now holds
  // the loaded values at the save's generation.
  const after = readProgressReceipt(storage, 'wDEMO');
  assert.equal(after.xp, 16, 'the rewrite replaces the stale receipt with the merged values');
  assert.equal(after.gen, 1, 'the rewritten receipt is at the save’s generation');
  // A second reload with no new progress stays exact — the stale
  // progress cannot re-apply.
  const again = glueContinue27(storage, 'tabB');
  assert.deepEqual(
    {level: again.level, xp: again.xp, kills: again.kills, shards: again.shards},
    {level: 1, xp: 16, kills: 1, shards: 1}, 'the second reload is exact too');
});

test('round-27 bug 2 toggle-off — the same stale receipt DOES resurrect when merged without the generation check', () => {
  const storage = fakeStorage();
  seedOldWorldLite(storage, 'wDEMO', {xp: 16, kills: 1, shards: 1, gen: 1});
  storage.setItem('vc_receipt_wDEMO', JSON.stringify({level: 1, xp: 51, kills: 3, shards: 1, gen: 0, date: 1000}));
  // The old load path: adventure.load with the raw receipt, no gen check.
  const {world: save} = loadWorldSafely(storage, 'wDEMO');
  const {world} = buildDemoWorld();
  const {game} = makeGameStub(world, null);
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  if (save?.player?.inv) player.inv = save.player.inv;
  const adv = makeAdventure(game);
  adv.load(save?.adventure, readProgressReceipt(storage, 'wDEMO'));
  assert.deepEqual(progressOf(adv, player), {level: 1, xp: 51, kills: 3, shards: 1},
    'without the generation check the stale receipt resurrects 51/3/1 — this is the bug the check closes');
});

test('round-27 bug 2 — the live discriminator: kill (32/2/2, no manual save) -> reload -> Continue is exact, never 51/3/1', () => {
  const storage = fakeStorage();
  const ctx = startFreshDemo27(storage, 'tabA');
  killDemoFrostling(ctx);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 16, kills: 1, shards: 1});
  const saved = ctx.game.saveGame(true); // Menu -> Save World
  assert.equal(saved.ok, true, 'Menu Save World succeeds');
  // The earlier session's stale receipt, still in storage for this id.
  storage.setItem('vc_receipt_' + ctx.game.worldId,
    JSON.stringify({level: 1, xp: 51, kills: 3, shards: 1, gen: 0, date: 1000}));
  // The second kill: the demo Frostling respawned (bug 1 is fixed
  // separately — here the kill path is what matters), no manual save.
  killDemoFrostling(ctx);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 32, kills: 2, shards: 2},
    'the second kill is 32/2/2 in live progress');
  // Reload = a fresh page load (new tab token) + Continue.
  const resumed = glueContinue27(storage, 'tabB');
  assert.equal(resumed.id, ctx.game.worldId, 'Continue resolves the fresh world');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 32, kills: 2, shards: 2}, 'the kill survives the reload exactly — never 51/3/1');
});

test('round-27 bug 2 — a stale receipt written AFTER the kill cannot resurrect either (no phantom, kill survives via the save)', () => {
  const storage = fakeStorage();
  const ctx = startFreshDemo27(storage, 'tabA');
  killDemoFrostling(ctx);
  ctx.game.saveGame(true);
  killDemoFrostling(ctx);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 32, kills: 2, shards: 2});
  // A stale tab's receipt write racing after the kill, for the same id.
  storage.setItem('vc_receipt_' + ctx.game.worldId,
    JSON.stringify({level: 1, xp: 51, kills: 3, shards: 1, gen: 0, date: 9999}));
  const resumed = glueContinue27(storage, 'tabB');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 32, kills: 2, shards: 2}, 'the gen-0 stale receipt is ignored; the save carries 32/2/2');
});

test('round-27 bug 2 — kill carried by the receipt alone (world write fails) still survives the reload', () => {
  const base = fakeStorage();
  const storage = quotaStorage(base);
  const ctx = startFreshDemo27(storage, 'tabA');
  killDemoFrostling(ctx);
  ctx.game.saveGame(true); // manual save lands: world 16/1/1
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 16, kills: 1, shards: 1});
  // The second kill's world write fails (quota) — only the receipt
  // (gen = current save generation) carries the kill.
  storage.blockBig = true;
  killDemoFrostling(ctx);
  storage.blockBig = false;
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 32, kills: 2, shards: 2});
  const resumed = glueContinue27(storage, 'tabB');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 32, kills: 2, shards: 2}, 'the receipt (same generation as the save) restores the kill');
});

test('round-27 bug 2 — a stale tab cannot move the marker or stamp a receipt (active-tab gate)', () => {
  const storage = fakeStorage();
  seedOldWorldLite(storage, 'wOLD', {xp: 51, kills: 3, shards: 1});
  // The stale tab loaded the OLD world FIRST (an earlier session);
  // the live tab starts the fresh demo AFTER it, claiming the token.
  const stale = glueLoadWorld27(storage, 'wOLD', 'tabSTALE');
  assert.equal(stale.game.worldId, 'wOLD');
  const ctx = startFreshDemo27(storage, 'tabA'); // live tab, fresh demo
  killDemoFrostling(ctx);
  ctx.game.saveGame(true);
  killDemoFrostling(ctx);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 32, kills: 2, shards: 2});
  assert.equal(readLastPlayed(storage), ctx.game.worldId, 'the marker points at the live world');
  // The stale tab's 30 s autosave fires now — through the glue, so
  // the gate is what must stop it.
  const staleSave = stale.game.saveGame(false);
  assert.equal(staleSave.worldOk, true, 'the stale tab still saves its OWN world data');
  assert.equal(readLastPlayed(storage), ctx.game.worldId,
    'the stale tab’s autosave must not move the marker to its world');
  const liveReceipt = readProgressReceipt(storage, ctx.game.worldId);
  assert.equal(liveReceipt.xp, 32, 'the stale tab must not touch the live world’s receipt');
  assert.equal(liveReceipt.kills, 2);
  // And its kill-time receipt write is blocked too.
  stale.adv.monsterDefeated({sp: {iceNative: true}, kind: 'frostling', level: 1, trialId: null}, true);
  assert.equal(readLastPlayed(storage), ctx.game.worldId, 'a stale kill must not move the marker either');
  const resumed = glueContinue27(storage, 'tabB');
  assert.equal(resumed.id, ctx.game.worldId, 'Continue still resolves the live world');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 32, kills: 2, shards: 2}, 'the live world’s progress is exact');
});

test('round-27 bug 2 — New Demo toasts its new world id (main.js)', () => {
  assert.match(mainSrc, /New demo world "Guided Adventure"/,
    'New Demo toasts the new world id so the live test can compare it with Continue’s toast');
  assert.match(mainSrc, /String\(currentId\)\.slice\(-6\)/,
    'the toast shows the id suffix, like reportResume does');
});

test('round-27 bug 2 — the active-tab helpers (progress-receipt.js)', () => {
  const storage = fakeStorage();
  assert.equal(isActiveTab(storage, 'tabA'), true, 'no recorded token: fail-open, the caller is active');
  assert.equal(claimActiveTab(storage, 'tabA'), true);
  assert.equal(readActiveTab(storage), 'tabA');
  assert.equal(isActiveTab(storage, 'tabA'), true, 'the claiming tab is active');
  assert.equal(isActiveTab(storage, 'tabB'), false, 'any other tab is not active');
  assert.equal(claimActiveTab(storage, 'tabB'), true, 'the newest claim wins');
  assert.equal(isActiveTab(storage, 'tabA'), false, 'the old tab lost the token');
  assert.equal(isActiveTab(storage, 'tabB'), true);
});

// --- Bug 1: the demo Frostling stays dead ---
test('round-27 bug 1 — a player-killed demo Frostling sets the dead flag; other deaths do not', () => {
  const storage = fakeStorage();
  const ctx = startFreshDemo27(storage, 'tabA');
  assert.equal(ctx.game.demoFrostlingDead, false, 'a fresh demo starts with the Frostling alive');
  // A NON-demo Frostling killed by the player: no flag.
  const wild = new Mob(ctx.game, 'frostling', ctx.player.spawn.x + 5, ctx.player.spawn.y + 1, ctx.player.spawn.z, {level: 1});
  ctx.game.mobs.push(wild);
  killMob(wild, true);
  assert.equal(ctx.game.demoFrostlingDead, false, 'a wild Frostling’s death does not set the demo flag');
  // A demo Frostling that dies to the ENVIRONMENT (lava/fall): no flag,
  // so the demo keeps its first fight if the Frostling dies unseen.
  const unlucky = spawnDemoMob(ctx);
  killMob(unlucky, false);
  assert.equal(ctx.game.demoFrostlingDead, false, 'an environmental death does not set the demo flag');
  // The real demo kill: sword damage, by the player.
  const demo = spawnDemoMob(ctx);
  assert.equal(demo.isDemoFrostling, true, 'the spawned demo Frostling carries the demo flag');
  killMob(demo, true);
  assert.equal(ctx.game.demoFrostlingDead, true, 'the player kill sets the dead flag');
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 32, kills: 2, shards: 2},
    'both kills paid (wild + demo); the flag is the only difference');
});

test('round-27 bug 1 — kill -> save -> reload -> Continue: no live demo Frostling, values exact', () => {
  const storage = fakeStorage();
  const ctx = startFreshDemo27(storage, 'tabA');
  const demo = spawnDemoMob(ctx);
  killMob(demo, true);
  assert.equal(ctx.game.demoFrostlingDead, true);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 16, kills: 1, shards: 1});
  const saved = ctx.game.saveGame(true); // Menu -> Save World
  assert.equal(saved.ok, true, 'Menu Save World succeeds');
  // The save data itself carries the dead flag…
  const {world: save} = loadWorldSafely(storage, ctx.game.worldId);
  assert.equal(save.demoFrostlingDead, true, 'the world save records the dead Frostling');
  // …and so does the receipt.
  assert.equal(readProgressReceipt(storage, ctx.game.worldId).demoDead, true, 'the receipt records the dead Frostling');
  // Reload + Continue: the flag is restored, so onWorldReady places nothing.
  const resumed = glueContinue27(storage, 'tabB');
  assert.equal(resumed.id, ctx.game.worldId, 'Continue resolves the fresh world');
  assert.equal(resumed.demoDead, true, 'the dead flag survives the reload');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 16, kills: 1, shards: 1}, 'values exact — and no Frostling to re-kill for another +16');
});

test('round-27 bug 1 — kill with no manual save: the receipt alone keeps the Frostling dead on reload', () => {
  const base = fakeStorage();
  const storage = quotaStorage(base);
  const ctx = startFreshDemo27(storage, 'tabA');
  const demo = spawnDemoMob(ctx);
  // The kill’s world write fails (quota) — only the receipt (with the
  // demo-dead flag) carries the kill.
  storage.blockBig = true;
  killMob(demo, true);
  storage.blockBig = false;
  assert.equal(ctx.game.demoFrostlingDead, true, 'the flag is set in memory');
  assert.equal(readProgressReceipt(storage, ctx.game.worldId).demoDead, true, 'the receipt carries the dead flag');
  const resumed = glueContinue27(storage, 'tabB');
  assert.equal(resumed.demoDead, true, 'the dead flag survives the reload via the receipt alone');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 16, kills: 1, shards: 1}, 'the kill survives too');
});

test('round-27 bug 1 — the spawn gate and the kill flag (source)', () => {
  assert.match(flurrySrc, /if\(isDemoWorld&&!p\.creative&&!game\.demoFrostlingDead\)/,
    'onWorldReady never (re)places a demo Frostling while the dead flag is set');
  assert.match(flurrySrc, /\{level:1,demo:true,leash:/,
    'the placed demo Frostling is marked demo:true');
  assert.match(mobsSrc, /this\.isDemoFrostling=!!options\.demo;/,
    'Mob stores the demo flag from its spawn options');
  assert.match(mobsSrc, /if \(byPlayer && this\.isDemoFrostling\) g\.demoFrostlingDead = true;/,
    'Mob.die sets the dead flag on a player kill');
  assert.match(mainSrc, /gen: nextGen, demoFrostlingDead: game\.demoFrostlingDead === true,/,
    'saveGame persists the dead flag in the world save');
  assert.match(mainSrc, /game\.demoFrostlingDead = save/,
    'startGame restores the dead flag from the save / receipt');
});

// --- Bug 3: one shared navigation display ---
test('round-27 bug 3 — navDisplayFromSnapshot: one computation, one value', () => {
  assert.equal(navDisplayFromSnapshot(null), null, 'no snapshot means no display');
  assert.equal(navDisplayFromSnapshot({target: null, bearing: {distance: 1, angle: 0}}), null);
  assert.equal(navDisplayFromSnapshot({target: {name: 'Frostling'}, bearing: {distance: 1, angle: NaN}}), null);
  const d = navDisplayFromSnapshot({target: {name: 'Frostling', x: 1, z: 0}, bearing: {distance: 1, angle: -0.5}});
  assert.equal(d.name, 'Frostling');
  assert.equal(d.distance, 1);
  assert.equal(d.dir.turn, 'Right', 'angle -0.5 is Right');
  assert.equal(d.dir.arrow, '→');
  const ahead = navDisplayFromSnapshot({target: {name: 'Frostling'}, bearing: {distance: 2, angle: 0}});
  assert.equal(ahead.dir.turn, 'Ahead');
  assert.equal(ahead.dir.arrow, '↑');
});

test('round-27 bug 3 — pill and minimap agree at EVERY step across the Ahead/Right boundary', () => {
  // The player stands still, facing north (yaw 0); one Frostling walks
  // across the Ahead/Right sector boundary (bearing angle -0.22) in
  // small steps, as a mob bobbing on the flank does live. At each step
  // the pill and the minimap render from ONE navDisplayFromSnapshot —
  // the round-27 wiring — so they must agree on turn, arrow and
  // distance at every step, even on the boundary itself.
  const player = {x: 0, z: 0, yaw: 0};
  const pillLabel = (d) => d.distance + ' blocks · ' + d.dir.turn;
  const miniLabel = (d) => d.name + ' · ' + d.dir.arrow + ' ' + d.distance + 'b';
  let sawBoundary = false;
  for (let angle = -0.35; angle <= -0.09; angle += 0.01) {
    const target = {name: 'Frostling', x: -Math.sin(angle) * 1, z: -Math.cos(angle) * 1};
    const snap = {target, bearing: directionTo(player.x, player.z, target.x, target.z, player.yaw)};
    const d = navDisplayFromSnapshot(snap);
    assert.ok(d, 'a display exists at angle ' + angle.toFixed(2));
    // The two renderings read the same object: same turn, same arrow.
    assert.equal(d.dir.turn, navDirection(snap.bearing.angle).turn, 'same sector at ' + angle.toFixed(2));
    assert.ok(pillLabel(d).includes(d.dir.turn) && miniLabel(d).includes(d.dir.arrow),
      'pill and minimap render the same display at ' + angle.toFixed(2));
    if (Math.abs(angle + 0.22) < 0.011) sawBoundary = true;
  }
  assert.ok(sawBoundary, 'the sweep crossed the -0.22 boundary');
});

test('round-27 bug 3 toggle-off — two independent bearings CAN disagree on the boundary (the old wiring)', () => {
  // The old wiring: the pill measures at one moment, the minimap at
  // another, the mob moving between them. Step the mob across the
  // boundary and measure TWICE per step — the two independent samples
  // must disagree at least once, or this test could not detect the bug.
  const player = {x: 0, z: 0, yaw: 0};
  let disagreements = 0;
  for (let angle = -0.35; angle <= -0.09; angle += 0.005) {
    const t1 = {x: -Math.sin(angle) * 1, z: -Math.cos(angle) * 1};
    const t2 = {x: -Math.sin(angle + 0.01) * 1, z: -Math.cos(angle + 0.01) * 1};
    const dir1 = navDirection(directionTo(player.x, player.z, t1.x, t1.z, player.yaw).angle).turn;
    const dir2 = navDirection(directionTo(player.x, player.z, t2.x, t2.z, player.yaw).angle).turn;
    if (dir1 !== dir2) disagreements++;
  }
  assert.ok(disagreements > 0, 'independent samples straddling the boundary disagree — the old wiring could show pill Ahead / minimap Right');
});

test('round-27 bug 3 — the pill writes the shared display, the minimap renders it (source)', () => {
  assert.match(explorerMapCoreSrc, /export function navDisplayFromSnapshot\(snapshot\)/,
    'the shared display helper exists in explorer-map-core.js');
  assert.match(explorerMapSrc, /navDisplay=navDisplayFromSnapshot\(\{target,bearing\}\)/,
    'updateNavigation computes the shared display once per frame from the pill’s live bearing');
  assert.match(explorerMapSrc, /const navD = navDisplay \|\| navDisplayFromSnapshot\(chooseNavSnapshot\(/,
    'drawMini computes the shared display once and reuses it for the ring (round 32: the label is no longer rendered here)');
  assert.match(explorerMapSrc, /const liveDest=navD\?\.target\|\|null;/,
    'the minimap ring tracks the shared display');
  // Round 32: the minimap label is no longer rendered by drawMini
  // at all — it was a second writer on a 0.22 s tick that left the
  // two visible labels one tick apart on a nearest-mob side flip
  // (round-31 re-test run B). updateNavigation writes it every
  // frame, in the same call as the pill text, from the same
  // navDisplay.
  assert.doesNotMatch(explorerMapSrc, /const live=navD\?\.target\|\|null;/,
    'drawMini no longer renders the minimap label from the shared display (round 32: updateNavigation owns it)');
  assert.match(explorerMapSrc, /miniLabel\.textContent=miniText/,
    'updateNavigation writes the minimap label from the shared navDisplay');
  assert.match(explorerMapSrc, /navDisplay=null;nav\.hidden=true;(\s*if\(mini\)mini\.setAttribute\('aria-label','Expand world map'\);)?\s*drawMini\(\);/,
    'stopNavigation clears the shared display (and resets the minimap aria-label, round 29)');
});

// --- Round-27 cache-bust: every pin equals the version derived from index.html ---
// The version is NEVER hard-coded here: it is derived from the index.html
// entry pin by tests/cache-bust-version.mjs (round-23 rule), so a version
// bump touches index.html + js/*.js and nothing else. A hard-coded '27'
// here was the round-22 failure mode (86 stale assertions blocking CI).
test('round-27 imports are cache-busted at the version derived from index.html', () => {
  const entry = html.match(/js\/main\.js\?v=(\d+)/);
  assert.ok(entry, 'index.html pins js/main.js?v=N');
  assert.equal(CACHE_BUST_VERSION, entry[1], 'the derived version is the entry pin');
  assert.match(CACHE_BUST_VERSION, /^[1-9]\d*$/, 'the entry pin is a positive version number');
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
  // The round-27 modules are imported at the current pin.
  assert.match(mainSrc, pinRegex("from './progress-receipt.js", "'"),
    'main.js imports progress-receipt.js at the current pin');
  assert.match(mainSrc, pinRegex("from './resume-world.js", "'"),
    'main.js imports resume-world.js at the current pin');
  assert.match(explorerMapSrc, pinRegex("from './explorer-map-core.js", "'"),
    'explorer-map.js imports explorer-map-core.js at the current pin');
});
