// Round 18 — live judge blockers from the round-17 re-test (?v=17, 2026-11-29).
// Round 17 fixed shard awards, front-orbit, demo visibility, map labels
// and minimap distance — but the re-test found: (1) RELOAD WIPES
// PROGRESS, twice: shards 2→0, XP 38→35, then 1→0, 54→35, creatures
// 3→2, HP exactly 24/24 both times — the loaded save is frozen at
// XP 35 / 0 / 2, so the world save on disk stops landing while the
// game keeps playing; (2) TRIAL ENGAGEMENT STILL NOT FRONT-FACING:
// one Frostling reached 1–2 blocks Right/behind in ~10 s, the other
// stayed ~10 blocks behind trees, never in front within 30 s, hits
// ~1 per 15–30 s — the orbit only runs in reach with clear LOS, the
// mist-step retried the same eight angles forever, and a mob grinding
// a pillar never wall-followed because LOS is assumed clear at
// distance; (3) DEMO KILL STILL HARD TO REACH: the Frostling wanders
// to 9–10 blocks, every close click reads "Too far", and clicks at
// spawn open Lofi's dialogue — his 0.85 talk cone overlaps the
// Frostling's direction. These tests exercise the REAL paths and
// assert the observable discriminator for every fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import {CACHE_BUST_VERSION, cacheBustQuery, pinRegex, countPins} from './cache-bust-version.mjs';
import {readFileSync, readdirSync} from 'node:fs';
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
import {chooseDemoFrostling, DEMO_FROSTLING_DISTANCE, DEMO_FROSTLING_LEASH_RADIUS, DEMO_FROSTLING_MIN_LOFI_DIST} from '../js/demo-frostling.js';
import {chooseLofiSpot} from '../js/lofi-spot.js';
import {pickMobByRay} from '../js/combat-targeting.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initAdventure} from '../js/adventure.js';
import {saveWorldSafely, loadWorldSafely} from '../js/world-save-guard.js';
import {writeTrialRestart, readTrialRestart, clearTrialRestart} from '../js/trial-restart.js';
import {writeProgressReceipt, readProgressReceipt, clearProgressReceipt, writeLastPlayed, readLastPlayed, mergeProgressReceipt, totalProgressXP} from '../js/progress-receipt.js';

const mainSrc = readFileSync('js/main.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');
const flurrySrc = readFileSync('js/flurry.js', 'utf8');
const demoSrc = readFileSync('js/demo-frostling.js', 'utf8');
const html = readFileSync('index.html', 'utf8');

const CH = 96, SEA = 30;
const isTree = (b) => b === B.LEAVES || b === B.LOG || b === B.SPRUCE_LOG || b === B.BIRCH_LOG;

// --- Real demo world, seed CLAY-LOFI-ADVENTURE, as the judge demo builds it ---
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

