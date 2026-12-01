// Round 28 — fix the three round-27 live failures (live re-test
// 2026-11-30 19:37-20:12 WAT, ?v=27, 34 min).
//
// Bug A (first Continue after a fresh New Demo resumes the WRONG
// world): fresh demo kill -> 16/1/1, Menu Save World ("World saved";
// Load Game count stayed 22, round 26 it incremented 20->21), reload
// -> Continue -> LV2 12/76, 4 creatures, 2 shards — the 7h4m round-26
// leftover, top of Load Game. The save itself was intact (Load Game
// restored it exactly); the repeat save->reload->Continue PASSED, so
// first-resume-only. Root cause (three holes, all fixed):
//   (a) A manual Save World never re-claimed the active-tab token:
//       a stale tab that re-entered its world after the fresh tab's
//       startGame steals the token in startGame, so the fresh tab's
//       manual save computed writesSignals=false and SILENTLY skipped
//       the marker + receipt while still reporting "World saved"
//       (saveOk was `worldOk && (!writesSignals || ...)`), so the
//       marker stayed on the old world and Continue resolved it.
//       Fix: a manual save re-claims the active tab first (autosaves
//       must NOT re-claim, or a stale tab's autosave would steal it).
//   (b) A stale tab's autosave re-dated its (older, richer) world on
//       every save, keeping it permanently newest / top of Load Game
//       and the no-marker fallback pick. Fix: the index date only
//       moves when the saving tab writes signals; a stale tab's save
//       keeps its world's date (and still lists a world with no entry).
//   (c) A failed index write was silent (saveIndex's return ignored),
//       so a world could land but be invisible in Load Game while the
//       UI said "World saved". Fix: the index write is part of saveOk
//       and saveGame returns saveOk, so the banner + no toast say so.
//       Plus a verify-and-retry: two tabs read-modify-write the shared
//       index and the second writer drops the first's entry — the push
//       is verified and re-pushed once if the entry is missing.
//   Also: prime() re-asserts the marker + active token after async
//   world-gen, closing the window between startGame and play.
//
// Bug B (New Demo toast never observed): in two fresh starts no toast
// appeared in the immediate post-click view, unlike Continue's.
// Root cause: the toast fired in prime() AFTER async world-gen (up to
// 2000 rAF frames of chunk meshing), so the tester had already taken
// the post-click screenshot, and it faded in 3.5 s before the next
// one. Fix: the toast fires SYNCHRONOUSLY in the bNewDemo click
// handler (startGame sets currentId and writes the marker
// synchronously), and is removed from prime(). Also: the Continue
// toast now says whether the resolved id and the marker id MATCH or
// are DIFFERENT, so even a truncated quote settles it (the round-27
// report quoted only the head `…3m2twp` for all three Continues).
//   Round 29 (live re-test 2026-11-30 20:58-21:22 WAT, ?v=28): the
//   synchronous click-time toast STILL never appeared in the
//   immediate post-click view, twice — the toast lives 3.2 s and the
//   fresh world's chunk meshing takes ~7 s, so it expired before the
//   first post-load view, while the welcome toasts fired at
//   world-ready WERE seen. Fix: the toast fires in prime()'s tail,
//   at world-ready, replacing the generic welcome line for demo
//   worlds (the flurry welcome toast still shows), and ui.toast
//   takes a duration so test-critical toasts stay up 8 s. The
//   startFreshDemo28 helper below models the new flow: the click
//   fires no toast; worldReady28 fires it once.
//
// Bug C (trial engagement regressed on the both-mobs criterion):
// clean stand-still run — one Frostling 1 block directly in front,
// the other stayed 7–10 blocks ahead, under trees, STATIONARY at
// 15 s AND 30 s, never closing to within ~2 blocks. Timing passed
// (survived >30 s, died ~55–65 s; HP 24→19→14→3 per ~15 s, only the
// close mob hitting). Investigation: the manager's "in front" check
// is NOT bearing-only (it requires dist < 2.5 AND dot > 0.3 AND clear
// melee LOS), so a distant-ahead mob DOES trigger a rescue after 12 s
// — and Node sims at 1.5 fps with the live door stance pass at every
// geometry (the mob walks in on its own). The failure is downstream:
// the rescue lands at 3.2–6.0 blocks and the mob must still WALK in,
// and a mob whose walk stalls on trees/terrain never counts as front
// within 30 s even though every rescue fires. Fix: trial rescues land
// CLOSE — a new 2.6-block ring (round 38; was 2.2), tried first,
// inside the <2.9-block front definition with a clear swing line — so
// a rescued mob IS the fight immediately instead of a walk-in that may
// never arrive. Only trial rescues use the close ring; a wild mob keeps
// the standard rings. The hold-front logic (round 26) is untouched.
//
// MINOR (minimap/nav distances differed by 1 block, direction agreed
// 12/12): the pill updates every frame but drawMini only runs every
// 0.22 s, so a mob walking across a rounding boundary leaves the
// minimap label 1 block stale. Fix: updateNavigation refreshes the
// minimap label every frame from the same shared navDisplay.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
  hidden: false,
};
globalThis.requestAnimationFrame = () => 0;

