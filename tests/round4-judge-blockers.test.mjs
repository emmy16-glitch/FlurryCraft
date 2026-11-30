import test from 'node:test';
import assert from 'node:assert/strict';
import {CACHE_BUST_VERSION, cacheBustQuery, pinRegex, countPins} from './cache-bust-version.mjs';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';

// Mob rendering uses document.createElement('canvas') for its skins.
// Headless stub: the sim below runs the real World + Mob code, no GPU.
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
import {discoveredDungeons} from '../js/map-discoveries.js';
import {dungeonEntrance, ENTRANCE_OFFSET} from '../js/frost-dungeon.js';
import {expeditionGuideTarget} from '../js/expedition-guide.js';
import {placeMapLabel} from '../js/explorer-map-core.js';

const main = readFileSync('js/main.js', 'utf8');
const flurry = readFileSync('js/flurry.js', 'utf8');
const adventure = readFileSync('js/adventure.js', 'utf8');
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

// --- Issue 1: the demo Frostling must be visible, leashed, and hittable ---
test('demo Frostling spawns on open ground with clear line of sight on the real demo seed', () => {
  const ctx = buildDemoWorld();
  const {world, player, baseX, baseZ, lofi} = ctx;
  const spot = chooseDemoFrostling({world, player, spawn: player.spawn,
    shack: {x: baseX, z: baseZ}, lofi});
  assert.ok(spot, 'a demo spot must be found on the demo seed');
  const d = Math.hypot(spot.x - player.spawn.x, spot.z - player.spawn.z);
  // Round-16: the post moved to ~8 blocks from spawn (it was ~20), so
  // the first fight is visible on entry and reachable in the browser.
  assert.ok(d >= 7 && d <= 12, 'spot is ~8 blocks from spawn, got ' + d.toFixed(1));
  // Round 17: the post moved closer to the centre of the entry view
  // (~23° off the Lofi direction), so the clearance to Lofi is 3
  // blocks, not 5 — still distinct (Lofi is twice the Frostling's
  // height, with a gold scarf and a "?" badge).
  assert.ok(Math.hypot(spot.x - lofi.x, spot.z - lofi.z) >= 3, 'spot is clear of Lofi');
  // Outside the shack footprint: the old angle sent it straight through the shack.
  assert.ok(Math.abs(spot.x - (baseX + 0.5)) > 3 || Math.abs(spot.z - (baseZ + 0.5)) > 3,
    'spot is not inside the shack');
  // Line of sight re-checked independently: nothing solid between spot and player.
  const dx = player.x - spot.x, dy = (player.y + 1.4) - (spot.y + 1.2), dz = player.z - spot.z;
  const dist = Math.hypot(dx, dy, dz);
  assert.equal(world.raycast(spot.x, spot.y + 1.2, spot.z, dx / dist, dy / dist, dz / dist, dist), null);
});

test('chooseDemoFrostling refuses every candidate when line of sight is blocked', () => {
  const world = {
    gen: {column: () => ({h: 41})},
    loaded: () => true,
    getBlock: (x, y) => (y <= 41 ? B.STONE : B.AIR),
    raycast: () => ({x: 1, y: 42, z: 1}),
  };
  const spot = chooseDemoFrostling({world,
    player: {x: 0.5, y: 42, z: 0.5}, spawn: {x: 0.5, y: 42, z: 0.5},
    shack: {x: 8, z: 3}, lofi: {x: 4.5, z: 0.5}});
  assert.equal(spot, null, 'no spot when every sight line is blocked');
});

test('a leashed demo Frostling stays at its post while the player waits at spawn', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const spot = chooseDemoFrostling({world: ctx.world, player, spawn: player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi});
  assert.ok(spot);
  const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
    {leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
  game.mobs = [mob];
  stepMob(ctx, mob, 30);
  assert.equal(player.health, 24, 'a stationary player at spawn is never attacked');
  const home = Math.hypot(mob.x - spot.x, mob.z - spot.z);
  assert.ok(home <= DEMO_FROSTLING_LEASH_RADIUS + 3, 'mob stays near its post, drifted ' + home.toFixed(1) + ' blocks');
  // Round-16: the post is now 8 blocks from spawn, so the mob can
  // wander to within 10 blocks of spawn — the safety property is that
  // it never reaches MELEE range of a player idling at spawn.
  assert.ok(Math.hypot(mob.x - player.x, mob.z - player.z) > 2.5, 'mob never reaches melee range of a player idling at spawn');
});