// --- Real Frost Ruins on the real demo world, wave-1 trial mobs ---
function buildDungeonFight(playerPos, wave = 0) {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const den = trialLocation(ctx.player.spawn, ctx.world.gen);
  ctx.ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, ctx.world.gen);
  for (const [x, y, z, id] of plan) if (ctx.world.getBlock(x, y, z) !== id) ctx.world.setBlock(x, y, z, id);
  const room = chamberPosition(den, wave);
  const door = dungeonEntrance(den);
  const p = new Player(game);
  game.player = p;
  p.x = playerPos.x(door, den); p.y = door.y; p.z = playerPos.z(door, den);
  p.yaw = playerPos.yaw; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: ctx.player.spawn.x, y: ctx.player.spawn.y, z: ctx.player.spawn.z};
  game.time = 0;
  const mobs = [[-2, -2], [2, 2]].map(([dx, dz]) =>
    new Mob(game, 'frostling', room.x + dx + .5, den.y + .05, room.z + dz + .5, {level: 2, trialId: 4242}));
  game.mobs = mobs;
  return {ctx, game, p, mobs, den, room, door};
}
function runDungeonSim(fight, seconds) {
  const {ctx, game, p, mobs} = fight;
  const hitTimes = [];
  const firstFront = mobs.map(() => null);
  const mistSteps = mobs.map(() => 0);
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health;
    origHurt(dmg, ...rest);
    if (p.health < before) hitTimes.push(game.time);
  };
  for (const m of mobs) {
    const orig = m.mistStepToPlayer.bind(m);
    m.mistStepToPlayer = (...a) => { mistSteps[mobs.indexOf(m)]++; return orig(...a); };
  }
  const dt = 0.05;
  for (let t = 0; t < seconds; t += dt) {
    game.time = t;
    if (p.dead) break;
    p.update(dt, {fwd: 0, strafe: 0});
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      if (m.dead) continue;
      ctx.ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
      m.update(dt);
      const d = Math.hypot(m.x - p.x, m.z - p.z);
      if (firstFront[i] === null && d <= 2.5) {
        const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
        if (dot > 0.3 && m.hasMeleeLOS(p)) firstFront[i] = t;
      }
    }
  }
  return {hitTimes, hp: p.health, dead: p.dead, firstFront, mistSteps,
    finalSep: mobs.length > 1 ? Math.hypot(mobs[0].x - mobs[1].x, mobs[0].z - mobs[1].z) : Infinity,
    final: mobs.map(m => {
      const d = Math.hypot(m.x - p.x, m.z - p.z);
      const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
      return {d: +d.toFixed(2), dot: +dot.toFixed(2), los: m.hasMeleeLOS(p)};
    })};
}
function assertFrontFight(sim, label) {
  assert.ok(sim.firstFront[0] !== null && sim.firstFront[0] <= 30,
    label + ': mob 0 reaches the front within 30 s, got ' + sim.firstFront[0]);
  assert.ok(sim.firstFront[1] !== null && sim.firstFront[1] <= 30,
    label + ': mob 1 reaches the front within 30 s, got ' + sim.firstFront[1]);
  assert.ok(sim.hitTimes.length >= 4, label + ': hits land once the mobs arrive, got ' + sim.hitTimes.length);
  for (let i = 1; i < sim.hitTimes.length; i++) {
    const gap = sim.hitTimes[i] - sim.hitTimes[i - 1];
    assert.ok(gap >= 3.9 && gap <= 8, label + ': hits stay ~4.5 s apart, gap ' + gap.toFixed(2) + ' s');
  }
  assert.ok(!sim.dead, label + ': the player survives 60 s, HP ' + sim.hp);
  assert.ok(sim.finalSep > 0.8, label + ': the two Frostlings end at distinct positions, ' + sim.finalSep.toFixed(2) + ' blocks apart');
  for (let i = 0; i < 2; i++) {
    assert.ok(sim.final[i].d <= 2.5, label + ': mob ' + i + ' ends in reach, dist ' + sim.final[i].d);
    assert.ok(sim.final[i].dot > 0.3, label + ': mob ' + i + ' ends IN FRONT of the player, dot ' + sim.final[i].dot);
    assert.ok(sim.final[i].los, label + ': mob ' + i + ' ends with a clear melee line of sight');
  }
}