import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {createTrialFrontManager} from '../js/trial-front-manager.js';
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
const managerSrc = readFileSync('js/trial-front-manager.js', 'utf8');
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
function saveIndex(storage, a) { try { storage.setItem(IDX_KEY, JSON.stringify(a)); return true; } catch { return false; } }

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

// --- Round-28 glue: main.js saveGame / persistProgressReceipt /
// startGame load / Continue, replicated in effect (round-28 rules:
// a manual save re-claims the active tab; the index date only moves
// for the active tab; a failed index write fails the save; the index
// push is verified and re-pushed once; the New Demo toast fires
// synchronously with a match note; generation-scoped receipt,
// active-tab gate on the shared signals, demo-dead flag in save +
// receipt, post-merge receipt rewrite — all carried over from
// round 27). ---
function glueSaveGame28(ctx, storage, currentId, currentName, manual, tabToken) {
  const {game, world, player, adv} = ctx;
  if (!game.world || !currentId) return {ok: false, reason: 'no-world'};
  if (!ownsWorld(storage, currentId, tabToken)) return {ok: false, reason: 'not-owner'};
  // Round 28 (Bug A): a manual save re-claims the active tab.
  // Autosaves must NOT re-claim.
  if (manual) { try { claimActiveTab(storage, tabToken); } catch {} }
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
  // Round 28 (Bug A): the index date only moves for the active tab;
  // a failed index write fails the save; the push is verified and
  // re-pushed once if a cross-tab lost update dropped the entry.
  let indexOk = true;
  if (worldOk) {
    const prevEntry = loadIndex(storage).find((w) => w.id === currentId);
    const idxDate = writesSignals ? Date.now() : (prevEntry ? prevEntry.date : Date.now());
    const pushIndex = () => {
      const idx = loadIndex(storage).filter((w) => w.id !== currentId);
      idx.push({id: currentId, name: currentName, date: idxDate, mode: 's', played: 0, demo: currentName === 'Guided Adventure'});
      return saveIndex(storage, idx);
    };
    indexOk = pushIndex();
    if (indexOk && !loadIndex(storage).some((w) => w.id === currentId)) indexOk = pushIndex();
  }
  const saveOk = worldOk && indexOk && (!writesSignals || (receiptOk && markerOk));
  return {ok: saveOk, worldOk, receiptOk, markerOk, indexOk, writesSignals, reason: saveOk ? null : 'receipt-marker-index', gen: game.saveGen};
}
function gluePersistReceipt28(ctx, storage, currentId, tabToken) {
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
// main.js startGame load (round 28): claim ownership + active tab,
// marker at load (visible tabs only), generation-scoped receipt merge,
// demo-dead + saveGen restore, post-merge receipt rewrite — plus
// prime()'s re-assert of the marker + active token after world-gen
// (same operations, so the load already covers it).
function glueLoadWorld28(storage, worldId, tabToken) {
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
  const ctx = {world, game, player, adv, toasts};
  game.saveGame = (manual) => glueSaveGame28(ctx, storage, worldId, 'Guided Adventure', !!manual, tabToken);
  game.persistProgressReceipt = () => gluePersistReceipt28(ctx, storage, worldId, tabToken);
  return ctx;
}
// main.js Continue handler + startGame load, replicated (fresh module
// instance = page reload). The tab token is the new page load's token.
function glueContinue28(storage, tabToken) {
  const last = readLastPlayed(storage);
  const id = resolveResumeWorld({index: loadIndex(storage), lastPlayedId: last,
    hasSave: (wid) => { try { return !!loadWorldSafely(storage, wid).world; } catch { return false; } },
    receiptDate: (wid) => readProgressReceiptDate(storage, wid)});
  if (!id) return {id: null, marker: last};
  const ctx = glueLoadWorld28(storage, id, tabToken);
  if (!ctx) return {id: null, marker: last};
  const s = progressOf(ctx.adv, ctx.player);
  return {id, marker: last, demoDead: ctx.game.demoFrostlingDead, saveGen: ctx.game.saveGen, ...s};
}
let freshCounter = 0;
function startFreshDemo28(storage, tabToken, {saveAtStart = true} = {}) {
  const {world} = buildDemoWorld();
  const {game, toasts} = makeGameStub(world, null);
  const player = makePlayer(game, {x: 0, y: 60, z: 0});
  const adv = makeAdventure(game);
  game.worldId = 'w' + Date.now().toString(36) + (freshCounter++).toString(36);
  game.worldName = 'Guided Adventure';
  adv.load(null, null);
  game.demoFrostlingDead = false;
  game.saveGen = 0;
  // startGame (round 26/27/28): claim ownership + active tab + write
  // the marker at creation, before any save.
  claimWorldOwner(storage, game.worldId, tabToken);
  claimActiveTab(storage, tabToken);
  if (!globalThis.document.hidden) writeLastPlayed(storage, game.worldId);
  const ctx = {world, game, player, adv, toasts};
  game.saveGame = (manual) => glueSaveGame28(ctx, storage, game.worldId, 'Guided Adventure', !!manual, tabToken);
  game.persistProgressReceipt = () => gluePersistReceipt28(ctx, storage, game.worldId, tabToken);
  // Round 29: the click fires NO toast. The round-28 synchronous
  // toast expired during the ~7 s world-gen (toasts live 3.2 s) and
  // was never seen in the tester's first post-load view. The toast
  // fires at world-ready instead — see worldReady28 below, which
  // models prime()'s tail.
  if (saveAtStart) game.saveGame(false);
  return ctx;
}
// prime()'s tail for a fresh demo (round 29): the New Demo toast
// fires at world-ready, in place of the generic welcome line, with
// the same match note as Continue's toast. The flurry welcome toast
// (onWorldReady) still shows, so the 3-toast stack is not evicted.
function worldReady28(ctx, storage) {
  const {game, toasts} = ctx;
  const newMarker = readLastPlayed(storage) || '';
  toasts.push('New demo world "Guided Adventure" …' + String(game.worldId).slice(-6) +
    ' (marker …' + String(newMarker).slice(-6) + (newMarker === game.worldId ? ' — match)' : ' — DIFFERENT)'));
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

// --- Bug A: first Continue after a fresh New Demo resolves the WRONG world ---
test('round-28 bug A — the live sequence: older richer world + fresh demo + kill + stale tab re-enters + manual save + reload + Continue resolves the FRESH world', () => {
  const storage = fakeStorage();
  // The round-26 leftover: LV2, 12/76 XP, 4 creatures, 2 shards, 7h4m.
  seedOldWorldLite(storage, 'wOLD', {level: 2, xp: 12, kills: 4, shards: 2, date: 1000, receiptDate: 1000, gen: 5});
  assert.equal(loadIndex(storage).length, 1, 'one old world listed');

  // Fresh tab: New Demo (startGame) + creation autosave (prime's saveGame).
  const ctx = startFreshDemo28(storage, 'tabFRESH');
  assert.equal(readLastPlayed(storage), ctx.game.worldId, 'marker points at the fresh demo after startGame');
  assert.equal(loadIndex(storage).length, 2, 'creation autosave lists the fresh demo');
  assert.equal(ctx.toasts.length, 0, 'the click fires no toast (round 29: it expired during world-gen)');
  worldReady28(ctx, storage);
  assert.equal(ctx.toasts.length, 1, 'world-ready fires the New Demo toast once');
  assert.match(ctx.toasts[0], /New demo world "Guided Adventure"/, 'the toast names the new world');

  // Kill the demo Frostling: 16/1/1, demo Frostling dead.
  killDemoFrostling(ctx);
  assert.deepEqual(progressOf(ctx.adv, ctx.player), {level: 1, xp: 16, kills: 1, shards: 1});
  ctx.game.demoFrostlingDead = true;

  // The stale tab (the round-26 session) re-enters its old world AFTER
  // the fresh tab's startGame but BEFORE the fresh tab's manual save:
  // its startGame claims the active token and moves the marker to wOLD.
  const stale = glueLoadWorld28(storage, 'wOLD', 'tabSTALE');
  assert.equal(stale.game.worldId, 'wOLD');
  assert.equal(readActiveTab(storage), 'tabSTALE', 'stale tab stole the active token');
  assert.equal(readLastPlayed(storage), 'wOLD', 'stale tab moved the marker to its world');

  // Fresh tab: Menu -> Save World (manual). Round 27: this reported
  // ok=true while silently skipping the marker + receipt
  // (writesSignals false), so Continue resolved wOLD.
  const saved = ctx.game.saveGame(true);
  assert.equal(saved.ok, true, 'manual Save World succeeds');
  assert.equal(saved.writesSignals, true, 'the manual save re-claimed the active tab, so it writes the signals');
  assert.equal(saved.markerOk, true, 'the marker lands on the manual save');
  assert.equal(saved.receiptOk, true, 'the receipt lands on the manual save');
  assert.equal(readLastPlayed(storage), ctx.game.worldId, 'the marker points at the fresh demo after the manual save');
  assert.equal(loadIndex(storage).length, 2, 'the fresh demo stays listed');
  assert.equal(loadIndex(storage).sort((a, b) => b.date - a.date)[0].id, ctx.game.worldId,
    'the fresh demo is the newest / top of Load Game, not the old world');

  // Reload = a fresh page load (new tab token) + Continue.
  const resumed = glueContinue28(storage, 'tabB');
  assert.equal(resumed.id, ctx.game.worldId, 'first Continue resolves the FRESH demo, not the round-26 leftover');
  assert.equal(resumed.marker, ctx.game.worldId, 'the marker Continue read is the fresh demo');
  assert.deepEqual(
    {level: resumed.level, xp: resumed.xp, kills: resumed.kills, shards: resumed.shards},
    {level: 1, xp: 16, kills: 1, shards: 1}, 'values exact: 16/1/1');
  assert.equal(resumed.demoDead, true, 'the demo Frostling stays dead');
});

test('round-28 bug A — a stale tab’s autosave must not move the marker or re-date its old world', () => {
  const storage = fakeStorage();
  seedOldWorldLite(storage, 'wOLD', {level: 2, xp: 12, kills: 4, shards: 2, date: 1000, receiptDate: 1000, gen: 5});
  const stale = glueLoadWorld28(storage, 'wOLD', 'tabSTALE');
  const ctx = startFreshDemo28(storage, 'tabFRESH'); // live tab, fresh demo
  killDemoFrostling(ctx);
  ctx.game.demoFrostlingDead = true;
  ctx.game.saveGame(true);
  assert.equal(readLastPlayed(storage), ctx.game.worldId, 'the marker points at the live world');
  const oldDateBefore = loadIndex(storage).find((w) => w.id === 'wOLD').date;
  // The stale tab's 30 s autosave fires now — through the glue.
  const staleSave = stale.game.saveGame(false);
  assert.equal(staleSave.worldOk, true, 'the stale tab still saves its OWN world data');
  assert.equal(readLastPlayed(storage), ctx.game.worldId,
    'the stale tab’s autosave must not move the marker to its world');
  assert.equal(loadIndex(storage).find((w) => w.id === 'wOLD').date, oldDateBefore,
    'the stale tab’s autosave must not re-date its old world (it would stay newest/top forever)');
  assert.equal(loadIndex(storage).sort((a, b) => b.date - a.date)[0].id, ctx.game.worldId,
    'the fresh demo stays top of Load Game');
  const liveReceipt = readProgressReceipt(storage, ctx.game.worldId);
  assert.equal(liveReceipt.xp, 16, 'the stale tab must not touch the live world’s receipt');
  const resumed = glueContinue28(storage, 'tabB');
  assert.equal(resumed.id, ctx.game.worldId, 'Continue still resolves the live world');
});

test('round-28 bug A — a failed index write fails the save loudly instead of reporting "World saved"', () => {
  const storage = fakeStorage();
  seedOldWorldLite(storage, 'wOLD', {date: 1000});
  // Storage where the INDEX write throws (quota) but everything else lands.
  const base = storage;
  const failing = {
    getItem: (k) => base.getItem(k),
    setItem: (k, v) => { if (k === IDX_KEY) throw new Error('QuotaExceededError'); base.setItem(k, v); },
    removeItem: (k) => base.removeItem(k),
  };
  const ctx = startFreshDemo28(failing, 'tabFRESH', {saveAtStart: false});
  killDemoFrostling(ctx);
  const saved = ctx.game.saveGame(true);
  assert.equal(saved.worldOk, true, 'the world data itself lands');
  assert.equal(saved.indexOk, false, 'the index write failed');
  assert.equal(saved.ok, false, 'the save reports FAILURE — it must not say "World saved" when the world is invisible in Load Game');
  assert.equal(loadIndex(failing).some((w) => w.id === ctx.game.worldId), false,
    'the world is (correctly) not listed, so the failure is visible');
});

test('round-28 bug A — the index verify-and-retry repairs a cross-tab lost update', () => {
  const storage = fakeStorage();
  seedOldWorldLite(storage, 'wOLD', {date: 1000});
  // Another tab overwrites the index between this tab's push and its
  // verify: the first index write is dropped (a stale snapshot lands
  // instead), the second lands. Model it by dropping the first IDX write.
  const base = storage;
  let idxWrites = 0;
  const racy = {
    getItem: (k) => base.getItem(k),
    setItem: (k, v) => {
      if (k === IDX_KEY) { idxWrites++; if (idxWrites === 1) return; /* dropped: a concurrent tab overwrote it */ }
      base.setItem(k, v);
    },
    removeItem: (k) => base.removeItem(k),
  };
  const ctx = startFreshDemo28(racy, 'tabFRESH', {saveAtStart: false});
  killDemoFrostling(ctx);
  const saved = ctx.game.saveGame(true);
  assert.equal(saved.ok, true, 'the save succeeds after the retry');
  assert.equal(loadIndex(racy).some((w) => w.id === ctx.game.worldId), true,
    'the fresh world’s index entry is present after the verify-and-retry');
  assert.equal(loadIndex(racy).some((w) => w.id === 'wOLD'), true, 'the old world’s entry survives too');
});

test('round-28 bug A — source: a manual save re-claims the active tab, the index date is gated, and saveGame returns saveOk', () => {
  // The manual re-claim sits in saveGame before writesSignals is computed.
  const saveGameAt = mainSrc.indexOf('function saveGame(manual=false)');
  const reclaimAt = mainSrc.indexOf('if (manual) { try { claimActiveTab(localStorage, TAB_TOKEN); } catch {} }', saveGameAt);
  const writesAt = mainSrc.indexOf('const writesSignals = foreground && isActiveTab(localStorage, TAB_TOKEN);', saveGameAt);
  assert.ok(saveGameAt > 0 && reclaimAt > 0 && writesAt > 0, 'saveGame re-claims the active tab');
  assert.ok(reclaimAt < writesAt, 'the re-claim runs BEFORE writesSignals is computed, so the manual save writes the signals');
  // Autosaves must NOT re-claim: only the manual branch claims.
  assert.equal(mainSrc.split('claimActiveTab(localStorage, TAB_TOKEN)').length - 1, 3,
    'claimActiveTab is called in exactly three places: startGame, prime() re-assert, and the manual-save re-claim');
  // The index date is gated on writesSignals.
  assert.match(mainSrc, /const idxDate = writesSignals \? Date\.now\(\) : \(prevEntry \? prevEntry\.date : Date\.now\(\)\);/,
    'the index date only moves when the saving tab writes signals');
  // A failed index write fails the save, and saveGame returns saveOk.
  assert.match(mainSrc, /const saveOk = worldOk && indexOk && \(!writesSignals \|\| \(receiptOk && markerOk\)\);/,
    'the index write is part of saveOk');
  assert.match(mainSrc, /return saveOk;\n\}/, 'saveGame returns saveOk, not worldOk');
  // prime() re-asserts the marker + active token after world-gen.
  const primeAt = mainSrc.indexOf('const prime = () => {');
  const reassertAt = mainSrc.indexOf('try { claimActiveTab(localStorage, TAB_TOKEN); } catch {}', primeAt);
  const markerReassertAt = mainSrc.indexOf('try { if (!document.hidden) writeLastPlayed(localStorage, currentId); } catch {}', primeAt);
  assert.ok(primeAt > 0 && reassertAt > primeAt && markerReassertAt > primeAt,
    'prime() re-asserts the marker + active token after async world-gen');
});

// --- Bug B: the New Demo toast was never observed ---
// Round 29: the round-28 synchronous click-time toast expired during
// the ~7 s world-gen (toasts live 3.2 s) and was never seen in the
// tester's first post-load view, while the welcome toasts fired at
// world-ready WERE seen. The toast now fires in prime()'s tail, at
// world-ready, replacing the generic welcome line for demo worlds.
test('round-28 bug B — New Demo toasts its new world id at world-ready, with the marker matching', () => {
  const storage = fakeStorage();
  seedOldWorldLite(storage, 'wOLD', {date: 1000});
  const ctx = startFreshDemo28(storage, 'tabFRESH', {saveAtStart: false});
  assert.equal(ctx.toasts.length, 0, 'the click fires no toast (round 29)');
  worldReady28(ctx, storage);
  assert.equal(ctx.toasts.length, 1, 'exactly one toast, fired at world-ready');
  const toast = ctx.toasts[0];
  const idSuffix = String(ctx.game.worldId).slice(-6);
  assert.match(toast, new RegExp('New demo world "Guided Adventure" …' + idSuffix),
    'the toast shows the NEW world’s id');
  assert.match(toast, new RegExp('\\(marker …' + idSuffix + ' — match\\)'),
    'the toast shows the marker id and that it MATCHES the new world');
  // The toast is emitted at world-ready, when the world is on screen:
  // it is visible in the immediate post-load view, like the welcome
  // toasts the live tester did see.
  assert.equal(readLastPlayed(storage), ctx.game.worldId, 'the marker already points at the new world when the toast fires');
});

test('round-28 bug B — source: the New Demo toast is in prime()’s tail (at world-ready), not in the bNewDemo click handler', () => {
  const handlerAt = mainSrc.indexOf("$('bNewDemo').onclick=()=>{");
  const toastAt = mainSrc.indexOf('New demo world "Guided Adventure"');
  const saveGameAt = mainSrc.indexOf('function saveGame(manual=false)');
  const primeAt = mainSrc.indexOf('const prime = () => {');
  assert.ok(handlerAt > 0 && toastAt > 0 && saveGameAt > 0 && primeAt > 0);
  assert.ok(toastAt > primeAt,
    'the toast fires in prime()’s tail, at world-ready — the round-28 click-time toast expired during world-gen');
  assert.equal(mainSrc.indexOf('New demo world "Guided Adventure"', toastAt + 1), -1,
    'the toast text occurs exactly once — the click-handler copy is gone, so it cannot fire twice');
  assert.match(mainSrc, /String\(currentId\)\.slice\(-6\)/, 'the toast shows the id suffix, like reportResume does');
  // The click handler must not toast: the handler slice (up to its
  // closing) contains no toast call.
  const handlerEnd = mainSrc.indexOf('};', handlerAt);
  assert.ok(!mainSrc.slice(handlerAt, handlerEnd).includes('ui.toast'),
    'the bNewDemo click handler fires no toast');
  // The world-ready toast stays up 8 s, not the default 3.2 s.
  assert.match(mainSrc, /New demo world "Guided Adventure"[^;]{0,400}, 8000\)/,
    'the New Demo toast stays up 8 s');
});

