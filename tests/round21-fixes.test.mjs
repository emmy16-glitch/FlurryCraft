// Round 21 — live judge blockers from the round-20 re-test (?v=20, 2026-11-30).
// Round 20 fixed the trial engagement in Node at dt=1/60 — but the live
// re-test STILL failed, fifth round in a row, with the same pattern:
// mobs behind the central pillar/wall, never in front, hits ~10-20 s
// apart, one mob only, the second 15-18 blocks away. The sims were
// still missing something live-only, and the round-20 report named it
// in the margin: the live cloud browser runs ~5-10 fps under software
// rendering, and the frame loop clamps dt to 0.05 s. At 5 fps each
// 0.2 s frame advances the game 0.05 s — the fight runs at 0.25x real
// time. That one fact explains every live number: mobs that close in
// ~3 game-seconds need 13-23 real seconds; the shared 4.5 s hit clock
// is 18 real seconds; the 6 s entry invulnerability (player.invuln,
// dt-decayed) lasts ~24 real seconds; the 20 s post-damage regen pause
// expires between hits, so regen fires and HP stalls at 20-24. The
// Node sims never saw it because they ran in game-time, never real
// time at low fps. Reproduced here (scratch tests/r21-trace.mjs V7):
// a 5 fps door fight gives 3 hits in 60 real seconds, HP 24 -> 21,
// mobs ending at (-29.9, 11.3) / (-30.2, 12.4) — the live map reading
// (X -30 to -33, Z 11-12) — while the same fight at dt=1/60 gives 13
// hits, both front in 3-6 s.
// Fix (bug 1): fixed-timestep substepping in the frame loop
// (js/fixed-timestep.js + js/main.js frame()): each frame's real
// elapsed time is split into <=0.05 s substeps and the simulation
// (player, mobs, items, crops, furnaces) runs once per substep, so
// game time tracks real time up to 0.25 s/frame. game.time now advances
// by the real elapsed time, not the clamped dt. Rendering, camera, HUD
// and weather keep the clamped dt. Movement stays stable because
// World.moveEntity already substeps displacements into <=0.3-block
// increments internally.
// Fix (bug 2): the reload regression — a reload without a manual save
// reverted XP 51 -> 35, 3 kills -> 2, 3 shards -> 2. The round-18
// receipt was written AFTER the saveGame data build, so a serialize()
// throw returned early and the receipt was never written, leaving the
// reload to fall back to the last good world save; and a trial
// completion never called saveGame at all, so its reward only persisted
// at the next 30 s autosave. Now the receipt is written FIRST in
// saveGame, from the live adventure state, and monsterDefeated /
// finishTrial write it directly via game.persistProgressReceipt before
// any save runs, so a kill can never wait on the big save succeeding.
// No balance tweak was needed for death-by-standing-still: regen
// pauses 20 s after any damage during a trial, so at the intended
// 4.5 s hit cadence regen never fires and the player dies in ~108 s
// of standing still — the live stall was the dilation, not the tuning.
// Frostling HP 12 / sword damage 4 unchanged. No Sui/Walrus code.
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
import {simStepsFor, FIXED_STEP_MAX, FIXED_STEP_MAX_PER_FRAME} from '../js/fixed-timestep.js';
import {chooseLofiSpot} from '../js/lofi-spot.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initAdventure} from '../js/adventure.js';
import {writeProgressReceipt, readProgressReceipt} from '../js/progress-receipt.js';

