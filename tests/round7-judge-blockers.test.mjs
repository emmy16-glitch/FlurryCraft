// FlurryCraft round 7 judge-blocker tests.
// Live re-test of round 6 (?v=6, 13:54-14:24 WAT): tour auto-save on
// close, idle camera, Return to Spawn clearing trial labels, hotbar slot 7
// tap, spawn safety, X fly, sword on respawn and HUD all PASS. Remaining
// failures fixed here:
//  1. Map labels: clustering works at 12x, but the DEFAULT 4x view is
//     still a pile ("...awn", "ayfarer Refuge", "ost Ruins").
//  2. Dungeon health drain with no visible attacker (24->3 in ~2 min;
//     24->22 "with the menu open").
//  3. HP lost across Save/Reload in the dungeon (22->20).
//  4. Return to Spawn returns the player in the air with fly on and
//     ~4-5 HP less.
//  5. Combat is click-on-creature, not crosshair, and the Frostling
//     flees after hits; the +16 XP kill is still live-unconfirmed.
//  6. Hotbar default selection on demo entry is empty slot 7, not the
//     sword in slot 1.
//  7. Dungeon trial restart toast never visible on re-entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import {CACHE_BUST_VERSION, cacheBustQuery, pinRegex, countPins} from './cache-bust-version.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const main = read('js/main.js');
const flurry = read('js/flurry.js');
const adventure = read('js/adventure.js');
const explorerMap = read('js/explorer-map.js');
const mobsSrc = read('js/mobs.js');
const playerSrc = read('js/player.js');

import * as B from '../js/blocks.js';
import { Player } from '../js/player.js';
import { clusterMapLabels, planMapLabels, worldToMap, MAP_STEPS } from '../js/explorer-map-core.js';
import { assistedMeleeTarget, pickMobByRay } from '../js/combat-targeting.js';
import { normalizeHotbarSelection } from '../js/hotbar-select.js';
import { migratePlayerHealth } from '../js/combat-progression.js';

// --- Issue 1: map default zoom is readable -----------------------------
test('default map zoom is 7x (MAP_STEPS index 2), not the piled 4x view', () => {
  assert.equal(MAP_STEPS[2], 7, 'step index 2 is the 7x zoom');
  assert.match(explorerMap, /let zoom=2,renderToken=0/, 'the map opens at zoom index 2');
  assert.doesNotMatch(explorerMap, /let zoom=1,renderToken=0/, 'the old 4x default is gone');
});

const measure = (t, px) => t.length * (px === 11 ? 7 : 6.4);
// A realistic dense centre cluster at the default zoom (step 7, 640px
// canvas): the same names the live test saw piled up.
function centreClusterJobs() {
  const markers = [];
  const add = (name, n, cx, cz) => {
    // A tight grid (4-block spacing): every same-name site falls inside
    // the 28px cluster radius at the default 7x zoom, so each name gets
    // exactly one counted label.
    for (let i = 0; i < n; i++) markers.push({ name, x: cx + (i % 4) * 4 - 6, z: cz + Math.floor(i / 4) * 4 - 6 });
  };
  add('Natural Cave Mouth', 12, 0, 0);
  add('Abandoned Cabin Cache', 8, 5, -5);
  add('Crypt Treasure Chest', 6, -6, 4);
  add('Buried Crypt', 3, 3, 6);
  add('Frostling Territory', 3, -4, -6);
  add('Wayfarer Refuge', 2, 8, 8);
  markers.push({ name: 'Frost Ruins', x: 0, z: -6 });
  markers.push({ name: 'Spawn', x: 0, z: 0 });
  markers.push({ name: 'Home', x: 4, z: 3 });
  const labelFor = clusterMapLabels(markers, (m) => worldToMap(m.x, m.z, 0, 0, 7, 640));
  return markers.filter((m) => labelFor.get(m)).map((m) => ({
    x: worldToMap(m.x, m.z, 0, 0, 7, 640).x,
    y: worldToMap(m.x, m.z, 0, 0, 7, 640).y,
    label: labelFor.get(m),
  }));
}

