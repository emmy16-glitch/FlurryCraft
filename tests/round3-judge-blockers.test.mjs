import test from 'node:test';
import assert from 'node:assert/strict';
import {CACHE_BUST_VERSION, cacheBustQuery, pinRegex, countPins} from './cache-bust-version.mjs';
import {readFileSync} from 'node:fs';
import * as B from '../js/blocks.js';
import {Player} from '../js/player.js';
import {hostileSpawnAllowed, SPAWN_GRACE_SECONDS, SPAWN_SAFE_RADIUS} from '../js/spawn-guard.js';
import {safeAdventure, grantXP, winterKillXP} from '../js/adventure-core.js';

const main = readFileSync('js/main.js', 'utf8');
const flurry = readFileSync('js/flurry.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');
const tourSrc = readFileSync('js/judge-tour.js', 'utf8');
const mapSrc = readFileSync('js/explorer-map.js', 'utf8');
const html = readFileSync('index.html', 'utf8');

const sounds = [];
function gameForPlayer(mob) {
  const game = {
    adventure: {level: 1, isShielded: () => false,
      hitFeedback() {}, monsterDefeated(mob, byPlayer) { if (byPlayer) this.kills = (this.kills || 0) + 1; }},
    difficulty: 1,
    sound: {play(name) { sounds.push(name); }}, ui: {dirtyInv: false},
    mobs: mob ? [mob] : [], world: {
      getBlock() { return 0; }, raycast() { return null; }, collides() { return false; },
      moveEntity(p, dx, dy, dz) { p.x += dx; p.y += dy; p.z += dz; p.onGround = true; }
    },
    particles: {burst() {}}, spawnItem() {}, onPlayerDeath() {}
  };
  return game;
}
const frostling = (z, game) => ({
  x: 0, y: 42, z, hw: 0.3, h: 1.3, hp: 12, dead: false, deadT: 0,
  hurt(dmg) { this.hp -= dmg; if (this.hp <= 0 && !this.dead) { this.dead = true; game.adventure.monsterDefeated(this, true); } }
});
function swordPlayer(game, mob) {
  const p = new Player(game); game.player = p;
  p.x = 0; p.y = 42; p.z = 0; p.yaw = 0; p.pitch = 0;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  return p;
}
const click = (p) => p.updateInteraction(0.05, {left: false, attackPressed: true});

// --- Issue 1: combat — a quick click (not a hold) must swing and hit -----
test('a single quick click with the wood sword at 3m hits for 4 damage', () => {
  const game = gameForPlayer(null);
  const mob = frostling(-3, game); game.mobs = [mob];
  const p = swordPlayer(game, mob);
  assert.equal(p.mobTarget, null); // aim() runs inside updateInteraction
  click(p);
  assert.equal(mob.hp, 8, 'one click: 12 -> 8 HP');
  assert.equal(p.swing, 1, 'click swings immediately');
});

test('three quick clicks kill a 12 HP Frostling and record the kill', () => {
  const game = gameForPlayer(null);
  const mob = frostling(-3, game); game.mobs = [mob];
  const p = swordPlayer(game, mob);
  click(p); p.attackCd = 0; // cooldown expiry between clicks
  click(p); p.attackCd = 0;
  click(p);
  assert.equal(mob.hp, 0);
  assert.equal(mob.dead, true);
  assert.equal(game.adventure.kills, 1);
});

test('a Frostling kill is worth XP (16 XP at level 1)', () => {
  assert.equal(winterKillXP('frostling', 1), 16);
  const before = safeAdventure();
  const after = grantXP(before, winterKillXP('frostling', 1));
  assert.equal(after.xp, before.xp + 16);
});

test('a click during the cooldown still swings visibly but deals no damage', () => {
  const game = gameForPlayer(null);
  const mob = frostling(-3, game); game.mobs = [mob];
  const p = swordPlayer(game, mob);
  click(p);
  assert.equal(mob.hp, 8);
  p.attackCd = 0.2; p.swing = 0;
  click(p);
  assert.equal(mob.hp, 8, 'cooldown blocks the damage');
  assert.equal(p.swing, 1, 'but the swing is still shown');
});

test('a whiff click swings and clicks, deals no damage, and costs no cooldown', () => {
  sounds.length = 0;
  const game = gameForPlayer(null);
  const p = swordPlayer(game, null);
  click(p);
  assert.equal(p.swing, 1);
  assert.ok(sounds.includes('click'), 'whiff click sound plays');
  assert.equal(p.attackCd, 0, 'whiff must not delay the next real hit');
});

// --- Issue 2: spawn swarm — pure spawn guard -----------------------------
test('no natural hostile spawn lands inside the safe ring around spawn', () => {
  assert.equal(hostileSpawnAllowed({spawnDistToSpawn: 10, playerDistToSpawn: 10, worldAgeSeconds: 9999}), false);
  assert.equal(hostileSpawnAllowed({spawnDistToSpawn: SPAWN_SAFE_RADIUS - 1, playerDistToSpawn: 100, worldAgeSeconds: 9999}), false);
  assert.equal(hostileSpawnAllowed({spawnDistToSpawn: 30, playerDistToSpawn: 100, worldAgeSeconds: 9999}), true);
});

