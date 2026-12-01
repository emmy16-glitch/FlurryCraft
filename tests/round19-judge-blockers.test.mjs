// Round 19 — live judge blockers from the round-18 re-test (?v=18, 2026-11-30).
// Round 18 fixed reload progress, trial engagement and the demo kill —
// but the re-test found: (1) TRIAL ENGAGEMENT STILL NOT FRONT-FACING
// at the real trial spawn point: two stand-still runs, 0 hits in 90 s,
// the nearest Frostling 1–2 blocks Right behind the stone-brick wall,
// never in front, never clear LOS — the Node sims passed because they
// faced the player SOUTH into the dungeon, while the live player stands
// at the door facing Lofi (yaw -1.429, ~east), where the take-turns
// gate deadlocks; (2) the top-centre mob HP bar stayed 13/13 while the
// targeted Frostling read 13→9→5→1 — it had flipped to the second,
// undamaged Frostling the moment the crosshair target lapsed; (3) the
// death-screen hotbar showed the shard in slot 1 — the sword had
// dropped as a ground item on death; (4) after Return to Spawn the
// Protected pill showed 5 s, not 60 s — a Guide-armed entrance zone
// survives stopTrial when no trial is running; (5) HP stayed 15/24
// for ~1 min at the gate after a trial reload — the trial regen pause
// and the entrance-zone regen freeze leak into the open world. These
// tests exercise the REAL paths and assert the observable
// discriminator for every fix.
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
      if (firstFront[i] === null && d <= 2.9) {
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
    assert.ok(sim.final[i].d <= 2.9, label + ': mob ' + i + ' ends in reach, dist ' + sim.final[i].d);
    assert.ok(sim.final[i].dot > 0.3, label + ': mob ' + i + ' ends IN FRONT of the player, dot ' + sim.final[i].dot);
    assert.ok(sim.final[i].los, label + ': mob ' + i + ' ends with a clear melee line of sight');
  }
}

// --- The EXACT live geometry: player standing still at the real trial
// door (dungeonEntrance), wave spawned through the real
// chooseTrialSpawn, yaw swept. Live (?v=18): 0 hits in 90 s at the
// trial spawn point, nearest Frostling 1–2 blocks Right behind the
// stone-brick wall, never in front, never clear LOS. yaw 'live' is
// the demo entry yaw — facing Lofi, -1.429 on this seed.
function doorFight(yaw, seconds = 60) {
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
  p.yaw = yaw === 'live' ? ctx.player.yaw : yaw; p.pitch = 0; p.health = 24; p.hunger = 17;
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
  const mistSteps = mobs.map(() => 0);
  for (const m of mobs) {
    const orig = m.mistStepToPlayer.bind(m);
    m.mistStepToPlayer = (...a) => { mistSteps[mobs.indexOf(m)]++; return orig(...a); };
  }
  const hitTimes = [];
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => { const before = p.health; origHurt(dmg, ...rest); if (p.health < before) hitTimes.push(game.time); };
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
      if (firstFront[i] === null && d <= 2.9) {
        const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
        if (dot > 0.3 && m.hasMeleeLOS(p)) firstFront[i] = t;
      }
    }
  }
  return {hitTimes, hp: p.health, dead: p.dead, firstFront, mistSteps,
    finalSep: Math.hypot(mobs[0].x - mobs[1].x, mobs[0].z - mobs[1].z),
    final: mobs.map(m => {
      const d = Math.hypot(m.x - p.x, m.z - p.z);
      const dot = ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / (d || 1);
      return {d: +d.toFixed(2), dot: +dot.toFixed(2), los: m.hasMeleeLOS(p)};
    })};
}

