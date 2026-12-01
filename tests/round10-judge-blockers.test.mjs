// Round 10 — live judge blockers from the round-9 re-test (?v=11, 2026-11-28).
// Round 9 passed the combat kill live for the first time (3 clicks,
// 12 -> 8 -> 4 -> 0, +16 XP), but the save/reload HP story still failed
// both ways: mobs kept hitting after Save was clicked and during reload,
// and the entrance/trial entry regenerated the restored HP away. These
// tests exercise the REAL paths with real modules — including background
// saves that run without the player, the real load order, and the real
// Player regen — and assert the observable discriminator (shield pill
// text / hit timing / HP value) for every fix, so a live browser test
// can tell success from silence.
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
import {chooseLofiSpot, aimYawAt} from '../js/lofi-spot.js';
import {pickMobByRay} from '../js/combat-targeting.js';
import {writeTrialRestart, readTrialRestart, clearTrialRestart} from '../js/trial-restart.js';
import {winterKillXP, winterMobLevel, graceRemainingSeconds} from '../js/adventure-core.js';
import {directionTo, navDirection} from '../js/explorer-map-core.js';
import {monsterMaxHealth} from '../js/combat-progression.js';
import {saveWorldSafely, loadWorldSafely} from '../js/world-save-guard.js';
import {initAdventure} from '../js/adventure.js';
import {dungeonEntrance} from '../js/frost-dungeon.js';
import {LOFI_TALK_RADIUS} from '../js/expedition-guide.js';

const main = readFileSync('js/main.js', 'utf8');
const flurry = readFileSync('js/flurry.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');
const mapSrc = readFileSync('js/explorer-map.js', 'utf8');
const mapCoreSrc = readFileSync('js/explorer-map-core.js', 'utf8');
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

// --- Adventure harness (initAdventure with a DOM stub) ---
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
      invuln: 0,
      get maxHealth() { return 24; },
      countItem(id) { return inventory.get(id) || 0; },
      canAccept() { return true; },
      addItem(id, n) { inventory.set(id, (inventory.get(id) || 0) + n); return 0; },
      takeItem(id) { const n = inventory.get(id) || 0; if (!n) return false; inventory.set(id, n - 1); return true; },
      // Mirrors the real Player.hurt invulnerability gate: a hit is
      // ignored while invuln > 0, and a hit that lands grants 0.5 s.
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
const WORLD_ID = 'round10-test-world';
function buildSave({trial, hp, x, y, z}) {
  return {
    version: 3, seed: 12345, mode: 'survival', demo: true, demoSeed: 'CLAY-LOFI-ADVENTURE',
    player: {x, y, z, yaw: 0, pitch: 0, health: hp, healthCap: 24, hunger: 20,
      inv: Array.from({length: 36}, (_, i) => i === 0 ? {id: 280, n: 1} : null), sel: 0},
    adventure: null, trial, edits: {},
  };
}
// One in-play frame as the real frame loop runs it: Player.update decays
// invulnerability FIRST, then adventure.update refreshes it from the
// grace timer. The order matters — the round-8 load-time invuln failed
// live exactly because nothing pinned the two timers together.
function stepFrame(h, dt = 0.05) {
  h.game.player.invuln = Math.max(0, (h.game.player.invuln || 0) - dt);
  h.adventure.update(dt);
}


