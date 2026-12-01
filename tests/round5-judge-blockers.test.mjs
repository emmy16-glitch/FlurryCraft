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
import {placeMapLabel} from '../js/explorer-map-core.js';
import {tourResumeStep} from '../js/judge-tour-core.js';
import {hostileSpawnAllowed} from '../js/spawn-guard.js';
import {winterKillXP} from '../js/adventure-core.js';

const main = readFileSync('js/main.js', 'utf8');
const flurry = readFileSync('js/flurry.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const mapSrc = readFileSync('js/explorer-map.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');
const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const html = readFileSync('index.html', 'utf8');

const CH = 96, SEA = 30;
const isTree = (b) => b === B.LEAVES || b === B.LOG || b === B.SPRUCE_LOG || b === B.BIRCH_LOG;

// --- Real demo world, seed CLAY-LOFI-ADVENTURE, as the judge demo builds it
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
  // Replicate main.js prime(): open ground, no tree, no pit.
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
  // Lofi shack, as onWorldReady builds it.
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
  const lofi = {x: baseX - 4 + 0.5, y: world.gen.column(baseX - 4, baseZ - 3).h + 1, z: baseZ - 3 + 0.5};
  // The live game points the fresh-demo player at Lofi (flurry onWorldReady).
  player.yaw = Math.atan2(-(lofi.x - player.x), -(lofi.z - player.z));
  player.pitch = 0;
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
    ui: {dirtyInv: false}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
  };
  return {world, game, player, baseX, baseZ, lofi, ensureChunks};
}
function stepMob(ctx, mob, seconds) {
  const dt = 0.05;
  for (let t = 0; t < seconds; t += dt) {
    ctx.ensureChunks(Math.floor(mob.x / 16), Math.floor(mob.z / 16), 1);
    if (mob.dead) break;
    mob.update(dt);
  }
}

// --- Issue 1: the demo Frostling must be IN the player's forward view ---
test('demo Frostling spawns in the forward view, off to the side of Lofi — never behind the player', () => {
  const ctx = buildDemoWorld();
  const {world, player, baseX, baseZ, lofi} = ctx;
  const spot = chooseDemoFrostling({world, player, spawn: player.spawn,
    shack: {x: baseX, z: baseZ}, lofi, facing: player.yaw});
  assert.ok(spot, 'a demo spot must be found on the demo seed');
  // Angle between the Frostling direction and the Lofi direction, as seen
  // by the player: the old away-from-shack placement was ~180° off (behind
  // the player's back), which is why the first fight was invisible.
  const toSpot = Math.atan2(spot.x - player.x, spot.z - player.z);
  const toLofi = Math.atan2(lofi.x - player.x, lofi.z - player.z);
  let off = Math.abs(toSpot - toLofi);
  if (off > Math.PI) off = 2 * Math.PI - off;
  assert.ok(off < 1.3, 'Frostling is within ~75° of the Lofi direction, got ' + (off * 180 / Math.PI).toFixed(0) + '°');
  const d = Math.hypot(spot.x - player.spawn.x, spot.z - player.spawn.z);
  // Round-16: the post moved to ~8 blocks from spawn (it was ~20).
  assert.ok(d >= 7 && d <= 12, 'spot is ~8 blocks from spawn, got ' + d.toFixed(1));
});

// --- Issue 1: a leashed mob cannot wander away from its post ---
test('a leashed Frostling cannot random-walk to spawn over two minutes at spawn', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const spot = chooseDemoFrostling({world: ctx.world, player, spawn: player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi, facing: player.yaw});
  assert.ok(spot);
  const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
    {leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
  game.mobs = [mob];
  // The round-4 test only ran 30 s — too short for wander drift to show.
  // Two minutes of standing still at spawn is the live failure.
  stepMob(ctx, mob, 120);
  assert.equal(player.health, 24, 'a stationary player at spawn is never attacked');
  const home = Math.hypot(mob.x - spot.x, mob.z - spot.z);
  assert.ok(home <= DEMO_FROSTLING_LEASH_RADIUS + 3,
    'mob stays leashed to its post, drifted ' + home.toFixed(1) + ' blocks');
  // Round-16: the post is now 8 blocks from spawn, so the mob can
  // wander to within 10 blocks of spawn — the safety property is that
  // it never reaches MELEE range of a player idling at spawn.
  assert.ok(Math.hypot(mob.x - player.x, mob.z - player.z) > 2.5, 'mob never reaches melee range of a player idling at spawn');
});

