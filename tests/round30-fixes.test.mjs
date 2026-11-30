// Round 30: two live findings from the round-29 re-test (?v=29).
//
// Bug 1 (FIXED): the sticky HP bar flipped in run 2. After two swings
// (13→9→5) the bar flipped to the OTHER undamaged Frostling at 13/13
// while the tester stood still — the second mob had walked into the
// crosshair, and syncAimUI prioritised player.mobTarget (re-aimed every
// frame by player.aim()) over lastHitMob. Fix: the bar is now PINNED to
// the last-hit mob until it dies, the player damages a different mob,
// or it gets more than 16 blocks away; only then does it fall back to
// the crosshair target, then the attacker (the round-23 intent).
//
// Bug 2 (NO CODE CHANGE — the rule already holds): HP fell 24→14 while
// the Blocks panel was open (run 9) and 14→3 while the Menu was open
// (run 14) inside the trial. The freeze gate in main.js frame() already
// covers every panel for every mob, trial mobs included: combatActive
// is false while the pause screen, ANY flurryModal dialog (Blocks,
// Winter Adventure, Rewards, Sui market, Lofi dialogue...), the
// fcQuickMenu (☰ Menu), an inventory/container (ui.isOpen), or the tour
// is open, and Mob.update returns before any movement/AI/damage while
// combatActive is false. Trial mobs are plain game.Mob instances on the
// same game object frame() writes combatActive on, and the main loop is
// the only mob-update path. The live drops are consistent with hits
// landing in the tooling-latency windows around the panel clicks (each
// program click needs ~3–7 s of screenshot capture while the panel is
// not yet open / already closed): two mobs at ~4.5 s cadence land ~3
// hits (≈9 HP) in a ~14 s unfrozen window — matching both drops. These
// tests pin the rule so a future change cannot silently unfreeze trial
// mobs, and so the re-test brief stops assuming the wider freeze is
// broken: read HP immediately before opening a panel and immediately
// after closing it, or twice while it is open.
//
// Note (NO CODE CHANGE): one transient skew — the nav pill's visible
// text read "1 blocks · Right" while the minimap label and the
// screen-reader name still read 2 blocks. All four values are written
// in ONE updateNavigation call from ONE navDisplay (the pill's
// aria-label reads bearing.distance, which navDisplayFromSnapshot
// copies verbatim as navDisplay.distance), so within a single frame
// they agree by construction; the skew is the test tool reading the
// screenshot and the DOM seconds apart while the mob closed 2→1
// blocks. The test below pins the within-one-frame agreement,
// including across the 2→1 rounding boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {initAdventure} from '../js/adventure.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initExplorerMap} from '../js/explorer-map.js';

const advSrc = readFileSync('js/adventure.js', 'utf8');
const mainSrc = readFileSync('js/main.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');

// --- Fake DOM (round-23 pattern) for the adventure tests --------------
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
      add(...c) { for (const x of c) el._cls.add(x); },
      remove(...c) { for (const x of c) el._cls.delete(x); },
      toggle(c, f) { if (f === undefined) f = !el._cls.has(c); if (f) el._cls.add(c); else el._cls.delete(c); return f; },
      contains(c) { return el._cls.has(c); },
    },
    _cls: new Set(),
    appendChild(child) { el.children.push(child); child.parentNode = el; return child; },
    addEventListener(type, fn) { if (!el._listeners.has(type)) el._listeners.set(type, []); el._listeners.get(type).push(fn); },
    setAttribute(k, v) { el._attrs.set(k, String(v)); },
    getAttribute(k) { return el._attrs.has(k) ? el._attrs.get(k) : null; },
    remove() {},
  };
  return el;
}
const moduleDoc = {
  createElement: (tag) => tag === 'canvas'
    ? {width: 0, height: 0, getContext: () => ctxStub()}
    : fakeElement(tag),
  head: fakeElement('head'),
  body: fakeElement('body'),
  getElementById: () => null,
  querySelector: () => null,
};
globalThis.document = moduleDoc;
globalThis.requestAnimationFrame = () => 0;

