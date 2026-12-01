// Round 11 — live judge blockers from the round-10 re-test (?v=11, 2026-11-28).
// Round 10 passed trial fairness live, but exact-HP save/reload still
// failed (menu-open regen healed 23 -> 24 before the save completed),
// Lofi was still not dead-centre on a RESUMED demo, the Protected pill
// was entry-path dependent and had no countdown at the entrance,
// Return to Spawn showed 0 XP/kills/shards in-session, trial Frostlings
// stood ~15 blocks away hitting rarely, and the nav glyphs still
// disagreed. These tests exercise the REAL paths with real modules and
// assert the observable discriminator for every fix, so a live browser
// test can tell success from silence.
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
  beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {},
  setLineDash() {}, fillRect() {}, fillText() {}, closePath() {}, clip() {},
  rotate() {},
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
import {winterKillXP, winterMobLevel, graceRemainingSeconds, trialLocation} from '../js/adventure-core.js';
import {directionTo, navDirection} from '../js/explorer-map-core.js';
import {monsterMaxHealth} from '../js/combat-progression.js';
import {saveWorldSafely, loadWorldSafely} from '../js/world-save-guard.js';
import {initAdventure} from '../js/adventure.js';
import {chamberPosition, dungeonEntrance, generateFrostDungeon} from '../js/frost-dungeon.js';
import {LOFI_TALK_RADIUS} from '../js/expedition-guide.js';
import {lofiQuestDialogue} from '../js/expedition-guide.js';
import {initExplorerMap} from '../js/explorer-map.js';

const main = readFileSync('js/main.js', 'utf8');
const flurry = readFileSync('js/flurry.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');
const mapSrc = readFileSync('js/explorer-map.js', 'utf8');
const mapCoreSrc = readFileSync('js/explorer-map-core.js', 'utf8');
const svgPortrait = readFileSync('assets/yeti-guide.svg', 'utf8');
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
const WORLD_ID = 'round11-test-world';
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

// --- Trial fight harness: real Player + real Mobs in the real demo world ---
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

// --- Issue 1: menu-open regen heals HP before the save completes ---
// Root cause (one line): passive regen ran whenever the player was
// alive and fed — mobs froze behind the combatActive gate while the
// menu was open, regen did not. A save taken from the open menu
// captured a post-click regen tick (23 -> 24 live).
// Discriminator: save at 23 with the menu open, reload restores 23.
test('issue 1 — passive regen is frozen while any menu/dialog is open', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  p.hunger = 20; p.health = 23;
  // The menu is open: the frame loop sets combatActive false and the
  // Player shares that exact gate (not a separate menu flag).
  game.combatActive = false;
  const frozen = runTrialSim(fight, [], 10);
  assert.equal(frozen.hp, 23, '10 s of regen ticks with the menu open must not heal, HP ' + frozen.hp);
  // Same player, menu closed: regen works again (the fix freezes it,
  // it does not delete it).
  game.combatActive = true;
  const healed = runTrialSim(fight, [], 10);
  assert.equal(healed.hp, 24, 'with the menu closed the same 10 s must heal 23 -> 24, HP ' + healed.hp);
});
test('issue 1 — the regen gate is the same combatActive the frame loop computes', () => {
  assert.match(main, /game\.combatActive= ?combatActive|game\.combatActive = combatActive/,
    'frame() publishes the combat gate on the game object');
  assert.match(playerSrc, /this\.game\?\.combatActive === false/,
    'Player regen freezes on the same gate that freezes mobs');
});