// --- Issue 1: trial engagement at the REAL trial spawn point ---
// Root cause (three compounding parts, all in js/mobs.js): (a) a
// Frostling bobbing 1.86–1.91 blocks across the 1.9 attack edge lost
// its whole windup the instant it stepped out of reach, so it wound
// up for 90 s and never landed; (b) that never-landing windup vetoed
// its mate through the take-turns gate, so the mate never wound up
// either — 1 hit in 90 s at east/west yaw; (c) the front-visibility
// rescue never fired for either: the mob at dot 0.51–0.56 sat above
// the old 0.2 rescue gate with frontStale past 86 s, and the mob
// bobbing across the edge reset frontStale every time it stepped
// out of the attack-only tracking band. Fixes: a windup band
// (attack + 0.5) that holds a windup at 0.5 until the mob closes
// into reach; a mate only holds the turn when committed (windup
// > 0.3) AND able to land it (in reach, clear swing, off cooldown);
// the front-rescue fires below dot 0.5 with the tracking band
// widened to the windup band.
// Discriminator: player standing still at the REAL trial door —
// both Frostlings reach distinct positions within ~2 blocks IN
// FRONT with clear melee LOS within 30 s, then hit ~4.5 s apart;
// the player survives 60 s.
test('issue 1 — door fight at the live yaw (facing Lofi, -1.429): both Frostlings front within 30 s, hits ~4.5 s apart', () => {
  assertFrontFight(doorFight('live', 60), 'door, live yaw');
});
test('issue 1 — door fight facing east (-π/2): both Frostlings front within 30 s, hits ~4.5 s apart', () => {
  assertFrontFight(doorFight(-Math.PI / 2, 60), 'door, east');
});
test('issue 1 — door fight facing west (π/2): both Frostlings front within 30 s, hits ~4.5 s apart', () => {
  assertFrontFight(doorFight(Math.PI / 2, 60), 'door, west');
});
test('issue 1 — door fight facing south into the dungeon (π, regression): both Frostlings front within 30 s, hits ~4.5 s apart', () => {
  assertFrontFight(doorFight(Math.PI, 60), 'door, south');
});
test('issue 1 — a windup is held at the attack edge only once the mob is demonstrably stuck in the reset loop', () => {
  const fight = buildDungeonFight({x: (door) => door.x, y: (door) => door.y, z: (door) => door.z, yaw: Math.PI});
  const {game, p, mobs} = fight;
  // Park one mob just past the attack edge (3.0, round 38 — was 2.6 in round 36, 1.9 before)
  // with a half-wound swing and clear LOS, alone (no mate to veto it). A FRESH mob
  // loses that windup when it steps out — that is the round-17 wall
  // behaviour, and it must stay: a healthy mob lands regularly and
  // its windup rarely resets, so the decay must not change its
  // movement. Only a mob whose swing has already been thrown away
  // mid-swing three times since its last landed hit (the door
  // deadlock: windup oscillating 0.05–0.35, never landing) gets the
  // decay, so its swing survives the edge and lands when it closes in.
  const m = mobs[0];
  mobs[1].remove(); game.mobs = [m];
  const dt = 0.05;
  game.time = 0;
  const parkAndStep = () => {
    // Re-park just past the attack edge each frame: the mob chases
    // toward the player and would otherwise drift into reach.
    // Round 38: 3.2 is just past the 3.0 trial attack edge (was 2.8
    // past the 2.6 edge in round 36) — inside the reach-edge decay band
    // (3.0–3.25), so a fresh mob resets and a stuck mob decays.
    m.x = p.x + 3.2; m.z = p.z; m.y = p.y;
    p.update(dt, {fwd: 0, strafe: 0});
    m.update(dt);
  };
  m.windup = 0.4;
  parkAndStep();
  assert.equal(m.windup, 0, 'a fresh mob loses its windup the first time it steps past the attack edge');
  assert.equal(m.windupResets, 1, 'that reset is counted');
  // Two more mid-swing resets, then the decay kicks in.
  m.windup = 0.4; parkAndStep();
  assert.equal(m.windupResets, 2, 'second reset counted');
  m.windup = 0.4; parkAndStep();
  assert.equal(m.windupResets, 3, 'third reset counted');
  m.windup = 0.4; parkAndStep();
  assert.ok((m.windup || 0) > 0, 'once stuck (3 resets), the half-wound swing survives one frame just past the attack edge, windup ' + m.windup);
  // Walk it back into reach: the held windup fires without a fresh 0.5 s.
  m.x = p.x + 1.5; m.z = p.z;
  let hits = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => { const before = p.health; origHurt(dmg, ...rest); if (p.health < before) hits++; };
  for (let t = 0; t < 1; t += dt) {
    game.time = t;
    p.update(dt, {fwd: 0, strafe: 0});
    m.update(dt);
    if (hits > 0) break;
  }
  assert.equal(hits, 1, 'the held windup lands as soon as the mob closes into reach');
  assert.equal(m.windupResets, 0, 'landing a hit clears the reset count');
});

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
function stepFrame(h, dt = 0.05) {
  h.game.player.invuln = Math.max(0, (h.game.player.invuln || 0) - dt);
  h.adventure.update(dt);
}
// Build the real Frost Ruins in the harness (as the round-10 tests do)
// and return the dungeon site.
function buildHarnessDungeon(h) {
  h.adventure.load(null); h.adventure.resetWorld(true);
  for (let i = 0; i < 850; i++) h.adventure.update(.02);
  const d = h.adventure.den;
  assert.ok(d, 'dungeon built');
  return d;
}

