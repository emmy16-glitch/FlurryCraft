// Round 8 — live judge blockers from the round-7 re-test (?v=7, 2026-11-28).
// Round 7's fixes for several of these were claimed in Node but FAILED live,
// so these tests exercise the real browser-visible path: the real save ->
// load -> enter flow, the real Mob hurt path, the real Player swing, the
// real chooseDemoFrostling on the real demo seed — not regexes over stubs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {CACHE_BUST_VERSION, cacheBustQuery, pinRegex, countPins} from './cache-bust-version.mjs';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';

// Mob rendering uses document.createElement('canvas') for its skins.
// Headless stub: the sims below run the real World + Mob + Player code, no GPU.
const ctxStub = () => ({
  fillStyle: '', fillRect() {}, clearRect() {},
  createImageData(w, h) { return {data: new Uint8ClampedArray(w * h * 4), width: w, height: h}; },
  putImageData() {}, getImageData() { return {data: []}; },
  drawImage() {}, save() {}, restore() {}, translate() {}, scale() {},
});
globalThis.document = {createElement: (tag) => tag === 'canvas'
  ? {width: 0, height: 0, getContext: () => ctxStub()}
  : {getContext: () => ctxStub()}};

import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {chooseDemoFrostling, DEMO_FROSTLING_LEASH_RADIUS} from '../js/demo-frostling.js';
import {pickMobByRay, shouldWarnUnseenAttack} from '../js/combat-targeting.js';
import {cycleHotbarSelection, normalizeHotbarSelection} from '../js/hotbar-select.js';
import {displayHealth, survivalVitals} from '../js/winter-survival-core.js';
import {writeTrialRestart, readTrialRestart, clearTrialRestart, trialRestartKey} from '../js/trial-restart.js';
import {winterKillXP} from '../js/adventure-core.js';
import {saveWorldSafely, loadWorldSafely} from '../js/world-save-guard.js';
import {initAdventure} from '../js/adventure.js';
import {dungeonEntrance} from '../js/frost-dungeon.js';

const main = readFileSync('js/main.js', 'utf8');
const flurry = readFileSync('js/flurry.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const uiSrc = readFileSync('js/ui.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');

const CH = 96, SEA = 30;
const isTree = (b) => b === B.LEAVES || b === B.LOG || b === B.SPRUCE_LOG || b === B.BIRCH_LOG;

// --- Real demo world, seed CLAY-LOFI-ADVENTURE, as the judge demo builds it
// (Lofi at his ROUND-8 spot: beside the shack, not on the path to the fight).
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
  // Round-8 Lofi spot: beside the shack (east side), off the combat path.
  const lofi = {x: baseX + 4 + 0.5, y: world.gen.column(baseX + 4, baseZ).h + 1, z: baseZ + 0.5};
  player.yaw = Math.atan2(-(lofi.x - player.x), -(lofi.z - player.z));
  player.pitch = 0;
  const toasts = [];
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false,
      monsterDefeated() {}, hitFeedback() {}},
    lightAt(x, y, z) {
      const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
    },
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: (m) => toasts.push(m)}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
  };
  return {world, game, player, baseX, baseZ, lofi, toasts, ensureChunks};
}
function stepMob(ctx, mob, seconds) {
  const dt = 0.05;
  for (let t = 0; t < seconds; t += dt) {
    ctx.ensureChunks(Math.floor(mob.x / 16), Math.floor(mob.z / 16), 1);
    if (mob.dead) break;
    mob.update(dt);
  }
}

