// Round 13 — live judge blockers from the round-12 re-test (?v=12, 2026-11-29).
// Round 12 fixed trial melee, nav distance, the behind-you toast and the
// Lofi idle, but the re-test found six new blockers. These tests exercise
// the REAL paths with real modules and assert the observable discriminator
// for every fix, so a live browser test can tell success from silence.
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
import {displayHealth, survivalVitals} from '../js/winter-survival-core.js';
import {writeTrialRestart, readTrialRestart, clearTrialRestart} from '../js/trial-restart.js';
import {initAdventure} from '../js/adventure.js';
import {dungeonEntrance} from '../js/frost-dungeon.js';

const mainSrc = readFileSync('js/main.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');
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
const WORLD_ID = 'round13-test-world';
function stepFrame(h, dt = 0.05) {
  h.game.player.invuln = Math.max(0, (h.game.player.invuln || 0) - dt);
  h.adventure.update(dt);
}
function vitalsText(h) {
  const el = h.document.getElementById('fcSurvivalVitals');
  return el ? el.renderedText : '';
}

// --- Issue 1: Frost Shard lost unexplained ---
// Root cause (one line): Player.die() drops the WHOLE inventory as ground
// items at the death spot, and the 30 s autosave / beforeunload save then
// persists the emptied inventory — so a shard earned from a kill is gone
// the moment the player dies and respawns elsewhere, and the dropped shard
// despawns after 300 s anyway. An earned shard is progress, not loot to
// lose: it must survive death, respawn and the save round-trip.
// Discriminator: die → respawn → reload, the Adventure panel still shows
// "Frost Shards 1" and hotbar slot 2 still holds the shard.
test('issue 1 — an earned Frost Shard survives death, respawn and a save round-trip', () => {
  const fight = buildTrialFight();
  const {p} = fight;
  p.inv[1] = {id: B.FROST_SHARD, n: 1};
  p.inv[3] = {id: B.COBBLE, n: 5};
  p.sel = 0;
  p.invuln = 0;
  p.hurt(50); // a lethal hit
  assert.ok(p.dead, 'the lethal hit kills the player');
  assert.equal(p.countItem(B.FROST_SHARD), 1, 'the shard stays in the inventory on death, not dropped on the ground');
  assert.equal(p.inv[1]?.id, B.FROST_SHARD, 'the shard stays in hotbar slot 2');
  assert.equal(p.inv[3], null, 'ordinary blocks still drop on death (only progress items are kept)');
  p.respawn();
  assert.ok(!p.dead && p.health === p.maxHealth, 'respawn restores full HP');
  assert.equal(p.countItem(B.FROST_SHARD), 1, 'the shard survives respawn');
  assert.equal(p.inv[1]?.id, B.FROST_SHARD, 'the shard is still in hotbar slot 2 after respawn');
  assert.ok(p.inv.some(s => s && B.ITEMS[s.id]?.tool?.type === 'sword'), 'the sword is back after respawn');
  // What the disk would persist after the death: a save written from this
  // inventory must still hold the shard (the round-12 loss was the
  // autosave persisting the post-death, shard-less inventory).
  const saved = JSON.parse(JSON.stringify({inv: p.inv}));
  assert.equal(saved.inv[1]?.id, B.FROST_SHARD, 'a save written after the death still holds the shard');
  assert.equal(saved.inv.filter(Boolean).length, p.inv.filter(Boolean).length, 'the save round-trips the whole inventory');
});