const isTree = (b) => b === B.LEAVES || b === B.LOG || b === B.SPRUCE_LOG || b === B.BIRCH_LOG;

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
  player.spawn = {x: player.x, y: player.y, z: player.z};
  player.hw = 0.3; player.h = 1.8; player.dead = false; player.creative = false;
  player.health = 24;
  player.hurt = function (dmg) { this.health -= dmg; };
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false,
      monsterDefeated() {}, hitFeedback() {},
      showAttacker: () => {}},
    lightAt(x, y, z) {
      const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
    }, onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, isOpen: false, toast: () => {}}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
  };
  return {world, game, player, ensureChunks};
}

function buildAdventure() {
  const ctx = buildDemoWorld();
  const game = ctx.game;
  const sp = game.world.gen.findSpawn();
  const p = new Player(game);
  game.player = p;
  p.x = sp.x; p.y = sp.y; p.z = sp.z;
  p.spawn = {x: sp.x, y: sp.y, z: sp.z};
  p.health = 24; p.hunger = 20;
  game.worldId = 'w-test30';
  game.state = 'play';
  game.paused = false;
  game.tourActive = false;
  game.combatActive = true;
  game.touchMode = false;
  game.difficulty = 1;
  game.time = 0;
  game.realTime = 0;
  game.mobs = [];
  const panel = fakeElement('div');
  const adv = initAdventure({
    game, B,
    openDialog: () => {}, closeDialog: () => {},
    panel,
    notify: () => {},
    explorer: {guideTo() {}},
    isInterfaceBusy: () => false,
  });
  game.adventure = adv;
  return {game, player: p, adv, world: game.world};
}
function enemyHPText() {
  // document.body is shared across tests in this file and every
  // buildAdventure appends another enemy HUD: take the LAST one.
  const huds = [];
  const collect = (root) => {
    if (root.id === 'fcEnemyHealth') huds.push(root);
    for (const c of root.children || []) collect(c);
  };
  collect(document.body);
  const hud = huds[huds.length - 1];
  if (!hud || hud.hidden) return null;
  const count = hud.children[2]; // enemyCount
  return count ? count.textContent : null;
}
function trialMobs(player) {
  const mobA = {x: 2, z: 0, hp: 13, maxHp: 13, level: 2, kind: 'frostling', sp: {displayName: 'Frostling'}, dead: false, deadT: 0};
  const mobB = {x: -2, z: 0, hp: 13, maxHp: 13, level: 2, kind: 'frostling', sp: {displayName: 'Frostling'}, dead: false, deadT: 0};
  player.x = 0; player.z = 0; player.yaw = -1.429;
  return {mobA, mobB};
}

// --- Bug 1: the bar is pinned to the last-hit mob ----------------------
test('round-30 bug 1 — run-2 discriminator: two swings, then the other mob walks into the crosshair — the bar stays on the damaged mob', () => {
  const {player, adv} = buildAdventure();
  adv.load(null, null);
  const {mobA, mobB} = trialMobs(player);
  player.mobTarget = mobA;
  mobA.hp = 9;
  adv.hitFeedback(mobA, 4);
  player.mobTarget = mobA;
  mobA.hp = 5;
  adv.hitFeedback(mobA, 4);
  adv.update(0.5); adv.update(0.5);
  assert.equal(enemyHPText(), '5 / 13 HP');
  // Mob B walks into the crosshair while the player stands still, and
  // keeps hitting: the pre-fix bar flipped to 13 / 13 HP here.
  player.mobTarget = mobB;
  for (let t = 0; t < 30; t += 0.5) {
    if (Math.abs(t % 4.5) < 0.01) adv.showAttacker(mobB);
    adv.update(0.5);
  }
  assert.equal(enemyHPText(), '5 / 13 HP',
    'the bar stays pinned to the mob the player hit, never flips to the undamaged mob in the crosshair');
});

test('round-30 bug 1 — the bar follows the next mob the player hits', () => {
  const {player, adv} = buildAdventure();
  adv.load(null, null);
  const {mobA, mobB} = trialMobs(player);
  player.mobTarget = mobA;
  mobA.hp = 5;
  adv.hitFeedback(mobA, 4);
  player.mobTarget = null;
  adv.update(0.5); adv.update(0.5);
  assert.equal(enemyHPText(), '5 / 13 HP');
  // The player now swings at mob B: the pin moves to B.
  player.mobTarget = mobB;
  mobB.hp = 9;
  adv.hitFeedback(mobB, 4);
  player.mobTarget = null;
  adv.update(0.5); adv.update(0.5);
  assert.equal(enemyHPText(), '9 / 13 HP', 'hitting a different mob re-points the pin');
});