test('a naturally spawned hostile is leashed to its spawn point and cannot camp the player at spawn', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  // Mirror trySpawnHostile: a Frostling spawned 30 blocks from spawn,
  // leashed to where it spawned (r=24), player standing still at spawn.
  const mx = player.spawn.x + 30, mz = player.spawn.z;
  const my = ctx.world.gen.column(Math.floor(mx), Math.floor(mz)).h + 1;
  const mob = new Mob(game, 'frostling', mx + 0.5, my + 0.05, mz + 0.5,
    {leash: {x: mx + 0.5, z: mz + 0.5, r: 24}});
  game.mobs = [mob];
  stepMob(ctx, mob, 60);
  assert.equal(player.health, 24, 'the roaming Frostling never reaches a stationary player at spawn');
  const home = Math.hypot(mob.x - (mx + 0.5), mob.z - (mz + 0.5));
  assert.ok(home <= 27, 'roaming mob stays near its own post, drifted ' + home.toFixed(1));
  assert.match(main, /leash:\{x:x\+\.5,z:z\+\.5,r:24\}/,
    'trySpawnHostile leashes natural hostiles to their spawn point');
});

// --- Issue 1: the spawn grace is per session, not cumulative played time ---
test('spawn grace restarts every session: game.time resets on world load and the guard uses session age', () => {
  assert.match(main, /game\.time = 0;/, 'startGame resets the per-session clock');
  assert.match(main, /const worldAge = game\.time;/,
    'the spawn guard measures this session, not cumulative played time');
  assert.match(main, /basePlayed \+ game\.time/, 'played-time accounting still adds the session to the saved total');
  // The guard itself: grace applies again in a fresh session.
  assert.equal(hostileSpawnAllowed({spawnDistToSpawn: 30, playerDistToSpawn: 0, worldAgeSeconds: 100}), false,
    'no natural spawns near spawn during the first 180 s of a session');
  assert.equal(hostileSpawnAllowed({spawnDistToSpawn: 30, playerDistToSpawn: 0, worldAgeSeconds: 200}), true,
    'spawns resume after the grace window');
});

// --- Issue 2: tour resume must not depend on the panel being open ---
test('tourResumeStep resumes any saved progress, and never auto-opens an unstarted tour', () => {
  assert.equal(tourResumeStep({index: 2, savedIndex: 2, active: true}), 2, 'open tour at step 2 resumes at 2');
  assert.equal(tourResumeStep({index: 2, savedIndex: 2, active: false}), 2,
    'a tour closed at step 2 still resumes at 2 — the round-4 live failure');
  assert.equal(tourResumeStep({index: 0, savedIndex: 0, active: false}), null, 'unstarted tour does not auto-open');
  assert.equal(tourResumeStep({index: 0, savedIndex: 0, active: true}), 0, 'fresh demo tour starts at 0');
  assert.equal(tourResumeStep(null), null, 'no saved tour, no resume');
  assert.match(main, /tourResumeStep\(loadedTour\)/,
    'prime() uses tourResumeStep on the merged tour state (best of the world save and the dedicated tour key — round 6)');
  assert.doesNotMatch(main, /else if \(save\?\.tour\?\.active\)/,
    'the active-only auto-resume gate is gone');
});

test('demo button finds the saved demo by its index flag, not just by name', () => {
  assert.match(main, /demo: currentName === 'Guided Adventure'/,
    'saveGame marks the demo world in the index');
  const resumeSrc = readFileSync('js/resume-world.js', 'utf8');
  assert.match(resumeSrc, /w\.demo \|\| w\.name === 'Guided Adventure'/,
    'demo button resumes by flag or name (via resolveResumeWorld, round 24)');
});