// --- Issue 2: demo Frostling flees ~15 blocks after each swing ---
// Root cause (one line): once the fight drifts past the Frostling's
// 18-block leash radius, the mob is "out of leash" and walks HOME —
// directly away from the player — instead of fighting, so every swing
// ends with the creature 15 blocks away and the next click whiffing.
// A creature the player just hit must keep fighting the player instead
// of walking home; it goes home only once the fight has gone cold.
// Discriminator: hit it at the leash edge and it closes back to melee
// instead of walking home; three slow-judge swings still finish the kill.
test('issue 2 — a Frostling hit at its leash edge chases the player instead of walking home', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const spot = chooseDemoFrostling({world: ctx.world, player, spawn: player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi, facing: player.yaw});
  assert.ok(spot, 'a demo Frostling spot exists on the real seed');
  const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
    {level: 1, leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
  game.mobs = [mob];
  // The fight has drifted 20 blocks from the Frostling's post — past its
  // 18-block leash — with the player 3 blocks from the creature.
  const groundAt = (x, z) => ctx.world.gen.column(Math.floor(x), Math.floor(z)).h + 1;
  mob.x = spot.x + 20; mob.z = spot.z; mob.y = groundAt(mob.x, mob.z);
  const p = new Player(game);
  game.player = p;
  p.x = mob.x + 3; p.z = mob.z; p.y = groundAt(p.x, p.z);
  p.yaw = 0; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  game.time = 0;
  const dist0 = Math.hypot(mob.x - p.x, mob.z - p.z);
  assert.ok(dist0 <= 3.5, 'the fight starts at melee range, dist ' + dist0.toFixed(1));
  mob.hurt(4, p.x, p.z, true); // the player lands a sword hit
  assert.equal(mob.hp, 8, 'the hit lands: 12 -> 8 HP');
  stepMob(ctx, mob, 3);
  const dist = Math.hypot(mob.x - p.x, mob.z - p.z);
  assert.ok(dist <= 3, '3 s after the hit the Frostling has closed back to melee, dist ' + dist.toFixed(2) + ' (at baseline it walks home, 10+ blocks away)');
});
test('issue 2 — three swings with slow-judge gaps still finish the demo Frostling kill', () => {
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
  game.time = 0;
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
  stepMob(ctx, mob, 3); // a slow judge clicks ~3 s apart, not 0.5 s
  assert.ok(Math.hypot(mob.x - p.x, mob.z - p.z) <= 5.0, 'the Frostling stays in sword reach after the first hit');
  swing(); assert.equal(mob.hp, 4, 'second swing: 8 -> 4 HP');
  stepMob(ctx, mob, 3);
  assert.ok(Math.hypot(mob.x - p.x, mob.z - p.z) <= 5.0, 'the Frostling stays in sword reach after the second hit');
  swing();
  assert.ok(mob.hp <= 0 && mob.deadT > 0, 'third swing kills the Frostling (HP ' + mob.hp + ', deadT ' + mob.deadT + ')');
});

// --- Issue 3: mobs drain HP while a menu is open in the trial ---
// Root cause (one line): the combatActive gate in the frame loop covers
// the pause screen, dialogs, the quick menu and the inventory — but NOT
// the guided-tour panel, which is open through the whole demo and trial,
// so a player reading the tour is attacked with no way to fight back;
// and a mob updated by any other path had no guard at all. The gate now
// covers the tour panel and death, and Mob.update itself refuses to
// fight while combat is not active.
// Discriminator: trial Frostling at melee range + menu open 30 s, HP
// unchanged; the same Frostling with no menu open still fights.
test('issue 3 — a trial Frostling at melee range cannot hit the player while a menu is open', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const mob = new Mob(game, 'frostling', p.x + 1.5, p.y + 1.5, p.z, {level: 2, trialId: 555});
  game.mobs = [mob];
  game.combatActive = false; // a menu / dialog / tour panel is open
  const hp0 = p.health;
  const dt = 0.05;
  for (let t = 0; t < 30; t += dt) {
    game.time = t;
    fight.ctx.ensureChunks(Math.floor(mob.x / 16), Math.floor(mob.z / 16), 1);
    mob.update(dt);
  }
  assert.equal(p.health, hp0, 'no hit lands while a menu is open, HP ' + hp0 + ' -> ' + p.health);
  assert.ok(!mob.dead, 'the Frostling is alive, just frozen — the freeze is the gate, not the mob being gone');
});
test('issue 3 — the same Frostling still fights when no menu is open', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const mob = new Mob(game, 'frostling', p.x + 1.5, p.y + 1.5, p.z, {level: 2, trialId: 556});
  game.mobs = [mob];
  game.combatActive = true;
  const sim = runTrialSim(fight, [mob], 12);
  assert.ok(sim.hitTimes.length >= 1, 'with no menu open the Frostling lands hits, got ' + sim.hitTimes.length + ' in 12 s');
  assert.ok(p.health < 24, 'the fight actually lands damage');
});
test('issue 3 — the frame gate covers the tour panel and death, not only pause/modal/quick-menu', () => {
  const gate = mainSrc.match(/const combatActive = [^;]+;/);
  assert.ok(gate, 'combatActive is computed in main.js');
  assert.match(gate[0], /tourActive/, 'the guided-tour panel freezes combat while it is open: ' + gate[0]);
  assert.match(gate[0], /player\.dead/, 'combat freezes while the death screen is up: ' + gate[0]);
  assert.match(mobsSrc, /combatActive === false/, 'Mob.update itself refuses to fight while combat is not active (defense in depth)');
});

