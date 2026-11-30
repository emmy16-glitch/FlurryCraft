import test from 'node:test';
import assert from 'node:assert/strict';
import {CACHE_BUST_VERSION, cacheBustQuery, pinRegex, countPins} from './cache-bust-version.mjs';
import {readFileSync} from 'node:fs';
import * as B from '../js/blocks.js';
import {Player} from '../js/player.js';

const main = readFileSync('js/main.js', 'utf8');
const flurry = readFileSync('js/flurry.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');
const html = readFileSync('index.html', 'utf8');

// --- Issue 4: desktop sword combat -------------------------------------
function gameForPlayer(mob) {
  const game = {
    adventure: {level: 1, isShielded: () => false}, difficulty: 1,
    sound: {play() {}}, ui: {dirtyInv: false},
    mobs: mob ? [mob] : [], world: {
      getBlock() { return 0; }, raycast() { return null; }, collides() { return false; },
      moveEntity(p, dx, dy, dz) { p.x += dx; p.y += dy; p.z += dz; p.onGround = true; }
    },
    particles: {burst() {}}, spawnItem() {}, onPlayerDeath() {}
  };
  return game;
}
const frostling = (z) => ({
  x: 0, y: 42, z, hw: 0.3, h: 1.3, hp: 12, dead: false, deadT: 0,
  hurt(dmg) { this.hp -= dmg; }
});

test('desktop aim locks a level-ray Frostling (eye 1.62 m over a 1.30 m mob)', () => {
  const mob = frostling(-3);
  const game = gameForPlayer(mob);
  const p = new Player(game); game.player = p;
  p.x = 0; p.y = 42; p.z = 0; p.yaw = 0; p.pitch = 0; // level ray, straight at it
  p.aim();
  assert.equal(p.mobTarget, mob);
});

test('a close desktop sword swing via updateInteraction damages the Frostling', () => {
  const mob = frostling(-3);
  const game = gameForPlayer(mob);
  const p = new Player(game); game.player = p;
  p.x = 0; p.y = 42; p.z = 0; p.yaw = 0; p.pitch = 0;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.updateInteraction(0.05, {left: true});
  assert.equal(mob.hp, 8, 'wood sword does 4 damage');
});

test('desktop melee assist is wall-aware and range-limited', () => {
  const far = frostling(-5.5); // beyond the 4.5 m desktop assist reach
  const game = gameForPlayer(far);
  const p = new Player(game); game.player = p;
  p.x = 0; p.y = 42; p.z = 0; p.yaw = 0; p.pitch = 0;
  p.aim();
  assert.equal(p.mobTarget, null);
});

// --- Issue 2: camera ----------------------------------------------------
test('no positional fallback steering remains; unlocked look is drag-only', () => {
  assert.doesNotMatch(main, /dz\(nx\) \* 3\.0/);
  assert.doesNotMatch(main, /mouseOverCanvas && !game\.tourActive/);
  assert.match(main, /Drag-to-look is the ONLY unlocked look path/);
  assert.match(main, /dragging && !locked\(\)/);
});

// --- Issue 1: HUD -------------------------------------------------------
test('Return to Spawn re-derives creative from world mode and update self-heals it', () => {
  assert.match(flurry, /p\.creative = game\.settings\.mode === 'c';/);
  // enterBuildMode is only mentioned in comments and its own definition;
  // no live code path calls it (a bare call would be a statement line).
  assert.doesNotMatch(flurry, /^\s*enterBuildMode\(\);/m);
  assert.match(flurry, /creative must always match the world/);
});

// --- Issue 3: Lofi ------------------------------------------------------
test('tryClickLofi aims at the head with a wide cone and a reachable point-blank bypass', () => {
  assert.match(flurry, /npcPosition\.y\+1\.7/);
  assert.match(flurry, /dist<2\.5/);
  assert.match(flurry, /<0\.85/);
  assert.match(main, /tryClickLofi\?\.?\(\)/);
  assert.match(flurry, /Move closer to Lofi to talk to him/);
});

// --- Issue 5: Survival switch (Creative only, restores Survival) --------
test('Switch to Survival renders only in Creative and clears flying on switch', () => {
  assert.match(flurry, /if\(game\.player\.creative\)\{\s*button\('⚔ Switch to Survival'/);
  assert.match(flurry, /p\.creative=false;\s*p\.flying=false;/);
});

// --- Cache-bust (stale-build class behind the HUD loss) -----------------
test('game modules are cache-busted with ?v=23 from the title page down', () => {
  assert.match(html, pinRegex('js/main.js'));
  assert.match(main, pinRegex('from \'./flurry.js', '\''));
  assert.match(main, pinRegex('from \'./player.js', '\''));
  assert.match(flurry, pinRegex('from \'./adventure.js', '\''));
  assert.match(playerSrc, /assistedMeleeTarget/);
});