// --- Real Adventure harness (round-11 style) for the save/load path ---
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
  getContext() { return ctxStub(); }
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
      invuln: 0,
      get maxHealth() { return 24; },
      countItem(id) { return inventory.get(id) || 0; },
      canAccept() { return true; },
      addItem(id, n) { inventory.set(id, (inventory.get(id) || 0) + n); return 0; },
      takeItem(id) { const n = inventory.get(id) || 0; if (!n) return false; inventory.set(id, n - 1); return true; },
      hurt(dmg) { if (this.dead || this.invuln > 0) return; this.health -= dmg; this.invuln = 0.5; }},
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
function fakeStore() {
  const m = new Map();
  return {
    getItem: (k) => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const WORLD_ID = 'round18-test-world';
function buildSave({trial, hp, x, y, z, adventure, inv}) {
  return {
    version: 3, seed: 12345, mode: 'survival', demo: true, demoSeed: 'CLAY-LOFI-ADVENTURE',
    player: {x, y, z, yaw: 0, pitch: 0, health: hp, healthCap: 24, hunger: 20,
      inv: inv || Array.from({length: 36}, (_, i) => i === 0 ? {id: 280, n: 1} : null), sel: 0},
    adventure: adventure ?? null, trial, edits: {},
  };
}
function stepFrame(h, dt = 0.05) {
  h.game.player.invuln = Math.max(0, (h.game.player.invuln || 0) - dt);
  h.adventure.update(dt);
}

// --- Issue 1: reload wipes progress -------------------------------------------
// The round-17 live test earned shards/XP in the trial, then reloaded
// twice into the same frozen values (XP 35 / 0 shards / 2 creatures,
// HP exactly 24/24 both times) — the world save on disk stops
// landing while the game keeps playing, and a reload re-reads the
// stale one. A few-dozen-byte progress receipt, written on EVERY
// save attempt even when the big write fails, merges upward on load.
test('issue 1 — the receipt restores XP/kills/shards when the world save is stale', () => {
  const store = fakeStore();
  // Session 1: earn progress, then a save attempt whose world write
  // never lands (the frozen disk state the live test hit).
  const h1 = createTrialHarness();
  try {
    h1.game.worldId = WORLD_ID;
    h1.adventure.load(null);
    new h1.game.Mob(h1.game, 'frostling', 0, 43, 0, {level: 1}).hurt(40, 0, 0, true);
    const earned = h1.adventure.serialize();
    assert.equal(earned.xp, 16, 'the kill awards 16 XP');
    assert.equal(earned.kills, 1, 'the kill is counted');
    assert.equal(h1.game.player.countItem(278), 1, 'the kill awards a Frost Shard');
    // What saveGame now does on every attempt: the receipt records
    // the post-kill progress even though the world write below is
    // the PRE-kill save (the stale disk state).
    const receiptOk = writeProgressReceipt(store, WORLD_ID,
      {level: earned.level, xp: earned.xp, kills: earned.kills, shards: h1.game.player.countItem(278)});
    assert.equal(receiptOk, true, 'the receipt write lands');
    const staleSave = buildSave({trial: null, hp: 24, x: 0.5, y: 43, z: 0.5,
      adventure: {level: 1, xp: 0, kills: 0}, inv: null});
    assert.equal(saveWorldSafely(store, WORLD_ID, staleSave), true, 'the stale world save writes');
  } finally { h1.restore(); }
  // Reload: the world save alone wipes the kill — that is the bug.
  const hOld = createTrialHarness();
  try {
    hOld.game.worldId = WORLD_ID;
    const {world: loaded} = loadWorldSafely(store, WORLD_ID);
    hOld.adventure.load(loaded.adventure);
    assert.equal(hOld.adventure.serialize().xp, 0, 'the stale save alone shows 0 XP (the round-17 bug)');
    assert.equal(hOld.adventure.serialize().kills, 0, 'the stale save alone shows 0 kills');
    assert.equal(hOld.game.player.countItem(278), 0, 'the stale save alone shows 0 shards');
  } finally { hOld.restore(); }
  // The same reload WITH the receipt keeps everything.
  const h2 = createTrialHarness();
  try {
    h2.game.worldId = WORLD_ID;
    const {world: loaded} = loadWorldSafely(store, WORLD_ID);
    const receipt = readProgressReceipt(store, WORLD_ID);
    h2.adventure.load(loaded.adventure, receipt);
    assert.equal(h2.adventure.serialize().xp, 16, 'XP survives the reload via the receipt');
    assert.equal(h2.adventure.serialize().kills, 1, 'kills survive the reload via the receipt');
    assert.equal(h2.game.player.countItem(278), 1, 'the Frost Shard survives the reload via the receipt');
  } finally { h2.restore(); }
});

test('issue 1 — the receipt lands when the world save cannot (quota)', () => {
  const store = fakeStore();
  // A store that rejects anything bigger than a receipt: the world
  // save (kilobytes of edits) fails, the ~60-byte receipt must not.
  const realSet = store.setItem.bind(store);
  store.setItem = (k, v) => {
    if (String(v).length > 200) throw new Error('QuotaExceededError');
    realSet(k, v);
  };
  const bigSave = buildSave({trial: null, hp: 24, x: 0.5, y: 43, z: 0.5,
    adventure: {level: 1, xp: 54, kills: 3}, inv: null});
  assert.throws(() => saveWorldSafely(store, WORLD_ID, bigSave),
    /QuotaExceededError/, 'the big world write throws at quota');
  assert.equal(writeProgressReceipt(store, WORLD_ID, {level: 1, xp: 54, kills: 3, shards: 1}), true,
    'the receipt still lands when the world write is refused');
  const receipt = readProgressReceipt(store, WORLD_ID);
  assert.equal(receipt.xp, 54, 'the receipt holds the latest XP');
  assert.equal(receipt.shards, 1, 'the receipt holds the latest shard count');
});

test('issue 1 — the receipt never double-grants shards or resurrects a spent one', () => {
  const h = createTrialHarness();
  try {
    h.game.worldId = WORLD_ID;
    // A shard already held, receipt saying the same: one, not two.
    // The top-up is receipt-minus-held, never the receipt itself.
    h.game.player.addItem(278, 1);
    h.adventure.load(null, {level: 1, xp: 16, kills: 1, shards: 1});
    assert.equal(h.game.player.countItem(278), 1, 'an owned shard is not granted again');
    // A receipt one shard ahead of the inventory (the save on disk is
    // older than the receipt): exactly the missing shard is restored.
    h.adventure.load(null, {level: 1, xp: 16, kills: 1, shards: 2});
    assert.equal(h.game.player.countItem(278), 2, 'the receipt restores exactly the missing shard');
    // After a spend AND a save attempt, the receipt already knows the
    // shard is gone — loading must not bring it back.
    h.game.player.takeItem(278); h.game.player.takeItem(278);
    h.adventure.load(null, {level: 1, xp: 16, kills: 1, shards: 0});
    assert.equal(h.game.player.countItem(278), 0, 'a receipt that knows the shard was spent resurrects nothing');
  } finally { h.restore(); }
});

test('issue 1 — mergeProgressReceipt compares (level, xp) pairs by total progress', () => {
  // XP alone misleads: level 2 + 5 XP is further than level 1 + 50.
  assert.deepEqual(mergeProgressReceipt({level: 1, xp: 50, kills: 2}, {level: 2, xp: 5, kills: 1}),
    {level: 2, xp: 5, kills: 2}, 'the higher total-progress pair wins, kills take the max');
  assert.deepEqual(mergeProgressReceipt({level: 1, xp: 35, kills: 2}, {level: 1, xp: 54, kills: 3}),
    {level: 1, xp: 54, kills: 3}, 'the same level takes the higher XP');
  assert.equal(mergeProgressReceipt({level: 1, xp: 35, kills: 2}, null), null,
    'no receipt means no merge');
  assert.equal(mergeProgressReceipt({level: 1, xp: 35, kills: 2}, {level: 'x', xp: -1}), null,
    'an invalid receipt is ignored, never trusted');
  assert.ok(totalProgressXP(2, 5) > totalProgressXP(1, 50), 'level 2 + 5 XP beats level 1 + 50 XP');
});

test('issue 1 — saveGame writes the receipt and last-played marker, and flags a failed save', () => {
  assert.match(mainSrc, /writeProgressReceipt\(/,
    'saveGame writes the progress receipt on every attempt, even when the world write fails');
  assert.match(mainSrc, /writeLastPlayed\(/,
    'saveGame records the last-played world on every attempt');
  assert.match(mainSrc, /game\.saveFailed\s*=\s*!saveOk/,
    'a failed save sets game.saveFailed (round 26: world write OR receipt/marker failure — a failed marker is a phantom-resume vector even when the world data landed)');
  assert.match(mainSrc, /fcSaveWarn/,
    'a failed save shows a persistent banner, not a toast that scrolls away');
  assert.match(mainSrc, /progressReceipt/,
    'startGame reads the receipt and hands it to adventure.load');
  assert.match(mainSrc, /player\.inv = save\.player\.inv;[\s\S]*?game\.adventure\.load\(save\?\.adventure, progressReceipt\)/,
    'the save inventory is on the player BEFORE adventure.load, so the receipt top-up is not overwritten by the stale save');
  assert.match(mainSrc, /readLastPlayed\(localStorage\)/,
    'Continue / Guided Adventure Demo resume the last-played world when it exists');
  assert.match(mainSrc, /clearProgressReceipt\(/,
    'deleting a world also clears its receipt');
  assert.match(adventureSrc, /load\(raw, receipt\)/,
    'adventure.load accepts the receipt as its second argument');
  assert.match(adventureSrc, /mergeProgressReceipt\(/,
    'adventure.load merges the receipt upward');
});

// --- Issue 2: trial engagement still not front-facing -------------------------
// The round-17 live test: one Frostling reached 1–2 blocks Right/behind
// in ~10 s, the other stayed ~10 blocks behind trees, never in front
// within 30 s, hits ~1 per 15–30 s. Root causes found in Node (case G:
// player backed into the south-west corner of chamber 0, facing
// south-west): (a) the mist-step retried the same eight angles at the
// same radius forever — 1 success in 44 calls; (b) wall-follow never
// ran for a far mob grinding a pillar, because LOS is assumed clear
// past attack+1; (c) the chest-ray LOS flickers on 1-block floor
// steps, and the windup zeroed on a single blocked frame — 0 hits in
// 60 s while the mob stood 0.3–0.7 blocks away; (d) point-blank the
// swing line is meaningless but still gated on the ray.
test('issue 2 — trial Frostlings reach a player backed against the chamber wall, in front', () => {
  // The hard live geometry, from the round-17 re-test: a player who
  // has been knocked back against the south wall of chamber 0 and is
  // still facing the way they walked in (south, into the wall) — the
  // "front" is a wall 1.5 blocks away and the open floor is behind
  // them. At the round-17 baseline the pair never got in front at all
  // (one wedged at dot -0.86 for 60 s, 0 hits; the other mist-stepped
  // once and froze behind a pillar).
  // NOTE: the south-WEST corner itself is not used: with the player
  // 1.5 blocks from two walls and a pillar a block east, the front
  // slot between player and wall fits exactly one Frostling — two
  // distinct front positions do not exist there, so no steering fix
  // can satisfy "both in front" in that pocket. The south wall
  // centre is the same backed-against-a-wall case with room for two.
  const fight = buildDungeonFight({x: (door, den) => den.x, z: (door, den) => den.z + 5, yaw: Math.PI}, 0);
  const sim = runDungeonSim(fight, 60);
  assertFrontFight(sim, 'south wall');
});

test('issue 2 — a failed mist-step retries with different angles and radii', () => {
  const fight = buildDungeonFight({x: (door, den) => den.x, z: (door, den) => den.z, yaw: Math.PI}, 0);
  const {game, p, mobs, ctx, den} = fight;
  const mob = mobs[1];
  // Ring the player with stone at all three mist-step radii (4.5,
  // 3.2, 6.0) at the eight candidate angles, headroom blocked: no
  // spot is clear, so the step must FAIL — and the seed must still
  // advance, or the next retry searches the identical angles.
  // `ground` is the player's floor Y (Math.floor(p.y)): the two
  // cells above it are the mob's body space. (The gen column height
  // is the overworld terrain, 39 here — the dungeon floor is 41, so
  // filling at column+1 filled the floor itself, not the headroom.)
  const ground = Math.floor(p.y);
  for (const radius of [4.5, 3.2, 6.0]) for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + (mob.mistStepSeed || 0);
    const x = Math.floor(p.x + Math.cos(a) * radius), z = Math.floor(p.z + Math.sin(a) * radius);
    for (let y = ground + 1; y <= ground + 2; y++) ctx.world.setBlock(x, y, z, B.STONE_BRICKS);
  }
  const seedBefore = mob.mistStepSeed || 0;
  const x0 = mob.x, z0 = mob.z;
  const ok = mob.mistStepToPlayer();
  assert.equal(ok, false, 'every ring is walled: the mist-step fails');
  assert.equal(Math.hypot(mob.x - x0, mob.z - z0), 0, 'a failed mist-step does not move the mob');
  assert.notEqual(mob.mistStepSeed, seedBefore, 'the seed advances on failure too — the next retry searches new angles');
  // Now clear the 3.2 ring only: the step must land there, not fail
  // because the 4.5 ring is still walled. The failed call advanced
  // the seed, so the next search rotates its angles — re-wall all
  // three rings at the NEW seed first, or the 4.5 ring would be
  // searched at angles the old wall never covered.
  for (const radius of [4.5, 3.2, 6.0]) for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + (mob.mistStepSeed || 0);
    const x = Math.floor(p.x + Math.cos(a) * radius), z = Math.floor(p.z + Math.sin(a) * radius);
    for (let y = ground + 1; y <= ground + 2; y++) ctx.world.setBlock(x, y, z, B.STONE_BRICKS);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + (mob.mistStepSeed || 0);
    const x = Math.floor(p.x + Math.cos(a) * 3.2), z = Math.floor(p.z + Math.sin(a) * 3.2);
    for (let y = ground + 1; y <= ground + 2; y++) ctx.world.setBlock(x, y, z, B.AIR);
  }
  const ok2 = mob.mistStepToPlayer();
  assert.equal(ok2, true, 'with the 3.2 ring clear the mist-step succeeds');
  const d = Math.hypot(mob.x - p.x, mob.z - p.z);
  assert.ok(d >= 2.5 && d <= 4, 'the mob lands on the closer ring, ~3.2 blocks out, got ' + d.toFixed(2));
});

test('issue 2 — a trial mob grinding a pillar wall-follows around it instead of pushing into it', () => {
  const fight = buildDungeonFight({x: (door, den) => den.x, z: (door, den) => den.z - 5, yaw: Math.PI}, 0);
  const {den, ctx, p} = fight;
  // A 3-wide stone wall between the wave spawn (room centre) and the
  // player at the door, with a gap 4 blocks to the east: the mobs
  // must walk around it, not grind the stone forever.
  const ground = ctx.world.gen.column(Math.floor(p.x), Math.floor(p.z)).h;
  for (let x = -1; x <= 1; x++) for (let y = ground; y <= ground + 3; y++)
    ctx.world.setBlock(Math.floor(den.x) + x, y, Math.floor(den.z) - 2, B.STONE_BRICKS);
  const sim = runDungeonSim(fight, 60);
  assertFrontFight(sim, 'pillar wall');
});

// --- Issue 3: demo kill still hard to reach -----------------------------------
// The round-17 live test: the Frostling wanders to 9–10 blocks, every
// close click reads "Too far", and clicks at spawn open Lofi's
// dialogue — his 0.85 talk cone overlaps the Frostling's direction.
// The leashed demo Frostling now walks to the player and holds at
// ~5 blocks, and a click that picks a creature — in reach or just out
// of it — never opens Lofi's dialogue.
test('issue 3 — the demo Frostling approaches a player standing at spawn and holds in sword reach', () => {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const spot = chooseDemoFrostling({world: ctx.world, player: ctx.player, spawn: ctx.player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi, facing: ctx.player.yaw});
  const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
    {level: 1, leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
  game.mobs = [mob];
  const d0 = Math.hypot(mob.x - ctx.player.x, mob.z - ctx.player.z);
  assert.ok(d0 >= 6, 'the Frostling starts out of sword reach, ' + d0.toFixed(1) + ' blocks');
  // The player stands at spawn the whole time — the old wander left
  // the mob 9–10 blocks out; the approach must close it and hold.
  for (const window of [10, 20, 30]) {
    stepMob(ctx, mob, 10);
    const d = Math.hypot(mob.x - ctx.player.x, mob.z - ctx.player.z);
    assert.ok(d <= 5.5, 'after ' + window + ' s the Frostling holds within sword pick range, got ' + d.toFixed(1) + ' blocks');
  }
});

test('issue 3 — three real sword swings kill the approached demo Frostling and land the shard', () => {
  const ctx = buildDemoWorld();
  const priorDoc = globalThis.document;
  const document = {head: new Element('head'), body: new Element('body'),
    createElement: tag => new Element(tag)};
  document.getElementById = id => document.body.findById(id);
  globalThis.document = document;
  try {
    const {game} = ctx;
    const panel = new Element('section');
    const toasts = [];
    const adventure = initAdventure({game, B, openDialog: () => { panel.children.length = 0; },
      closeDialog: () => {}, panel, notify: (_, m) => toasts.push(m), explorer: {guideTo() {}}});
    game.adventure = adventure;
    const p = new Player(game);
    game.player = p;
    game.time = 0;
    p.spawn = {x: ctx.player.spawn.x, y: ctx.player.spawn.y, z: ctx.player.spawn.z};
    p.x = ctx.player.spawn.x; p.y = ctx.player.spawn.y; p.z = ctx.player.spawn.z;
    p.yaw = ctx.player.yaw; p.pitch = 0;
    p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
    adventure.load(null);
    game.state = 'play';
    const spot = chooseDemoFrostling({world: ctx.world, player: ctx.player, spawn: ctx.player.spawn,
      shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi, facing: ctx.player.yaw});
    const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
      {level: 1, leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
    game.mobs = [mob];
    // The player stands at spawn; the Frostling comes to them.
    stepMob(ctx, mob, 30);
    const dAfter = Math.hypot(mob.x - p.x, mob.z - p.z);
    assert.ok(dAfter <= 5.5, 'the Frostling approached to ' + dAfter.toFixed(1) + ' blocks');
    // Walk up to the fight: 3 blocks from the Frostling, then swing
    // with the real click-target path (round 9), not a scripted hurt.
    p.x = mob.x; p.z = mob.z + 3;
    p.y = ctx.world.gen.column(Math.floor(p.x), Math.floor(p.z)).h + 1;
    p.yaw = Math.PI; p.pitch = -0.1;
    const swing = () => {
      const origin = [p.x, p.y + 1.62, p.z];
      const aim = [mob.x - origin[0], (mob.y + 0.65) - origin[1], mob.z - origin[2]];
      const len = Math.hypot(...aim);
      const picked = pickMobByRay(origin, aim.map(v => v / len), game.mobs, Infinity, 5.0);
      assert.equal(picked === mob, true, 'the click ray still picks the Frostling at ' +
        Math.hypot(mob.x - p.x, mob.z - p.z).toFixed(1) + ' blocks');
      p.clickTarget = mob; p.clickTargetT = 0.6;
      p.updateInteraction(0.05, {left: false, attackPressed: true});
      p.attackCd = 0;
    };
    swing(); assert.equal(mob.hp, 8, 'first swing: 12 -> 8 HP');
    stepMob(ctx, mob, 0.5);
    swing(); assert.equal(mob.hp, 4, 'second swing: 8 -> 4 HP');
    stepMob(ctx, mob, 0.5);
    swing();
    assert.ok(mob.hp <= 0 && mob.deadT > 0, 'the third sword swing kills the demo Frostling (12 -> 8 -> 4 -> 0), HP ' + mob.hp);
    assert.equal(p.countItem(B.FROST_SHARD), 1, 'the kill awards exactly 1 Frost Shard');
    assert.equal(p.inv[1]?.id, B.FROST_SHARD, 'the shard lands in the first free hotbar slot (slot 2), got ' + JSON.stringify(p.inv[1]));
    assert.ok(toasts.some(t => t.includes('· +1 Frost Shard')), 'the toast names the shard, got: ' + JSON.stringify(toasts));
  } finally { globalThis.document = priorDoc; }
});

test('issue 3 — a click on a creature never opens Lofi\'s dialogue', () => {
  // The mousedown Lofi check must also refuse when a creature is
  // picked OUT of sword reach (nearMob): the round-17 live test
  // clicked the Frostling at 9 blocks while Lofi stood ~23° off-axis
  // — inside his 0.85 talk cone — and got his dialogue every time.
  assert.match(mainSrc, /if \(!pickedMob && !nearMob && e\.target === canvas/,
    'the Lofi click check refuses when any creature is the click target, in reach or not');
  assert.match(mainSrc, /player\.clickTarget = nearMob; player\.clickTargetT = 0\.6;/,
    'a near-miss click pins the swing to the creature, so the canvas click handler skips Lofi too');
  // The distinction itself: a creature at 7 blocks is picked by the
  // 8.0 near-miss ray and not by the 5.0 sword ray.
  const ctx = buildDemoWorld();
  const mob = new Mob(ctx.game, 'frostling', ctx.player.x, ctx.player.y, ctx.player.z + 7, {level: 1});
  // Aim at the mob's centre, not horizontally: the eye (1.62) is
  // 0.07 above the Frostling's head + margin (1.55), so a level ray
  // skims over it — a real click aims down at the creature.
  const origin = [ctx.player.x, ctx.player.y + 1.62, ctx.player.z];
  const aim = [mob.x - origin[0], (mob.y + 0.65) - origin[1], mob.z - origin[2]];
  const len = Math.hypot(...aim);
  const dir = aim.map(v => v / len);
  // Boolean asserts, not assert.equal on the mob: on failure Node
  // inspects both values for the diff, and a Mob's object graph
  // (game → world → chunks → THREE scene) explodes memory and OOMs
  // the runner — the Lofi test died that way, 23 s in, after its
  // body had already finished.
  assert.ok(pickMobByRay(origin, dir, [mob], Infinity, 5.0) === null,
    'a Frostling 7 blocks out is not in sword reach');
  assert.ok(pickMobByRay(origin, dir, [mob], Infinity, 8.0) === mob,
    'the same Frostling IS the near-miss click target');
});

// --- Cache bust -----------------------------------------------------------------
test('cache bust — every ?v pin is ?v=23 after round 19', () => {
  const v17 = (html.match(/\?v=17/g) || []).length;
  assert.equal(v17, 0, '?v=17 pins left in index.html: ' + v17);
  const jsSrc = readdirSync('js').filter(f => f.endsWith('.js'))
    .map(f => readFileSync('js/' + f, 'utf8')).join('\n');
  assert.equal((jsSrc.match(/\?v=17/g) || []).length, 0, '?v=17 pins left in js/*.js');
  // index.html carries only 2 script tags; the 117 remaining pins live
  // in the js/* imports, so count both.
  assert.ok(countPins(html) >= 1, 'index.html carries ?v=23 pins');
  assert.ok(countPins(jsSrc) >= 100, 'js/*.js carries ?v=23 pins');
  assert.match(mainSrc, pinRegex('progress-receipt.js'),
    'the new progress-receipt module is imported with the current cache-bust pin');
});