// --- Issue 4: HP text vs hearts DOM lag ---
// Root cause (one line): two separate lags stacked — the vitals text
// refreshed at most every 0.18 s (and far slower on a heavy page, where
// frame dt clamps to 0.05 s) while the hearts refresh every frame, AND
// damage sat on the half-heart grid so ceil() overstated HP by 1
// whenever health was x.5 (22.5 read as "23" while the hearts showed
// 11 full + 1 half). The text now refreshes on the same frame as the
// hearts, and damage lands as whole HP, so ceil() is exact.
// Discriminator: damage or heal, then read text and hearts on the very
// next frame — they agree, with no "catch up a tick later".
test('issue 4 — the vitals text updates on the same frame as the hearts (no throttle)', () => {
  const h = createTrialHarness();
  try {
    h.adventure.load(null);
    stepFrame(h);
    assert.match(vitalsText(h), /♥ 24 \/ 24/, 'full HP renders, got: ' + vitalsText(h));
    h.game.player.health = 23;
    stepFrame(h);
    assert.match(vitalsText(h), /♥ 23 \/ 24/, 'text follows a hit on the very next frame, got: ' + vitalsText(h));
    h.game.player.health = 22;
    stepFrame(h);
    assert.match(vitalsText(h), /♥ 22 \/ 24/, 'text follows the next hit on the very next frame, got: ' + vitalsText(h));
    h.game.player.health = 23;
    stepFrame(h);
    assert.match(vitalsText(h), /♥ 23 \/ 24/, 'text follows a heal on the very next frame, got: ' + vitalsText(h));
  } finally { h.restore(); }
});
test('issue 4 — mob damage lands as whole HP, so the text can never overstate the hearts', () => {
  const fight = buildTrialFight();
  const {p} = fight;
  // A LV2 Frostling hit: 1.25 base x 1.055 level scale = 1.32 HP.
  p.invuln = 0; p.hurt(1.25 * 1.055, p.x + 1, p.z, 'melee');
  assert.equal(p.health, 23, 'a 1.32-HP hit deals exactly 1 HP, not 1.5 — got ' + p.health);
  assert.ok(Number.isInteger(p.health), 'health stays whole after a hit');
  p.invuln = 0; p.hurt(1.25 * 1.055, p.x + 1, p.z, 'melee');
  assert.equal(p.health, 22, 'the next hit is exactly 1 HP again');
  p.invuln = 0; p.hurt(3.5, p.x + 1, p.z, 'melee');
  assert.equal(p.health, 18, 'a 3.5-HP boss hit rounds to 4 HP');
  assert.ok(Number.isInteger(p.health), 'health stays whole through every hit');
  // The two renderings read the same canonical number at every value.
  for (const hp of [24, 23, 22, 18, 12, 7, 1]) {
    p.health = hp;
    const shown = displayHealth(p);
    const label = survivalVitals(p).healthLabel;
    assert.equal(label, shown + ' / 24', 'vitals label matches displayHealth at ' + hp);
    let full = 0, half = 0;
    for (let i = 0; i < 12; i++) { const v = shown - i * 2; if (v >= 2) full++; else if (v === 1) half++; }
    assert.equal(full * 2 + half, shown, 'the heart icons encode exactly ' + shown + ' at HP ' + hp);
  }
});