test('round-30 bug 1 — the bar falls back when the hit mob dies', () => {
  const {player, adv} = buildAdventure();
  adv.load(null, null);
  const {mobA, mobB} = trialMobs(player);
  player.mobTarget = mobA;
  mobA.hp = 5;
  adv.hitFeedback(mobA, 4);
  player.mobTarget = null;
  adv.update(0.5); adv.update(0.5);
  assert.equal(enemyHPText(), '5 / 13 HP');
  mobA.dead = true;
  adv.showAttacker(mobB);
  adv.update(0.5);
  assert.equal(enemyHPText(), '13 / 13 HP', 'a dead hit mob releases the pin to the attacker');
});

test('round-30 bug 1 — the bar falls back when the hit mob gets more than 16 blocks away', () => {
  const {player, adv} = buildAdventure();
  adv.load(null, null);
  const {mobA, mobB} = trialMobs(player);
  player.mobTarget = mobA;
  mobA.hp = 5;
  adv.hitFeedback(mobA, 4);
  player.mobTarget = null;
  adv.update(0.5); adv.update(0.5);
  assert.equal(enemyHPText(), '5 / 13 HP');
  mobA.x = 20; // 20 blocks away — beyond the 16-block pin range
  adv.showAttacker(mobB);
  adv.update(0.5);
  assert.equal(enemyHPText(), '13 / 13 HP', 'a fled hit mob releases the pin to the attacker');
});

test('round-30 bug 1 — with no hit yet the bar still shows the crosshair target', () => {
  const {player, adv} = buildAdventure();
  adv.load(null, null);
  const {mobA, mobB} = trialMobs(player);
  void mobA;
  player.mobTarget = mobB;
  adv.update(0.5); adv.update(0.5);
  assert.equal(enemyHPText(), '13 / 13 HP', 'aim-to-inspect still works before any hit pins the bar');
});

test('round-30 bug 1 — source: syncAimUI pins the last-hit mob ahead of the crosshair target', () => {
  assert.match(advSrc, /const aimed = \(lastHitValid \? lastHitMob : null\) \|\|\s*\n\s*game\.player\.mobTarget \|\|/,
    'the last-hit mob wins over the crosshair target');
});

// --- Bug 2: the freeze rule (no code change) ---------------------------
// A real trial: a real dungeon, a real Player at the door, two real
// LV2 trial Frostlings at validated spawn spots (round-12 pattern).
function buildTrialFight() {
  const ctx = buildDemoWorld();
  const {world, game} = ctx;
  const den = trialLocation(ctx.player.spawn, world.gen);
  ctx.ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, world.gen);
  for (const [x, y, z, id] of plan) if (world.getBlock(x, y, z) !== id) world.setBlock(x, y, z, id);
  const room = chamberPosition(den, 0);
  const door = dungeonEntrance(den);
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = -1.429; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: ctx.player.spawn.x, y: ctx.player.spawn.y, z: ctx.player.spawn.z};
  game.time = 0; game.realTime = 0; game.combatActive = true;
  const taken = [];
  const mobs = [0, 1].map((index) => {
    const spot = chooseTrialSpawn(room, B, world, p, index, taken);
    taken.push(spot);
    return new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: 2, trialId: 4242});
  });
  game.mobs = mobs;
  const hitTimes = [];
  let simT = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => { const before = p.health; origHurt(dmg, ...rest); if (p.health < before) hitTimes.push(+simT.toFixed(1)); };
  const step = (dt) => {
    simT += dt; game.time = simT; game.realTime = simT;
    if (p.dead) return;
    p.update(dt, {fwd: 0, strafe: 0});
    for (const m of mobs) {
      if (m.dead) continue;
      ctx.ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
      m.update(dt);
    }
  };
  return {game, p, mobs, hitTimes, step, get t() { return simT; }};
}

test('round-30 bug 2 — sanity: with combat active the trial mobs land hits at ~4.5 s cadence', () => {
  const f = buildTrialFight();
  for (let t = 0; t < 30; t += 0.05) f.step(0.05);
  assert.ok(f.hitTimes.length >= 3, 'trial mobs hit the player while combat is active, got ' + JSON.stringify(f.hitTimes));
  assert.ok(f.p.health < 24, 'HP falls while combat is active');
});