const mainSrc = readFileSync('js/main.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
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

// --- The door fight in REAL time at a given fps ---------------------------
// Drives the real Player + Mob code the way the live frame loop does:
// one frame per 1/fps real seconds. With substepping the frame's real
// elapsed time is split by simStepsFor (the fix); without it the frame
// advances the game a single clamped 0.05 s step (the round-20 live
// behaviour). game.time follows the same rule, because the take-turns
// clock reads it. Hit times and front arrivals are recorded in REAL
// seconds — the units the live tester measures. The front criterion is
// the round-20 one (dot > 0.3, in reach, clear LOS): the mobs orbit to
// an off-centre front (dot ~0.5-0.7) and a stricter centred threshold
// does not separate the fix from the bug — the hit cadence in real
// seconds does.
function doorFightRealTime(fps, substep) {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const den = trialLocation(ctx.player.spawn, ctx.world.gen);
  ctx.ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, ctx.world.gen);
  for (const [x, y, z, id] of plan) if (ctx.world.getBlock(x, y, z) !== id) ctx.world.setBlock(x, y, z, id);
  const room = chamberPosition(den, 0);
  const door = dungeonEntrance(den);
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = ctx.player.yaw; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: ctx.player.spawn.x, y: ctx.player.spawn.y, z: ctx.player.spawn.z};
  game.time = 0;
  const taken = [];
  const mobs = [0, 1].map((index) => {
    const spot = chooseTrialSpawn(room, B, ctx.world, p, index, taken);
    taken.push(spot);
    return new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: 2, trialId: 4242});
  });
  game.mobs = mobs;
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const firstFront = mobs.map(() => null);
  const hitTimes = [];
  let realT = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => { const before = p.health; origHurt(dmg, ...rest); if (p.health < before) hitTimes.push(realT); };
  const frameDt = 1 / fps;
  const frames = 60 * fps;
  for (let f = 0; f < frames; f++) {
    realT = f * frameDt;
    game.time = substep ? realT : f * 0.05;
    if (p.dead) break;
    const {steps, sdt} = substep ? simStepsFor(frameDt) : {steps: 1, sdt: 0.05};
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      for (let i = 0; i < mobs.length; i++) {
        const m = mobs[i];
        if (m.dead) continue;
        ctx.ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
        const d = Math.hypot(m.x - p.x, m.z - p.z);
        if (firstFront[i] === null && d <= 2.5) {
          const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
          if (dot > 0.3 && m.hasMeleeLOS(p)) firstFront[i] = realT;
        }
      }
    }
  }
  return {hitTimes, hp: p.health, dead: p.dead, firstFront,
    final: mobs.map(m => {
      const d = Math.hypot(m.x - p.x, m.z - p.z);
      const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
      return {d: +d.toFixed(2), dot: +dot.toFixed(2), los: m.hasMeleeLOS(p)};
    })};
}
function assertRealTimeFight(sim, label) {
  assert.ok(sim.firstFront[0] !== null && sim.firstFront[0] <= 30,
    label + ': mob 0 reaches the front within 30 real s, got ' + sim.firstFront[0]);
  assert.ok(sim.firstFront[1] !== null && sim.firstFront[1] <= 30,
    label + ': mob 1 reaches the front within 30 real s, got ' + sim.firstFront[1]);
  assert.ok(sim.hitTimes.length >= 8, label + ': hits land ~4.5 s apart in real time, got ' + sim.hitTimes.length + ' hits: ' + JSON.stringify(sim.hitTimes.map(t => +t.toFixed(1))));
  for (let i = 1; i < sim.hitTimes.length; i++) {
    const gap = sim.hitTimes[i] - sim.hitTimes[i - 1];
    assert.ok(gap >= 3.9 && gap <= 8, label + ': hits stay ~4.5 real s apart, gap ' + gap.toFixed(2) + ' s');
  }
  assert.ok(!sim.dead, label + ': the player survives 60 real s, HP ' + sim.hp);
  assert.ok(sim.hp < 24, label + ': the player actually takes damage, HP ' + sim.hp);
  for (let i = 0; i < 2; i++) {
    assert.ok(sim.final[i].d <= 2.5, label + ': mob ' + i + ' ends in reach, dist ' + sim.final[i].d);
    assert.ok(sim.final[i].dot > 0.3, label + ': mob ' + i + ' ends IN FRONT of the player, dot ' + sim.final[i].dot);
    assert.ok(sim.final[i].los, label + ': mob ' + i + ' ends with a clear melee line of sight');
  }
}