// --- Issue 5: trial damage escalates to -3 per hit once the second Frostling joins ---
// Root cause (one line): the take-turns gate spaced a mob's windup 4 s
// after a MATE's hit — but a mob could re-hit 1.6 s after its OWN hit,
// so two 1.5-HP hits 1.6 s apart read as one "-3" drop between
// screenshots. The 4 s spacing is now a shared clock: no trial mob may
// land a hit within 4 s of ANY trial mob's last hit, its own included.
// Discriminator: two trial Frostlings in reach for 60 s — no two hits
// closer than ~4 s apart, and the player still survives.
test('issue 5 — two trial Frostlings never land hits closer than ~4 s apart', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const mobs = [
    new Mob(game, 'frostling', p.x + 2.5, p.y + 1.5, p.z, {level: 2, trialId: 777}),
    new Mob(game, 'frostling', p.x - 2.5, p.y + 1.5, p.z, {level: 2, trialId: 777}),
  ];
  const sim = runTrialSim(fight, mobs, 60);
  assert.ok(sim.hitTimes.length >= 8, 'the trial still fights (hits ' + sim.hitTimes.length + ')');
  for (let i = 1; i < sim.hitTimes.length; i++) {
    const gap = sim.hitTimes[i] - sim.hitTimes[i - 1];
    assert.ok(gap >= 3.9, 'hits stay staggered ~4 s apart, gap ' + gap.toFixed(2) + ' s between hits ' + (i - 1) + ' and ' + i);
  }
  assert.ok(!p.dead, 'the player survives 60 s of a 2-mob trial, HP ' + sim.hp);
});
test('issue 5 — a lone in-reach Frostling (mate stuck) still spaces its hits ~4 s apart', () => {
  // The -3 drops live were NOT two mobs landing together — the gate
  // already alternates a pair. They were ONE mob re-hitting every 1.6 s
  // while its mate was stuck behind geometry: two 1.5-HP hits 1.6 s apart
  // read as a single "-3" drop between screenshots. The 4 s spacing must
  // be a shared clock (any trial mob's last hit), not just a mate's.
  const fight = buildTrialFight();
  const {game, p} = fight;
  const mA = new Mob(game, 'frostling', p.x + 2.5, p.y + 1.5, p.z, {level: 2, trialId: 998});
  const mB = new Mob(game, 'frostling', p.x + 10, p.y + 1.5, p.z, {level: 2, trialId: 998});
  game.mobs = [mA, mB];
  // mB is never updated (wedged behind geometry); mA fights alone.
  const sim = runTrialSim(fight, [mA], 30);
  assert.ok(sim.hitTimes.length >= 4, 'the lone Frostling keeps fighting, hits ' + sim.hitTimes.length + ' in 30 s');
  for (let i = 1; i < sim.hitTimes.length; i++) {
    const gap = sim.hitTimes[i] - sim.hitTimes[i - 1];
    assert.ok(gap >= 3.9, 'a lone mob must not re-hit 1.6 s after its own hit, gap ' + gap.toFixed(2) + ' s between hits ' + (i - 1) + ' and ' + i);
  }
  assert.ok(!p.dead, 'the player survives 30 s against the lone Frostling, HP ' + sim.hp);
});
test('issue 5 — a lone trial mob still fights on its own cycle (no deadlock)', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const mA = new Mob(game, 'frostling', p.x + 2.5, p.y + 1.5, p.z, {level: 2, trialId: 999});
  const mB = new Mob(game, 'frostling', p.x + 10, p.y + 1.5, p.z, {level: 2, trialId: 999});
  game.mobs = [mA, mB];
  // mB is never updated (wedged behind geometry, never fights); mA must
  // keep fighting on its own cycle anyway — now one hit every ~4.5 s.
  const sim = runTrialSim(fight, [mA], 20);
  assert.ok(sim.hitTimes.length >= 4, 'the in-reach Frostling keeps fighting despite a stuck mate, hits ' + sim.hitTimes.length + ' in 20 s');
  assert.ok(p.health < 24, 'the fight actually lands damage');
});