// --- Issue 2: the top-centre mob HP bar follows the fight, not the last attacker ---
// Root cause: syncAimUI fell back to the last ATTACKER the moment the
// crosshair target lapsed between swings, so after the second
// Frostling landed a hit the bar flipped to it — full health — while
// the player was visibly damaging the first one (13→9→5→1). The bar
// now prefers the mob the player most recently HIT — STICKY (round 23:
// the 3 s window is gone; the hit mob holds the bar until it dies, the
// player hits a different mob, or it gets more than 16 blocks away),
// then the attacker.
// Discriminator: hit mob A (13→9), let the target lapse, have mob B
// hit the player — the bar still shows A at 9/13, not B at 13/13.
test('issue 2 — the enemy HP bar tracks the mob the player just hit, not the last attacker', () => {
  const h = createTrialHarness();
  try {
    h.adventure.load(null);
    const mobA = new h.game.Mob(h.game, 'frostling', 2, 43, 0.5, {level: 2, trialId: 1});
    mobA.sp.displayName = 'Frostling Alpha'; mobA.hp = 13; mobA.maxHp = 13;
    const mobB = new h.game.Mob(h.game, 'frostling', -2, 43, 0.5, {level: 2, trialId: 1});
    mobB.sp.displayName = 'Frostling Beta'; mobB.hp = 13; mobB.maxHp = 13;
    h.game.mobs = [mobA, mobB];
    const enemyHUD = h.document.getElementById('fcEnemyHealth');
    assert.ok(enemyHUD, 'enemy HUD exists');
    // The player targets A and lands a 4-damage swing: 13 -> 9.
    h.game.player.mobTarget = mobA;
    mobA.hp = 9;
    h.adventure.hitFeedback(mobA, 4);
    // The target lapses between swings, and B hits the player — the
    // old code flipped the bar to B (13/13) here.
    h.game.player.mobTarget = null;
    h.adventure.showAttacker(mobB);
    for (let i = 0; i < 12; i++) stepFrame(h);
    assert.equal(enemyHUD.hidden, false, 'the enemy HUD is visible');
    const text = enemyHUD.renderedText;
    assert.ok(text.includes('Frostling Alpha'), 'the bar still names the mob the player hit, got: ' + text);
    assert.ok(text.includes('9 / 13 HP'), 'the bar shows the hit mob at 9/13, got: ' + text);
    assert.ok(!text.includes('Frostling Beta'), 'the bar does not flip to the undamaged attacker, got: ' + text);
  } finally { h.restore(); }
});
// Round 23 supersedes this: the 3 s last-hit window is gone — the hit
// mob is STICKY until it dies, the player hits a different mob, or it
// gets more than 16 blocks away. The old fallback (the bar flips to the
// undamaged attacker once the 3 s window expires) is exactly the
// round-22 live bug: the bar read 13/13 again ~30 s after a 9 HP hit,
// which looked like the mob healing. Discriminator: hit mob A (13→9),
// wait 30 s while B keeps hitting the player — the bar still shows A
// at 9/13, not B at 13/13; once A dies, the bar falls back to B.
test('issue 2 — the enemy HP bar keeps the hit mob (no 3 s fallback) until it dies or leaves', () => {
  const h = createTrialHarness();
  try {
    h.adventure.load(null);
    const mobA = new h.game.Mob(h.game, 'frostling', 2, 43, 0.5, {level: 2, trialId: 1});
    mobA.sp.displayName = 'Frostling Alpha'; mobA.hp = 9; mobA.maxHp = 13;
    const mobB = new h.game.Mob(h.game, 'frostling', -2, 43, 0.5, {level: 2, trialId: 1});
    mobB.sp.displayName = 'Frostling Beta'; mobB.hp = 13; mobB.maxHp = 13;
    h.game.mobs = [mobA, mobB];
    const enemyHUD = h.document.getElementById('fcEnemyHealth');
    h.game.player.mobTarget = mobA;
    h.adventure.hitFeedback(mobA, 4);
    h.game.player.mobTarget = null;
    h.adventure.showAttacker(mobB);
    // 30 s pass with no further player hit and B hitting again — the
    // old code flipped the bar to B (13/13) once the 3 s window expired.
    for (let i = 0; i < 600; i++) stepFrame(h);
    h.adventure.showAttacker(mobB);
    for (let i = 0; i < 6; i++) stepFrame(h);
    let text = enemyHUD.renderedText;
    assert.ok(text.includes('Frostling Alpha'), 'the bar still names the hit mob after 30 s, got: ' + text);
    assert.ok(text.includes('9 / 13 HP'), 'the bar still shows the hit mob at 9/13, got: ' + text);
    assert.ok(!text.includes('Frostling Beta'), 'the bar does not flip to the undamaged attacker, got: ' + text);
    // And when the hit mob dies, the bar falls back to the attacker.
    mobA.dead = true; mobA.deadT = 0.1;
    for (let i = 0; i < 6; i++) stepFrame(h);
    text = enemyHUD.renderedText;
    assert.ok(text.includes('Frostling Beta'), 'once the hit mob dies the bar falls back to the attacker, got: ' + text);
  } finally { h.restore(); }
});