test('grace window: no spawns while the player is near spawn in the first minutes', () => {
  assert.equal(SPAWN_GRACE_SECONDS, 180);
  assert.equal(hostileSpawnAllowed({spawnDistToSpawn: 30, playerDistToSpawn: 10, worldAgeSeconds: 10}), false);
  assert.equal(hostileSpawnAllowed({spawnDistToSpawn: 30, playerDistToSpawn: 10, worldAgeSeconds: 181}), true);
  assert.equal(hostileSpawnAllowed({spawnDistToSpawn: 35, playerDistToSpawn: 40, worldAgeSeconds: 10}), true,
    'a player who walked away from spawn still meets monsters');
});

test('main loop enforces the spawn guard (ring + grace), not the old 19-block ring', () => {
  assert.match(main, /hostileSpawnAllowed\(/);
  assert.doesNotMatch(main, /<19\)continue/);
});

// --- Issue 3: camera ------------------------------------------------------
test('look rate is calm (0.0016 rad/px) and per-event deltas are clamped', () => {
  assert.doesNotMatch(main, /0\.0022 \* settings\.sens/);
  assert.match(main, /LOOK_SENS = 0\.0016/);
  assert.match(main, /clampLook\(/);
  assert.match(main, /Math\.max\(-120, Math\.min\(120/);
});

test('death camera is level: no dead-player roll', () => {
  assert.doesNotMatch(main, /player\.dead \? 0\.6/);
  assert.match(main, /!player\.dead && player\.hurtFlash/);
});

test('drag anchor is reset when pointer lock is lost', () => {
  assert.match(main, /dragPrimed = false; lastDragX = mouseX; lastDragY = mouseY;/);
});

// --- Issue 4: world map ---------------------------------------------------
test('full-map terrain draws fast with a synchronous-finish watchdog', () => {
  assert.match(mapSrc, /i\+2048/);
  assert.match(mapSrc, /performance\.now\(\)-startedAt>1500/);
  assert.doesNotMatch(mapSrc, /i\+480/);
});

test('minimap sits above the tour panel so it stays clickable', () => {
  assert.match(mapSrc, /#fcMiniMap\{[^}]*z-index:33/);
  assert.match(tourSrc, /top:156px/);
});

// --- Issue 5: tour persistence + save button + fall damage ----------------
test('tour progress is saved in the world save and resumed on load', () => {
  assert.match(main, /tour: game\.flurry\?\.getTourState\?\.?\(\)/);
  // Round 6: prime() restores the MERGED tour state — the best of the world
  // save and the dedicated per-world tour key (the key rescues a close
  // without Save World). See tests/round6-judge-blockers.test.mjs.
  assert.match(main, /restoreTourState\?\.?\(loadedTour\)/);
  assert.match(main, /resumeTour\?\.?\(step\)/);
  assert.match(flurry, /getTourState:\(\)=>judgeTour\.getState\(\)/);
  assert.match(flurry, /restoreTourState:\(state\)=>judgeTour\.restore\(state\)/);
  assert.match(tourSrc, /savedIndex/);
  assert.match(tourSrc, /restore\(state\)/);
  assert.match(tourSrc, /function start\(atStep\)/);
});

test('tour start resumes the saved step; an explicit step overrides it', () => {
  assert.match(tourSrc, /index=Number\.isFinite\(atStep\)\?/);
  assert.match(tourSrc, /:savedIndex;/);
});

test('in-game More menu has a world Save button (not only Save Building)', () => {
  assert.match(flurry, /💾 Save World/);
  assert.match(flurry, /game\.saveGame\?\.?\(\)/);
  assert.match(main, /game\.saveGame=saveGame/);
});

test('fall-damage grace: landing after Fly Off costs no HP', () => {
  const game = gameForPlayer(null);
  const p = new Player(game); game.player = p;
  p.health = 24; p.fallDist = 10; p.fallGrace = 3; p.vy = -5; p.onGround = false;
  p.update(0.05, {fwd: 0, strafe: 0, jump: false, sneak: false, sprint: false, guard: false});
  assert.equal(p.health, 24);
  assert.equal(p.fallDist, 0);
});

test('without the grace, the same 10-block fall still hurts', () => {
  const game = gameForPlayer(null);
  const p = new Player(game); game.player = p;
  p.health = 24; p.fallDist = 10; p.fallGrace = 0; p.vy = -5; p.onGround = false;
  p.update(0.05, {fwd: 0, strafe: 0, jump: false, sneak: false, sprint: false, guard: false});
  assert.ok(p.health < 24, 'expected fall damage, got ' + p.health);
});

test('Return to Spawn and Fly Off both grant the fall-damage grace', () => {
  // Round 7: rescue lands the player ON the ground at spawn with flying
  // off (the old +10 hover cost 4-5 HP once the grace ran out), but the
  // 3 s grace is still granted so the landing itself is never a trap.
  assert.match(flurry, /p\.flying=false;p\.fallGrace=3/);
  assert.match(flurry, /game\.tp\(sp\.x,sp\.y,sp\.z\);/);
  assert.match(flurry, /else p\.fallGrace=3;/);
  // Double-tap Space toggles flight; the off branch grants the grace so
  // the player does not take landing damage after Fly Off. Round 5 moved
  // the toggle into one shared toggleFly() used by Space and X.
  assert.match(main, /function toggleFly\(\) \{/);
  assert.match(main, /player\.flying = !player\.flying;/);
  assert.match(main, /else player\.fallGrace = 3;/);
});

// --- Cache-bust ------------------------------------------------------------
test('game modules are cache-busted with ?v=23', () => {
  assert.match(html, pinRegex('js/main.js'));
  assert.match(main, pinRegex('from \'./spawn-guard.js', '\''));
  assert.match(main, pinRegex('from \'./flurry.js', '\''));
});