test('round-28 bug B — source: the Continue toast says whether the resolved id and the marker id MATCH or are DIFFERENT', () => {
  assert.match(mainSrc, /const markerPart = !lastPlayedId \? 'no marker — newest receipt'/,
    'reportResume builds a marker part that names the match state');
  assert.match(mainSrc, /— match/, 'a matching marker is labelled "match"');
  assert.match(mainSrc, /— DIFFERENT/, 'a different marker is labelled "DIFFERENT"');
  // The New Demo toast carries the same note (now fired in prime()'s
  // tail, after the bNewDemo handler in the file).
  assert.ok(mainSrc.indexOf('— match)') > mainSrc.indexOf("$('bNewDemo').onclick"),
    'the New Demo toast also carries the match note');
});

// --- Bug C: trial engagement — the distant-ahead mob never closes in ---
function groundAt(world, x, z, fromY) {
  for (let y = Math.floor(fromY) + 2; y > fromY - 8; y--) {
    if (B.SOLID[world.getBlock(Math.floor(x), y, Math.floor(z))]) return y + 1;
  }
  return Math.floor(fromY);
}
function buildTrialDoor() {
  const {world, spawn, ensureChunks} = buildDemoWorld();
  const {game, toasts} = makeGameStub(world, null);
  const den = trialLocation(spawn, world.gen);
  ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, world.gen);
  for (const [x, y, z, id] of plan) if (world.getBlock(x, y, z) !== id) world.setBlock(x, y, z, id);
  const room = chamberPosition(den, 0);
  const door = dungeonEntrance(den);
  const p = makePlayer(game, {x: door.x, y: door.y, z: door.z});
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  p.yaw = -1.429; p.pitch = 0; p.health = 24; p.hunger = 20;
  game.time = 0; game.realTime = 0;
  makeAdventure(game);
  // A trial is in progress (the live precondition): startTrial is
  // UI-driven (the "Enter Dungeon" button) and not exposed on the
  // Adventure object, so the flag is set directly. This is what
  // pauses passive regen after a hit (player.js: regen stays paused
  // 20 s after any damage while a trial is active) — without it the
  // player regenerates ~1 HP per hit interval and never dies, which
  // is not the live trial fight. The mobs, the manager and the
  // mist-step are all real; only the trial-active flag is modelled.
  game.adventure.isDungeonActive = () => true;
  return {world, game, player: p, den, room, door, toasts};
}
function frontOf(player, mob) {
  const dx = mob.x - player.x, dz = mob.z - player.z, dist = Math.hypot(dx, dz);
  const fwdX = -Math.sin(player.yaw), fwdZ = -Math.cos(player.yaw);
  const dot = dist > 1e-6 ? (dx * fwdX + dz * fwdZ) / dist : 0;
  return {dist, dot, inFront: dist < 2.9 && dot > 0.3 && mob.hasMeleeLOS(player)};
}

