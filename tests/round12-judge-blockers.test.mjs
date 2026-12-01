// Round 12 — live judge blockers from the round-11 re-test (?v=11, 2026-11-28).
// Round 11 passed Lofi on a resumed demo, exact-HP save/reload, the
// Protected pill on both entry paths and nav arrows in all 4 directions.
// What failed live: trial Frostlings stayed 10–47 blocks away and
// stationary (Node said 1.42 blocks — the round-11 sim DISCARDED the
// generateFrostDungeon edits, so its mobs walked across open terrain
// with no walls at all); the nav pill overstated distance (19–20
// blocks for a Frostling ~8–12 away, 47 for one that had wandered
// off); the behind-you toast hid behind the nav pill and enemy HP
// bar; the idle view changed after 3 minutes; the Sword Guard meter
// never left the screen. These tests exercise the REAL paths with real
// modules and assert the observable discriminator for every fix.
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
import {nearbyMonsterMarkers} from '../js/map-discoveries.js';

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
const html = readFileSync('index.html', 'utf8');

// --- Issue 1: trial Frostlings do not close to melee LIVE ---
// Root cause (one line): the round-10/11 take-turns gate DEADLOCKED —
// a windup froze mid-value the moment the gate closed, and the "mate
// winding" clause then treated that frozen windup as an active attack
// forever, while the turn-taking clause made each in-reach mob wait
// for the other. Reproduced in Node with the REAL dungeon blocks
// applied (the round-11 sim discarded the generateFrostDungeon
// edits, so its mobs walked across open terrain): 1 hit in 30 s,
// both mobs standing at 1.4 blocks with frozen windups.
// Discriminator: in the real dungeon, with real walls, a trial
// Frostling closes to ≤ 2 blocks and BOTH mobs land hits in 30 s.
function buildRealDungeonTrial() {
  const ctx = buildDemoWorld();
  const {world, game} = ctx;
  const site = trialLocation({x: ctx.player.spawn.x, z: ctx.player.spawn.z}, world.gen);
  assert.ok(site, 'a trial site is found on the real demo seed');
  // APPLY the dungeon blocks — this is what the round-11 sim missed.
  const edits = generateFrostDungeon(site, B, world.gen);
  assert.ok(edits.length > 1000, 'the dungeon generates thousands of block edits');
  for (const [x, y, z, id] of edits) world.setBlock(x, y, z, id);
  const door = dungeonEntrance(site);
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = 0; p.pitch = 0; p.health = 24; p.hunger = 17;
  p.spawn = {x: ctx.player.spawn.x, y: ctx.player.spawn.y, z: ctx.player.spawn.z};
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  game.time = 0;
  // REAL wave-0 spawn positions (trialSpawn: chamber + locations offsets).
  const room = chamberPosition(site, 0);
  const locations = [[-2, -2], [2, 2]];
  const mobs = locations.map(([dx, dz]) =>
    new Mob(game, 'frostling', room.x + dx + 0.5, site.y + 0.05, room.z + dz + 0.5, {level: 2, trialId: 4242}));
  game.mobs = mobs;
  return {ctx, game, p, site, door, mobs};
}
function runDungeonSim(fight, seconds) {
  const {ctx, game, p, mobs} = fight;
  const hitTimes = [];
  let simTime = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health;
    origHurt(dmg, ...rest);
    if (p.health < before) hitTimes.push(simTime);
  };
  let minDist = Infinity;
  const dt = 0.05;
  for (let t = 0; t < seconds; t += dt) {
    simTime = t; game.time = t;
    if (p.dead) break;
    p.update(dt, {fwd: 0, strafe: 0});
    for (const m of mobs) {
      if (m.dead) continue;
      ctx.ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
      m.update(dt);
      minDist = Math.min(minDist, Math.hypot(m.x - p.x, m.z - p.z));
    }
  }
  return {hitTimes, minDist, hp: p.health, dead: p.dead};
}
test('issue 1 — trial Frostlings close to melee AND keep hitting in the real dungeon', () => {
  const fight = buildRealDungeonTrial();
  const sim = runDungeonSim(fight, 30);
  // Round 36: trial melee is now the 2.2 display distance / 2.6
  // attack range (was 1.65 / 1.9), so "close to melee" is 2.5 —
  // inside the attack range, matching the "ends in reach" tests.
  // Round 38: the display distance is 2.6 and the attack range 3.0,
  // so "close to melee" is 3.0.
  assert.ok(sim.minDist <= 2.9, 'a trial Frostling must close to melee through the real dungeon walls, closest ' + sim.minDist.toFixed(2) + ' blocks');
  assert.ok(sim.hitTimes.length >= 4, 'the trial fight must land repeated melee hits, got ' + sim.hitTimes.length + ' in 30 s');
  assert.ok(fight.mobs[0].lastHitAt > 0 && fight.mobs[1].lastHitAt > 0,
    'BOTH trial mobs must take a turn (no deadlock), lastHits ' + fight.mobs.map(m => (m.lastHitAt ?? 'never')).join(','));
  assert.ok(!sim.dead, 'the player must survive the 30 s engagement, HP ' + sim.hp);
});
test('issue 1 — the two trial mobs alternate instead of one hitting forever', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const mobs = [
    new Mob(game, 'frostling', p.x + 2.5, p.y + 1.5, p.z, {level: 2, trialId: 777}),
    new Mob(game, 'frostling', p.x - 2.5, p.y + 1.5, p.z, {level: 2, trialId: 777}),
  ];
  const sim = runTrialSim(fight, mobs, 30);
  assert.ok(sim.hitTimes.length >= 4, 'the pair must land repeated hits, got ' + sim.hitTimes.length + ' in 30 s');
  assert.ok(mobs[0].lastHitAt > 0 && mobs[1].lastHitAt > 0,
    'both mobs must land a hit within 30 s, lastHits ' + mobs.map(m => (m.lastHitAt ?? 'never')).join(','));
  assert.ok(!p.dead, 'the player must survive the alternation, HP ' + sim.hp);
});
test('issue 1 — a stuck mate behind geometry still cannot silence the trial', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const mA = new Mob(game, 'frostling', p.x + 2.5, p.y + 1.5, p.z, {level: 2, trialId: 999});
  const mB = new Mob(game, 'frostling', p.x + 10, p.y + 1.5, p.z, {level: 2, trialId: 999});
  game.mobs = [mA, mB];
  // mB is never updated (wedged behind geometry, never fights); mA
  // must keep fighting on its own cycle anyway. Round 13: the 4 s
  // spacing is a shared clock, so a lone mob hits about once every
  // 4.5 s — 16 s gives it room for 4+ hits, where 12 s only fits 3.
  const sim = runTrialSim(fight, [mA], 16);
  assert.ok(sim.hitTimes.length >= 4, 'the in-reach Frostling must keep fighting despite a stuck mate, hits ' + sim.hitTimes.length + ' in 16 s');
  assert.ok(p.health < 24, 'the fight actually lands damage');
});
test('issue 1 — trial fairness still holds with the fixed gate (60 s)', () => {
  const fight = buildTrialFight();
  const {game, p} = fight;
  const mobs = [
    new Mob(game, 'frostling', p.x + 2.5, p.y + 1.5, p.z, {level: 2, trialId: 777}),
    new Mob(game, 'frostling', p.x - 2.5, p.y + 1.5, p.z, {level: 2, trialId: 777}),
  ];
  const sim = runTrialSim(fight, mobs, 60);
  assert.ok(!p.dead, 'the player survives 60 s of a 2-mob trial, HP ' + sim.hp);
  assert.ok(sim.hitTimes.length >= 8, 'the trial still fights (hits ' + sim.hitTimes.length + ')');
  assert.ok(sim.hitTimes.length <= 20, 'the take-turns gate still throttles hits, got ' + sim.hitTimes.length);
});