test('dense centre cluster at the default zoom plans labels with no overlap and no mid-word cut', () => {
  const jobs = centreClusterJobs();
  assert.ok(jobs.length >= 6, 'several clustered labels survive, got ' + jobs.length);
  const placements = planMapLabels(jobs, 640, measure);
  const labels = placements.map((p) => p.label);
  assert.ok(labels.includes('Natural Cave Mouth ×12'), 'the cave cluster keeps its count, got: ' + labels.join(' | '));
  for (const p of placements) {
    assert.ok(p.px >= 4 && p.px + p.width <= 640 - 4, 'label inside the canvas: ' + p.label);
    assert.ok(p.py >= 15 && p.py <= 640 - 5, 'label row inside the canvas: ' + p.label);
    assert.doesNotMatch(p.label, /^\.\.\./, 'no label starts with an ellipsis: ' + p.label);
    assert.doesNotMatch(p.label, /\.\.\.[a-z]/, 'no mid-word cut after an ellipsis: ' + p.label);
  }
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i], b = placements[j];
      const overlap = a.px < b.px + b.width && a.px + a.width > b.px &&
        (a.py - 13) < (b.py + 5) && (a.py + 5) > (b.py - 13);
      assert.equal(overlap, false, 'labels must not overlap: "' + a.label + '" vs "' + b.label + '"');
    }
  }
});

test('a label that cannot fit is shortened at a word boundary, never cut mid-word', () => {
  const out = planMapLabels([{ x: 60, y: 60, label: 'Abandoned Cabin Cache ×8' }], 120, measure);
  assert.equal(out.length, 1);
  assert.equal(out[0].label, 'Abandoned…', 'whole words only, got: ' + out[0].label);
});