// --- Issue 6: death screen has no "0/24" text, and respawn lands inside the trial ---
// Root cause (one line): the death overlay never had an HP line (the
// vitals pill is hidden while dead, so the round-10 "0/24" never showed),
// and stopTrial never cleared the trial-restart key — only finishTrial
// did — so a manual mid-trial save resurrected the run on the next
// reload and the player "respawned" at the dungeon entrance instead of
// spawn. A death also left a queued dungeon entry armed, which could
// yank a freshly respawned player straight back into the trial.
// Discriminator: the death screen reads "♥ 0 / 24", and dying in a
// trial leaves no restart record behind.
test('issue 6 — the death screen shows an explicit 0 / 24 HP line', () => {
  assert.match(html, /id="deathhp"/, 'the death overlay has an HP line element');
  assert.match(mainSrc, /deathhp/, 'onPlayerDeath writes the HP line');
  assert.match(mainSrc, /0 \/ .*maxHealth|0 \/ ' \+ .*maxHealth/, 'the HP line reads 0 out of max health');
});
test('issue 6 — dying in a trial clears the trial-restart record', () => {
  const store = fakeStore();
  const h = createTrialHarness();
  try {
    h.game.worldId = WORLD_ID;
    h.game.clearTrialRestartKey = () => clearTrialRestart(store, WORLD_ID);
    h.adventure.load(null);
    h.adventure.resetWorld(true);
    for (let i = 0; i < 850; i++) stepFrame(h, 0.02);
    const den = h.adventure.den;
    assert.ok(den, 'the Frost Ruins den is built');
    const door = dungeonEntrance(den);
    h.game.player.x = door.x; h.game.player.y = door.y; h.game.player.z = door.z;
    h.adventure.open();
    const enter = h.panel.findButton('Enter Dungeon');
    assert.ok(enter, 'Enter Dungeon is offered from Winter Adventure');
    enter.listeners.click();
    // Two-phase entry (round 14): the panel click only takes the player
    // to the gate — one frame arms the gate button, which starts the trial.
    stepFrame(h, 0.02);
    h.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    assert.ok(h.adventure.isDungeonActive(), 'a trial is running');
    // A manual save made mid-trial writes the restart record.
    assert.ok(writeTrialRestart(store, WORLD_ID, {chapter: 'frost', wave: 0, hp: 13, x: door.x, y: door.y, z: door.z}),
      'the manual mid-trial save writes the restart record');
    assert.ok(readTrialRestart(store, WORLD_ID), 'the restart record is armed');
    // The player dies in the trial.
    h.game.player.dead = true;
    stepFrame(h);
    assert.ok(!h.adventure.isDungeonActive(), 'death ends the trial');
    assert.equal(readTrialRestart(store, WORLD_ID), null, 'death clears the restart record — a reload cannot resurrect the run');
  } finally { h.restore(); }
});
test('issue 6 — respawn returns the player to spawn, never into the trial', () => {
  const fight = buildTrialFight();
  const {p} = fight;
  const spawn = {x: p.spawn.x, y: p.spawn.y, z: p.spawn.z};
  // The player dies deep inside the Frost Ruins.
  p.x = spawn.x + 60; p.y = p.y; p.z = spawn.z - 40;
  p.invuln = 0; p.hurt(50);
  assert.ok(p.dead, 'the player died in the trial');
  p.respawn();
  assert.equal(p.x, spawn.x, 'respawn returns to the world spawn X');
  assert.equal(p.z, spawn.z, 'respawn returns to the world spawn Z');
  assert.ok(!p.dead && p.health === p.maxHealth, 'respawn restores full HP');
});
test('issue 6 — a dead player is never saved over a good save, and a queued entry dies with the player', () => {
  assert.match(mainSrc, /beforeunload[\s\S]{0,200}!player\.dead/, 'the beforeunload save skips a dead player (like the autosave already does)');
  assert.match(adventureSrc, /player\.dead[\s\S]{0,300}pendingFrostEntry\s*=\s*false/, 'death cancels a queued dungeon entry');
});

// --- Round-13 cache-bust ---
test('round-13 imports are cache-busted at ?v=23', () => {
  assert.doesNotMatch(html, /\?v=12/, 'index.html no longer references ?v=12');
  assert.match(html, pinRegex('js/main.js'), 'main.js is loaded at ?v=23');
});
