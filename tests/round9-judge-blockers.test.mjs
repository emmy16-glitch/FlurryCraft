// Round 9 — live judge blockers from the round-8 re-test (?v=11, 2026-11-28).
// Round 7's trial-save fix and round 8's trial key both passed in Node but
// failed live in ways Node didn't catch — autosave overwriting, toasts
// expiring behind the loading screen, invulnerability not surviving the
// real load path. These tests exercise the REAL paths with real modules,
// including background saves that run without the player, and assert the
// observable discriminator (shield pill / hit marker) for every fix, so
// a live browser test can tell success from silence.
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
import {chooseLofiSpot} from '../js/lofi-spot.js';
import {pickMobByRay} from '../js/combat-targeting.js';
import {writeTrialRestart, readTrialRestart, clearTrialRestart} from '../js/trial-restart.js';
import {winterKillXP, winterMobLevel} from '../js/adventure-core.js';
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
const WORLD_ID = 'round9-test-world';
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

// --- Issue 1: no grace period on trial restart ---
test('trial restart: entrance safe zone holds HP for 30 s while the player stands at the door', () => {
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
    h1.game.player.health = 20;
    const snap = h1.adventure.trialSnapshot();
    const save1 = buildSave({trial: snap, hp: 20, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    save1.adventure = h1.adventure.serialize();
    saveWorldSafely(store, WORLD_ID, save1);
    writeTrialRestart(store, WORLD_ID, {...snap, hp: 20, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    // The round-8 live failure, replayed: death, respawn at spawn with
    // full HP, and an autosave overwriting the world record.
    const save2 = buildSave({trial: null, hp: 24, x: 0.5, y: 43, z: 0.5});
    save2.adventure = h1.adventure.serialize();
    saveWorldSafely(store, WORLD_ID, save2);
    const {world: loaded} = loadWorldSafely(store, WORLD_ID);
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
      const door = dungeonEntrance(h2.adventure.den);
      assert.deepEqual([h2.game.player.x, h2.game.player.y, h2.game.player.z], [door.x, door.y, door.z],
        'reload puts the player at the dungeon entrance');
      assert.equal(h2.game.player.health, 20, 'HP is the saved 20');
      // The entrance safe zone is armed and VISIBLE.
      assert.equal(h2.adventure.graceInfo().entranceSafe, true, 'entrance safe zone is armed on restart');
      const shield = h2.document.getElementById('fcGraceShield');
      assert.ok(shield, 'shield pill exists');
      // 30 s standing at the door while entrance Frostlings swing every
      // ~1.6 s (the round-8 live drain: 24 -> 8 in seconds). In the real
      // frame loop the player.update decay runs before adventure.update;
      // stepFrame reproduces that order.
      let hitAt = 0;
      for (let t = 0; t < 30; t += 0.05) {
        stepFrame(h2, 0.05);
        hitAt += 0.05;
        if (hitAt >= 1.6) { hitAt = 0; h2.game.player.hurt(1.25); }
      }
      assert.equal(h2.game.player.health, 20, 'no HP lost at the entrance during 30 s of attacks, HP ' + h2.game.player.health);
      assert.equal(shield.style.display, 'block', 'shield pill is visible while the safe zone holds');
      // Round 11: the entrance pill is a real countdown ("Protected ·
      // Ns"), not the old static "Safe at the entrance" text — the
      // round-10 live test could not tell the zone was still holding.
      assert.match(shield.textContent, /Protected · \d+s/, 'entrance pill counts down, got: ' + shield.textContent);
      // Walking away ends the safe zone: the protection is for the
      // entrance, not a permanent bubble.
      h2.game.player.x = door.x + 20; h2.game.player.z = door.z + 20;
      stepFrame(h2, 0.05);
      assert.equal(h2.adventure.graceInfo().entranceSafe, false, 'leaving the entrance clears the safe zone');
      assert.equal(shield.style.display, 'none', 'shield pill hides once the player walks away');
    } finally { h2.restore(); }
  } finally { h1.restore(); }
});

test('trial restart: entering the trial grants a visible 6 s grace that actually blocks damage', async () => {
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
    stepFrame(h1, 0.02);
    h1.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    h1.game.player.health = 20;
    const snap = h1.adventure.trialSnapshot();
    const save1 = buildSave({trial: snap, hp: 20, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    save1.adventure = h1.adventure.serialize();
    saveWorldSafely(store, WORLD_ID, save1);
    writeTrialRestart(store, WORLD_ID, {...snap, hp: 20, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    const {world: loaded} = loadWorldSafely(store, WORLD_ID);
    const h2 = createTrialHarness();
    try {
      h2.adventure.load(loaded.adventure);
      h2.adventure.armTrialRestart(readTrialRestart(store, WORLD_ID));
      clearTrialRestart(store, WORLD_ID);
      h2.game.player.health = 20;
      h2.adventure.resetWorld(false);
      assert.equal(h2.adventure.graceInfo().entranceSafe, true, 'safe zone armed');
      // The player clicks "Enter Frost Ruins": the trial restarts.
      h2.adventure.open();
      h2.panel.findButton('Enter Dungeon').listeners.click();
      // Two-phase entry (round 14): the panel click only takes the player
      // to the gate — one frame arms the gate button, which starts the trial.
      stepFrame(h2, 0.02);
      h2.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
      assert.ok(h2.adventure.trialSnapshot(), 'trial restarted');
      const info = h2.adventure.graceInfo();
      assert.equal(info.entranceSafe, false, 'entering consumes the safe zone');
      assert.ok(info.seconds >= 5.9 && info.seconds <= 6, '6 s trial grace granted, got ' + info.seconds);
      assert.ok(h2.notifications.some(m => /protected for 6 seconds/.test(m)),
        'grace toast shown, got: ' + JSON.stringify(h2.notifications));
      const shield = h2.document.getElementById('fcGraceShield');
      // 6 s of wave Frostlings swinging every ~1.6 s: HP must not move,
      // and the shield pill must count down visibly. The grace is a
      // WALL-CLOCK countdown (round 10): stepping frames without real
      // time passing cannot expire it, so this loop proves the shield
      // holds under fire, and the expiry below waits real time.
      let hitAt = 0, sawCountdown = false;
      for (let t = 0; t < 6; t += 0.05) {
        stepFrame(h2, 0.05);
        if (/Protected · [1-6]s/.test(shield.textContent)) sawCountdown = true;
        hitAt += 0.05;
        if (hitAt >= 1.6) { hitAt = 0; h2.game.player.hurt(1.25); }
      }
      assert.equal(h2.game.player.health, 20, 'no HP lost during the 6 s trial grace, HP ' + h2.game.player.health);
      assert.ok(sawCountdown, 'shield pill counted down during the grace, last text: ' + shield.textContent);
      // After the grace expires, the same hits DO land: the protection
      // is a window, not god mode. Expiry needs REAL time to pass —
      // frames alone cannot burn a wall-clock deadline.
      await new Promise((r) => setTimeout(r, 6500));
      // The post-grace window is 7 s of frames, not 2 s: the instant
      // frame loop above ran with a frozen wall clock, so invuln was
      // pinned at 6 while the grace read 6 — it needs ~6 s of frames
      // to burn off. In the real game frames run in real time, so
      // invuln tracks the decreasing grace down to ~0 and there is
      // no leftover shield at expiry.
      for (let t = 0; t < 7; t += 0.05) {
        stepFrame(h2, 0.05);
        hitAt += 0.05;
        if (hitAt >= 1.6) { hitAt = 0; h2.game.player.hurt(1.25); }
      }
      assert.ok(h2.game.player.health < 20, 'damage lands again once the grace expires, HP ' + h2.game.player.health);
      assert.equal(h2.adventure.graceInfo().seconds, 0, 'grace timer is spent');
      assert.equal(shield.style.display, 'none', 'shield pill hides when the grace ends');
    } finally { h2.restore(); }
  } finally { h1.restore(); }
});

test('load-time invulnerability is re-armed in prime() just before play starts', () => {
  const primeAt = main.indexOf('game.state = \'play\'');
  assert.ok(primeAt > 0, 'prime() flips state to play');
  const window = main.slice(Math.max(0, primeAt - 400), primeAt);
  assert.match(window, /player\.invuln = Math\.max\(player\.invuln, 2\)/,
    'prime() re-arms the 2 s load protection immediately before play, so it cannot expire during chunk generation');
});

// --- Issue 2: sword range vs Frostling retreat ---
test('post-hit knockback no longer throws the Frostling out of sword reach', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const mob = new Mob(game, 'frostling', player.x, player.y + 0.05, player.z - 3, {level: 1});
  game.mobs = [mob];
  const hx = mob.x, hz = mob.z;
  mob.hurt(4, player.x, player.z, true);
  stepMob(ctx, mob, 1);
  const moved = Math.hypot(mob.x - hx, mob.z - hz);
  assert.ok(moved < 2, 'one hit moves the Frostling ' + moved.toFixed(2) + ' blocks, not 3–4');
  const dist = Math.hypot(mob.x - player.x, mob.z - player.z);
  assert.ok(dist <= 5.0, 'after knockback the Frostling is still within the 5.0 m sword reach (' + dist.toFixed(2) + ' blocks)');
  assert.match(mobsSrc, /const kb = this\.sp\.boss \? 6 : 3/, 'small creatures take the reduced knockback; bosses keep the full throw');
});

test('three rapid click-picked swings kill the demo Frostling even as it is knocked back', () => {
  assert.equal(winterKillXP('frostling', 1), 16, 'L1 Frostling is worth 16 XP');
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const spot = chooseDemoFrostling({world: ctx.world, player, spawn: player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi, facing: player.yaw});
  assert.ok(spot, 'a demo Frostling spot exists on the real seed');
  const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
    {level: 1, leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
  game.mobs = [mob];
  // The player walks out to the fight: 3 blocks from the Frostling.
  player.x = spot.x; player.z = spot.z + 3;
  player.y = ctx.world.gen.column(Math.floor(player.x), Math.floor(player.z)).h + 1;
  const p = new Player(game);
  game.player = p;
  p.x = player.x; p.y = player.y; p.z = player.z; p.yaw = Math.PI; p.pitch = -0.1;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  const swing = () => {
    // Re-aim at the creature's current position, as a mouse player
    // does: the click ray goes through the sprite, not a level ray.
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

test('hit and whiff have distinct visible markers', () => {
  const h = createTrialHarness();
  try {
    h.adventure.load(null);
    const mob = {dead: false};
    h.game.player.mobTarget = mob;
    h.adventure.hitFeedback(mob, 4);
    const marker = h.document.getElementById('fcHitMarker');
    assert.ok(marker, 'hit marker element exists');
    assert.equal(marker.textContent, '−4', 'a landed hit shows the damage number');
    assert.equal(marker.style.display, 'block', 'the marker is visible');
    // It hides again after its 0.35 s lifetime.
    stepFrame(h, 0.5);
    assert.equal(marker.style.display, 'none', 'the hit marker hides after its lifetime');
    // A swing at air shows the grey ✕ instead.
    h.adventure.whiffFeedback();
    assert.equal(marker.textContent, '✕', 'a whiff shows the ✕ marker');
    assert.equal(marker.style.display, 'block', 'the whiff marker is visible');
    stepFrame(h, 0.5);
    assert.equal(marker.style.display, 'none', 'the whiff marker hides after its lifetime');
    assert.match(playerSrc, /whiffFeedback\?\.?\(\)/, 'the player whiff branch calls whiffFeedback');
    assert.match(adventureSrc, /whiffFeedback/, 'adventure exports whiffFeedback');
  } finally { h.restore(); }
});

// --- Issue 3: the demo Frostling is deterministically level 1 ---
test('the demo Frostling is always LV1 (12 HP): the old random level could make it LV2 (13 HP)', () => {
  // The old path: Mob with no level falls back to adventure.mobLevel,
  // a random roll — 24% of the time it came out LV2.
  assert.equal(winterMobLevel(1, 'frostling', 0.9), 2, 'the old random roll can produce LV2 at player level 1');
  assert.equal(monsterMaxHealth(12, 2, 1), 13, 'LV2 Frostling has 13 HP — four 4-damage hits, not three');
  assert.equal(monsterMaxHealth(12, 1, 1), 12, 'LV1 Frostling has 12 HP — exactly three hits');
  // The demo spawn now pins both: kind 'frostling' (roamingKind could
  // return a Snow Prowler for a higher-level returning player) and
  // level 1. Wiring: flurry.js passes them to the Mob constructor.
  assert.match(flurry, /new game\.Mob\(game,'frostling',spot\.x,spot\.y\+0\.05,spot\.z,/,
    'the demo spawn always creates a frostling');
  assert.match(flurry, /\{level:1,demo:true,leash:\{x:spot\.x,z:spot\.z,r:DEMO_FROSTLING_LEASH_RADIUS\}\}/,
    'the demo spawn pins level 1 (round 27: and marks it demo:true so the kill persists)');
  // (roamingKind is no longer called anywhere in the demo spawn block:
  // the two wiring assertions above are the proof — the kind and the
  // level are both literals, not a roll.)
  const ctx = buildDemoWorld();
  const mob = new Mob(ctx.game, 'frostling', 0.5, 42.05, -2.5, {level: 1});
  assert.equal(mob.level, 1, 'pinned level 1');
  assert.equal(mob.hp, 12, 'pinned LV1 Frostling has 12 HP');
  assert.equal(mob.maxHp, 12, 'max HP matches');
});

// --- Issue 4: Lofi must be visible from spawn and reachable on foot ---
test('chooseLofiSpot puts Lofi in clear sight of spawn with a walkable path', () => {
  const ctx = buildDemoWorld();
  const {world, player} = ctx;
  const spot = chooseLofiSpot({world, spawn: player.spawn, shack: {x: ctx.baseX, z: ctx.baseZ}});
  assert.ok(spot, 'a valid Lofi spot exists on the real demo seed');
  const distSpawn = Math.hypot(spot.x - player.spawn.x, spot.z - player.spawn.z);
  assert.ok(distSpawn > LOFI_TALK_RADIUS, 'spot is outside the ' + LOFI_TALK_RADIUS + '-block talk radius from spawn (' + distSpawn.toFixed(1) + ')');
  assert.ok(distSpawn <= 14, 'spot is close enough to walk to (' + distSpawn.toFixed(1) + ' blocks)');
  assert.ok(Math.abs(spot.x - ctx.baseX) > 2.5 || Math.abs(spot.z - ctx.baseZ) > 2.5,
    'spot is not inside the shack footprint');
  // Clear line of sight from the spawn eye: the player sees Lofi the
  // moment the demo starts.
  const ex = player.spawn.x, ey = player.spawn.y + 1.62, ez = player.spawn.z;
  const dx = spot.x - ex, dy = (spot.y + 1.0) - ey, dz = spot.z - ez;
  const dist = Math.hypot(dx, dy, dz);
  const blocked = world.raycast(ex, ey, ez, dx / dist, dy / dist, dz / dist, dist);
  assert.equal(blocked, null, 'line of sight from spawn to Lofi is clear, blocked by: ' + JSON.stringify(blocked));
  // Walkable path: ground steps of at most one block, head room all
  // the way — no jumping puzzle, no terrace wall.
  const steps = Math.max(1, Math.ceil(dist));
  let prevGy = world.gen.column(Math.floor(player.spawn.x), Math.floor(player.spawn.z)).h;
  for (let i = 1; i <= steps; i++) {
    const px = player.spawn.x + (spot.x - player.spawn.x) * i / steps;
    const pz = player.spawn.z + (spot.z - player.spawn.z) * i / steps;
    const gy = world.gen.column(Math.floor(px), Math.floor(pz)).h;
    assert.ok(Math.abs(gy - prevGy) <= 1, 'path step ' + i + ' climbs ' + (gy - prevGy) + ' blocks — not walkable');
    assert.equal(world.getBlock(Math.floor(px), gy + 1, Math.floor(pz)), B.AIR, 'head room at path step ' + i);
    prevGy = gy;
  }
});

test('the round-8 Lofi spot was actually hidden behind the shack wall', () => {
  const ctx = buildDemoWorld();
  const {world, player} = ctx;
  // Round-8 spot: east side of the shack, spawn+12,+3.
  const oldX = ctx.baseX + 4.5, oldZ = ctx.baseZ + 0.5;
  const oldY = world.gen.column(ctx.baseX + 4, ctx.baseZ).h + 1;
  const ex = player.spawn.x, ey = player.spawn.y + 1.62, ez = player.spawn.z;
  const dx = oldX - ex, dy = (oldY + 1.0) - ey, dz = oldZ - ez;
  const dist = Math.hypot(dx, dy, dz);
  const blocked = world.raycast(ex, ey, ez, dx / dist, dy / dist, dz / dist, dist);
  assert.ok(blocked, 'the old Lofi spot is occluded from spawn — the live test could not see him');
  assert.equal(blocked.block, B.SPRUCE_PLANKS, 'the occluder is the shack wall itself');
  // The new spot replaces it in flurry.js, not a hardcoded coordinate.
  assert.match(flurry, /chooseLofiSpot\(\{world:w,spawn:p\.spawn,shack:\{x:baseX,z:baseZ\}\}\)/,
    'onWorldReady places Lofi via chooseLofiSpot');
  assert.match(flurry, pinRegex('from \'./lofi-spot.js', '\''), 'flurry imports the Lofi spot module');
});

test('the demo Frostling still finds a spot with the new Lofi position', () => {
  const ctx = buildDemoWorld();
  const {world, player} = ctx;
  assert.ok(ctx.lofi, 'a Lofi spot exists');
  const spot = chooseDemoFrostling({world, player, spawn: player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi, facing: player.yaw});
  assert.ok(spot, 'a demo Frostling spot exists with the new Lofi position');
  assert.ok(Math.hypot(spot.x - ctx.lofi.x, spot.z - ctx.lofi.z) >= 3,
    'the Frostling stays at least 3 blocks from Lofi (round 17: the spot moved closer to the centre of the entry view, ~23° off the Lofi direction)');
});

// --- Cache-bust + regressions ---
test('round-9 imports are cache-busted at ?v=23', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, pinRegex('js/main.js'), 'the entry module is ?v=23');
  assert.doesNotMatch(html, /\?v=9/, 'no ?v=9 left in the page');
  assert.match(flurry, pinRegex('from \'./lofi-spot.js', '\''), 'the new Lofi spot import is ?v=23');
  assert.match(main, pinRegex('from \'./trial-restart.js', '\''), 'the trial-restart import is ?v=23');
  assert.doesNotMatch(main, /\?v=9/, 'main.js has no stale ?v=9 import');
  assert.doesNotMatch(flurry, /\?v=9/, 'flurry.js has no stale ?v=9 import');
  assert.doesNotMatch(adventureSrc, /\?v=9/, 'adventure.js has no stale ?v=9 import');
  assert.doesNotMatch(mobsSrc, /\?v=9/, 'mobs.js has no stale ?v=9 import');
});

test('round 6/7/8 regressions still hold: tour auto-save, map default zoom, grounded Return to Spawn, hotbar slot 1, behind-you warning, mobs frozen while UI open', () => {
  assert.match(readFileSync('js/tour-progress.js', 'utf8'), /flurrycraft_tour_v1_/,
    'tour auto-save key still exists');
  assert.match(readFileSync('js/explorer-map.js', 'utf8'), /let zoom=2,/,
    'map still opens at the wide default zoom');
  assert.match(flurry, /flying=false/, 'rescue/Return to Spawn still turns flight off');
  assert.match(readFileSync('js/hotbar-select.js', 'utf8'), /normalizeHotbarSelection/,
    'hotbar normalisation still exists');
  assert.match(mobsSrc, /shouldWarnUnseenAttack\(dot, los\)/, 'the behind-you warning gate is still wired');
  assert.match(main, /const combatActive = active && !ui\.isOpen && !quickMenuOpen && !game\.tourActive && !player\.dead;/,
    'mob updates are still gated while a UI is open');
  assert.match(adventureSrc, /graceInfo/, 'the grace accessor is exported for live checks');
});