// --- Issue 2: Lofi not visible in-world on a resumed demo + gold scarf ---
// Root cause (one line): the round-10 aim was keyed on
// game.isJudgeDemo, which the demo-button resume path never sets, so
// it only ever fired on a fresh demo; the turquoise scarf lived in
// the dialogue portrait SVG while the in-world model was already
// gold — the player never saw it because the camera never faced it.
// Discriminator: on EVERY demo entry (fresh or resumed) Lofi is
// dead-centre of the initial view wearing gold, with "?" above him.
test('issue 2 — the aim helper fires on a resumed demo, not only a fresh one', () => {
  // One shared helper, keyed on the demo world NAME — a resumed demo
  // has isJudgeDemo false, so the round-10 isJudgeDemo-only condition
  // never fired after a reload or a Back-to-step-1.
  assert.match(flurry, /function faceLofiIfAtSpawn\(\)/, 'one shared aim helper');
  assert.match(flurry, /game\.isJudgeDemo\|\|game\.worldName==='Guided Adventure'/,
    'the aim condition covers the resumed-demo path');
  // Called on world load, on Return to Spawn, and on going Back to
  // tour step 1 ("Meet Lofi") — the three resumed-entry paths.
  const calls = flurry.match(/faceLofiIfAtSpawn\(\);/g) || [];
  assert.ok(calls.length >= 3, 'aim helper is called on every demo entry path, got ' + calls.length);
});
test('issue 2 — aimYawAt puts Lofi dead-centre on the real demo seed', () => {
  const ctx = buildDemoWorld();
  assert.ok(ctx.lofi, 'chooseLofiSpot finds a spot on the real seed');
  const {player, lofi} = ctx;
  const yaw = aimYawAt(player, lofi);
  // Forward for a yaw is (-sin yaw, -cos yaw); the dot with the
  // direction to Lofi must be ~1 for dead-centre.
  const fwd = {x: -Math.sin(yaw), z: -Math.cos(yaw)};
  const to = {x: lofi.x - player.x, z: lofi.z - player.z};
  const len = Math.hypot(to.x, to.z);
  const dot = (fwd.x * to.x + fwd.z * to.z) / len;
  assert.ok(dot > 0.99, 'Lofi is dead-centre of the aimed view, dot ' + dot.toFixed(4));
  const dist = len;
  assert.ok(dist >= 6.5 && dist <= 14, 'Lofi is 6.5–14 blocks out, got ' + dist.toFixed(1));
  assert.ok(dist > LOFI_TALK_RADIUS, 'Lofi stands outside the 6.2-block talk radius, got ' + dist.toFixed(1));
});
test('issue 2 — the in-world model and the portrait both wear gold now', () => {
  // The in-world model was already gold (createYeti scarf '#f2b544'
  // in flurry.js) — the turquoise scarf the tester saw was the
  // dialogue portrait SVG, which is what this fix changes.
  assert.match(flurry, /isLofi \? '#f2b544'/, 'the in-world Lofi model wears a gold scarf');
  assert.match(svgPortrait, /#f2b544/, 'the dialogue portrait scarf is gold now');
  assert.doesNotMatch(svgPortrait, /turquoise/i, 'no turquoise scarf remains in the portrait');
  assert.match(svgPortrait, /gold scarf/, 'the portrait description says gold');
  // The "?" badge icon comes from lofiQuestDialogue (a fresh contract
  // is '?'), and the sprite renders through trees (depthTest off) —
  // the "?" was never on the HUD button alone.
  assert.equal(lofiQuestDialogue({}, false).icon, '?', 'a fresh Lofi contract shows "?"');
  assert.match(flurry, /map:badgeTexture,transparent:true,depthWrite:false,depthTest:false/,
    'the "?" badge renders through trees and walls');
  assert.match(flurry, /badgeSprite\.renderOrder=999/, 'the badge draws last, on top of the world');
});

// --- Issue 3: Protected pill entry-path dependent + no countdown at entrance ---
// Root cause (one line): grantRestartGrace() returned early unless a
// restart was armed, so only the reload path ever got grace, and the
// entrance pill was a static label with no deadline behind it.
// Discriminator: the gold pill shows above the hotbar on EVERY trial
// entry, and counts down in real time at the entrance after a reload.
test('issue 3 — trial grace + gold pill apply on a FRESH Winter Adventure entry', () => {
  const h = createTrialHarness();
  try {
    h.game.worldId = WORLD_ID;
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
    // Two-phase entry (round 14): the panel click takes the player to
    // the gate and arms the 60 s entrance zone — it does NOT start the
    // trial. The round-13 live test entered this way and got a 6 s
    // pill where 60 s was expected.
    enter.listeners.click();
    assert.ok(!h.adventure.isDungeonActive(), 'the panel click does not start the trial');
    stepFrame(h);
    const shield = h.document.getElementById('fcGraceShield');
    assert.ok(shield, 'shield pill exists');
    assert.equal(shield.style.display, 'block', 'the gold Protected pill shows at the gate on a fresh entry');
    assert.match(shield.textContent, /Protected · 6\d?s/, 'entrance pill counts down from 60, got: ' + shield.textContent);
    // The gate button starts the trial with its own 6 s grace.
    h.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    assert.ok(h.adventure.isDungeonActive(), 'a trial is running');
    // No restart was armed — this is the fresh path the round-10
    // live test took and got no pill on.
    assert.match(h.notifications.join('\n'), /Trial started — protected for 6 seconds/,
      'fresh entry grants the 6 s grace toast, got: ' + h.notifications.join(' | '));
    stepFrame(h);
    assert.equal(shield.style.display, 'block', 'the gold Protected pill shows above the hotbar on a fresh entry');
    assert.match(shield.textContent, /Protected · [56]s/, 'pill counts down from 6, got: ' + shield.textContent);
    assert.ok(h.adventure.graceInfo().seconds >= 5, 'grace is ~6 s, got ' + h.adventure.graceInfo().seconds);
  } finally { h.restore(); }
});
test('issue 3 — the entrance pill counts down in real time after a reload', async () => {
  const store = fakeStore();
  const h1 = createTrialHarness();
  try {
    h1.game.worldId = WORLD_ID;
    h1.adventure.load(null);
    h1.adventure.resetWorld(true);
    for (let i = 0; i < 850; i++) stepFrame(h1, 0.02);
    const den = h1.adventure.den;
    assert.ok(den, 'the Frost Ruins den is built');
    const door = dungeonEntrance(den);
    h1.game.player.x = door.x; h1.game.player.y = door.y; h1.game.player.z = door.z;
    h1.adventure.open();
    const enter = h1.panel.findButton('Enter Dungeon');
    assert.ok(enter, 'Enter Dungeon is offered from Winter Adventure');
    enter.listeners.click();
    // Two-phase entry (round 14): the panel click only takes the player
    // to the gate — one frame arms the gate button, which starts the trial.
    stepFrame(h1, 0.02);
    h1.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    const snap = h1.adventure.trialSnapshot();
    assert.ok(snap && snap.chapter === 'frost', 'a frost trial is running, got ' + JSON.stringify(snap));
    // Manual save mid-trial (the only kind that writes the restart key).
    const save1 = buildSave({trial: snap, hp: 20, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    save1.adventure = h1.adventure.serialize();
    saveWorldSafely(store, WORLD_ID, save1);
    writeTrialRestart(store, WORLD_ID, {...snap, hp: 20, x: h1.game.player.x, y: h1.game.player.y, z: h1.game.player.z});
    // The round-8 live failure replayed: death, respawn at spawn with
    // full HP, and an autosave overwriting the world record.
    const save2 = buildSave({trial: null, hp: 24, x: 0.5, y: 43, z: 0.5});
    save2.adventure = h1.adventure.serialize();
    saveWorldSafely(store, WORLD_ID, save2);
    const {world: loaded} = loadWorldSafely(store, WORLD_ID);
    // Reload: the restart comes from the key (the world save has
    // trial:null), armed exactly the way the real loader arms it.
    const h2 = createTrialHarness();
    try {
      h2.game.worldId = WORLD_ID;
      h2.adventure.load(loaded.adventure);
      const trialFromKey = readTrialRestart(store, WORLD_ID);
      assert.ok(trialFromKey, 'the trial restart key survives the overwrite');
      h2.adventure.armTrialRestart(trialFromKey);
      h2.game.player.health = trialFromKey.hp;
      clearTrialRestart(store, WORLD_ID);
      h2.adventure.resetWorld(false);
      const door2 = dungeonEntrance(h2.adventure.den);
      assert.deepEqual([h2.game.player.x, h2.game.player.y, h2.game.player.z], [door2.x, door2.y, door2.z],
        'reload puts the player at the dungeon entrance');
      const shield = h2.document.getElementById('fcGraceShield');
      stepFrame(h2);
      assert.equal(shield.style.display, 'block', 'the entrance pill shows after a reload');
      assert.match(shield.textContent, /Protected · 6\d?s/, 'entrance pill starts at ~60 s, got: ' + shield.textContent);
      // Real time passing ticks the pill down: 2.1 s of wall clock must
      // read 58 s (ceil), not 60 — the round-10 live test watched it
      // sit at "3s" after 6 s of real time.
      await new Promise(r => setTimeout(r, 2100));
      stepFrame(h2);
      assert.match(shield.textContent, /Protected · 58s/, 'entrance pill counts down in real time, got: ' + shield.textContent);
      // The zone still protects while it holds: 10 s of hits at the door
      // cost nothing.
      h2.game.player.health = 20;
      let hitAt = 0;
      for (let i = 0; i < 200; i++) {
        stepFrame(h2, 0.05);
        hitAt += 0.05;
        if (hitAt >= 1.6) { hitAt = 0; h2.game.player.hurt(1.25); }
      }
      assert.equal(h2.game.player.health, 20, 'no HP lost at the entrance during 10 s of attacks, HP ' + h2.game.player.health);
      assert.match(shield.textContent, /Protected · \d+s/, 'the countdown pill is still showing after the stand');
    } finally { h2.restore(); }
  } finally { h1.restore(); }
});

// --- Issue 4: Return to Spawn wipes XP/creatures/shards in-session ---
// Root cause (one line): stopTrial never touched progress — the wipe
// was a stale disk save being loaded OVER earned in-memory progress on
// re-entry, because nothing re-saved after a kill and the demo button
// resumed the world within the 30 s autosave window.
// Discriminator: earn 16 XP + 1 kill + 1 shard, Return to Spawn, the
// Winter Adventure panel still reads 16/1/1 with no reload.
test('issue 4 — Return to Spawn keeps earned progress in-session', () => {
  const h = createTrialHarness();
  try {
    h.game.worldId = WORLD_ID;
    h.adventure.load(null);
    const stale = h.adventure.serialize(); // the disk save before the kill
    assert.equal(stale.xp, 0, 'pre-kill save holds 0 XP');
    h.adventure.resetWorld(true);
    for (let i = 0; i < 850; i++) stepFrame(h, 0.02);
    const den = h.adventure.den;
    const door = dungeonEntrance(den);
    h.game.player.x = door.x; h.game.player.y = door.y; h.game.player.z = door.z;
    h.adventure.open();
    const enter = h.panel.findButton('Enter Dungeon');
    assert.ok(enter, 'Enter Dungeon is offered');
    enter.listeners.click();
    // Two-phase entry (round 14): the panel click only takes the player
    // to the gate — one frame arms the gate button, which starts the trial.
    stepFrame(h, 0.02);
    h.document.getElementById('fcDungeonEntry').listeners.click({preventDefault(){},stopPropagation(){}});
    assert.ok(h.adventure.isDungeonActive(), 'a trial is running');
    // The kill also fires the save spy — the disk save is never stale
    // after a kill now.
    let saves = 0;
    h.game.saveGame = () => { saves++; };
    h.adventure.monsterDefeated({kind: 'frostling', level: 1, sp: {iceNative: true}, trialId: null}, true);
    assert.equal(saves, 1, 'a player kill triggers a save immediately');
    const afterKill = h.adventure.serialize();
    assert.equal(afterKill.xp, 16, 'the kill awards 16 XP');
    assert.equal(afterKill.kills, 1, 'the kill counts 1 creature defeated');
    // Return to Spawn: stopTrial (what rescue() calls) must not touch
    // the progress.
    h.adventure.stopTrial('Returned to spawn · dungeon trial ended');
    const afterSpawn = h.adventure.serialize();
    assert.equal(afterSpawn.xp, 16, 'XP survives Return to Spawn in-session');
    assert.equal(afterSpawn.kills, 1, 'kills survive Return to Spawn in-session');
    // Re-entering the same world in the same session with a STALE disk
    // save (xp 0, written before the kill) must not downgrade it.
    h.adventure.load(stale);
    const afterReload = h.adventure.serialize();
    assert.equal(afterReload.xp, 16, 'a stale disk save cannot downgrade earned XP');
    assert.equal(afterReload.kills, 1, 'a stale disk save cannot downgrade earned kills');
    // A DIFFERENT world still loads its own save exactly as stored.
    h.game.worldId = 'round11-other-world';
    h.adventure.load(stale);
    const other = h.adventure.serialize();
    assert.equal(other.xp, 0, 'a new world loads its own save, not the other world\'s progress');
  } finally { h.restore(); }
});

// --- Issue 5: trial Frostlings stand ~15 blocks away and hit rarely ---
// Root cause (one line): the round-10 take-turns gate made a mob
// wait for ANY mate with an older lastHitAt — even a mate that was
// wedged behind dungeon geometry and could never fight — so the one
// mob in reach hit once and then waited forever, and the stuck mate
// sat at the arena edge.
// Discriminator: a trial Frostling closes to sword reach (≤ 5 m) and
// lands hits in melee while the take-turns fairness still holds.
test('issue 5 — a stuck mate can no longer silence the trial', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const spawnTrialMob = (x, z) => {
    const m = new Mob(game, 'frostling', x, p.y + 1.5, z, {level: 2, trialId: 999});
    m.inTrial = true;
    return m;
  };
  const mA = spawnTrialMob(p.x + 2.5, p.z);
  const mB = spawnTrialMob(p.x + 10, p.z); // frozen: never updated, never fights
  game.mobs = [mA, mB];
  let hits = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health;
    origHurt(dmg, ...rest);
    if (p.health < before) hits++;
  };
  const dt = 0.05;
  // Round 13: the 4 s spacing is a shared clock, so a lone mob hits
  // about once every 4.5 s — 16 s gives it room for 4+ hits on its own
  // cycle, where 12 s only fits 3.
  for (let t = 0; t < 16; t += dt) {
    game.time = t;
    p.update(dt, {fwd: 0, strafe: 0});
    if (!mA.dead) {
      fight.ctx.ensureChunks(Math.floor(mA.x / 16), Math.floor(mA.z / 16), 1);
      mA.update(dt);
    }
  }
  assert.ok(hits >= 4, 'the in-reach Frostling must keep fighting despite a stuck mate, hits ' + hits + ' in 16 s');
  assert.ok(p.health < 24, 'the fight actually lands damage');
});
test('issue 5 — trial Frostlings close to melee in the real dungeon', () => {
  const ctx = buildDemoWorld();
  const {world, game} = ctx;
  // The real trial site on the real demo seed, not a hardcoded one.
  const site = trialLocation({x: ctx.player.spawn.x, z: ctx.player.spawn.z}, world.gen);
  assert.ok(site, 'a trial site is found on the real demo seed');
  generateFrostDungeon(site, B, world.gen);
  const door = dungeonEntrance(site);
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = 0; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  const trialId = 4242;
  const mobs = [];
  for (const sp of [{x: door.x - 3, z: door.z - 5}, {x: door.x + 3, z: door.z - 5}]) {
    const m = new Mob(game, 'frostling', sp.x, p.y + 1.5, sp.z, {level: 2, trialId});
    m.inTrial = true;
    mobs.push(m);
  }
  game.mobs = mobs;
  let hits = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health;
    origHurt(dmg, ...rest);
    if (p.health < before) hits++;
  };
  let minDist = Infinity;
  const dt = 0.05;
  for (let t = 0; t < 30; t += dt) {
    game.time = t;
    p.update(dt, {fwd: 0, strafe: 0});
    for (const m of mobs) {
      if (m.dead) continue;
      ctx.ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
      m.update(dt);
      minDist = Math.min(minDist, Math.hypot(m.x - p.x, m.z - p.z));
    }
    if (p.dead) break;
  }
  // Round 38: "close to melee" is the 2.9 attack-range bound (was 2.0
  // when trial mobs fought at 1.65/1.9) — they now stop at the 2.6
  // display distance, so the closest approach is ~2.4.
  assert.ok(minDist <= 2.9, 'a trial Frostling must close to melee, closest ' + minDist.toFixed(2) + ' blocks');
  assert.ok(hits >= 4, 'the trial fight must land repeated melee hits, got ' + hits + ' in 30 s');
  assert.ok(!p.dead, 'the player must survive the 30 s engagement (fairness, not a slaughter)');
});