// --- Issue 3: the death-screen hotbar shows the sword in slot 1 ---
// Root cause: Player.die() dropped the whole inventory as ground
// items, so the Wooden Sword left slot 1 on death and the hotbar
// showed the kept shard in its place. A sword is kept on death now,
// like the progress items.
// Discriminator: die with a sword in slot 1 and a shard in slot 2 —
// the sword is still in slot 1 and the shard still in slot 2, and
// nothing else survives.
test('issue 3 — the sword stays in slot 1 through death (death-screen hotbar)', () => {
  const game = {adventure: {level: 1}, difficulty: 1, sound: {play() {}},
    ui: {dirtyInv: false}, spawnItem() {}, onPlayerDeath() {}, onGet() {}};
  const p = new Player(game);
  game.player = p;
  p.inv[0] = {id: B.toolId(3, 0), n: 1};
  p.inv[1] = {id: B.FROST_SHARD, n: 2};
  p.inv[3] = {id: B.COBBLE, n: 5};
  p.sel = 0;
  p.health = 0; p.die();
  assert.equal(p.dead, true);
  assert.equal(p.inv[0]?.id, B.toolId(3, 0), 'the Wooden Sword stays in slot 1 on death');
  assert.equal(p.inv[1]?.id, B.FROST_SHARD, 'the Frost Shard stays in slot 2 on death');
  assert.equal(p.inv[1]?.n, 2, 'the shard count is unchanged');
  assert.equal(p.inv[3], null, 'ordinary blocks still drop on death');
  p.respawn();
  assert.equal(p.inv[0]?.id, B.toolId(3, 0), 'the sword is still in slot 1 after respawn');
  assert.ok(p.sel < 9 && p.inv[p.sel]?.id === B.toolId(3, 0), 'the sword is selected after respawn');
});