test('the leashed Frostling engages once the player walks up to it', () => {
  const ctx = buildDemoWorld();
  const {game, player} = ctx;
  const spot = chooseDemoFrostling({world: ctx.world, player, spawn: player.spawn,
    shack: {x: ctx.baseX, z: ctx.baseZ}, lofi: ctx.lofi});
  assert.ok(spot);
  const mob = new Mob(game, 'frostling', spot.x, spot.y + 0.05, spot.z,
    {leash: {x: spot.x, z: spot.z, r: DEMO_FROSTLING_LEASH_RADIUS}});
  game.mobs = [mob];
  // Walk the player to 4 blocks from the post, on the far side from
  // spawn (so the player is ~12 blocks from spawn, well outside the
  // 3-block spawn safe zone the engagement rule protects, and still
  // inside the 6-block leash so the mob can actually reach them).
  const dx = spot.x - player.spawn.x, dz = spot.z - player.spawn.z;
  const dl = Math.hypot(dx, dz) || 1;
  player.x = spot.x + dx / dl * 4; player.z = spot.z + dz / dl * 4;
  player.y = ctx.world.gen.column(Math.floor(player.x), Math.floor(player.z)).h + 1;
  stepMob(ctx, mob, 15);
  assert.ok(Math.hypot(mob.x - player.x, mob.z - player.z) < 3,
    'mob closes on an engaged player');
  assert.ok(player.health < 24, 'mob attacks once engaged, HP ' + player.health);
});

test('a Frostling behind a wall cannot hit the player through it, but can once the wall is gone', () => {
  const ctx = buildDemoWorld();
  const {world, game, player} = ctx;
  player.x = 0.5; player.y = 42; player.z = 0.5; player.health = 24;
  const mob = new Mob(game, 'frostling', 0.5, 42.05, 2.0);
  game.mobs = [mob];
  // A two-block stone wall directly between them, 1.5 blocks apart.
  world.setBlock(0, 42, 1, B.STONE);
  world.setBlock(0, 43, 1, B.STONE);
  stepMob(ctx, mob, 5);
  assert.equal(player.health, 24, 'no damage through the wall');
  world.setBlock(0, 42, 1, B.AIR);
  world.setBlock(0, 43, 1, B.AIR);
  stepMob(ctx, mob, 5);
  assert.ok(player.health < 24, 'open-ground melee lands, HP ' + player.health);
});

test('a Frostling in the open hits the player, and three sword clicks kill it', () => {
  const ctx = buildDemoWorld();
  const {world, game, player} = ctx;
  const mob = new Mob(game, 'frostling', 0.5, 42.05, -2.5);
  game.mobs = [mob];
  const p = new Player(game);
  game.player = p;
  p.x = 0.5; p.y = 42; p.z = 0.5; p.yaw = 0; p.pitch = 0;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  const click = () => p.updateInteraction(0.05, {left: false, attackPressed: true});
  click(); p.attackCd = 0;
  assert.equal(mob.hp, 8, 'one click: 12 -> 8 HP');
  click(); p.attackCd = 0;
  assert.equal(mob.hp, 4, 'two clicks: 8 -> 4 HP');
  click();
  assert.equal(mob.hp, 0);
  // A real Mob dies on a timer (deadT counts up, then it is removed);
  // step it until the removal runs.
  stepMob(ctx, mob, 1.5);
  assert.equal(mob.dead, true, 'three clicks kill the demo Frostling');
});