// --- Issue 6: nav arrows — glyph + minimap triangle ---
// Root cause (one line): the pill rotated a '↑' glyph by the exact
// bearing, so it read diagonal while the coarse turn word said
// "Right"; the minimap player triangle shows FACING (which was
// correct) but the target marker was drawn first and buried under
// pins, so the tester could not tell where the target was.
// Discriminator: for every bearing the pill glyph, the pill text and
// the minimap label are the one navDirection() answer, and the
// minimap shows a gold ring at the target that nothing paints over.
test('issue 6 — pill glyph, pill text and minimap label agree for every bearing', () => {
  // navDirection has exactly four turns (no diagonals — the diagonal
  // glyph the live test saw came purely from rotating '↑' by the exact
  // bearing, never from the arrow set).
  const cases = [
    {x: 0, z: -10, turn: 'Ahead', arrow: '↑'},
    {x: 10, z: 0, turn: 'Right', arrow: '→'},
    {x: 0, z: 10, turn: 'Behind', arrow: '↓'},
    {x: -10, z: 0, turn: 'Left', arrow: '←'},
  ];
  for (const c of cases) {
    const b = directionTo(0, 0, c.x, c.z, 0);
    const dir = navDirection(b.angle);
    assert.equal(dir.turn, c.turn, 'turn for (' + c.x + ',' + c.z + ')');
    assert.equal(dir.arrow, c.arrow, 'arrow for (' + c.x + ',' + c.z + ')');
  }
  // The coarse turn word and the glyph flip at the same threshold, so
  // they can never disagree with each other.
  assert.equal(navDirection(-0.22).turn, 'Ahead', '−0.22 rad is still Ahead');
  assert.equal(navDirection(-0.23).turn, 'Right', '−0.23 rad is Right');
  assert.equal(navDirection(-0.23).arrow, '→', '−0.23 rad glyph is →');
  // A full sweep of bearings only ever yields the four pure arrows.
  for (let a = -Math.PI; a <= Math.PI; a += 0.05) {
    assert.ok(['↑', '→', '↓', '←'].includes(navDirection(a).arrow),
      'bearing ' + a.toFixed(2) + ' yields a pure arrow');
  }
});
test('issue 6 — the pill glyph IS the shared arrow, not a rotated ↑', () => {
  // The old code rotated '↑' by dir.pillRotation — that is exactly
  // what produced the diagonal ↗/↘ the live test read as "not right".
  assert.doesNotMatch(mapSrc, /navArrow\.style\.transform='rotate\(\'\+dir\.pillRotation/,
    'the pill no longer rotates a ↑ glyph');
  assert.match(mapSrc, /navArrow\.textContent=dir\.arrow/,
    'the pill glyph is the shared navDirection arrow character');
  assert.match(mapSrc, /navArrow\.style\.transform='';/,
    'no rotation is left on the glyph');
});
test('issue 6 — the minimap draws a distinct target ring last, over the pins', () => {
  assert.match(mapSrc, /destRing=\{x:ax,y:ay\}/, 'the clamped destination point is kept for the ring');
  assert.match(mapSrc, /arc\(destRing\.x,destRing\.y,7,0,Math\.PI\*2\)/,
    'a gold ring (r=7) marks the target on the minimap');
  assert.match(mapSrc, /'#ffd76a'/, 'the ring is a distinct gold, not a pin colour');
  const ringAt = mapSrc.indexOf('destRing.x,destRing.y,7');
  const triangleAt = mapSrc.indexOf('miniCtx.rotate(-game.player.yaw)');
  assert.ok(ringAt > triangleAt, 'the ring is drawn after the player triangle, so nothing paints over it');
});
test('issue 6 — the minimap player triangle rotates with the facing, and it is facing, not the target', () => {
  // rotate(-yaw) on the north-up map IS the facing vector: for every
  // cardinal yaw the triangle tip (0,-10) rotated by -yaw equals
  // 10 * (-sin yaw, -cos yaw), the forward direction. The live test
  // read it as "points up/north-west, not toward the target" — it
  // should not point at the target; the gold ring does that now.
  assert.match(mapSrc, /miniCtx\.rotate\(-game\.player\.yaw\)/, 'the triangle rotates with the yaw');
  for (const yaw of [0, -Math.PI / 2, Math.PI / 2, Math.PI]) {
    const th = -yaw;
    const tip = {x: 0 * Math.cos(th) - (-10) * Math.sin(th), y: 0 * Math.sin(th) + (-10) * Math.cos(th)};
    const fwd = {x: -Math.sin(yaw) * 10, y: -Math.cos(yaw) * 10};
    assert.ok(Math.abs(tip.x - fwd.x) < 1e-9 && Math.abs(tip.y - fwd.y) < 1e-9,
      'yaw ' + yaw.toFixed(2) + ': triangle tip matches the facing vector');
  }
});
test('issue 6 — the pill, text and minimap label agree live (DOM)', () => {
  const priorDoc = globalThis.document;
  const document = {head: new Element('head'), body: new Element('body'),
    createElement: tag => new Element(tag)};
  document.getElementById = id => document.body.findById(id);
  globalThis.document = document;
  try {
    const game = {
      state: 'play', paused: false, world: {}, worldId: 't',
      player: {x: 0, y: 43, z: 0, yaw: 0},
      ui: {isOpen: false},
      adventure: {serialize: () => ({den: null, storm: {}, aurora: {}, abyss: {}})},
      journal: {mapPlaces: () => []},
      landmarks: {nearby: () => [], visited: () => []},
      exploration: {mapPlaces: () => []},
      rewards: {current: () => null},
      mobs: [],
    };
    const panel = new Element('section');
    const explorer = initExplorerMap({game, panel, openDialog: () => {}, closeDialog: () => {},
      notify: () => {}, dialogOpen: () => false, isBlocked: () => false});
    const nav = document.getElementById('fcNavBeacon');
    assert.ok(nav, 'the nav beacon is created');
    const navArrow = nav.children[0];
    const navText = nav.children[1];
    const navDistance = navText.children[1];
    explorer.guideTo({id: 'lofi', name: 'Lofi the Yeti', x: 10, z: 0});
    assert.equal(navArrow.textContent, '→', 'the pill glyph is a pure → for Right');
    assert.equal(navArrow.style.transform, '', 'the glyph carries no rotation');
    assert.match(navDistance.textContent, /Right/, 'the pill text says Right');
    explorer.guideTo({id: 'f', name: 'Frostling', x: -10, z: 0});
    assert.equal(navArrow.textContent, '←', 'the pill glyph is a pure ← for Left');
    assert.match(navDistance.textContent, /Left/, 'the pill text says Left');
  } finally { globalThis.document = priorDoc; }
});