test('round-30 bug 2 — the freeze holds after the trial mobs have closed in: 15 s frozen, no hits, HP unchanged', () => {
  const f = buildTrialFight();
  // 5 s active so both trial Frostlings close to melee range (the live
  // shape: the panel opens with the mobs already on the player).
  for (let t = 0; t < 5; t += 0.05) f.step(0.05);
  assert.ok(f.hitTimes.length >= 1, 'mobs reached the player before the freeze');
  const hpAtFreeze = f.p.health;
  // The panel opens: combatActive false, exactly as main.js frame()
  // computes it while any UI panel is up. The main loop keeps calling
  // m.update(dt) in its else branch — the Mob.update guard must stop
  // all movement and damage there.
  f.game.combatActive = false;
  for (let t = 0; t < 15; t += 0.05) f.step(0.05);
  assert.deepEqual(f.hitTimes.filter((t) => t >= 5), [],
    'no trial-mob hit lands while combat is frozen');
  assert.equal(f.p.health, hpAtFreeze, 'HP does not fall while a UI panel is open in the trial');
});

test('round-30 bug 2 — a mid-windup freeze clears the windup and hits resume only after combat resumes', () => {
  const f = buildTrialFight();
  for (let t = 0; t < 5; t += 0.05) f.step(0.05);
  const hpAtFreeze = f.p.health;
  f.mobs[0].windup = 0.4; // a swing already winding up when the panel opens
  f.game.combatActive = false;
  for (let t = 0; t < 10; t += 0.05) f.step(0.05);
  assert.deepEqual(f.mobs.map((m) => m.windup), [0, 0],
    'a frozen windup is forgotten, not banked for when the panel closes');
  assert.deepEqual(f.hitTimes.filter((t) => t >= 5 && t < 15), [],
    'no hit lands during the freeze');
  assert.equal(f.p.health, hpAtFreeze);
  f.game.combatActive = true;
  for (let t = 0; t < 10; t += 0.05) f.step(0.05);
  assert.ok(f.hitTimes.some((t) => t >= 15), 'hits resume once combat is active again, got ' + JSON.stringify(f.hitTimes));
});

test('round-30 bug 2 — source: the frame gate covers every panel, and Mob.update returns before any damage while frozen', () => {
  assert.match(mainSrc, /const flurryDialogOpen=document\.getElementById\('flurryModal'\)\?\.style\.display==='flex';/,
    'any flurryModal dialog (Blocks, Winter Adventure, Rewards, Sui market...) freezes combat');
  assert.match(mainSrc, /const quickMenuOpen=!!quickMenuEl&&!quickMenuEl\.hidden;/,
    'the fcQuickMenu (☰ Menu) freezes combat');
  assert.match(mainSrc, /const active = !game\.paused&&!flurryDialogOpen;/,
    'the pause screen freezes combat');
  assert.match(mainSrc, /const combatActive = active && !ui\.isOpen && !quickMenuOpen && !game\.tourActive && !player\.dead;/,
    'inventory/container, quick menu, tour and death all freeze combat');
  assert.match(mainSrc, /game\.combatActive = combatActive;/,
    'the gate is written back to the game object the mobs read');
  assert.match(mobsSrc, /if \(g\.combatActive === false \|\| p\.dead\) \{ this\.windup = 0; return; \}/,
    'Mob.update returns before any movement/AI/damage while frozen — the only mob-update path is the main loop, and trial mobs are plain game.Mob instances on the same game object');
});