// --- Issue 2: the real tour module, across a simulated reload ---
test('tour survives a reload round-trip in the real module: start, advance, save, restore, start', async () => {
  // Minimal DOM: judge-tour builds its panel from innerHTML, so the stub
  // parses class attributes out of the markup string.
  class El {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase(); this.children = []; this.textContent = '';
      this.className = ''; this.style = {}; this.listeners = {}; this.disabled = false;
      this.hidden = false; this.isConnected = true;
      this.classList = {toggle() {}, add() {}, remove() {}};
    }
    set innerHTML(html) {
      this.children = [];
      for (const m of String(html).matchAll(/<(\w+)[^>]*class="([^"]+)"/g)) {
        const el = new El(m[1]); el.className = m[2]; this.children.push(el);
      }
    }
    get innerHTML() { return ''; }
    appendChild(e) { this.children.push(e); return e; }
    setAttribute() {}
    addEventListener(t, fn) { this.listeners[t] = fn; }
    querySelector(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      const q = (el) => { for (const c of el.children) { if (cls && c.className.split(' ').includes(cls)) return c; const f = q(c); if (f) return f; } };
      return q(this);
    }
  }
  const priorDoc = globalThis.document;
  const doc = {head: new El('head'), body: new El('body'), createElement: (t) => new El(t)};
  doc.getElementById = (id) => doc.body.findById?.(id) || null;
  globalThis.document = doc;
  try {
    const {initJudgeTour} = await import('../js/judge-tour.js');
    const states = [];
    const mk = () => {
      const g = {state: 'play', paused: false, tourActive: false, releasePointer() {}, player: {dead: false}, ui: {isOpen: false}};
      const t = initJudgeTour({game: g, openAdventure() {}, openBlocks() {}, openRewards() {},
        openStudio() {}, openMarketplace() {}, isDialogOpen: () => false,
        onTourChange: (st) => states.push({...st})});
      return {g, t};
    };
    const first = mk();
    first.t.start();
    const root = doc.body.children[doc.body.children.length - 1];
    const next = root.querySelector('.fc-tour-next');
    next.listeners.click(); next.listeners.click();
    assert.equal(first.t.getState().index, 2, 'tour advanced to step 2 before the reload');
    // Reload: brand-new tour instance, state through JSON like localStorage.
    const saved = JSON.parse(JSON.stringify(first.t.getState()));
    const second = mk();
    second.t.restore(saved);
    assert.equal(second.t.getState().savedIndex, 2, 'restore recovers the saved step');
    assert.equal(second.t.start(), true, 'tour starts on the fresh page');
    assert.equal(second.t.getState().index, 2, 'fresh page resumes at step 2, not step 1');
  } finally { globalThis.document = priorDoc; }
});

// --- Issue 3/4: a kill awards XP and the award survives a save/load round-trip ---
test('a Frostling kill awards its XP and the progress survives a save/load round-trip', () => {
  assert.equal(winterKillXP('frostling', 1), 16, 'L1 Frostling is worth 16 XP');
  assert.equal(winterKillXP('frostling', 2), 19, 'L2 Frostling is worth 19 XP');
  assert.match(adventureSrc, /notify\(game,\(FROST_CREATURES\[mob\.kind\]\?\.name\|\|'Creature'\)\+' defeated · \+'\+gained\+' XP'(\+\(shardGranted\?' · \+1 Frost Shard':''\))?\)/,
    'the kill announces its XP grant, so a live test can see the award happen');
});

// --- Issue 5: every sword click does exactly the stated weapon damage ---
test('a sword click deals 4 damage whether or not the player is briefly airborne; only a real drop crits', () => {
  const ctx = buildDemoWorld();
  const {game} = ctx;
  const mob = new Mob(game, 'frostling', 0.5, 42.05, -2.5);
  game.mobs = [mob];
  const p = new Player(game);
  game.player = p;
  p.x = 0.5; p.y = 42; p.z = 0.5; p.yaw = 0; p.pitch = 0;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  const click = () => p.updateInteraction(0.05, {left: false, attackPressed: true});
  // On the ground: 4 damage.
  click(); p.attackCd = 0;
  assert.equal(mob.hp, 8, 'grounded click: 12 -> 8 HP');
  // Briefly airborne with downward speed but no real fall (stepping off a
  // snowbank, landing from a hop): still 4, not the old 6-damage crit.
  p.onGround = false; p.vy = -1; p.fallDist = 0.5;
  click(); p.attackCd = 0;
  assert.equal(mob.hp, 4, 'airborne click without a fall: 8 -> 4 HP');
  // A genuine drop of 3 blocks: the deliberate drop attack crits for 6.
  p.onGround = false; p.vy = -8; p.fallDist = 3;
  click();
  assert.equal(mob.hp, -2, 'drop attack crits: 4 -> -2 HP');
  assert.match(playerSrc, /\(this\.fallDist \|\| 0\) > 1\.5/,
    'crit requires a real fall distance, not any airborne moment');
});