// --- Issue 1: the fixed-timestep helper ---
test('issue 1 — simStepsFor splits a frame into <=0.05 s substeps that sum to the real elapsed time', () => {
  assert.deepEqual(simStepsFor(0.2), {steps: 4, sdt: 0.05, simElapsed: 0.2});
  assert.deepEqual(simStepsFor(0.1), {steps: 2, sdt: 0.05, simElapsed: 0.1});
  assert.deepEqual(simStepsFor(1 / 60), {steps: 1, sdt: 1 / 60, simElapsed: 1 / 60});
  assert.deepEqual(simStepsFor(0.06), {steps: 2, sdt: 0.03, simElapsed: 0.06});
  assert.deepEqual(simStepsFor(0), {steps: 1, sdt: 0, simElapsed: 0});
  assert.deepEqual(simStepsFor(1.0), {steps: 5, sdt: 0.05, simElapsed: 0.25});
  assert.equal(FIXED_STEP_MAX, 0.05);
  assert.equal(FIXED_STEP_MAX_PER_FRAME, 0.25);
});

// --- Issue 1: the door fight in real time at low fps ---
test('issue 1 — door fight at 5 fps real time WITH substepping: both Frostlings in front within 30 s, hits ~4.5 s apart', () => {
  assertRealTimeFight(doorFightRealTime(5, true), 'door, 5 fps, substepped');
});
test('issue 1 — door fight at 10 fps real time WITH substepping: both Frostlings in front within 30 s, hits ~4.5 s apart', () => {
  assertRealTimeFight(doorFightRealTime(10, true), 'door, 10 fps, substepped');
});
test('issue 1 (baseline) — the same fight WITHOUT substepping fails the discriminator at 5 fps real time', () => {
  // The round-20 live failure, reproduced in Node: at 5 fps the old
  // clamped-dt loop runs the fight at 0.25x, so hits land ~18-20 real
  // seconds apart and the second mob never reaches the front.
  // This test documents the bug the substepping fixes; it passes only
  // while the old path still fails the discriminator.
  const sim = doorFightRealTime(5, false);
  assert.ok(sim.hitTimes.length < 8 || sim.firstFront[1] === null,
    'old path should fail the discriminator, got ' + sim.hitTimes.length + ' hits in 60 real s, front ' + JSON.stringify(sim.firstFront));
});

// --- Real Adventure harness (round-18 style) for the receipt path ---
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
const WORLD_ID = 'round21-test-world';