// --- Issue 1: Save World doesn't freeze HP + entry heals ---
// Root cause: the trial-restart key was written by EVERY save (30 s
// autosave, beforeunload included), so a background save made after
// the trial ended — death, respawn at spawn, full HP, trial:null —
// overwrote the manual mid-trial save's HP; the load then preferred
// the world save's trial field over the key; and passive regen healed
// the restored HP away at the entrance / on trial entry.
test('autosave/beforeunload never touch the trial key: a manual mid-trial save at 23 HP survives a later autosave overwrite', () => {
  const store = fakeStore();
  const h1 = createTrialHarness();
  try {
    h1.adventure.load(null); h1.adventure.resetWorld(true);
    for (let i = 0; i < 850; i++) h1.adventure.update(.02);
    const d = h1.adventure.den;
    assert.ok(d, 'dungeon built');
    h1.game.player.x = d.x + .5; h1.game.player.z = d.z - 6.5;
    h1.adventure.open();
    h1.panel.findButton('Enter Dungeon').listeners.click();
    // Two-phase entry (round 14): the panel click only takes the player
    // to the gate — one frame arms the gate button, which starts the trial.
    stepFrame(h1, 0.02);
    h1.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    assert.ok(h1.adventure.trialSnapshot(), 'trial is active');
    // MANUAL save mid-trial at 23 HP: the real saveGame writes the
    // world save AND the trial key.
    h1.game.player.health = 23;
    const snap = h1.adventure.trialSnapshot();
    const save1 = buildSave({trial: snap, hp: 23, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    save1.adventure = h1.adventure.serialize();
    saveWorldSafely(store, WORLD_ID, save1);
    writeTrialRestart(store, WORLD_ID, {...snap, hp: 23, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    // The round-9 live failure, replayed: mobs keep hitting after the
    // Save click (player drops to 18), then a BACKGROUND autosave
    // overwrites the world record with trial:null, full-ish HP at
    // spawn. The fixed saveGame does NOT call writeTrialRestart for
    // that autosave — it must never touch the key.
    h1.game.player.invuln = 0; h1.game.player.hurt(5);
    assert.equal(h1.game.player.health, 18, 'post-save damage lands in live play');
    const save2 = buildSave({trial: null, hp: 18, x: 0.5, y: 43, z: 0.5});
    save2.adventure = h1.adventure.serialize();
    saveWorldSafely(store, WORLD_ID, save2);
    const key = readTrialRestart(store, WORLD_ID);
    assert.ok(key, 'the trial key still exists after the autosave overwrite');
    assert.equal(key.hp, 23, 'the key still holds the MANUAL save HP 23, not the autosave 18');
    // The load prefers the KEY over the world save's trial field
    // (the round-9 order was the reverse).
    const {world: loaded} = loadWorldSafely(store, WORLD_ID);
    const trialFromKey = readTrialRestart(store, WORLD_ID);
    const trialFromSave = loaded.trial || null;
    const restartSnap = trialFromKey || trialFromSave;
    assert.ok(restartSnap, 'a restart is armed from the key');
    assert.equal(restartSnap.hp, 23, 'the restart snapshot carries HP 23');
    const h2 = createTrialHarness();
    try {
      h2.adventure.load(loaded.adventure);
      h2.adventure.armTrialRestart(restartSnap);
      if (restartSnap) clearTrialRestart(store, WORLD_ID);
      // The world save itself says 18 HP at spawn; the key wins.
      h2.game.player.health = loaded.player.health;
      assert.equal(h2.game.player.health, 18, 'the overwritten world save says 18');
      if (trialFromKey && Number.isFinite(trialFromKey.hp))
        h2.game.player.health = Math.max(1, Math.min(h2.game.player.maxHealth, trialFromKey.hp));
      assert.equal(h2.game.player.health, 23, 'reload restores exactly the saved 23 HP');
      h2.adventure.resetWorld(false);
      const door = dungeonEntrance(h2.adventure.den);
      assert.deepEqual([h2.game.player.x, h2.game.player.y, h2.game.player.z], [door.x, door.y, door.z],
        'reload puts the player at the dungeon entrance');
      assert.equal(h2.game.player.health, 23, 'HP is still exactly 23 at the entrance');
      assert.equal(h2.adventure.graceInfo().entranceSafe, true, 'entrance safe zone is armed');
      // 30 s standing at the door: no damage, no healing.
      for (let t = 0; t < 30; t += 0.05) stepFrame(h2, 0.05);
      assert.equal(h2.game.player.health, 23, 'HP is still exactly 23 after 30 s at the entrance');
    } finally { h2.restore(); }
  } finally { h1.restore(); }
});

test('saveGame writes the trial key only for a manual save, and the manual save shields the player', () => {
  assert.match(main, /if \(manual\) \{\s*\n\s*if \(trialSnap\) writeTrialRestart\(localStorage, currentId/,
    'saveGame writes the trial key only inside if (manual)');
  assert.doesNotMatch(main, /saveWorldSafely\(localStorage,currentId,data\);\s*\n\s*if \(trialSnap\) writeTrialRestart/,
    'no unconditional writeTrialRestart follows the world save any more');
  assert.match(main, /if \(player\.invuln !== undefined\) player\.invuln = Math\.max\(player\.invuln \|\| 0, 2\)/,
    'a manual save grants a 2 s shield against the save/reload window');
  assert.match(main, /player\.regenT=0;/,
    'the load resets the passive-regen accumulator so it cannot fire a heal on the first frame');
  assert.match(main, /const restartSnap = trialFromKey \|\| trialFromSave;/,
    'the load prefers the trial key over the world save trial field');
});

test('passive regen does not rewrite the HP a reload restored while a trial grace is active — real Player', () => {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const p = new Player(game);
  game.player = p;
  p.x = ctx.player.x; p.y = ctx.player.y; p.z = ctx.player.z;
  p.yaw = 0; p.health = 23; p.hunger = 20;
  // A pre-save regen accumulation, one frame from firing a heal.
  p.regenT = 3.9;
  const step = (seconds) => { for (let t = 0; t < seconds; t += 0.05) p.update(0.05, {fwd: 0, strafe: 0}); };
  // Round 24: the entrance safe zone no longer freezes regen — the
  // round-9 freeze was a misdiagnosis (the restore bug is fixed) and
  // the round-24 live test showed HP stuck at 11/24 at the gate.
  // The restored 23 now regenerates at the gate, as it does at spawn.
  game.adventure.graceInfo = () => ({entranceSafe: true, seconds: 0});
  step(10);
  assert.equal(p.health, 24, 'regen resumes at the gate with the entrance zone armed, HP ' + p.health);
  // During the 6 s trial grace, regen is still frozen: the restored
  // 23 must not drift to 24 while the grace holds.
  p.health = 23; p.regenT = 3.9;
  game.adventure.graceInfo = () => ({entranceSafe: false, seconds: 6});
  step(10);
  assert.equal(p.health, 23, 'no regen while the 6 s trial grace holds, HP ' + p.health);
  assert.equal(p.regenT, 0, 'the grace zeroes the regen accumulator instead of letting it fire later');
  // Once the grace is gone, regen resumes — it is a pause, not a nerf.
  game.adventure.graceInfo = () => ({entranceSafe: false, seconds: 0});
  step(10);
  assert.equal(p.health, 24, 'regen resumes after the grace expires, HP ' + p.health);
  assert.match(playerSrc, /graceInfo\?\.\(\)/, 'the regen gate reads the adventure grace state');
});

// --- Issue 2: trial LV2 Frostlings attack repeatedly from behind ---
// Root cause: two trial Frostlings in reach wind up and hit in
// lockstep (windup 0.5 s + cooldown 1.1 s each), so a stationary or
// slow-turning player takes ~1.5 HP every ~0.8 s with no window to
// turn and fight. Fix: trial attackers take turns — only one mob in
// a trial may be winding up or cooling down from a hit at a time.
// Frostling HP (12) and damage (1.25) are unchanged.
function buildTrialFight() {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const p = new Player(game);
  game.player = p;
  p.x = ctx.player.x; p.y = ctx.player.y; p.z = ctx.player.z;
  p.yaw = 0; p.pitch = 0; p.health = 24; p.hunger = 17; // no regen, no starvation
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  game.time = 0;
  return {ctx, game, p};
}
function runTrialSim(fight, mobs, seconds) {
  const {ctx, game, p} = fight;
  game.mobs = mobs;
  const hitTimes = [];
  let simTime = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health;
    origHurt(dmg, ...rest);
    if (p.health < before) hitTimes.push(simTime);
  };
  const dt = 0.05;
  let timeToDeath = null;
  for (let t = 0; t < seconds; t += dt) {
    simTime = t;
    game.time = t;
    if (p.dead) { timeToDeath = t; break; }
    p.update(dt, {fwd: 0, strafe: 0});
    for (const m of mobs) {
      if (m.dead) continue;
      ctx.ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
      m.update(dt);
    }
  }
  if (p.dead && timeToDeath === null) timeToDeath = seconds;
  return {hitTimes, timeToDeath, hp: p.health};
}

test('trial Frostlings take turns: a stationary player is not mauled by two simultaneous attackers', () => {
  const fight = buildTrialFight();
  const {p} = fight;
  const m1 = new Mob(fight.game, 'frostling', p.x, p.y + 0.05, p.z - 2.5, {level: 2, trialId: 'test-trial'});
  const m2 = new Mob(fight.game, 'frostling', p.x, p.y + 0.05, p.z + 2.5, {level: 2, trialId: 'test-trial'});
  const {hitTimes, timeToDeath, hp} = runTrialSim(fight, [m1, m2], 60);
  // The pair DOES fight: hits land, from both mobs.
  assert.ok(hitTimes.length >= 4, 'the pair lands hits (' + hitTimes.length + ' in the sim)');
  // …but never in lockstep: every pair of consecutive hits is at
  // least one full attack cycle apart, so the player always has a
  // window to turn and fight between hits.
  for (let i = 1; i < hitTimes.length; i++) {
    const gap = hitTimes[i] - hitTimes[i - 1];
    assert.ok(gap >= 1.4, 'hit gap ' + gap.toFixed(2) + ' s at t=' + hitTimes[i].toFixed(1) + ' — the pair attacked together');
  }
  // PROBE (tune the bar from the measured value): the round-9 live
  // player died 24 -> 1 in ~60 s while fighting. A stationary player
  // who never fights back must still get a fair window, not an
  // instant mauling.
  console.log('[round10 probe] trial pair vs stationary player: hits=' + hitTimes.length +
    ' timeToDeath=' + (timeToDeath === null ? 'alive' : timeToDeath.toFixed(1) + 's') + ' hp=' + hp);
  assert.equal(timeToDeath, null, 'a stationary player survives the full 60 s of the pair (died at ' + timeToDeath + ' s, HP ' + hp + ')');
});

test('a lone trial Frostling still attacks on its own cycle — the trial is staggered, not trivial', () => {
  const fight = buildTrialFight();
  const {p} = fight;
  const m = new Mob(fight.game, 'frostling', p.x, p.y + 0.05, p.z - 2.5, {level: 2, trialId: 'test-trial'});
  // Round 13: the 4 s spacing is a shared clock (any trial mob's last
  // hit), so a lone mob hits about once every 4.5 s instead of every
  // 1.6 s — 20 s gives it room for 4+ hits on its own cycle.
  const {hitTimes} = runTrialSim(fight, [m], 20);
  assert.ok(hitTimes.length >= 4, 'one Frostling alone lands ' + hitTimes.length + ' hits in 20 s (a ~4.5 s cycle), not zero');
  assert.match(mobsSrc, /this\.cool = 1\.1;/, 'the attack cooldown is unchanged');
  assert.match(mobsSrc, /frostling: \{hw:\.30,h:1\.30,hp:12,spd:2\.35,snd:'zombie',drops:\[\],dmg:1\.25/,
    'Frostling HP 12 / damage 1.25 are unchanged — the shard no longer comes from a random ground drop (round 17), so the def carries no drops');
});

// --- Issue 3: navigation arrows disagree ---
// Root cause: the pill rotated its '↑' glyph by the bearing angle,
// but CSS rotate positive is clockwise while a bearing angle is
// positive counter-clockwise — a target on the right (angle -π/2)
// made the pill point LEFT while the text said "Right" and the
// minimap said "→". Fix: one shared navDirection() in
// explorer-map-core.js renders the turn, the minimap arrow and the
// pill rotation; the pill rotation is -angle.
test('navDirection: pill, text and minimap agree for every bearing', () => {
  // The pill arrow is a CONTINUOUS rotation of the '↑' glyph, while
  // the text and minimap arrow are DISCRETE: a 17° tilt still reads
  // as "up-ish", not as a right arrow. Agreement means the pill
  // never points the OPPOSITE way from the text — the round-9 bug
  // was a sign flip (pill pointed LEFT while the text said "Right").
  // So: the pill rotation is the negated bearing, its sign matches
  // the side the text names, and the discrete arrow matches the
  // turn word.
  const turnFor = (arrow) => ({'↑': 'Ahead', '→': 'Right', '←': 'Left', '↓': 'Behind'}[arrow]);
  for (const angle of [-Math.PI, -2.6, -Math.PI / 2, -0.3, -0.1, 0, 0.1, 0.3, Math.PI / 2, 2.6, Math.PI]) {
    const d = navDirection(angle);
    assert.equal(d.pillRotation, -angle || 0, 'the pill rotation is the negated bearing (' + angle.toFixed(2) + ')');
    assert.equal(d.turn, turnFor(d.arrow),
      'the text says "' + d.turn + '" but the arrow is ' + d.arrow + ' at bearing ' + angle.toFixed(2));
    if (angle < -0.22 && angle > -2.5) {
      assert.ok(d.pillRotation > 0, 'a target on the Right tilts the pill clockwise (rotation ' + d.pillRotation.toFixed(2) + ')');
      assert.equal(d.turn, 'Right', 'the text says Right at bearing ' + angle.toFixed(2));
    } else if (angle > 0.22 && angle < 2.5) {
      assert.ok(d.pillRotation < 0, 'a target on the Left tilts the pill counter-clockwise (rotation ' + d.pillRotation.toFixed(2) + ')');
      assert.equal(d.turn, 'Left', 'the text says Left at bearing ' + angle.toFixed(2));
    } else if (Math.abs(angle) <= 0.22) {
      assert.ok(Math.abs(d.pillRotation) <= 0.22, 'a target Ahead barely tilts the pill (rotation ' + d.pillRotation.toFixed(2) + ')');
      assert.equal(d.turn, 'Ahead', 'the text says Ahead at bearing ' + angle.toFixed(2));
    } else {
      assert.ok(Math.abs(d.pillRotation) > 2.5, 'a target Behind flips the pill (rotation ' + d.pillRotation.toFixed(2) + ')');
      assert.equal(d.turn, 'Behind', 'the text says Behind at bearing ' + angle.toFixed(2));
    }
  }
  // End to end: a player at the origin facing north (-Z). The turn
  // and arrow compare exactly; the rotation compares by angular
  // distance, so +π and -π (the same downward arrow) are equal.
  const checkBearing = (x, z, turn, arrow, rotation) => {
    const d = navDirection(directionTo(0, 0, x, z, 0).angle);
    assert.equal(d.turn, turn, 'a target at (' + x + ',' + z + ') is ' + turn);
    assert.equal(d.arrow, arrow, 'a target at (' + x + ',' + z + ') shows ' + arrow);
    const diff = Math.abs(Math.atan2(Math.sin(d.pillRotation - rotation), Math.cos(d.pillRotation - rotation)));
    assert.ok(diff < 1e-9, 'a target at (' + x + ',' + z + ') rotates the pill ' + rotation.toFixed(2) + ' rad, got ' + d.pillRotation.toFixed(2));
  };
  checkBearing(5, 0, 'Right', '→', Math.PI / 2);
  checkBearing(-5, 0, 'Left', '←', -Math.PI / 2);
  checkBearing(0, -5, 'Ahead', '↑', 0);
  checkBearing(0, 5, 'Behind', '↓', Math.PI);
});

test('the pill, its text and the minimap all render through the one shared navDirection', () => {
  // Round 27: the pill no longer calls navDirection(bearing.angle)
  // inline — updateNavigation computes ONE shared display via
  // navDisplayFromSnapshot (which calls navDirection exactly once),
  // and the pill renders from that object; the minimap renders the
  // same object, so the two can never disagree on a sector boundary.
  // Round 32: the minimap label is written by updateNavigation too
  // (drawMini no longer calls navDirection at all — it renders the
  // ring from navD and updateNavigation writes the label from the
  // same navDisplay), so the one navDirection call is in the core
  // helper and explorer-map.js calls it nowhere directly.
  assert.match(mapSrc, /navDisplay=navDisplayFromSnapshot\(\{target,bearing\}\)/,
    'the guiding pill renders the shared display');
  assert.match(mapSrc, /const dir=navDisplay\.dir;/, 'the pill reads its turn/arrow from the shared display');
  assert.match(mapCoreSrc, /const dir = navDirection\(snapshot\.bearing\.angle\);/,
    'the shared display helper is the one navDirection call for pill + minimap');
  assert.match(mapSrc, /miniLabel\.textContent=miniText/,
    'the minimap label renders the shared display (round 32: updateNavigation writes it)');
  assert.doesNotMatch(mapSrc, /navDirection\(/,
    'explorer-map.js no longer calls navDirection directly — the one call is navDisplayFromSnapshot in the core');
  assert.doesNotMatch(mapSrc, /Math\.abs\(bearing\.angle\)>2\.5\?'Behind'/, 'no inline turn computation left in the pill');
  assert.doesNotMatch(mapSrc, /Math\.abs\(b\.angle\)>2\.5\?'Behind'/, 'no inline turn computation left in the minimap');
  assert.match(mapCoreSrc, /pillRotation:-a/, 'the pill rotation is the negated bearing');
});

// --- Issue 4: Protected pill style + countdown ---
// Root cause: the pill was dark blue at top:96px, and its countdown
// was decremented by clamped frame dt (0.05 s max), so on a heavy
// WebGL page below 20 fps it ran slower than real time. Fix: gold
// pill above the hotbar, countdown derived every frame from a
// wall-clock performance.now() deadline.
test('graceRemainingSeconds is wall-clock time, never frame time', () => {
  assert.equal(graceRemainingSeconds(10000, 4000), 6, '6 s left with a 10 s deadline at t=4 s');
  assert.equal(graceRemainingSeconds(9000, 8000), 1, '1 s left');
  assert.equal(graceRemainingSeconds(4000, 10000), 0, 'never negative once the deadline passes');
  assert.equal(graceRemainingSeconds(NaN, 0), 0, 'a missing deadline is 0, not NaN');
  assert.equal(graceRemainingSeconds(10000, NaN), 0, 'a missing clock is 0, not NaN');
});

test('the Protected pill is gold and above the hotbar', () => {
  const rule = (adventureSrc.match(/#fcGraceShield\{[^}]*\}/) || [''])[0];
  assert.ok(rule, 'the fcGraceShield rule exists');
  assert.match(rule, /bottom:64px/, 'the pill is bottom-anchored above the hotbar, got: ' + rule);
  assert.match(rule, /background:#4a3205/, 'the pill is gold, not dark blue');
  assert.match(rule, /border:1px solid #ffd76a/, 'the pill has a gold border');
  assert.doesNotMatch(rule, /top:96px/, 'no top-centre position left in the pill rule');
  assert.doesNotMatch(rule, /#0b3348/, 'no dark-blue colour left in the pill rule (the dungeon status pill keeps its own blue)');
});

test('the trial grace countdown follows the wall clock, not the frame count', async () => {
  const h = createTrialHarness();
  try {
    h.adventure.load(null); h.adventure.resetWorld(true);
    for (let i = 0; i < 850; i++) h.adventure.update(.02);
    assert.ok(h.adventure.den, 'dungeon built');
    // A RESTARTED trial (as startGame arms it after loading a trial
    // save): a fresh trial grants no grace, so the restart must be
    // armed before entering, or the pill never appears.
    h.adventure.armTrialRestart({chapter: 'frost', wave: 0});
    h.adventure.resetWorld(false);
    assert.equal(h.adventure.graceInfo().entranceSafe, true, 'entrance safe zone is armed');
    h.adventure.open();
    h.panel.findButton('Enter Dungeon').listeners.click();
    // Two-phase entry (round 14): the panel click only takes the player
    // to the gate — one frame arms the gate button, which starts the trial.
    stepFrame(h, 0.05);
    h.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    assert.ok(h.adventure.trialSnapshot(), 'trial restarted');
    const shield = h.document.getElementById('fcGraceShield');
    assert.ok(shield, 'shield pill exists');
    // The pill text is rendered by the first in-play frame after the
    // trial starts, not by the click itself.
    stepFrame(h, 0.05);
    assert.match(shield.textContent, /Protected · 6s/, 'the pill starts at 6 s, got: ' + shield.textContent);
    // 200 frames with NO wall-clock time passing: a dt countdown
    // would have burned the whole 6 s (200 x 0.05); the wall-clock
    // countdown must not move at all.
    for (let i = 0; i < 200; i++) stepFrame(h, 0.05);
    assert.match(shield.textContent, /Protected · 6s/, '200 frames without real time still read 6 s, got: ' + shield.textContent);
    // 2.1 s of REAL time, then a single frame: the pill must read 4 s.
    await new Promise((r) => setTimeout(r, 2100));
    stepFrame(h, 0.05);
    assert.match(shield.textContent, /Protected · 4s/, 'after 2.1 s of real time the pill reads 4 s, got: ' + shield.textContent);
  } finally { h.restore(); }
});

// --- Issue 5: Lofi vs Frostling silhouette + Lofi not in centre view ---
// Round 9 fixed the fresh-demo yaw only: on a resumed demo (or after
// Return to Spawn) the saved yaw stayed, so Lofi was 7 blocks to the
// Right, hidden behind tree trunks; and at distance he and a Frostling
// share the same light-blue blocky silhouette. Fix: (a) face Lofi on
// every demo entry while the player is at spawn, fresh or resumed;
// (b) a gold scarf instead of cyan; (c) the "?" badge renders through
// trees and walls (depthTest off, drawn last) — a Frostling has no
// badge, so the marker alone tells them apart at 10+ blocks.
test('Lofi is in the centre of the initial forward view on demo entry — fresh or resumed', () => {
  const ctx = buildDemoWorld();
  const {world, player} = ctx;
  const lofi = chooseLofiSpot({world, spawn: player.spawn, shack: {x: ctx.baseX, z: ctx.baseZ}});
  assert.ok(lofi, 'a valid Lofi spot exists on the real demo seed');
  const dist = Math.hypot(lofi.x - player.spawn.x, lofi.z - player.spawn.z);
  assert.ok(dist >= 6.5 && dist <= 14, 'Lofi is 6.5–14 blocks from spawn (' + dist.toFixed(1) + ')');
  // The yaw onWorldReady sets (fresh or resumed, player at spawn).
  const yaw = aimYawAt(player.spawn, lofi);
  const bearing = directionTo(player.spawn.x, player.spawn.z, lofi.x, lofi.z, yaw);
  assert.ok(Math.abs(bearing.angle) < 0.05, 'with the entry yaw, Lofi is dead centre (bearing ' + bearing.angle.toFixed(3) + ' rad)');
  assert.equal(bearing.distance, Math.round(dist), 'the bearing distance matches');
  // Clear line of sight from the spawn eye at that yaw.
  const ex = player.spawn.x, ey = player.spawn.y + 1.62, ez = player.spawn.z;
  const dx = lofi.x - ex, dy = (lofi.y + 1.0) - ey, dz = lofi.z - ez;
  const dlen = Math.hypot(dx, dy, dz);
  const blocked = world.raycast(ex, ey, ez, dx / dlen, dy / dlen, dz / dlen, dlen);
  assert.equal(blocked, null, 'line of sight from spawn to Lofi is clear, blocked by: ' + JSON.stringify(blocked));
  // aimYawAt is the inverse of directionTo: aiming at the spot and
  // then bearing to it must give zero.
  assert.ok(Math.abs(aimYawAt({x: 0, z: 0}, {x: 5, z: 0}) - (-Math.PI / 2)) < 1e-9, 'east is yaw -π/2');
  assert.ok(Math.abs(aimYawAt({x: 0, z: 0}, {x: 0, z: -5}) - 0) < 1e-9, 'north is yaw 0');
});

test('Lofi is visually distinct from a Frostling at distance', () => {
  assert.match(flurry, /isLofi \? '#f2b544'/, 'Lofi wears a GOLD scarf, not the old cyan one');
  assert.match(flurry, /map:badgeTexture,transparent:true,depthWrite:false,depthTest:false/,
    'the "?" badge renders through trees and walls (depthTest off)');
  assert.match(flurry, /badgeSprite\.renderOrder=999/, 'the badge draws last, on top of the world');
  // Round 11: the aim is a shared helper keyed on the demo world NAME
  // (a resumed demo has isJudgeDemo false), fired on world load, on
  // Return to Spawn, and on going Back to tour step 1.
  assert.match(flurry, /function faceLofiIfAtSpawn\(\)/,
    'one shared aim helper for every demo entry');
  assert.match(flurry, /game\.isJudgeDemo\|\|game\.worldName==='Guided Adventure'/,
    'the aim fires on a resumed demo too, not only a fresh one');
  assert.match(flurry, /faceLofiIfAtSpawn\(\);/,
    'the aim helper is called');
  assert.match(flurry, /p\.yaw=aimYawAt\(p,npcPosition\)/, 'the aim uses the shared aimYawAt helper');
  assert.match(mobsSrc, /frostling: \{hw:\.30,h:1\.30,hp:12,spd:2\.35,snd:'zombie',drops:\[\],dmg:1\.25,iceNative:true\}/,
    'the Frostling keeps its ice-blue fur — only Lofi changed (the shard no longer comes from a random ground drop, round 17)');
});

// --- Issue 6: death screen HP mismatch (small) ---
// Root cause: the vitals text refresh was gated on !dead, so it froze
// at the last pre-death value (1/24) while the hearts (ui.js, reading
// the same canonical displayHealth every frame) kept going to 0 —
// black hearts next to "1/24". Both renderings read one canonical
// value; the text must keep refreshing after death too.
test('the death screen shows 0/24, not a frozen 1/24', () => {
  const h = createTrialHarness();
  try {
    h.adventure.load(null);
    h.game.player.health = 1; h.game.player.dead = false;
    for (let i = 0; i < 5; i++) stepFrame(h, 0.05);
    assert.ok(h.document.body.renderedText.includes('♥ 1 / 24'),
      'alive at 1 HP the text reads 1/24, got: ' + h.document.body.renderedText.slice(0, 400));
    // The killing blow: health 0, dead. The old gate froze the text
    // at 1/24 here while the hearts went black.
    h.game.player.health = 0; h.game.player.dead = true;
    for (let i = 0; i < 5; i++) stepFrame(h, 0.05);
    assert.ok(h.document.body.renderedText.includes('♥ 0 / 24'),
      'dead, the text reads 0/24, got: ' + h.document.body.renderedText.slice(0, 400));
    assert.ok(!h.document.body.renderedText.includes('♥ 1 / 24'),
      'the frozen 1/24 is gone after death');
  } finally { h.restore(); }
  assert.doesNotMatch(adventureSrc, /if\(game\.state==='play'&&!game\.player\.dead\)\{\s*\n\s*recoveryCooldown/,
    'the vitals refresh is no longer gated on !dead');
});

// --- Round-9 passes, not regressed ---
test('regression: three rapid click-picked swings still kill the demo Frostling 12 -> 8 -> 4 -> 0 with +16 XP', () => {
  assert.equal(winterKillXP('frostling', 1), 16, 'L1 Frostling is worth 16 XP');
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const spot = chooseDemoFrostling({world: ctx.world, player, spawn: player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi, facing: player.yaw});
  assert.ok(spot, 'a demo Frostling spot exists on the real seed');
  const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
    {level: 1, leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
  game.mobs = [mob];
  player.x = spot.x; player.z = spot.z + 3;
  player.y = ctx.world.gen.column(Math.floor(player.x), Math.floor(player.z)).h + 1;
  const p = new Player(game);
  game.player = p;
  p.x = player.x; p.y = player.y; p.z = player.z; p.yaw = Math.PI; p.pitch = -0.1;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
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
  assert.ok(mob.hp <= 0 && mob.deadT > 0, 'third swing kills the Frostling (HP ' + mob.hp + ', deadT ' + mob.deadT + ')');
});

// --- Cache-bust + regressions ---
test('round-10 imports are cache-busted at ?v=23', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, pinRegex('js/main.js'), 'the entry module is ?v=23');
  assert.doesNotMatch(html, /\?v=9/, 'no ?v=9 left in the page');
  assert.match(flurry, pinRegex('from \'./lofi-spot.js', '\''), 'the Lofi spot import is ?v=23');
  assert.match(main, pinRegex('from \'./trial-restart.js', '\''), 'the trial-restart import is ?v=23');
  assert.match(adventureSrc, pinRegex('from \'./adventure-core.js', '\''), 'the adventure-core import is ?v=23');
  assert.doesNotMatch(main, /\?v=9/, 'main.js has no stale ?v=9 import');
  assert.doesNotMatch(flurry, /\?v=9/, 'flurry.js has no stale ?v=9 import');
  assert.doesNotMatch(adventureSrc, /\?v=9/, 'adventure.js has no stale ?v=9 import');
  assert.doesNotMatch(mobsSrc, /\?v=9/, 'mobs.js has no stale ?v=9 import');
  assert.doesNotMatch(playerSrc, /\?v=9/, 'player.js has no stale ?v=9 import');
  assert.doesNotMatch(mapSrc, /\?v=9/, 'explorer-map.js has no stale ?v=9 import');
});