test('round-28 bug C — a close-ring mist-step lands inside the front definition; the standard rings land at >=3 blocks', () => {
  const {world, game, player: p} = buildTrialDoor();
  // The live shape: the mob is 8 blocks ahead of the player.
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const mob = new Mob(game, 'frostling', p.x + fwdX * 8, groundAt(world, p.x + fwdX * 8, p.z + fwdZ * 8, p.y), p.z + fwdZ * 8,
    {level: 2, trialId: 4242});
  game.mobs = [mob];
  const ok = mob.mistStepToPlayer({close: true});
  assert.equal(ok, true, 'the close-ring mist-step lands');
  const after = frontOf(p, mob);
  assert.ok(after.dist < 2.9, 'the close landing is inside the 2.9-block front definition (got ' + after.dist.toFixed(2) + ')');
  assert.ok(after.dot > 0.3, 'the close landing is in the forward view (dot ' + after.dot.toFixed(2) + ')');
  assert.ok(after.inFront, 'the rescued mob IS in front immediately — no walk-in needed');
  // The standard rings (a wild mob, or the old behaviour) land further out.
  mob.x = p.x + fwdX * 8; mob.z = p.z + fwdZ * 8; mob.y = groundAt(world, mob.x, mob.z, p.y);
  const okStd = mob.mistStepToPlayer();
  assert.equal(okStd, true, 'the standard mist-step lands');
  const std = frontOf(p, mob);
  assert.ok(std.dist >= 3, 'the standard landing is >=3 blocks out (got ' + std.dist.toFixed(2) + ') — it still has to walk in');
});