// --- Issue 4: Return to Spawn must clear the Protected pill ---
// Root cause: stopTrial() early-returned when no trial was running,
// leaving a Guide-armed entrance zone standing. Its "walk away"
// rule is measured from the arming distance (34 blocks for a Guide
// click), so a player teleported to spawn — 34 blocks from the door,
// inside guideArmedDist+7 — kept the zone and the pill showed the
// leftover countdown (5 s, round-18 live) at spawn, where no
// protection applies. stopTrial now clears the grace/entrance state
// even with no trial running.
// Discriminator: arm the entrance zone at the door, then Return to
// Spawn (stopTrial with no trial) — the pill hides and graceInfo
// reports no protection.
test('issue 4 — Return to Spawn clears the Protected pill (stopTrial with no trial running)', () => {
  const h = createTrialHarness();
  try {
    const d = buildHarnessDungeon(h);
    const door = {x: d.x + .5, y: d.y + .25, z: d.z - 6.5};
    h.game.player.x = door.x; h.game.player.y = door.y; h.game.player.z = door.z;
    for (let i = 0; i < 10; i++) stepFrame(h);
    const shield = h.document.getElementById('fcGraceShield');
    assert.ok(shield, 'grace shield exists');
    assert.equal(h.adventure.graceInfo().entranceSafe, true, 'the entrance zone is armed at the door');
    assert.equal(shield.style.display, 'block', 'the Protected pill shows at the door');
    // Return to Spawn: no trial is running, so the old stopTrial
    // early-returned and left the zone (and the pill) standing.
    h.adventure.stopTrial('Returned to spawn · dungeon trial ended');
    assert.equal(h.adventure.graceInfo().entranceSafe, false, 'the entrance zone clears on Return to Spawn');
    assert.equal(shield.style.display, 'none', 'the Protected pill hides on Return to Spawn');
    // Teleport to spawn and run frames: the zone must not re-arm or
    // reappear there.
    h.game.player.x = h.game.player.spawn.x; h.game.player.y = h.game.player.spawn.y; h.game.player.z = h.game.player.spawn.z;
    for (let i = 0; i < 10; i++) stepFrame(h);
    assert.equal(h.adventure.graceInfo().entranceSafe, false, 'no protection at spawn after Return to Spawn');
    assert.equal(shield.style.display, 'none', 'the pill stays hidden at spawn');
  } finally { h.restore(); }
});