// --- Adventure harness (initAdventure with a DOM stub), as in
// tests/adventure-integration.test.mjs, plus game.tp (main.js provides it).
class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.textContent = '';
    this.className = ''; this.style = {}; this.listeners = {}; this.disabled = false;
    this.attributes = {}; this.dataset = {}; this.hidden = false;
    this.classList = {toggle() {}, add() {}, remove() {}};
    this.isConnected = true;
  }
  appendChild(e) { this.children.push(e); return e; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  findById(id) { if (this.id === id) return this; for (const child of this.children) { const found = child.findById(id); if (found) return found; } return null; }
  get renderedText() { return this.textContent + ' ' + this.children.map(x => x.renderedText).join(' '); }
  findButton(label) { if (this.tagName === 'BUTTON' && this.textContent.includes(label)) return this; for (const child of this.children) { const found = child.findButton(label); if (found) return found; } return null; }
}
function createTrialHarness() {
  const priorDoc = globalThis.document;
  const document = {head: new Element('head'), body: new Element('body'),
    createElement: tag => new Element(tag)};
  document.getElementById = id => document.body.findById(id);
  const breakControl = new Element('div'); breakControl.id = 'tbBreak';
  document.body.appendChild(breakControl);
  globalThis.document = document;
  const cells = new Map();
  const world = {
    gen: {column(x, z) { return {h: 42, biome: 3}; }},
    loaded() { return true; },
    getBlock(x, y, z) { return cells.get(x + ',' + y + ',' + z) || 0; },
    setBlock(x, y, z, id) {
      const k = x + ',' + y + ',' + z, old = this.getBlock(x, y, z);
      cells.set(k, id); game.adventure?.trackBlock(this, x, y, z, old, id);
      return true;
    },
  };
  const inventory = new Map(), notifications = [], panel = new Element('section');
  const game = {
    state: 'play', paused: false, world, difficulty: 1,
    player: {x: 0.5, y: 43, z: 0.5, spawn: {x: 0.5, z: 0.5, y: 43}, creative: false, dead: false, health: 24, hunger: 20,
      get maxHealth() { return 24; },
      countItem(id) { return inventory.get(id) || 0; },
      canAccept() { return true; },
      addItem(id, n) { inventory.set(id, (inventory.get(id) || 0) + n); return 0; },
      takeItem(id) { const n = inventory.get(id) || 0; if (!n) return false; inventory.set(id, n - 1); return true; }},
    sound: {play() {}}, ui: {isOpen: false}, mobs: [], spawnItem() {},
    tp(x, y, z) { game.player.x = x; game.player.y = y; game.player.z = z; },
    Mob: class {
      constructor(game, kind, x, y, z, options = {}) {
        this.kind = kind; this.x = x; this.y = y; this.z = z; this.level = options.level || 1;
        this.trialId = options.trialId || null; this.raidId = options.raidId || null;
        this.sp = {iceNative: true}; this.dead = false; this.hp = 32; this.maxHp = 32; this.h = 1.5;
      }
      hurt(damage, x, z, byPlayer) {
        if (this.dead) return;
        this.hp -= damage;
        if (this.hp <= 0) { this.dead = true; game.adventure.monsterDefeated(this, !!byPlayer); }
      }
      remove() { this.dead = true; }
    },
  };
  const B = {toolId: (kind, tier) => 280 + kind * 4 + tier, AIR: 0, ICE: 29, STONE_BRICKS: 35, SNOW: 17, TORCH: 22, FROST_BRICK: 79,
    WARD_BEACON: 80, FROST_SHARD: 278, AURORA_CRYSTAL: 279, AURORA_BLADE: 324, ABYSS_CRYSTAL: 325, ABYSS_BLADE: 326};
  const nav = [];
  const explorer = {guideTo(where) { nav.push(where); }};
  const openDialog = () => { panel.children.length = 0; };
  const closeDialog = () => {};
  const notify = (_, message) => notifications.push(message);
  const adventure = game.adventure = initAdventure({game, B, openDialog, closeDialog, panel, notify, explorer});
  return {game, world, panel, B, adventure, inventory, notifications, nav, document, breakControl,
    restore: () => { globalThis.document = priorDoc; }};
}
// Fake localStorage: the real save -> load path runs through it.
function fakeStore() {
  const m = new Map();
  return {
    getItem: (k) => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const WORLD_ID = 'round8-test-world';
function buildSave({trial, hp, x, y, z}) {
  return {
    version: 3, seed: 12345, mode: 'survival', demo: true, demoSeed: 'CLAY-LOFI-ADVENTURE',
    player: {x, y, z, yaw: 0, pitch: 0, health: hp, healthCap: 24, hunger: 20,
      inv: Array.from({length: 36}, (_, i) => i === 0 ? {id: 280, n: 1} : null), sel: 0},
    adventure: null, trial, edits: {},
  };
}

// --- Issue 1: trial save / reload must restore the entrance + exact HP + toast ---
test('trial restart record: write / read / clear, with validation', () => {
  const store = fakeStore();
  assert.equal(readTrialRestart(store, WORLD_ID), null, 'no record before any save');
  writeTrialRestart(store, WORLD_ID, {chapter: 'frost', wave: 0, hp: 20, x: 31.5, y: 43.3, z: 10.5});
  const rec = readTrialRestart(store, WORLD_ID);
  assert.equal(rec.chapter, 'frost');
  assert.equal(rec.hp, 20);
  assert.equal(rec.x, 31.5);
  // A record with no usable HP is refused — and the refusal must not
  // clobber the good record already stored.
  assert.equal(writeTrialRestart(store, WORLD_ID, {chapter: 'frost', wave: 0, hp: NaN, x: 1, y: 2, z: 3}), false,
    'invalid HP is rejected');
  assert.deepEqual(readTrialRestart(store, WORLD_ID), rec, 'a rejected write leaves the stored record untouched');
  // A stale record (older than an hour) is not resurrected. writeTrialRestart
  // always stamps the current time, so a stale record is planted directly.
  store.setItem(trialRestartKey(WORLD_ID), JSON.stringify({chapter: 'frost', wave: 0, hp: 20, x: 1, y: 2, z: 3, savedAt: Date.now() - 2 * 3600e3}));
  assert.equal(readTrialRestart(store, WORLD_ID), null, 'stale record is ignored');
  writeTrialRestart(store, WORLD_ID, {chapter: 'frost', wave: 0, hp: 20, x: 1, y: 2, z: 3});
  clearTrialRestart(store, WORLD_ID);
  assert.equal(readTrialRestart(store, WORLD_ID), null, 'manual save with no trial clears the record');
});

test('mid-trial save survives a later autosave overwrite: reload restores entrance, exact HP and restart toast', () => {
  const store = fakeStore();
  // --- Session 1: build the dungeon, enter the trial, save mid-trial at 20 HP.
  const h1 = createTrialHarness();
  try {
    h1.adventure.load(null); h1.adventure.resetWorld(true);
    for (let i = 0; i < 850; i++) h1.adventure.update(.02);
    const d = h1.adventure.den;
    assert.ok(d, 'dungeon built');
    h1.game.player.x = d.x + .5; h1.game.player.z = d.z - 6.5;
    h1.adventure.open();
    const enter = h1.panel.findButton('Enter Dungeon');
    assert.ok(enter, 'Enter Dungeon offered');
    enter.listeners.click();
    // Two-phase entry (round 14): the panel click only takes the player
    // to the gate and arms the 60 s zone — one frame arms the gate
    // button, which starts the trial.
    h1.adventure.update(.02);
    h1.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    assert.ok(h1.adventure.trialSnapshot(), 'trial is active');
    h1.game.player.health = 20;
    const snap = h1.adventure.trialSnapshot();
    const advData = h1.adventure.serialize();
    // main.js saveGame(true): world save carries the trial field AND the
    // per-world trial key is written with the HP at save time.
    const save1 = buildSave({trial: snap, hp: 20, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    save1.adventure = advData;
    saveWorldSafely(store, WORLD_ID, save1);
    writeTrialRestart(store, WORLD_ID, {...snap, hp: 20, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    // --- The round-7 live failure: the player dies, respawns at spawn with
    // full HP, and an autosave / beforeunload save overwrites the world
    // record with trial:null, HP 24, spawn position. The autosave must NOT
    // clear the trial key (only a manual save with no trial does).
    const save2 = buildSave({trial: null, hp: 24, x: 0.5, y: 43, z: 0.5});
    save2.adventure = advData;
    saveWorldSafely(store, WORLD_ID, save2);
    assert.ok(readTrialRestart(store, WORLD_ID), 'autosave overwrite left the trial key intact');
    // --- Session 2: the real load path, as main.js startGame does it.
    const {world: loaded} = loadWorldSafely(store, WORLD_ID);
    assert.equal(loaded.trial, null, 'the loaded world record itself has no trial — the key is the fallback');
    assert.equal(loaded.player.health, 24, 'the loaded record is the post-death full-HP one');
    const h2 = createTrialHarness();
    try {
      h2.adventure.load(loaded.adventure);
      const trialFromSave = loaded.trial || null;
      const trialFromKey = trialFromSave ? null : readTrialRestart(store, WORLD_ID);
      const restartSnap = trialFromSave || trialFromKey;
      h2.adventure.armTrialRestart(restartSnap);
      if (restartSnap) clearTrialRestart(store, WORLD_ID);
      if (trialFromKey && Number.isFinite(trialFromKey.hp))
        h2.game.player.health = Math.max(1, Math.min(h2.game.player.maxHealth, trialFromKey.hp));
      h2.adventure.resetWorld(false);
      // Player is at the dungeon entrance, NOT at spawn, with exactly 20 HP.
      const door = dungeonEntrance(h2.adventure.den);
      assert.deepEqual([h2.game.player.x, h2.game.player.y, h2.game.player.z], [door.x, door.y, door.z],
        'reload puts the player at the dungeon entrance');
      assert.equal(h2.game.player.health, 20, 'HP is exactly the saved 20, not healed to 24');
      // The restart toast appears on the first in-play frame.
      h2.adventure.update(.05);
      assert.ok(h2.notifications.some(m => /restarts from Wave 1/.test(m)),
        'trial-restart toast shown on the first in-play frame, got: ' + JSON.stringify(h2.notifications));
      assert.equal(readTrialRestart(store, WORLD_ID), null, 'the key is consumed on load');
    } finally { h2.restore(); }
  } finally { h1.restore(); }
});

test('primary path: a world save whose trial field survived arms the restart from the save itself', () => {
  const store = fakeStore();
  const h1 = createTrialHarness();
  try {
    h1.adventure.load(null); h1.adventure.resetWorld(true);
    for (let i = 0; i < 850; i++) h1.adventure.update(.02);
    const d = h1.adventure.den;
    h1.game.player.x = d.x + .5; h1.game.player.z = d.z - 6.5;
    h1.adventure.open();
    h1.panel.findButton('Enter Dungeon').listeners.click();
    // Two-phase entry (round 14): the panel click only takes the player
    // to the gate — one frame arms the gate button, which starts the trial.
    h1.adventure.update(.02);
    h1.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    h1.game.player.health = 18;
    const snap = h1.adventure.trialSnapshot();
    const save1 = buildSave({trial: snap, hp: 18, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    save1.adventure = h1.adventure.serialize();
    saveWorldSafely(store, WORLD_ID, save1);
    writeTrialRestart(store, WORLD_ID, {...snap, hp: 18, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    const {world: loaded} = loadWorldSafely(store, WORLD_ID);
    const h2 = createTrialHarness();
    try {
      h2.adventure.load(loaded.adventure);
      h2.adventure.armTrialRestart(loaded.trial || readTrialRestart(store, WORLD_ID));
      h2.game.player.health = loaded.player.health;
      h2.adventure.resetWorld(false);
      const door = dungeonEntrance(h2.adventure.den);
      assert.deepEqual([h2.game.player.x, h2.game.player.y, h2.game.player.z], [door.x, door.y, door.z]);
      assert.equal(h2.game.player.health, 18);
      h2.adventure.update(.05);
      assert.ok(h2.notifications.some(m => /restarts from Wave 1/.test(m)));
    } finally { h2.restore(); }
  } finally { h1.restore(); }
});

test('finishing a trial clears its restart record, so a later reload does not resurrect it', () => {
  const store = fakeStore();
  const h = createTrialHarness();
  try {
    h.game.clearTrialRestartKey = () => clearTrialRestart(store, WORLD_ID);
    writeTrialRestart(store, WORLD_ID, {chapter: 'frost', wave: 0, hp: 20, x: 1, y: 2, z: 3});
    h.adventure.load(null); h.adventure.resetWorld(true);
    for (let i = 0; i < 850; i++) h.adventure.update(.02);
    const d = h.adventure.den;
    h.game.player.x = d.x + .5; h.game.player.z = d.z - 6.5;
    h.adventure.open();
    h.panel.findButton('Enter Dungeon').listeners.click();
    // Two-phase entry (round 14): the panel click only takes the player
    // to the gate — one frame arms the gate button, which starts the trial.
    h.adventure.update(.02);
    h.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    for (let wave = 0; wave < 3; wave++) {
      const live = h.game.mobs.filter(m => !m.dead && m.trialId);
      for (const mob of live) { mob.dead = true; h.adventure.monsterDefeated(mob, true); }
      if (wave < 2) { h.game.player.x = d.x + .5; h.game.player.z = d.z + 14 * (wave + 1) + .5; }
      h.adventure.update(1);
    }
    assert.equal(readTrialRestart(store, WORLD_ID), null, 'finishTrial cleared the key');
    assert.match(adventureSrc, /game\.clearTrialRestartKey\?\.?\(\)/, 'finishTrial calls the clear hook');
  } finally { h.restore(); }
});

test('main.js wires the trial key into saveGame and startGame', () => {
  assert.match(main, /function saveGame\(manual=false\)/, 'saveGame distinguishes manual from automatic saves');
  assert.match(main, /writeTrialRestart\(localStorage, currentId/, 'saveGame writes the trial key while a trial is active');
  // Round 10: background saves must never touch the key at all, so
  // the write AND the clear both live inside if (manual).
  assert.match(main, /if \(manual\) \{\s*\n\s*if \(trialSnap\) writeTrialRestart\(localStorage, currentId/,
    'only a manual save writes the trial key');
  assert.match(main, /else clearTrialRestart\(localStorage, currentId\);/,
    'a manual save with no trial clears the key');
  assert.match(main, /readTrialRestart\(localStorage, id\)/, 'startGame falls back to the trial key');
  assert.match(main, /trialFromKey && Number\.isFinite\(trialFromKey\.hp\)/, 'HP is restored from the key when the key is used');
  assert.match(main, /game\.clearTrialRestartKey = /, 'the finishTrial clear hook is installed on the game');
});

// --- Issue 2: the behind-you warning toast ---
test('shouldWarnUnseenAttack warns for off-screen OR occluded attackers, not only nearly-behind ones', () => {
  assert.equal(shouldWarnUnseenAttack(0.9, true), false, 'dead ahead, visible: no warning');
  assert.equal(shouldWarnUnseenAttack(0.5, true), false, 'exactly at the 60° edge: no warning');
  assert.equal(shouldWarnUnseenAttack(0.4, true), true, '60°+ off-axis: warn');
  assert.equal(shouldWarnUnseenAttack(-1, true), true, 'directly behind: warn');
  assert.equal(shouldWarnUnseenAttack(0.7, false), true, 'ahead but occluded by terrain: warn');
  assert.equal(shouldWarnUnseenAttack(0.9, false), true, 'dead ahead but behind a pillar: warn');
});

test('a real Frostling hitting the player from behind fires the warning toast on the real hurt path', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  // Player faces -z (yaw 0); put the Frostling one block BEHIND them (+z).
  const mob = new Mob(game, 'frostling', player.x, player.y + 0.05, player.z + 1.2, {});
  game.mobs = [mob];
  player.yaw = 0; player.pitch = 0;
  stepMob(ctx, mob, 8);
  assert.ok(player.health < 24, 'the Frostling reached the player and hit them, HP ' + player.health);
  assert.ok(ctx.toasts.some(m => /hit you from behind/.test(m)),
    'warning toast fired, got: ' + JSON.stringify(ctx.toasts));
  assert.match(mobsSrc, /shouldWarnUnseenAttack\(dot, los\)/, 'the mob hurt path uses the widened gate');
});

// --- Issue 3: HP text vs heart icons ---
test('displayHealth is the single whole-heart number: text and hearts agree for every half-heart value', () => {
  for (let hp = 0.5; hp <= 24; hp += 0.5) {
    const p = {health: hp, hunger: 20, maxHealth: 24};
    const shown = displayHealth(p);
    assert.equal(shown, Math.ceil(survivalVitals(p).health), 'displayHealth is ceil of the same vitals value');
    // The heart loop in ui.js, fed with displayHealth: sum of heart values.
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      const v = shown - i * 2;
      sum += v >= 2 ? 2 : v === 1 ? 1 : 0;
    }
    assert.equal(sum, shown, 'hearts sum to the text number at HP ' + hp);
  }
  assert.match(uiSrc, /displayHealth\(p\)/, 'the HUD hearts and text both read displayHealth');
});

test('player hurt quantizes damage to whole hearts, so health never lands between heart steps', () => {
  const game = {adventure: {level: 1}, sound: {play() {}}, ui: {}};
  const p = new Player(game);
  p.health = 24;
  p.hurt(1.3); p.invuln = 0; // a hit grants 0.5 s invulnerability; clear it between test hits
  assert.equal(p.health, 23, '1.3 damage becomes 1 (whole-heart grid)');
  p.hurt(0.4); p.invuln = 0;
  assert.equal(p.health, 22, '0.4 damage becomes the 1 minimum');
  p.hurt(2.25);
  assert.equal(p.health, 20, '2.25 damage becomes 2');
  assert.match(playerSrc, /Math\.round\(dmg\)/, 'hurt quantizes after armor/ward/guard scaling');
});

// --- Issue 4: hotbar selection can never rest on an empty slot ---
test('cycleHotbarSelection only visits occupied slots and wraps', () => {
  const inv = Array(9).fill(null);
  inv[0] = {id: 280, n: 1};
  assert.equal(cycleHotbarSelection(inv, 0, 1), 0, 'one occupied slot: wheel does nothing');
  assert.equal(cycleHotbarSelection(inv, 7, -1), 0, 'an empty sel snaps back to the sword');
  inv[2] = {id: 1, n: 5};
  assert.equal(cycleHotbarSelection(inv, 0, 1), 2, 'forward visits the next occupied slot');
  assert.equal(cycleHotbarSelection(inv, 2, 1), 0, 'forward wraps to the first occupied slot');
  assert.equal(cycleHotbarSelection(inv, 0, -1), 2, 'backward wraps');
  assert.equal(cycleHotbarSelection(Array(9).fill(null), 7, 1), 7, 'empty inventory: selection stays put');
});

test('normalizeHotbarSelection repairs a stale empty sel after Return to Spawn / dungeon re-entry', () => {
  const inv = Array(9).fill(null);
  inv[0] = {id: 280, n: 1}; inv[3] = {id: 1, n: 2};
  assert.equal(normalizeHotbarSelection(inv, 7), 0, 'sel 7 (empty) returns to the sword in slot 1');
  assert.equal(normalizeHotbarSelection(inv, 3), 3, 'an occupied sel is untouched');
  assert.equal(normalizeHotbarSelection(inv, 5), 0, 'any empty sel returns to the first occupied slot');
  assert.match(uiSrc, /normalizeHotbarSelection\(p\.inv, p\.sel\)/, 'updateHud guards sel centrally every frame');
  assert.match(main, /cycleHotbarSelection\(player\.inv, player\.sel/, 'the wheel handler cycles occupied slots only');
  assert.match(main, /flurryModal.*style\.display === 'flex'/, 'the wheel handler is blocked while a full-screen panel is open');
});

// --- Issue 5: Lofi must not swallow combat clicks ---
test('a click whose ray lands on a Frostling picks the mob, so the mousedown handler must attack, not talk to Lofi', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const mob = new Mob(game, 'frostling', player.x, player.y + 0.05, player.z - 3, {});
  game.mobs = [mob];
  player.yaw = 0; player.pitch = 0;
  // Ray from the player eye to the point on the sprite the player clicked:
  // a real click aims at the creature, it does not fire a level ray. (A
  // level ray passes 9 cm over a 1.3 m Frostling's head from a 1.62 m eye —
  // the round-7 dip finding — so the test must aim like a click does.)
  const origin = [player.x, player.y + 1.62, player.z];
  const aim = [mob.x - origin[0], (mob.y + 0.65) - origin[1], mob.z - origin[2]];
  const aimLen = Math.hypot(...aim);
  const dir = aim.map(v => v / aimLen);
  const picked = pickMobByRay(origin, dir, game.mobs, Infinity, 5.0);
  assert.equal(picked === mob, true, 'the ray through the Frostling picks it');
  // Wiring: the mousedown handler computes the pick BEFORE tryClickLofi,
  // and skips Lofi when a mob was picked.
  const down = main.indexOf("document.addEventListener('mousedown'");
  const pickAt = main.indexOf('pickedMob = pickMobByRay', down);
  const lofiAt = main.indexOf('tryClickLofi', down);
  assert.ok(pickAt > 0 && lofiAt > pickAt, 'click-pick runs before the Lofi check in the mousedown handler');
  assert.ok(main.includes("if (!pickedMob && !nearMob && e.target === canvas") && main.includes('tryClickLofi'),
    'the Lofi check is skipped when a mob was picked, in reach or just out of it (round 18: a near-miss pick also blocks Lofi)');
  assert.ok(main.includes('if (player.clickTarget && player.clickTargetT > 0) return;'),
    'the canvas click handler also skips Lofi while a click target is live');
});

test('Lofi now stands beside the shack, outside his own talk radius from spawn', () => {
  // Round 9: the hardcoded east-side spot (baseX+4, baseZ) was behind
  // the shack wall from spawn's view — see tests/round9 for the
  // line-of-sight proof. Placement is now computed by chooseLofiSpot
  // (clear LOS from spawn, walkable path, outside the talk radius).
  assert.ok(flurry.includes('chooseLofiSpot({world:w,spawn:p.spawn,shack:{x:baseX,z:baseZ}})'),
    'Lofi idle spot is chosen by chooseLofiSpot');
  assert.ok(flurry.includes("from './lofi-spot.js" + cacheBustQuery + "'"), 'flurry imports the Lofi spot module');
  // Frostlings are no longer near-white: distinct from Lofi's fur.
  assert.ok(mobsSrc.includes('skin([158,198,236]'), 'Frostling fur is cold ice-blue, not near-white');
  assert.ok(!mobsSrc.includes('skin([183,227,239]'), 'the old near-white Frostling fur is gone');
});

// --- Issue 6: the demo Frostling must engage and be killable in melee ---
test('chooseDemoFrostling picks a spot with a walkable, chest-clear path on the real demo seed', () => {
  const ctx = buildDemoWorld();
  const {world, player, baseX, baseZ, lofi} = ctx;
  const spot = chooseDemoFrostling({world, player, spawn: player.spawn,
    shack: {x: baseX, z: baseZ}, lofi, facing: player.yaw});
  assert.ok(spot, 'a demo spot must be found on the demo seed');
  const d = Math.hypot(spot.x - player.spawn.x, spot.z - player.spawn.z);
  // Round-16: the post moved to ~8 blocks from spawn (it was ~20).
  assert.ok(d >= 7 && d <= 12, 'spot is ~8 blocks from spawn, got ' + d.toFixed(1));
  // Chest-to-chest line is clear (the round-7 wall ate every shot).
  const dx = player.x - spot.x, dy = (player.y + 1.1) - (spot.y + 0.7), dz = player.z - spot.z;
  const dist = Math.hypot(dx, dy, dz);
  assert.equal(world.raycast(spot.x, spot.y + 0.7, spot.z, dx / dist, dy / dist, dz / dist, dist), null,
    'chest line from the Frostling to the player is clear');
  // The ground between them never steps more than one block: the mob can walk it.
  for (let s = 2; s < dist - 1; s += 2) {
    const px = Math.floor(spot.x + dx / dist * s), pz = Math.floor(spot.z + dz / dist * s);
    const gy = world.gen.column(px, pz).h;
    assert.ok(Math.abs(gy - (spot.y - 1)) <= 1, 'walkable step at ' + s.toFixed(0) + ' blocks out');
    assert.equal(world.getBlock(px, gy + 1, pz), B.AIR, 'no tree or wall blocking the path');
  }
});

test('chooseDemoFrostling rejects a spot whose chest line is blocked by a low wall even when the eye line clears it', () => {
  // Flat ground with a 1-block wall layer at y=42 in EVERY direction.
  // Eye ray (y+1.2 -> +1.4) clears the wall top; the chest ray
  // (y+0.7 -> +1.1) runs through it — so every candidate is rejected.
  const world = {
    gen: {column: () => ({h: 41})},
    loaded: () => true,
    getBlock: (x, y) => (y <= 42 ? B.STONE : B.AIR),
    raycast: (ox, oy, oz, dx, dy, dz, max) => {
      for (let t = 0.25; t <= max; t += 0.25) {
        const bx = Math.floor(ox + dx * t), by = Math.floor(oy + dy * t), bz = Math.floor(oz + dz * t);
        if (world.getBlock(bx, by, bz) !== B.AIR) return {x: bx, y: by, z: bz, t};
      }
      return null;
    },
  };
  const spot = chooseDemoFrostling({world,
    player: {x: 0.5, y: 42, z: 0.5}, spawn: {x: 0.5, y: 42, z: 0.5},
    shack: {x: 8, z: 3}, lofi: {x: 12.5, z: 3.5}});
  assert.equal(spot, null, 'every candidate is behind the low wall at chest height');
});

test('a leashed demo Frostling engages a player who walks out to it, and stays away from spawn', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const spot = chooseDemoFrostling({world: ctx.world, player, spawn: player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi, facing: player.yaw});
  assert.ok(spot);
  const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
    {leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
  game.mobs = [mob];
  // Spawn safety first: 60 s standing at spawn, the mob never closes.
  stepMob(ctx, mob, 60);
  assert.equal(player.health, 24, 'stationary player at spawn is never attacked');
  // Round-16: the post is now 8 blocks from spawn, so the mob can
  // wander to within 10 blocks of spawn — the safety property is that
  // it never reaches MELEE range of a player idling at spawn.
  assert.ok(Math.hypot(mob.x - player.x, mob.z - player.z) > 2.5, 'mob never reaches melee range of a player idling at spawn');
  // Round 18: the leashed Frostling now APPROACHES a player standing
  // at spawn and holds at ~5 blocks, so after the idle it is already
  // in click range — it did not stay at its post. The midpoint walk
  // below therefore starts with the mob already close, not 4 blocks
  // out; the engagement property (it closes to melee or attacks)
  // is what still has to hold.
  const idleDist = Math.hypot(mob.x - player.x, mob.z - player.z);
  assert.ok(idleDist > 2.5 && idleDist <= 5.5, 'the Frostling approached and holds in sword pick range, got ' + idleDist.toFixed(1));
  // The player walks out to the Frostling: the midpoint between spawn
  // and the post, ~4 blocks from the mob and 4 from spawn.
  const midX = (player.spawn.x + spot.x) / 2, midZ = (player.spawn.z + spot.z) / 2;
  player.x = midX; player.z = midZ;
  player.y = ctx.world.gen.column(Math.floor(midX), Math.floor(midZ)).h + 1;
  const startDist = Math.hypot(mob.x - player.x, mob.z - player.z);
  assert.ok(startDist < 10, 'player starts in engagement range, got ' + startDist.toFixed(1));
  stepMob(ctx, mob, 15);
  const endDist = Math.hypot(mob.x - player.x, mob.z - player.z);
  assert.ok(endDist < 5.5 || player.health < 24,
    'the Frostling closed to melee range (now ' + endDist.toFixed(1) + ' blocks) or attacked, HP ' + player.health);
});

test('three rapid click-picked sword attacks kill the demo Frostling (12 -> 8 -> 4 -> 0) with +16 XP', () => {
  assert.equal(winterKillXP('frostling', 1), 16, 'L1 Frostling is worth 16 XP');
  // Real Player swing with a real Mob, clickTarget set as the mousedown
  // handler sets it after pickMobByRay.
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const mob = new Mob(game, 'frostling', 0.5, 42.05, -2.5);
  game.mobs = [mob];
  const p = new Player(game);
  game.player = p;
  p.x = 0.5; p.y = 42; p.z = 0.5; p.yaw = 0; p.pitch = 0;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  const click = () => {
    p.clickTarget = mob; p.clickTargetT = 0.6;
    p.updateInteraction(0.05, {left: false, attackPressed: true});
    p.attackCd = 0;
  };
  click(); assert.equal(mob.hp, 8, 'first click-picked swing: 12 -> 8 HP');
  click(); assert.equal(mob.hp, 4, 'second swing: 8 -> 4 HP');
  click();
  // Lethal: HP 0 and the death animation started (deadT > 0). The mob's
  // `dead` flag only flips when remove() runs after the 0.9 s fall-over
  // animation in update(); the kill itself (XP + loot) fires in die().
  assert.ok(mob.hp <= 0 && mob.deadT > 0, 'third swing kills the Frostling (HP ' + mob.hp + ', deadT ' + mob.deadT + ')');
  // Real adventure XP award for the same kill, via the integration harness.
  const h = createTrialHarness();
  try {
    h.adventure.load(null);
    const xpBefore = h.adventure.serialize().xp;
    const m2 = new h.game.Mob(h.game, 'frostling', 0.5, 43, -2.5, {level: 1});
    m2.hp = 12; m2.maxHp = 12;
    h.game.mobs = [m2];
    const origin = [0.5, 43 + 1.62, 0.5];
    const aim2 = [0, (43 + 0.75) - origin[1], -3];
    const aim2Len = Math.hypot(...aim2);
    const picked = pickMobByRay(origin, aim2.map(v => v / aim2Len), h.game.mobs, Infinity, 5.0);
    assert.equal(picked === m2, true, 'the click ray picks the Frostling at 3 blocks');
    m2.hurt(4, 0, 0, true); m2.hurt(4, 0, 0, true); m2.hurt(4, 0, 0, true);
    assert.ok(m2.dead, 'three 4-damage hits kill it');
    const after = h.adventure.serialize();
    assert.equal(after.xp - xpBefore, 16, 'kill awards +16 XP');
    assert.equal(after.kills, 1, 'kill is counted');
    assert.ok(h.notifications.some(m => /\+16 XP/.test(m)), 'kill announces +16 XP, got: ' + JSON.stringify(h.notifications));
  } finally { h.restore(); }
});

test('reach is still enforced: a Frostling at 6+ blocks takes no damage, but the near pick reports it for the hint', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const mob = new Mob(game, 'frostling', player.x, player.y + 0.05, player.z - 6, {});
  game.mobs = [mob];
  player.yaw = 0; player.pitch = 0;
  const origin = [player.x, player.y + 1.62, player.z];
  const aimR = [mob.x - origin[0], (mob.y + 0.65) - origin[1], mob.z - origin[2]];
  const aimRLen = Math.hypot(...aimR);
  const dirR = aimR.map(v => v / aimRLen);
  assert.equal(pickMobByRay(origin, dirR, game.mobs, Infinity, 5.0), null,
    '6 blocks is beyond sword reach 5.0 m: no pick, no damage');
  assert.equal(pickMobByRay(origin, dirR, game.mobs, Infinity, 8.0) === mob, true,
    'the 8 m near pick still sees it, so the UI can say "too far"');
  const p = new Player(game);
  game.player = p;
  p.x = player.x; p.y = player.y; p.z = player.z; p.yaw = 0; p.pitch = 0;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.updateInteraction(0.05, {left: false, attackPressed: true});
  assert.equal(mob.hp, 12, 'a swing at 6 blocks does no damage');
});

// --- Cache-bust ------------------------------------------------------------
test('round-8 imports are cache-busted at ?v=23', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, pinRegex('js/main.js'), 'the entry module is ?v=23');
  assert.doesNotMatch(html, /\?v=7/, 'no ?v=7 left in the page');
  assert.match(main, pinRegex('from \'./trial-restart.js', '\''), 'the new trial-restart import is ?v=23');
  assert.match(main, pinRegex('from \'./hotbar-select.js', '\''), 'the hotbar-cycle import is ?v=23');
  assert.match(mobsSrc, pinRegex('from \'./combat-targeting.js', '\''), 'the widened warning-gate import is ?v=23');
  assert.doesNotMatch(main, /\?v=7/, 'main.js has no stale ?v=7 import');
  assert.doesNotMatch(flurry, /\?v=7/, 'flurry.js has no stale ?v=7 import');
});
test('round 6/7 regressions: map default zoom, Return to Spawn lands grounded with fly off', () => {
  // MAP_STEPS = [2,4,7,12] and the map opens at zoom index 2 -> step 7
  // (672-block view): the wide default that keeps labels readable.
  assert.match(readFileSync('js/explorer-map-core.js', 'utf8'), /MAP_STEPS=Object\.freeze\(\[2,4,7,12\]\)/,
    'map zoom steps include 7');
  assert.match(readFileSync('js/explorer-map.js', 'utf8'), /let zoom=2,/,
    'map opens at zoom index 2, i.e. step 7');
  assert.match(flurry, /flying=false/, 'rescue/Return to Spawn turns flight off');
  assert.match(main, /fallDist=0/, 'Return to Spawn resets fall distance');
  assert.match(flurry, /stopTrial\?\.\('Returned to spawn/, 'rescue ends the trial so its labels do not linger');
  assert.match(main, /const combatActive = active && !ui\.isOpen && !quickMenuOpen && !game\.tourActive && !player\.dead;/,
    'mob updates are gated while a UI is open');
});