test('round-28 bug C — the trial front manager rescues a distant-ahead mob INTO the front, not just nearer', () => {
  const {game, player: p, room, door} = buildTrialDoor();
  const mgr = createTrialFrontManager();
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  // Mob 0: already in front (1 block). Mob 1: the round-27 live shape —
  // 8 blocks ahead, under trees, stationary.
  const mob0 = new Mob(game, 'frostling', p.x + fwdX * 1, p.y, p.z + fwdZ * 1, {level: 2, trialId: 4242});
  const mob1 = new Mob(game, 'frostling', p.x + fwdX * 8, groundAt(game.world, p.x + fwdX * 8, p.z + fwdZ * 8, p.y), p.z + fwdZ * 8,
    {level: 2, trialId: 4242});
  game.mobs = [mob0, mob1];
  assert.ok(frontOf(p, mob0).inFront, 'mob 0 starts in front');
  assert.ok(!frontOf(p, mob1).inFront, 'mob 1 starts distant-ahead, not in front');
  assert.ok(frontOf(p, mob1).dist > 7, 'mob 1 is 7+ blocks out');
  // Baseline at t=0, then 13 s later (past the 12 s front window).
  mgr.check(game.mobs, p, 0, true);
  const rescued = mgr.check(game.mobs, p, 13, true);
  assert.deepEqual(rescued, [mob1], 'the manager rescues the distant-ahead mob at 13 s');
  const after = frontOf(p, mob1);
  assert.ok(after.inFront, 'the rescued mob IS in front immediately (dist ' + after.dist.toFixed(2) +
    ', dot ' + after.dot.toFixed(2) + ') — the old 3.2–6 block landing left it to walk in');
  assert.ok(mob1.frontHoldUntil > 13, 'the hold-front is established by the rescue (round 26, untouched)');
});