// --- Note: pill visible text vs its own aria-label (no code change) ----
// Fake DOM for initExplorerMap (round-29 El pattern).
class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.textContent = '';
    this.className = ''; this.style = {}; this.listeners = {}; this.disabled = false;
    this.attributes = {}; this.dataset = {}; this.hidden = false; this.id = '';
    this.parentNode = null;
    this.classList = {toggle() {}, add() {}, remove() {}, contains() { return false; }};
    this.isConnected = true;
  }
  appendChild(e) { this.children.push(e); e.parentNode = this; return e; }
  removeChild(e) { const i = this.children.indexOf(e); if (i >= 0) this.children.splice(i, 1); return e; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  getContext() { if (!this._ctx) this._ctx = ctxStub(); return this._ctx; }
  toDataURL() { return 'data:image/png;base64,x'; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  findById(id) { if (this.id === id) return this; for (const child of this.children) { const f = child.findById(id); if (f) return f; } return null; }
  get renderedText() { return this.textContent + ' ' + this.children.map((x) => x.renderedText).join(' '); }
}
function createMapHarness() {
  const priorDoc = globalThis.document;
  const document = {head: new El('head'), body: new El('body'),
    createElement: (tag) => new El(tag)};
  document.getElementById = (id) => document.body.findById(id);
  globalThis.document = document;
  const game = {
    state: 'play', paused: false, worldId: 'r30-pill',
    world: {seed: 7, gen: {column(x, z) { return {h: 42, biome: 3}; }}},
    player: {x: 0, y: 43, z: 0, yaw: 0, dead: false},
    mobs: [
      {kind: 'frostling', x: 2.4, z: 0, trialId: 4242, dead: false, deadT: 0, sp: {passive: false}},
      {kind: 'frostling', x: 20, z: 0, trialId: 4242, dead: false, deadT: 0, sp: {passive: false}},
    ],
    adventure: {isDungeonActive: () => true, serialize: () => ({})},
    ui: {isOpen: false}, sound: {play() {}},
  };
  const panel = new El('section');
  const explorer = initExplorerMap({game, panel,
    openDialog: () => {}, closeDialog: () => {},
    notify: () => {}, dialogOpen: () => false, isBlocked: () => false});
  const nav = document.body.findById('fcNavBeacon');
  const mini = document.body.findById('fcMiniMap');
  return {game, explorer, nav, mini,
    restore: () => { globalThis.document = priorDoc; }};
}
function pillVisible(h) {
  const m = String(h.nav.renderedText).match(/(\d+) blocks · (\w+)/);
  return m ? {distance: Number(m[1]), turn: m[2]} : null;
}
function ariaDistanceTurn(aria) {
  const m = String(aria || '').match(/(\d+) blocks?(?: away)?, (\w+)/);
  return m ? {distance: Number(m[1]), turn: m[2]} : null;
}
function miniVisible(h) {
  const m = String(h.mini.renderedText).match(/(\d+)b/);
  return m ? Number(m[1]) : null;
}

test('round-30 note — pill visible text, pill aria-label, minimap label and minimap aria-label agree within one frame across the 2→1 block boundary', () => {
  const h = createMapHarness();
  try {
    assert.ok(h.nav, 'the nav beacon exists');
    assert.ok(h.mini, 'the minimap exists');
    for (let i = 0; i < 6; i++) h.explorer.update(0.05);
    const read = () => ({
      pillText: pillVisible(h),
      pillAria: ariaDistanceTurn(h.nav.getAttribute('aria-label')),
      miniAria: ariaDistanceTurn(h.mini.getAttribute('aria-label')),
      miniText: miniVisible(h),
    });
    let r = read();
    assert.deepEqual(r.pillText, {distance: 2, turn: 'Right'}, 'pill visible text at 2.4 blocks');
    assert.deepEqual(r.pillAria, {distance: 2, turn: 'Right'}, 'pill aria-label at 2.4 blocks');
    assert.deepEqual(r.miniAria, {distance: 2, turn: 'Right'}, 'minimap aria-label at 2.4 blocks');
    assert.equal(r.miniText, 2, 'minimap visible label at 2.4 blocks');
    // The mob closes across the rounding boundary (2.4 → 1.4 blocks):
    // exactly ONE frame later all four must already read 1.
    h.game.mobs[0].x = 1.4;
    h.explorer.update(0.05);
    r = read();
    assert.deepEqual(r.pillText, {distance: 1, turn: 'Right'}, 'pill visible text one frame after the mob closes to 1 block');
    assert.deepEqual(r.pillAria, {distance: 1, turn: 'Right'}, 'pill aria-label agrees with its own visible text in the same frame');
    assert.deepEqual(r.miniAria, {distance: 1, turn: 'Right'}, 'minimap aria-label agrees in the same frame');
    assert.equal(r.miniText, 1, 'minimap visible label agrees in the same frame');
  } finally { h.restore(); }
});