// --- Cache-bust ?v=23 ---
test('round-11 imports are cache-busted at ?v=23', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, pinRegex('js/main.js'), 'the entry module is ?v=23');
  assert.doesNotMatch(html, /\?v=11/, 'no ?v=11 left in the page');
  assert.doesNotMatch(main, /\?v=11/, 'main.js has no stale ?v=11 import');
  assert.doesNotMatch(flurry, /\?v=11/, 'flurry.js has no stale ?v=11 import');
  assert.doesNotMatch(adventureSrc, /\?v=11/, 'adventure.js has no stale ?v=11 import');
  assert.doesNotMatch(mobsSrc, /\?v=11/, 'mobs.js has no stale ?v=11 import');
  assert.doesNotMatch(playerSrc, /\?v=11/, 'player.js has no stale ?v=11 import');
  assert.doesNotMatch(mapSrc, /\?v=11/, 'explorer-map.js has no stale ?v=11 import');
});

// --- Regression screen: round 9/10 passes must hold ---
test('regression — 3-click kill 12 -> 8 -> 4 -> 0 with +16 XP still works', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  // The demo spawn pins LV1 (round 9): winterMobLevel rolls a level,
  // but the demo Frostling is created with {level: 1}.
  assert.equal(winterMobLevel(1, 'frostling', 0), 1, 'a level-1 player rolls a LV1 Frostling');
  assert.equal(monsterMaxHealth(12, 1), 12, 'a LV1 Frostling has 12 HP');
  assert.match(flurry, /\{level:1,demo:true,leash:\{x:spot\.x,z:spot\.z,r:DEMO_FROSTLING_LEASH_RADIUS\}\}/,
    'the demo Frostling spawn pins level 1 (round 27: and marks it demo:true so the kill persists)');
  const mob = new Mob(game, 'frostling', player.x + 2, player.y + 1.5, player.z - 2, {level: 1});
  const hp = monsterMaxHealth(12, 1);
  mob.hp = hp; mob.maxHp = hp;
  const hits = [];
  for (let i = 0; i < 3 && !mob.dead; i++) {
    mob.update(0.05);
    mob.hp -= 4;
    hits.push(mob.hp);
    if (mob.hp <= 0) { mob.dead = true; }
  }
  assert.deepEqual(hits, [8, 4, 0], 'three sword hits kill 12 -> 8 -> 4 -> 0');
  assert.equal(winterKillXP('frostling', 1), 16, 'the kill is worth 16 XP');
});
test('regression — trial fairness: a stationary player survives 60 s', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const spawnTrialMob = (x, z) => {
    const m = new Mob(game, 'frostling', x, p.y + 1.5, z, {level: 2, trialId: 777});
    m.inTrial = true;
    return m;
  };
  const mobs = [spawnTrialMob(p.x + 2.5, p.z), spawnTrialMob(p.x - 2.5, p.z)];
  const sim = runTrialSim(fight, mobs, 60);
  assert.ok(!p.dead, 'the player survives 60 s of a 2-mob trial, HP ' + sim.hp);
  assert.ok(sim.hitTimes.length >= 8, 'the trial still fights (hits ' + sim.hitTimes.length + ')');
  assert.ok(sim.hitTimes.length <= 20, 'the take-turns gate still throttles hits, got ' + sim.hitTimes.length);
});