test('round-28 bug C — the close ring never lands behind the player when the front is a wall', () => {
  // The round-17 "facing the wall" regression: the player faces a wall
  // 1.5 blocks ahead, so every front angle at 2.2 blocks is inside the
  // wall. The unguarded close ring fell through to the BACK angles and
  // landed the mob at 2.2 blocks directly behind the player (dot -1.0),
  // where it was pinned and never reached the front in 60 s. The
  // close ring must be front-only: if no front angle validates, the
  // search falls through to the standard rings, which give the mob
  // room to walk around (the old, passing behaviour).
  const {world, game, player: p} = buildTrialDoor();
  const ground = Math.floor(p.y);
  // A solid wall 1.5 blocks in front of the player, spanning the front.
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  for (let s = -4; s <= 4; s++) {
    const wx = Math.floor(p.x + fwdX * 1.5 - fwdZ * s), wz = Math.floor(p.z + fwdZ * 1.5 + fwdX * s);
    world.setBlock(wx, ground, wz, B.STONE_BRICKS);
    world.setBlock(wx, ground + 1, wz, B.STONE_BRICKS);
  }
  const mob = new Mob(game, 'frostling', p.x + fwdX * 8, groundAt(world, p.x + fwdX * 8, p.z + fwdZ * 8, p.y), p.z + fwdZ * 8,
    {level: 2, trialId: 4242});
  game.mobs = [mob];
  const ok = mob.mistStepToPlayer({close: true});
  assert.equal(ok, true, 'the mist-step still lands (via the standard rings)');
  const after = frontOf(p, mob);
  assert.ok(!(after.dist < 3 && after.dot <= 0.3),
    'no close landing behind or beside the player (dist ' + after.dist.toFixed(2) + ', dot ' + after.dot.toFixed(2) + ')');
  assert.ok(after.dist >= 3 || after.dot > 0.3,
    'the landing is either in front or at standard distance, never pinned close-behind');
});