test('labels are drawn in a second pass after every dot, so no dot can cover label text', () => {
  assert.match(explorerMap, /drawMapLabels\(ctx,labelBoxes\.jobs,size\)/,
    'drawOverlay paints labels after all markers');
  assert.match(explorerMap, /planMapLabels\(jobs, side, \(t, px\) =>/,
    'the label pass uses the pure planner');
  const drawMarker = explorerMap.slice(explorerMap.indexOf('function drawMarker'));
  assert.doesNotMatch(drawMarker.slice(0, drawMarker.indexOf('function drawMapLabels')), /fillText/,
    'drawMarker itself no longer paints label text');
});

// --- Issue 2: no damage while a menu or panel is open -------------------
test('combat freezes while any interface is open (pause, modal, quick menu, dialog, tour, death)', () => {
  assert.match(main, /const combatActive = active && !ui\.isOpen && !quickMenuOpen && !game\.tourActive && !player\.dead;/,
    'mob updates are gated on paused/modal/dialog/quick-menu');
  const combatBlock = main.indexOf('if (combatActive)');
  const mobLoop = main.indexOf('m.update(sdt)', combatBlock);
  const itemBlock = main.indexOf('for (const e of game.items)', combatBlock);
  assert.ok(combatBlock > 0 && mobLoop > combatBlock && itemBlock > mobLoop,
    'the mob loop runs under combatActive, before the (still live) item loop');
  assert.match(main, /spawnT -= sdt; if \(spawnT <= 0\) \{ spawnT = 2\.6; trySpawnHostile\(\);/,
    'hostile spawning still ticks');
  assert.ok(main.indexOf('spawnT -= sdt', combatBlock) > combatBlock,
    'spawning is also inside the combatActive block');
});

test('a mob that hits the player from behind is named on screen, throttled', () => {
  assert.match(mobsSrc, /g\.adventure\?\.showAttacker\?\.\(this\)/,
    'a melee hit reveals the attacker to the adventure HUD');
  assert.match(mobsSrc, /hit you from behind — turn around!/,
    'an off-screen attacker gets a directional warning toast');
  assert.match(mobsSrc, /this\.warnT = 4;/, 'the warning is throttled');
  assert.match(adventure, /function showAttacker\(mob\)/,
    'adventure exposes showAttacker');
  assert.match(adventure, /showAttacker,/,
    'showAttacker is exported for the mob update');
  assert.match(adventure, /game\.player\.mobTarget \|\|[\s\S]*?\(attackerT > 0/,
    'the enemy HUD shows the attacker even when not aimed at (round 19: the last-hit mob is preferred first, then the attacker)');
});

// --- Issue 3: save+reload preserves HP exactly -------------------------
test('health round-trips through the save exactly (22 stays 22)', () => {
  assert.equal(migratePlayerHealth(22, 24, 24), 22, 'same cap: no HP lost on load');
  assert.equal(migratePlayerHealth(18, 24, 24), 18);
  assert.equal(migratePlayerHealth(0, 24, 24), 0, 'a dead player stays dead');
  assert.equal(migratePlayerHealth(20, 20, 24), 24, 'legacy 20-cap worlds gain the missing cap, not HP');
});

test('loading a world lands the player still, with spawn protection', () => {
  const at = main.indexOf('Object.assign(player, save.player);');
  assert.ok(at > 0, 'save restore found');
  const after = main.slice(at, at + 1400);
  assert.match(after, /player\.vx=player\.vy=player\.vz=0; player\.kbx=player\.kbz=0;/,
    'stale velocity is cleared on load');
  assert.match(after, /player\.fallDist=0; player\.invuln=2; player\.fallGrace=3;/,
    'no stale fall distance, and 2 s of load protection');
});

// --- Issue 4: Return to Spawn lands on the ground, flying off ----------
test('rescue teleports to the spawn feet, not 10 blocks up in the air', () => {
  assert.match(flurry, /game\.tp\(sp\.x,sp\.y,sp\.z\);/, 'rescue lands at the spawn point itself');
  assert.doesNotMatch(flurry, /sp\.y\+10/, 'no more +10 hover above spawn');
  assert.match(flurry, /p\.flying=false;p\.fallGrace=3;/, 'flying is off on return');
  assert.match(flurry, /p\.fallDist=0;/, 'no fall distance survives the teleport');
  assert.match(flurry, /while\(game\.world\?\.collides\?\.?\(p\.x,p\.y,p\.z,p\.hw,p\.h\)&&rescueGuard\+\+<100\)p\.y\+=1;/,
    'the player is nudged out of terrain if the spawn point is buried');
  assert.match(flurry, /notify\(game,'Back at spawn\.'\);/, 'no "Flying on" claim on return');
});

// --- Issue 5: click-on-creature attacks ---------------------------------
const sounds = [];
function gameForPlayer(mob) {
  const game = {
    adventure: {
      level: 1, isShielded: () => false,
      hitFeedback() {},
      monsterDefeated(m, byPlayer) { if (byPlayer) this.kills = (this.kills || 0) + 1; },
    },
    difficulty: 1,
    sound: { play(name) { sounds.push(name); } }, ui: { dirtyInv: false },
    mobs: mob ? [mob] : [],
    world: {
      getBlock() { return 0; }, raycast() { return null; }, collides() { return false; },
      moveEntity(p, dx, dy, dz) { p.x += dx; p.y += dy; p.z += dz; p.onGround = true; },
    },
    particles: { burst() {} }, spawnItem() {}, onPlayerDeath() {},
  };
  return game;
}
const frostling = (x, y, z, game) => ({
  x, y, z, hw: 0.3, h: 1.3, hp: 12, dead: false, deadT: 0,
  hurt(dmg) {
    this.hp -= dmg;
    if (this.hp <= 0 && !this.dead) { this.dead = true; game.adventure.monsterDefeated(this, true); }
  },
});
function swordPlayer(game) {
  const p = new Player(game); game.player = p;
  p.x = 0; p.y = 42; p.z = 0; p.yaw = 0; p.pitch = 0;
  p.inv[0] = { id: B.toolId(3, 0), n: 1 }; p.sel = 0;
  return p;
}
const click = (p) => p.updateInteraction(0.05, { left: false, attackPressed: true });

test('the crosshair assist misses a Frostling standing in a dip; the click-pick finds it', () => {
  // Eye at 1.62, creature 0.5 m lower at 3 m, dead-centre horizontally:
  // the level crosshair ray passes over its head.
  const dipped = { x: 0, y: -0.5, z: -3, hw: 0.3, h: 1.3, hp: 12, dead: false, deadT: 0 };
  assert.equal(assistedMeleeTarget([0, 1.62, 0], [0, 0, -1], [dipped]), null,
    'level crosshair assist cannot reach a dipped Frostling');
  // The ray through the click point (pitched down at the creature) does.
  const to = [0, -0.5 + 0.65 - 1.62, -3];
  const len = Math.hypot(...to);
  assert.equal(pickMobByRay([0, 1.62, 0], to.map((v) => v / len), [dipped], Infinity, 5.0), dipped,
    'click-pick hits the creature the player clicked on');
});

test('pickMobByRay is wall-aware, reach-limited and ignores dead mobs', () => {
  const mob = (x, y, z, hp = 12) => ({ x, y, z, hw: 0.3, h: 1.3, hp, dead: false, deadT: 0 });
  const ray = [0, 0, -1];
  assert.equal(pickMobByRay([0, 1.62, 0], ray, [mob(0, 0, -3)], 2, 5.0), null,
    'a block 2 m out blocks the pick at 3 m');
  assert.equal(pickMobByRay([0, 1.62, 0], ray, [mob(0, 0, -6)], Infinity, 5.0), null,
    'beyond sword reach the pick is empty');
  assert.equal(pickMobByRay([0, 1.62, 0], ray, [mob(0, 0, -3, 0)], Infinity, 5.0), null,
    'a dead mob is never picked');
  assert.equal(pickMobByRay([0, 1.62, 0], ray, [mob(0.6, 0, -3)], Infinity, 5.0), null,
    'a mob 0.6 m off the ray is not picked by a ray that misses it');
});

test('three rapid click-picked attacks kill a dipped Frostling (12 -> 8 -> 4 -> 0) and record the kill', () => {
  const game = gameForPlayer(null);
  const mob = frostling(0.6, 41.5, -3, game); game.mobs = [mob];
  const p = swordPlayer(game);
  // The click ray, pitched down at the creature the player clicked on.
  const to = [0.6, 41.5 + 0.65 - 43.62, -3];
  const len = Math.hypot(...to);
  const picked = pickMobByRay([0, 43.62, 0], to.map((v) => v / len), [mob], Infinity, 5.0);
  assert.equal(picked, mob, 'the click picks the dipped Frostling');
  p.clickTarget = picked; p.clickTargetT = 0.6;
  click(p); assert.equal(mob.hp, 8, 'first click: 12 -> 8');
  p.attackCd = 0; p.clickTarget = picked; p.clickTargetT = 0.6;
  click(p); assert.equal(mob.hp, 4, 'second click: 8 -> 4');
  p.attackCd = 0; p.clickTarget = picked; p.clickTargetT = 0.6;
  click(p);
  assert.equal(mob.hp, 0, 'third click: 4 -> 0');
  assert.equal(mob.dead, true, 'the Frostling dies');
  assert.equal(game.adventure.kills, 1, 'the kill is recorded (XP/loot path)');
});

test('a click-pick target expires, and the crosshair ray takes over again', () => {
  const game = gameForPlayer(null);
  const mob = frostling(0.6, 41.5, -3, game); game.mobs = [mob];
  const p = swordPlayer(game);
  p.clickTarget = mob; p.clickTargetT = 0.6;
  p.updateInteraction(0.7, { left: false, attackPressed: false });
  assert.equal(p.clickTargetT <= 0, true, 'the override has run out');
  assert.equal(p.mobTarget, null, 'the dipped, off-axis mob is no longer targeted');
  p.updateInteraction(0.05, { left: false, attackPressed: false });
  assert.equal(p.clickTarget, null, 'the stale target is cleared');
});

test('the mousedown handler wires the click-pick into the player', () => {
  assert.match(main, /pickMobByRay/, 'main.js uses the click-pick');
  assert.match(main, /rc\.setFromCamera\(\{ x: nx, y: ny \}, camera\)/,
    'the pick ray goes through the click point');
  assert.match(main, /player\.clickTarget = pickedMob; player\.clickTargetT = 0\.6;/,
    'a picked mob becomes the attack target for the queued swing');
  assert.match(playerSrc, /this\.clickTarget && !this\.clickTarget\.dead && this\.clickTargetT > 0/,
    'aim() honours a fresh click-picked target');
});

// --- Issue 6: hotbar default selection ----------------------------------
test('normalizeHotbarSelection points at the first held slot, never an empty one', () => {
  const sword = { id: 1, n: 1 };
  assert.equal(normalizeHotbarSelection([sword, null, null], 7), 0, 'stale sel 7 -> sword slot 1');
  assert.equal(normalizeHotbarSelection([sword, null, null], 0), 0, 'a valid selection is left alone');
  assert.equal(normalizeHotbarSelection([null, null, sword], 5), 2, 'first occupied slot wins');
  assert.equal(normalizeHotbarSelection([null, null, sword], 2), 2, 'an occupied saved slot is kept');
  assert.equal(normalizeHotbarSelection(new Array(9).fill(null), 7), 7, 'an empty hotbar has nothing to fix');
  assert.equal(normalizeHotbarSelection([null, null, null, null, null, null, null, null, sword], 0), 8,
    'a sword in slot 9 is found');
});

test('world-ready normalises the hotbar selection (stale saves included)', () => {
  assert.match(flurry, /normalizeHotbarSelection\(p\.inv,p\.sel\)/,
    'onWorldReady repairs the selection after the sword grant');
  assert.match(flurry, /if\(fixedSel!==p\.sel\)\{p\.sel=fixedSel;game\.ui\.dirtyInv=true;\}/,
    'the repaired selection is applied and the HUD redrawn');
});

// --- Issue 7: trial restart toast is shown in play, not during load -----
test('the trial-restart toast is deferred to the first in-play frame', () => {
  assert.match(adventure, /pendingRestartToast=name\+' trial was in progress — it restarts from Wave 1';/,
    'resetWorld stores the toast instead of firing it during loading');
  assert.match(adventure, /if\(pendingRestartToast&&!game\.tourActive\)\{const msg=pendingRestartToast;pendingRestartToast=null;notify\(game,msg\);\}/,
    'update() shows it once the world is in play, once the auto-resumed tour panel is out of the way');
  assert.doesNotMatch(adventure, /notify\(game,name\+' trial was in progress/,
    'no toast fires from resetWorld itself (it expired behind loading)');
});

// --- Round 6 passes must not regress ------------------------------------
test('round 6 fixes are still wired: tour auto-save, calm drag, trial labels, slot-7 tap', () => {
  assert.match(flurry, /writeTourProgress\(localStorage,game\.worldId,state\)/,
    'every tour change still writes the per-world key');
  assert.match(main, /if \(dragging && !\(e\.buttons & 1\)\) \{ dragging = false;/,
    'a drag still requires the button held (no idle drift)');
  assert.match(flurry, /game\.adventure\?\.stopTrial\?\.?\('Returned to spawn · dungeon trial ended'\)/,
    'Return to Spawn still ends the trial and clears its labels');
  assert.match(flurry, /if\(!game\.player\.inv\[i\]\)\{showBuildMenu\(i\);return;\}/,
    'tapping an empty hotbar slot still opens the library without moving sel');
});

// --- Cache-bust ------------------------------------------------------------
test('every game import is cache-busted at ?v=23', () => {
  const html = read('index.html');
  assert.match(html, pinRegex('js/main.js'), 'the entry module is ?v=23');
  assert.doesNotMatch(html, /\?v=7/, 'no ?v=7 left in the page');
  for (const f of ['js/main.js', 'js/flurry.js', 'js/player.js', 'js/mobs.js',
    'js/adventure.js', 'js/explorer-map.js', 'js/explorer-map-core.js',
    'js/combat-targeting.js', 'js/hotbar-select.js']) {
    assert.doesNotMatch(read(f), /\?v=7/, f + ' has no stale ?v=7 import');
  }
  assert.match(read('js/main.js'), pinRegex('combat-targeting.js'), 'the new pick import is ?v=23');
  assert.match(read('js/flurry.js'), pinRegex('hotbar-select.js'), 'the new hotbar import is ?v=23');
});