// --- Issue 6: map labels dedupe and never paint over each other ---
test('placeMapLabel searches both directions and returns null instead of overlapping', () => {
  const placed = [];
  const first = placeMapLabel(placed, 100, 100, 80, 336);
  assert.ok(first, 'first label places');
  // Fill every row on both sides of the same spot: eventually no free
  // row remains. (Round 17 fans labels left and right, so the column
  // holds ~42 labels, not ~21 — the loop fills past both sides.)
  let placedCount = 0, nullSeen = false;
  for (let i = 0; i < 60; i++) {
    const at = placeMapLabel(placed, 100, 100, 80, 336);
    if (at === null) { nullSeen = true; break; }
    placedCount++;
  }
  assert.ok(nullSeen, 'a crowded column eventually returns null instead of overlapping');
  assert.ok(placedCount > 0, 'several rows stack first');
  assert.match(mapSrc, /labels\.seen/,
    'drawMarker dedupes the same place listed by several pin sources');
  assert.match(readFileSync('js/explorer-map-core.js', 'utf8'), /if \(!at\) continue;/,
    'a null label position draws the dot with no label text (planner drops it)');
});

// --- Issue 7: flight has a reliable single-key toggle ---
test('X toggles flight directly and the takeoff grace survives the landing-cancel', () => {
  assert.match(main, /if \(e\.code === 'KeyX' && !e\.repeat\) \{ toggleFly\(\); \}/,
    'X is a direct flight toggle');
  assert.match(main, /function toggleFly\(\) \{/,
    'double-tap Space and X share one toggle');
  assert.match(main, /player\.flyGrace = 0\.35/,
    'takeoff sets a grace window');
  assert.match(playerSrc, /if \(this\.flying && this\.onGround && this\.flyGrace <= 0\) this\.flying = false;/,
    'the landing-cancel respects the takeoff grace');
  assert.match(main, /NOTE: a second press that arrives without a clean key-up reads as/,
    'the double-tap repeat hazard is documented at the handler');
});

test('a flying player on the ground keeps flying during the takeoff grace, then lands normally', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const p = new Player(game);
  game.player = p;
  p.x = player.x; p.y = player.y; p.z = player.z; p.yaw = 0; p.pitch = 0;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  const input = {fwd: 0, strafe: 0, jump: false, sneak: false, sprint: false,
    left: false, attackPressed: false, right: false, rightPressed: false, guard: false};
  p.flying = true; p.onGround = true; p.flyGrace = 0.35; p.vy = -2;
  p.update(0.05, input);
  assert.equal(p.flying, true, 'takeoff grace keeps flight on the first frames');
  // Descending onto the ground after the grace: the landing-cancel fires.
  p.flyGrace = 0; p.onGround = true; p.vy = -2;
  p.update(0.05, input);
  assert.equal(p.flying, false, 'landing after the grace still ends flight');
});

// --- Cache-bust: the new build is ?v=23 ---
test('game modules are cache-busted with ?v=23 from the title page down', () => {
  assert.match(html, pinRegex('js/main.js'));
  assert.match(main, pinRegex('from \'./flurry.js', '\''));
  assert.match(main, pinRegex('from \'./spawn-guard.js', '\''));
  assert.match(main, pinRegex('from \'./judge-tour-core.js', '\''));
  assert.match(flurry, pinRegex('from \'./demo-frostling.js', '\''));
  // Round 40 — the old hard-coded /\?v=4/ guard (round 5, written when
  // the current version was 23 to catch leftover v=4 pins) false-positives
  // now that the current version IS 40 (?v=40 matches ?v=4). The
  // no-stale-pins check lives in the round-20 structural test, which
  // derives the version from index.html; here the same intent is kept
  // in derived form: every pin in these two modules is the current one.
  for (const m of main.matchAll(/\?v=(\d+)/g)) assert.equal(m[1], CACHE_BUST_VERSION, 'no stale pin in main.js');
  for (const m of flurry.matchAll(/\?v=(\d+)/g)) assert.equal(m[1], CACHE_BUST_VERSION, 'no stale pin in flurry.js');
});