test('round-28 bug C — source: every trial rescue uses the close ring', () => {
  assert.match(managerSrc, /mob\.mistStepToPlayer\(\{close: true\}\)/,
    'the trial front manager rescues with the close ring');
  assert.match(mobsSrc, /mistStepToPlayer\(opts\)/, 'mistStepToPlayer takes the close option');
  assert.match(mobsSrc, /const radii = close \? \[2\.6, 4\.5, 3\.2, 6\.0\] : \[4\.5, 3\.2, 6\.0\];/,
    'the close ring tries 2.6 blocks first, then the standard rings');
  assert.match(mobsSrc, /const minDist = close \? 2\.0 : 3;/,
    'the close ring allows a landing 2+ blocks from the player');
  // The close ring is FRONT-ONLY: a non-front angle at 2.6 blocks is
  // skipped so a wall-blocked front never lands the mob close-behind.
  // Round 32 raised the front to the CENTRAL front (dot < 0.9):
  // 0.7 is 45° off-axis and the orbit parked a mob there (round-31
  // live: right screen edge for 60 s), so a landing at the edge
  // counted as front and was never fixed.
  assert.match(mobsSrc, /if \(close && radius === 2\.6 && \(fwdX \* Math\.cos\(a\) \+ fwdZ \* Math\.sin\(a\)\) < 0\.9\) continue;/,
    'the close ring skips any angle that is not in the central front (dot < 0.9)');
  // The per-mob rescues pass close only for trial mobs.
  const closeCalls = (mobsSrc.match(/mistStepToPlayer\(this\.trialId \? \{close: true\} : undefined\)/g) || []).length;
  assert.equal(closeCalls, 3, 'the stall, front-visibility and watchdog rescues all pass close for trial mobs (3 call sites)');
});