// --- Issue 5: open-world regen at the gate ---
// Root cause (two leaks): (a) graceInfo reported entranceSafe for
// the whole 60 s entrance window wherever the player was, so regen
// stayed frozen in the open world; (b) the trial-mob-within-6 regen
// pause applied at the gate too, where the player is out of combat
// in the open world with trial mobs lurking at the door — HP froze
// at 15/24 for ~1 min (round-18 live). The entrance zone now only
// freezes regen while the player is actually at the door, and the
// trial-mob pause only applies once the player is inside the
// dungeon (the 20 s post-damage pause still applies anywhere in a
// trial, so a fight that actually lands still pauses regen).
// Discriminator: at the gate with a trial running and a trial mob
// within 6 blocks, HP regenerates; inside the dungeon with a trial
// mob within 6 blocks, it does not.
test('issue 5 — the entrance zone reports atDoor only while the player is actually at the door', () => {
  const h = createTrialHarness();
  try {
    const d = buildHarnessDungeon(h);
    const door = {x: d.x + .5, y: d.y + .25, z: d.z - 6.5};
    h.game.player.x = door.x; h.game.player.y = door.y; h.game.player.z = door.z;
    for (let i = 0; i < 10; i++) stepFrame(h);
    assert.equal(h.adventure.graceInfo().entranceSafe, true, 'at the door, the zone is armed');
    assert.equal(h.adventure.graceInfo().atDoor, true, 'at the door, atDoor is true (invulnerability refreshes here)');
    // 6.75 blocks from the door: the zone is still armed (the
    // walk-away rule is guideArmedDist+7 = 7, and the pill still
    // shows), but the player is no longer AT the door.
    h.game.player.x = door.x + 6.75; h.game.player.z = door.z;
    stepFrame(h);
    assert.equal(h.adventure.graceInfo().entranceSafe, true, '6.75 blocks from the door, the zone is still armed');
    assert.equal(h.adventure.graceInfo().atDoor, false, '6.75 blocks from the door, atDoor is false');
    // Back within 6.5 blocks: at the door again.
    // (Round 24: atDoor no longer freezes regen — the entrance zone
    // only refreshes invulnerability at the door, and HP regenerates
    // at the gate while the pill counts down. See round-24 tests.)
    h.game.player.x = door.x + 3; h.game.player.z = door.z;
    stepFrame(h);
    assert.equal(h.adventure.graceInfo().atDoor, true, 'back at the door, atDoor is true again');
  } finally { h.restore(); }
});
test('issue 5 — atDungeonGate distinguishes the gate (open world) from inside the dungeon', () => {
  const h = createTrialHarness();
  try {
    const d = buildHarnessDungeon(h);
    const door = {x: d.x + .5, y: d.y + .25, z: d.z - 6.5};
    h.game.player.x = door.x; h.game.player.y = door.y; h.game.player.z = door.z;
    assert.equal(h.adventure.atDungeonGate(), true, 'at the door, the player is at the gate');
    const room = chamberPosition(d, 0);
    h.game.player.x = room.x; h.game.player.y = room.y; h.game.player.z = room.z;
    assert.equal(h.adventure.atDungeonGate(), false, 'inside chamber 1, the player is not at the gate');
    h.game.player.x = h.game.player.spawn.x; h.game.player.y = h.game.player.spawn.y; h.game.player.z = h.game.player.spawn.z;
    assert.equal(h.adventure.atDungeonGate(), false, 'at spawn, the player is not at the gate');
  } finally { h.restore(); }
});
test('issue 5 — regen works at the gate with a trial running and a trial mob within 6 blocks', () => {
  const fight = buildDungeonFight({x: (door) => door.x, y: (door) => door.y, z: (door) => door.z, yaw: Math.PI});
  const {game, p, mobs, door} = fight;
  // The player stands at the gate; one trial mob lurks at the door
  // within 6 blocks, but it has not hit the player (no recent
  // damage) — the round-18 live case, HP stuck at 15/24.
  p.x = door.x; p.y = door.y; p.z = door.z;
  mobs[0].x = door.x + 3; mobs[0].y = door.y; mobs[0].z = door.z;
  mobs[1].remove(); game.mobs = [mobs[0]];
  game.adventure.isDungeonActive = () => true;
  game.adventure.atDungeonGate = () => true;
  game.adventure.graceInfo = () => ({entranceSafe: false, seconds: 0});
  p.health = 15; p.hunger = 20; p.sat = 5; p.recentHurtT = 0;
  const dt = 0.05;
  for (let t = 0; t < 15; t += dt) {
    game.time = t;
    p.update(dt, {fwd: 0, strafe: 0});
  }
  assert.ok(p.health > 15, 'at the gate, HP regenerates even with a trial mob within 6 blocks, HP ' + p.health);
});
test('issue 5 — regen still pauses inside the dungeon with a trial mob within 6 blocks (regression guard)', () => {
  const fight = buildDungeonFight({x: (door) => door.x, y: (door) => door.y, z: (door) => door.z, yaw: Math.PI});
  const {game, p, mobs, door} = fight;
  const room = chamberPosition(fight.den, 0);
  p.x = room.x; p.y = room.y; p.z = room.z;
  mobs[0].x = room.x + 3; mobs[0].y = room.y; mobs[0].z = room.z;
  mobs[1].remove(); game.mobs = [mobs[0]];
  game.adventure.isDungeonActive = () => true;
  game.adventure.atDungeonGate = () => false;
  game.adventure.graceInfo = () => ({entranceSafe: false, seconds: 0});
  p.health = 15; p.hunger = 20; p.sat = 5; p.recentHurtT = 0;
  const dt = 0.05;
  for (let t = 0; t < 15; t += dt) {
    game.time = t;
    p.update(dt, {fwd: 0, strafe: 0});
  }
  assert.equal(p.health, 15, 'inside the dungeon, HP does not regenerate with a trial mob within 6 blocks');
});

// --- Cache-bust ?v=23 ---
test('cache bust — every ?v pin is ?v=23 after round 19', () => {
  assert.match(html, pinRegex('js/main.js'), 'index.html carries ?v=23 pins');
  let jsSrc = '';
  for (const f of readdirSync('js')) if (f.endsWith('.js')) jsSrc += readFileSync('js/' + f, 'utf8');
  assert.ok(countPins(jsSrc) >= 100, 'js/*.js carries ?v=23 pins');
  assert.ok(!(jsSrc.match(/\?v=20/g) || []).length, 'no stale ?v=20 pins remain');
  assert.match(mainSrc, pinRegex('progress-receipt.js'),
    'main.js imports the progress receipt at ?v=23');
});