// --- Issue 2: nav distance unreliable ---
// Root cause (one line): guiding to a monster used the pin's floored
// position snapshot, so the pill kept pointing at where the Frostling
// WAS (19–20 blocks, 47 after it wandered off) while the creature
// stood 8–12 away; and the pill (every frame) and minimap label
// (every 0.22 s) measured at different moments, so they differed by
// a block while the player walked.
// Discriminator: the pill follows the LIVE mob, and pill and minimap
// always show the same number.
test('issue 2 — directionTo is the horizontal block distance, not 3D', () => {
  assert.equal(directionTo(0, 0, 3, 4, 0).distance, 5, '3-4-5 triangle is 5 blocks');
  assert.equal(directionTo(0, 0, 10, 0, 0).distance, 10, '10 blocks east is 10');
  assert.equal(directionTo(5, 5, 5, 15, 0).distance, 10, '10 blocks south is 10');
});
test('issue 2 — monster pins carry the live mob kind for tracking', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const mob = new Mob(game, 'frostling', player.x + 10, player.y + 1.5, player.z, {level: 1});
  game.mobs = [mob];
  const markers = nearbyMonsterMarkers(game.mobs, game.player);
  assert.equal(markers.length, 1, 'one live monster pin');
  assert.equal(markers[0].mobKind, 'frostling', 'the pin carries the mob kind');
  assert.equal(markers[0].name, 'Frostling', 'the pin names the creature');
});
test('issue 2 — the pill follows the LIVE mob, not its pin snapshot', () => {
  const priorDoc = globalThis.document;
  const priorRaf = globalThis.requestAnimationFrame;
  // update() schedules minimap terrain work via requestAnimationFrame;
  // stub it as a no-op so the terrain never completes and drawMini
  // stays out of the way — this test is about the pill, not the map.
  globalThis.requestAnimationFrame = () => 0;
  const document = {head: new Element('head'), body: new Element('body'),
    createElement: tag => new Element(tag)};
  document.getElementById = id => document.body.findById(id);
  globalThis.document = document;
  try {
    const mob = {kind: 'frostling', x: 20, z: 0, dead: false, deadT: 0};
    const game = {
      state: 'play', paused: false, world: {}, worldId: 't',
      player: {x: 0, y: 43, z: 0, yaw: 0},
      ui: {isOpen: false},
      adventure: {serialize: () => ({den: null, storm: {}, aurora: {}, abyss: {}})},
      journal: {mapPlaces: () => []},
      landmarks: {nearby: () => [], visited: () => []},
      exploration: {mapPlaces: () => []},
      rewards: {current: () => null},
      mobs: [mob],
    };
    const panel = new Element('section');
    const explorer = initExplorerMap({game, panel, openDialog: () => {}, closeDialog: () => {},
      notify: () => {}, dialogOpen: () => false, isBlocked: () => false});
    const nav = document.getElementById('fcNavBeacon');
    assert.ok(nav, 'the nav beacon is created');
    const navDistance = nav.children[1].children[1];
    // Guide to the pin taken when the Frostling was 20 blocks out.
    explorer.guideTo({id: 'live-monster-0', name: 'Frostling', x: 20, z: 0, kind: 'monster', mobKind: 'frostling'});
    assert.match(navDistance.textContent, /20 blocks/, 'the pill starts at the pin distance, got ' + navDistance.textContent);
    // The Frostling walks to 8 blocks away; the player stands still.
    mob.x = 8; mob.z = 0;
    explorer.update(0.05);
    assert.match(navDistance.textContent, /8 blocks/, 'the pill follows the live mob to 8 blocks, got ' + navDistance.textContent);
    // The Frostling wanders off to 30 blocks; the pill follows it there.
    mob.x = 30; mob.z = 0;
    explorer.update(0.05);
    assert.match(navDistance.textContent, /30 blocks/, 'the pill follows the live mob to 30 blocks, got ' + navDistance.textContent);
    // The player walks 5 blocks toward it: 30 - 5 = 25.
    game.player.x = 5;
    explorer.update(0.05);
    assert.match(navDistance.textContent, /25 blocks/, 'the pill measures from the live player position, got ' + navDistance.textContent);
  } finally { globalThis.document = priorDoc; globalThis.requestAnimationFrame = priorRaf; }
});
test('issue 2 — the minimap label measures from the pill\'s snapshot, never a stale bearing', () => {
  // Round 26: the pill and the minimap must AGREE, so drawMini reuses
  // the pill's exact target + bearing (chooseNavSnapshot) instead of
  // re-measuring the nearest mob — with two trial Frostlings at ~1-2
  // blocks the nearest flips between the pill's frame and the
  // minimap's redraw, and the round-25 live test read "Right" vs
  // "Ahead" at the same moments. The snapshot is refreshed every frame
  // by updateNavigation (update() calls it before drawMini), and mobs
  // freeze while a dialog is open, so it can never be a stale bearing
  // from before a dialog in the round-12 sense.
  // Round 27: the shared display (navDisplay) is preferred and the
  // snapshot is only the fallback when the pill has none yet — the
  // pill and the minimap render ONE display object, so they agree even
  // for a mob on the Ahead/Right boundary.
  assert.match(mapSrc, /const navD = navDisplay \|\| navDisplayFromSnapshot\(chooseNavSnapshot\(game\.player,lastTarget,lastBearing,liveTarget\(\)\)\);/,
    'drawMini renders the pill’s shared display, falling back to its snapshot (round 26/27)');
  assert.doesNotMatch(mapSrc, /const b=lastBearing\|\|directionTo\(/,
    'the stale-bearing fallback is gone: a bearing left over from before a dialog opened can never be reused');
  assert.match(mapSrc, /lastBearing=bearing;lastTarget=target;/,
    'updateNavigation caches the target + bearing it just rendered');
  const upd = mapSrc.slice(mapSrc.indexOf('function update(dt)'));
  assert.ok(upd.indexOf('updateNavigation()') < upd.indexOf('drawMini()'),
    'update() refreshes the pill snapshot before redrawing the minimap');
  assert.match(mapSrc, /activeMob=resolveLiveMob\(place\)/,
    'guiding to a place resolves the live mob at guide time');
});

// --- Issue 3: behind-you toast hidden ---
// Root cause (one line): #toasts lives inside #hud (z-index 16) with
// no z-index of its own, so it painted UNDER the enemy HP bar
// (z-index 18), dungeon status (25) and adventure pill (27) — and its
// top:12% row (~120 px on a 1000 px viewport) sat exactly where the
// enemy bar (top 54 px, ~64 px tall) ends.
// Discriminator: the toast row sits in its own clear slot below the
// top-centre cluster, above every HUD sibling.
test('issue 3 — the toast row sits below the enemy HP bar, in its own slot', () => {
  const m = html.match(/#toasts\{[^}]*\}/);
  assert.ok(m, '#toasts rule exists in index.html');
  assert.match(m[0], /top:calc\(env\(safe-area-inset-top\) \+ 150px\)/,
    'the toast row starts 150 px down, got ' + m[0]);
  assert.match(m[0], /z-index:31/, 'the toast row orders above every HUD sibling');
  // The enemy HP bar starts at 54 px and is ~64 px tall, so it ends
  // around 118 px — the 150 px toast row clears it with margin, and
  // the level notice (top 72 px, ~70 px tall) ends around 142 px.
  assert.match(adventureSrc, /#fcEnemyHealth\{position:fixed;z-index:18;top:54px/,
    'the enemy bar still starts at 54 px');
});

// --- Issue 4: camera idle view change (Lofi wandering?) ---
// Root cause (one line): Lofi does not move — but on a RESUMED demo
// isJudgeDemo is false, so his rotation fell into the non-demo branch
// and he slowly SPUN (0.28 rad/s, a full turn every ~22 s) for the
// whole 3-minute idle, and the tester read "seen from behind, then
// turned to face me" as the camera moving.
// Discriminator: in the demo (fresh or resumed) Lofi always faces the
// player; the camera yaw/pitch do not move during a 3-minute idle.
test('issue 4 — Lofi faces the player in the demo, fresh or resumed', () => {
  assert.match(flurry, /\(game\.isJudgeDemo\|\|game\.worldName==='Guided Adventure'\)\s*\n?\s*\?Math\.atan2\(-\(p\.x-npcPosition\.x\),-\(p\.z-npcPosition\.z\)\)/,
    'Lofi faces the player whenever the world is the demo, not only while isJudgeDemo is true');
  assert.doesNotMatch(flurry, /lofi\.group\.rotation\.y=game\.isJudgeDemo\n\s*\?Math\.atan2/,
    'no bare-isJudgeDemo Lofi facing remains');
});
test('issue 4 — the camera does not drift during a 3-minute idle at spawn', () => {
  const fight = buildTrialFight();
  const {p} = fight;
  p.yaw = 0.7; p.pitch = -0.1;
  const dt = 0.05;
  for (let t = 0; t < 180; t += dt) p.update(dt, {fwd: 0, strafe: 0});
  assert.ok(Math.abs(p.yaw - 0.7) < 1e-9, 'yaw is unchanged after 180 s idle, got ' + p.yaw);
  assert.ok(Math.abs(p.pitch - (-0.1)) < 1e-9, 'pitch is unchanged after 180 s idle, got ' + p.pitch);
});

// --- Issue 5: Sword Guard display stuck ---
// Root cause (one line): the guard meter showed whenever a sword was
// equipped, even when the player was not guarding — so "Sword Guard ·
// G / hold · 100%" read as stuck on screen after every camera drag.
// Discriminator: the meter shows only while actually guarding (or
// recovering from a break) and clears on release / drag.
test('issue 5 — the guard meter shows only while guarding or recovering', () => {
  assert.match(main, /guardUI\.style\.display=guardReady&&\(player\.guarding\|\|player\.guardCooldown>0\)&&!ui\.isOpen&&!game\.paused\?'block':'none'/,
    'the meter is gated on the live guarding state, not just on holding a sword');
  assert.doesNotMatch(main, /guardUI\.style\.display=guardReady&&!ui\.isOpen&&!game\.paused\?'block':'none'/,
    'no always-on meter remains');
});
test('issue 5 — guarding is true only while the guard key is held', () => {
  const fight = buildTrialFight();
  const {p} = fight;
  p.update(0.05, {fwd: 0, strafe: 0, guard: true});
  assert.equal(p.guarding, true, 'holding G guards');
  p.update(0.05, {fwd: 0, strafe: 0, guard: false});
  assert.equal(p.guarding, false, 'releasing G clears the guard');
  p.update(0.05, {fwd: 0, strafe: 0});
  assert.equal(p.guarding, false, 'no guard input means no guarding (a camera drag never guards)');
});

// --- Cache-bust ?v=23 ---
test('round-12 imports are cache-busted at ?v=23', () => {
  assert.match(html, pinRegex('js/main.js'), 'the entry module is ?v=23');
  assert.doesNotMatch(html, /\?v=11/, 'no ?v=11 left in the page');
  assert.doesNotMatch(main, /\?v=11/, 'main.js has no stale ?v=11 import');
  assert.doesNotMatch(flurry, /\?v=11/, 'flurry.js has no stale ?v=11 import');
  assert.doesNotMatch(adventureSrc, /\?v=11/, 'adventure.js has no stale ?v=11 import');
  assert.doesNotMatch(mobsSrc, /\?v=11/, 'mobs.js has no stale ?v=11 import');
  assert.doesNotMatch(playerSrc, /\?v=11/, 'player.js has no stale ?v=11 import');
  assert.doesNotMatch(mapSrc, /\?v=11/, 'explorer-map.js has no stale ?v=11 import');
});