// --- Issue 2: tour resume — the wiring contract ---
test('tour resume wiring: demo re-entry resumes the saved world, startJudgeTour resumes the saved step', () => {
  assert.match(main, /resolveResumeWorld\(\{index: idx, lastPlayedId: lastDemo, demoOnly: true/,
    'demo button resolves the saved demo world through resolveResumeWorld (round 24)');
  assert.match(main, /if\(demoId\)\{[^}]*startGame\(true,demoId\);return;\}/,
    'demo button resumes the existing world instead of minting a new one (round 26: reportResume call added before startGame)');
  const resumeSrc = readFileSync('js/resume-world.js', 'utf8');
  assert.match(resumeSrc, /w\.name === 'Guided Adventure'/,
    'resume resolution finds a demo by flag or name');
  assert.match(flurry, /startJudgeTour:\(\)=>judgeTour\.start\(\)/,
    'startJudgeTour resumes the saved step instead of forcing step 0');
  assert.doesNotMatch(flurry, /startJudgeTour:\(\)=>judgeTour\.start\(0\)/);
  assert.match(flurry, /if\(isNew\)judgeTour\.reset\(\)/,
    'a fresh world resets the tour to step 1');
  assert.match(main, /if \(tour\?\.active\) game\.flurry\?\.resumeTour\?\.\(tour\.savedIndex/,
    'respawn resumes an active tour at its saved step');
  const tourSrc = readFileSync('js/judge-tour.js', 'utf8');
  assert.match(tourSrc, /index=Number\.isFinite\(atStep\)\?Math\.max\(0,Math\.min\(JUDGE_TOUR_STEPS\.length-1,Math\.trunc\(atStep\)\)\):savedIndex/,
    'tour start with no step resumes the saved step');
});

// --- Issue 3: death must not leave the player weaponless ---
// Round 19: the sword itself is kept on death (like the progress
// items), so the death screen's hotbar shows it in slot 1 instead
// of the shard sliding into its place. Death still drops everything
// else; respawn's re-grant stays as the safety net for saves that
// have no sword at all.
test('respawn restores the Wooden Sword when the player has no sword', () => {
  const game = {adventure: {level: 1}, difficulty: 1, sound: {play() {}},
    ui: {dirtyInv: false}, spawnItem() {}, onPlayerDeath() {}, onGet() {}};
  const p = new Player(game);
  game.player = p;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.health = 0; p.die();
  assert.equal(p.inv.filter(Boolean).length, 1, 'death keeps the sword (round 19) and drops everything else');
  assert.equal(p.inv[0]?.id, B.toolId(3, 0), 'the Wooden Sword stays in slot 1 on death');
  assert.equal(p.dead, true);
  p.respawn();
  assert.equal(p.dead, false);
  assert.equal(p.health, p.maxHealth);
  const sword = p.inv.find(s => s && B.ITEMS[s.id]?.tool?.type === 'sword');
  assert.ok(sword, 'respawn restores a sword');
  assert.equal(sword.id, B.toolId(3, 0), 'it is the Wooden Sword');
  assert.ok(p.sel < 9 && p.inv[p.sel]?.id === B.toolId(3, 0), 'the sword is selected');
});

test('adventure offers a free sword whenever the player has no sword, not only the first time', () => {
  assert.doesNotMatch(adventure, /!progress\.swordClaimed&&\s*\n?\s*Number\.isInteger\(starterId\)/,
    'the sword card must not be gated on the one-time claimed flag');
  assert.match(adventure, /game\.player\.inv\.some\(s=>s&&B\.ITEMS\[s\.id\]\?\.tool\?\.type==='sword'\)/,
    'the sword card shows whenever the player has no sword');
});

// --- Issue 4: Enter Dungeon teleports to the entrance ---
test('Enter Dungeon teleports the player to the Frost Ruins entrance (and prepares it first if needed)', () => {
  assert.match(adventure, /pendingFrostEntry=true/,
    'entering an unbuilt dungeon starts the build and remembers the request');
  assert.match(adventure, /if\(!denPending&&pendingFrostEntry&&progress\.denBuilt/,
    'the build finishing takes the player to the entrance');
  assert.match(adventure, /if\(enterFrost\)\{\s*\n?\s*const door=dungeonEntrance\(progress\.den\);game\.tp\?\.?\(door\.x,door\.y,door\.z\);/,
    'entering a built dungeon teleports to the north gate');
  // Round 14: two-phase entry — the panel click arms the 60 s entrance
  // zone and returns WITHOUT starting the trial; the gate button starts
  // it. One click used to start the trial immediately, so the 60 s
  // entrance pill never appeared on this path (round-13 live).
  assert.match(adventure, /if\(!opts\.fromGate\)\{[\s\S]{0,1500}grantRestartGrace\(door\);[\s\S]{0,500}return;/,
    'the panel click arms the entrance zone and returns without starting the trial');
  assert.match(adventure, /startTrial\(entryChapter,\{fromGate:true\}\)/,
    'the gate button starts the trial from the entrance');
  assert.doesNotMatch(adventure, /if\(!withinDungeonEntry\(p,progress\.den\)\)\{\s*\n?\s*notify\(game,'Go to the Frost Ruins entrance to begin'\);return;\s*\n?\s*\}/,
    'the silent near-entrance guard that only showed a hidden toast is gone');
});

// --- Issue 5: one entrance coordinate everywhere ---
test('world map, adventure panel, guide and expedition all use the same entrance offset', () => {
  assert.equal(ENTRANCE_OFFSET, -6);
  const den = {x: -31, y: 42, z: 19};
  const markers = discoveredDungeons({den, denBuilt: true});
  assert.equal(markers.length, 1);
  assert.equal(markers[0].x, -31);
  assert.equal(markers[0].z, 13, 'map pin is at the entrance, Z 13');
  assert.equal(den.z + ENTRANCE_OFFSET, 13, 'panel shows the same entrance Z 13');
  assert.equal(Math.floor(dungeonEntrance(den).z), 12, 'teleport point is just outside the gate');
  const target = expeditionGuideTarget({mission: {active: true, ready: false, kind: 'clears'}}, {den});
  assert.equal(target.z, 13, 'expedition guide targets the same entrance');
  assert.match(readFileSync('js/map-discoveries.js', 'utf8'), /ENTRANCE_OFFSET/,
    'map discoveries use the shared offset, not a second literal -6');
  assert.match(adventure, /progress\.den\.z\+ENTRANCE_OFFSET/,
    'adventure panel and guide use the shared offset');
});

// --- Issue 6: map labels stack, and "Loading map" never sticks over a drawn map ---
test('overlapping map labels stack into free rows instead of piling up', () => {
  const placed = [];
  const a = placeMapLabel(placed, 100, 100, 60, 336);
  const b = placeMapLabel(placed, 102, 100, 60, 336);
  const c = placeMapLabel(placed, 101, 100, 60, 336);
  assert.equal(a.py, 100);
  // Round 17 fans labels to both sides of their dots, so two labels may
  // share a row (one left, one right) — the invariant is that no two
  // label BOXES overlap, not that rows differ. The old row-separation
  // assertions would forbid the fan outright.
  const boxes = [a, b, c].map(l => ({x0: l.px, x1: l.px + 60, y0: l.py - 13, y1: l.py + 5}));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const x = boxes[i], y = boxes[j];
    const overlap = x.x0 < y.x1 && x.x1 > y.x0 && x.y0 < y.y1 && x.y1 > y.y0;
    assert.equal(overlap, false, 'label boxes must not overlap: ' + JSON.stringify([x, y]));
  }
  for (const l of [a, b, c]) assert.ok(l.py >= 15 && l.py <= 336 - 5, 'labels stay inside the canvas');
});

test('drawOverlay hides the Loading badge once the terrain is drawn', () => {
  const overlay = mapSrc.slice(mapSrc.indexOf('function drawOverlay(){'));
  assert.match(overlay, /wait\.hidden=true;/,
    'overlay draw clears the loading badge');
  assert.ok(overlay.indexOf('wait.hidden=true;') < overlay.indexOf('ctx.putImageData'),
    'the badge is cleared before the markers draw');
  assert.match(mapSrc, /drawMapLabels\(ctx,labelBoxes\.jobs,size\)/,
    'markers draw through the label planner, in a second pass after the dots');
});

// --- Issue 7: Fly actually flies in Survival ---
test('double-tap Space toggles flight in Survival too, with a take-off hop', () => {
  assert.doesNotMatch(main, /if \(player\.creative && now - lastSpace < 300\)/,
    'flight toggle must not be Creative-only');
  // Round 5 shares one toggleFly() between double-tap Space and X.
  assert.match(main, /if \(now - lastSpace < 300\) toggleFly\(\);/);
  assert.match(main, /function toggleFly\(\) \{/);
  assert.match(main, /player\.vy = 2\.5; player\.onGround = false; player\.flyGrace = 0\.35;/,
    'take-off hops and takes a grace so standing on the ground does not cancel flight');
  assert.match(main, /Flying on — hold Space to rise/, 'the toast says how to climb');
  assert.match(flurry, /if\(p\.flying\)\{p\.vy=2\.5;p\.onGround=false;p\.flyGrace=0\.35;\}/,
    'the menu Fly toggle lifts off the same way');
});

test('a flying player holding Space climbs instead of hovering', () => {
  const game = {adventure: {level: 1}, difficulty: 1, sound: {play() {}},
    ui: {dirtyInv: false}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    world: {
      getBlock() { return 0; }, raycast() { return null; }, collides() { return false; },
      moveEntity(p, dx, dy, dz) { p.x += dx; p.y += dy; p.z += dz; p.onGround = p.y <= 42; },
    }, particles: {burst() {}}, flurry: {}};
  const p = new Player(game);
  game.player = p;
  p.x = 0; p.y = 42; p.z = 0; p.flying = true; p.onGround = false;
  const startY = p.y;
  for (let i = 0; i < 20; i++) p.update(0.05, {jump: true, sneak: false, fwd: 0, strafe: 0});
  assert.ok(p.y > startY + 2, 'holding Space while flying climbs, rose ' + (p.y - startY).toFixed(1) + ' blocks');
  assert.equal(p.flying, true, 'flight is not cancelled mid-air');
});

// --- Cache-bust ---
test('game modules are cache-busted with ?v=23', () => {
  assert.match(html, pinRegex('js/main.js'));
  assert.match(main, pinRegex('from \'./flurry.js', '\''));
  assert.match(flurry, pinRegex('from \'./demo-frostling.js', '\''));
});