test('round-28 bug C — the live discriminator at 1.5 fps: both trial mobs in front by 30 s, hits ~4.5 s combined, survive >=30 s, HP falling steadily, death follows', () => {
  const {game, player: p, room} = buildTrialDoor();
  const taken = [];
  const mobs = [0, 1].map((index) => {
    const spot = chooseTrialSpawn(room, B, game.world, p, index, taken);
    taken.push(spot);
    return new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: 2, trialId: 4242});
  });
  // The round-27 live shape on top of the real spawns: push mob 1 to
  // 8 blocks ahead (distant, under trees) so the rescue is what brings
  // it in — the walk-in alone is not what is being measured.
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  mobs[1].x = p.x + fwdX * 8;
  mobs[1].z = p.z + fwdZ * 8;
  mobs[1].y = groundAt(game.world, mobs[1].x, mobs[1].z, p.y);
  game.mobs = mobs;
  const mgr = createTrialFrontManager();
  const hitTimes = [];
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => { const before = p.health; origHurt(dmg, ...rest); if (p.health < before) hitTimes.push(+game.realTime.toFixed(1)); };
  const firstFront = [null, null];
  const frameDt = 1 / 1.5;
  // Death timing: a LV2 Frostling hit deals exactly 1 HP
  // (Math.round(1.25 x 1.055 attackScale)), at the take-turns ~4.5 s
  // combined cadence, so 24 HP takes ~110-120 s in a faithful sim —
  // the live ~55-65 s death implies a faster effective rate the sim
  // does not reproduce (overlapping hits, or coarser HP readings).
  // The discriminating Bug C assertions are the front-by-30 s, the
  // hit cadence and the steady HP fall; death-by-130 s confirms the
  // fight is lethal. Run to 130 s to see the death.
  const frames = Math.ceil(130 / frameDt);
  let diedAt = null, hpAt70 = null;
  for (let f = 0; f < frames; f++) {
    const {steps, sdt, simElapsed} = simStepsFor(frameDt);
    for (let s = 0; s < steps; s++) {
      // The player's update ticks the post-hit invulnerability (and
      // regen): without it the first hit makes the player invulnerable
      // forever and no later hit ever lands (round-23 harness does
      // the same — p.update(sdt, {fwd: 0, strafe: 0}) per substep).
      p.update(sdt, {fwd: 0, strafe: 0});
      for (const m of game.mobs) if (!m.dead) m.update(sdt);
      mgr.check(game.mobs, p, game.realTime, true);
      for (let i = 0; i < 2; i++) {
        if (firstFront[i] !== null) continue;
        const m = game.mobs[i]; if (!m || m.dead) continue;
        if (frontOf(p, m).inFront) firstFront[i] = +game.realTime.toFixed(1);
      }
    }
    game.realTime += Math.min(1, frameDt);
    game.time += simElapsed;
    if (hpAt70 === null && game.realTime >= 70) hpAt70 = p.health;
    if (p.dead) { diedAt = +game.realTime.toFixed(1); break; }
  }
  assert.ok(firstFront[0] !== null && firstFront[0] <= 30, 'mob 0 is in front by 30 s (got ' + firstFront[0] + ')');
  assert.ok(firstFront[1] !== null && firstFront[1] <= 30, 'mob 1 (distant-ahead) is in front by 30 s (got ' + firstFront[1] + ')');
  assert.ok(diedAt === null || diedAt >= 30, 'the player survives >=30 s standing still (died at ' + diedAt + ')');
  assert.ok(hpAt70 !== null && hpAt70 <= 16, 'HP falls steadily (HP ' + hpAt70 + ' at 70 s, from 24) — the fight is lethal, not a regen stalemate');
  assert.ok(diedAt !== null && diedAt <= 130, 'the player dies by ~130 s (died at ' + diedAt + ')');
  assert.ok(hitTimes.length >= 8, 'hits land through the fight (got ' + hitTimes.length + ': ' + hitTimes.join(', ') + ')');
  if (hitTimes.length >= 2) {
    const gaps = hitTimes.slice(1).map((t, i) => t - hitTimes[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    assert.ok(avg >= 3 && avg <= 7, 'hits come ~4.5 s apart combined (avg gap ' + avg.toFixed(1) + ' s)');
  }
});

// --- MINOR: minimap/nav distances differed by 1 block ---
test('round-28 minor — updateNavigation refreshes the minimap label every frame from the shared navDisplay', () => {
  const navAt = explorerMapSrc.indexOf('function updateNavigation()');
  const miniAt = explorerMapSrc.indexOf('function drawMini()');
  assert.ok(navAt > 0 && miniAt > navAt, 'updateNavigation and drawMini exist');
  const body = explorerMapSrc.slice(navAt, miniAt);
  assert.ok(body.includes('miniLabel.textContent'), 'updateNavigation refreshes the minimap label');
  assert.ok(body.includes('navDisplay.distance'),
    'the label is refreshed from the same shared navDisplay distance the pill renders');
  assert.ok(body.includes("const miniText=(target.name||active?.name||'')+' · '+dir.arrow+' '+navDisplay.distance+'b';"),
    'the label uses the same format as drawMini (name · arrow distance-b)');
});

// --- Cache bust: all pins move to the new version together ---
// The version is NEVER hard-coded: it is derived from the index.html
// entry pin by tests/cache-bust-version.mjs (round-23 rule). A
// hard-coded '28' here would be the round-22 failure mode again at
// the next bump (the round-27 test just broke exactly this way).
// The stale-pin check is against the PREVIOUS version (?v=27), which
// is a historical fact about this round, not a version assertion.
test('round-28 cache bust — every JS pin is at the version derived from index.html', () => {
  assert.match(CACHE_BUST_VERSION, /^[1-9]\d*$/, 'the entry pin in index.html is a positive version number');
  for (const [name, src] of [['index.html', html], ['js/main.js', mainSrc], ['js/mobs.js', mobsSrc],
      ['js/flurry.js', flurrySrc], ['js/explorer-map.js', explorerMapSrc]]) {
    assert.ok(!src.includes('?v=27'), name + ' has no stale ?v=27 pin');
  }
  assert.ok(countPins(mainSrc) > 0, 'main.js still carries cache-bust pins');
});