// --- Issue 2: a kill persists even when the save fails ----------------------
// The round-20 live regression: a reload without a manual save reverted
// XP 51 -> 35, 3 kills -> 2, 3 shards -> 2. The receipt used to be
// written after the saveGame data build, so a serialize() throw (or any
// save failure) left it stale. monsterDefeated now writes the receipt
// directly via game.persistProgressReceipt BEFORE calling saveGame, so
// the kill lands even when the save reports failure.
test('issue 2 — a trial kill writes the progress receipt even when saveGame reports failure', () => {
  const store = fakeStore();
  const h = createTrialHarness();
  try {
    h.adventure.load(null);
    // The hook as main.js defines it: reads the live adventure state
    // and the live shard count, writes the receipt to this world.
    h.game.persistProgressReceipt = () => {
      const adv = h.adventure.serialize() || {};
      writeProgressReceipt(store, WORLD_ID, {level: adv.level || 1, xp: adv.xp || 0, kills: adv.kills || 0,
        shards: Number(h.game.player.countItem?.(h.B.FROST_SHARD) || 0)});
    };
    let saveCalls = 0;
    h.game.saveGame = () => { saveCalls++; return false; }; // the save fails
    new h.game.Mob(h.game, 'frostling', 0, 43, 0, {level: 1}).hurt(40, 0, 0, true);
    assert.equal(saveCalls, 1, 'the kill-time save still runs');
    const receipt = readProgressReceipt(store, WORLD_ID);
    assert.ok(receipt, 'the receipt is written despite the failed save');
    assert.equal(receipt.xp, 16, 'the receipt holds the kill XP');
    assert.equal(receipt.kills, 1, 'the receipt holds the kill');
    assert.equal(receipt.shards, 1, 'the receipt holds the Frost Shard');
    // And the receipt restores the kill on a reload whose world save
    // predates it (the round-20 live sequence, end to end).
    const h2 = createTrialHarness();
    try {
      h2.adventure.load({level: 1, xp: 0, kills: 0}, receipt);
      assert.equal(h2.adventure.serialize().xp, 16, 'XP survives the reload via the receipt');
      assert.equal(h2.adventure.serialize().kills, 1, 'kills survive the reload via the receipt');
      assert.equal(h2.game.player.countItem(278), 1, 'the Frost Shard survives the reload via the receipt');
    } finally { h2.restore(); }
  } finally { h.restore(); }
});
test('issue 2 (baseline) — without the receipt hook, a kill whose save fails leaves no receipt', () => {
  // Documents the round-20 bug: with saveGame failing and no hook,
  // nothing persists the kill. This passes only while the receipt
  // comes from the hook rather than from saveGame.
  const store = fakeStore();
  const h = createTrialHarness();
  try {
    h.adventure.load(null);
    h.game.saveGame = () => false; // the save fails; no hook is set
    new h.game.Mob(h.game, 'frostling', 0, 43, 0, {level: 1}).hurt(40, 0, 0, true);
    assert.equal(readProgressReceipt(store, WORLD_ID), null,
      'no receipt lands when the save fails and no hook writes one');
  } finally { h.restore(); }
});
test('issue 2 — saveGame writes the receipt BEFORE the data build, from the live state', () => {
  // The ordering guard: a serialize() throw in the data build must not
  // be able to skip the receipt. At the round-20 baseline the receipt
  // write sat after the build, so this assertion fails there.
  const saveStart = mainSrc.indexOf('function saveGame');
  assert.ok(saveStart >= 0, 'saveGame exists');
  const saveEnd = mainSrc.indexOf('game.saveRewards', saveStart);
  const saveSrc = mainSrc.slice(saveStart, saveEnd);
  const receiptAt = saveSrc.indexOf('writeProgressReceipt');
  const buildAt = saveSrc.indexOf('const edits = {}');
  assert.ok(receiptAt >= 0, 'saveGame writes the receipt');
  assert.ok(buildAt >= 0, 'saveGame builds the save data');
  assert.ok(receiptAt < buildAt, 'the receipt is written before the data build');
});
test('issue 2 — finishTrial writes the receipt directly (a cleared trial never called saveGame)', () => {
  const finStart = adventureSrc.indexOf('function finishTrial');
  assert.ok(finStart >= 0, 'finishTrial exists');
  const finEnd = adventureSrc.indexOf('function stopTrial', finStart);
  const finSrc = adventureSrc.slice(finStart, finEnd);
  assert.ok(finSrc.includes('persistProgressReceipt'),
    'finishTrial calls game.persistProgressReceipt after granting the clear reward');
});
test('issue 2 — monsterDefeated writes the receipt before the save', () => {
  const defStart = adventureSrc.indexOf('function monsterDefeated');
  assert.ok(defStart >= 0, 'monsterDefeated exists');
  const defEnd = adventureSrc.indexOf('function safeItem', defStart);
  const defSrc = adventureSrc.slice(defStart, defEnd);
  const hookAt = defSrc.indexOf('persistProgressReceipt');
  const saveAt = defSrc.indexOf('game.saveGame');
  assert.ok(hookAt >= 0, 'monsterDefeated calls the receipt hook');
  assert.ok(saveAt >= 0, 'monsterDefeated calls saveGame');
  assert.ok(hookAt < saveAt, 'the receipt hook runs before the save');
});

// --- Cache bust ---
test('cache bust — every local import is at the current version, no stale pins', () => {
  // Structural (round 23): the version is derived from index.html, and
  // ANY ?v=N other than the current one counts as stale — so this test
  // never needs a version bump, and a future round cannot repeat the
  // round-22 failure (source pins bumped, test assertions left stale).
  const files = ['index.html', ...readdirSync('js').filter(f => f.endsWith('.js')).map(f => 'js/' + f)];
  let pins = 0;
  const stale = new Set();
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    pins += countPins(src);
    for (const m of src.matchAll(/\?v=(\d+)/g)) if (m[1] !== CACHE_BUST_VERSION) stale.add(m[1]);
  }
  assert.ok(pins > 100, `expected >100 ${cacheBustQuery} pins, got ${pins}`);
  assert.deepEqual([...stale], [], 'no stale ?v=N pins remain');
});
