// Round 31 — two live failures from the round-30 re-test (?v=30,
// 2026-11-30 23:06-23:41 WAT, 34 min, fresh tab, no wallet).
//
// Bug 1 (trial engagement FAILED again — run 7, clean run): standing
// still at the trial spawn, no clicks/panels — entry 11:38 HP 24/24;
// ~15 s HP 19/24, nearest mob Right 2b, behind-you banner after a real
// behind hit; ~30 s HP 14/24, only ONE Frostling in front within
// 2 blocks (front-bottom centre), the other NEVER came in front — it
// stayed to the side/behind (visible only as a blue edge at the
// right) and hit from behind; ~60 s HP 4/24, death ~80 s. Survived
// >30 s, but both mobs never reached distinct front positions within
// ~2 blocks in front within 30 s.
//   Root cause (reproduced in Node with the real modules, the real
//   spawns, the real yaw -1.429, at 1.5 fps — scratch repro, deleted):
//   the system's "front" was defined BELOW the camera's field of
//   view. The camera is 75° vertical FOV, ~56° horizontal half-angle
//   at 16:9 (dot ~0.56 at the screen edge), but the orbit stopped at
//   dot >= 0.5 (60° off-axis — at/beyond the edge), the manager's
//   seenAt refreshed at dot > 0.3 (72° — off-screen), and the close
//   ring accepted dot > 0.3. So the second mob deterministically
//   parked at the orbit's equilibrium, dot 0.49-0.53, for the whole
//   fight (default harness seed, 5 seeds, both yaws, and a forced
//   right-flank start all show it: zero manager rescues, both
//   LOOSE-front (dot > 0.3) at 15/30 s but both CENTRAL-front
//   (dot > 0.7) FALSE), and no mechanism ever moved it: the manager
//   saw dot > 0.3 and refreshed seenAt every frame; the orbit saw
//   dot >= 0.5 and stopped; the per-mob front-visibility rescue needs
//   dot < 0.2; the stall rescues need frontDot < 0.3 and blocked LOS;
//   the watchdog needs dist > 3. The flakiness across rounds (pass
//   r23, fail r24, mixed r25, pass r26, fail r27, pass r28, pass r29,
//   fail r30) is spawn geometry + yaw: a mob whose approach path
//   keeps it central passes, one that approaches from the flank
//   parks at the edge. Fix: ONE central-front definition everywhere
//   it matters — orbit stops at dot >= 0.75 (~41°, comfortably on
//   screen), manager seenAt refreshes only at dot > 0.7 (~45°), the
//   close ring only lands at dot > 0.7, everFront (watchdog) only
//   counts dot > 0.7. Post-fix the same repro shows both CENTRAL at
//   15 s AND 29-31 s on all 5 seeds, both yaws, and the forced flank
//   (m1 settles at dot 0.72-0.99, distinct from m0 at ~0.99).
//   Round 32 raised the definition to the SCREEN number (dot >= 0.9;
//   orbit 0.93 with margin) after the round-31 LIVE re-test showed
//   the second Frostling still parked at the right screen edge (dot
//   0.72-0.76) for 60 s — 0.7 is 45° off-axis and the orbit parked
//   there, so the manager kept refreshing seenAt. The round-31 repro
//   measured dot > 0.7 and passed tautologically; round 32 measures
//   screen position. See tests/round32-fixes.test.mjs.
//
// Bug 2 (minimap vs nav pill vs screen-reader FAILED — same-DOM-view
// disagreements): run 1/2 entry — minimap and nav pill 1 block Right,
// but the minimap button's accessible name said 2 blocks away, Right;
// run 2 mid-fight — nav pill Ahead 2 blocks, minimap → 2b, SR name
// Right 2 blocks; run 6 death view — the minimap button's inner label
// said Ahead while nav/minimap/SR said Left 1 block. Over 20
// single-view readings, most agreed, but not every time.
//   Root cause (reproduced in Node with the real initExplorerMap):
//   the four values DO agree at every instant in code — 120 frames
//   across Ahead/Right boundary crossings, 1<->2 block flips and
//   nearest-mob flips: 0 same-instant disagreements. They are all
//   written from ONE navDisplay object in ONE synchronous
//   updateNavigation call, and drawMini reuses the same object. A
//   STAGGERED read reproduces the exact reported patterns: pill read
//   at frame N (2 blocks Right), SR read one frame later (1 block);
//   pill Right at frame N, SR Ahead one frame later. The browser
//   tool's captures (screenshot, DOM text, accessibility tree) are
//   sequential operations taking seconds (receipts show 3-7 s per
//   screenshot capture) while the game runs at ~1.5 fps, so any two
//   sequential reads straddle a frame while the mob crosses a
//   rounding/sector boundary. The live disagreements are capture
//   artifacts, not code divergence — the re-test must read all four
//   values atomically (one JS evaluation returning all four in one
//   call). One REAL narrow gap WAS found and fixed: stopNavigation()
//   sets the minimap button's aria-label to 'Expand world map' and
//   then calls drawMini(), whose fallback still renders a guiding
//   label from liveTarget() — so for one frame (until the next
//   updateNavigation) the label guides to a mob while the accessible
//   name says 'Expand world map'. Fix: drawMini writes the
//   accessible name from the SAME navD it renders the label from,
//   only while navDisplay is null (so it can never fight
//   updateNavigation's per-frame value).
//   Secondary (no change): runs 1-3 the visible mob was on the Right
//   when the behind-you banner claimed a hit from behind — HP was
//   already 23/24, a real hit had landed. The banner fires when the
//   ATTACKER is unseen (shouldWarnUnseenAttack: dot < 0.5 or no LOS),
//   and its text says "from behind" while the condition is "unseen":
//   a mob at the screen edge (dot ~0.5) is at the warn boundary, and
//   the other mob may have been behind. With the Bug 1 fix the mobs
//   sit at dot > 0.7, well inside the ~100° field, so a visible
//   attacker no longer triggers it. The behaviour (warn on a real
//   hit from an unseen attacker) is correct; check 9 passed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {createTrialFrontManager} from '../js/trial-front-manager.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initExplorerMap} from '../js/explorer-map.js';

const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const managerSrc = readFileSync('js/trial-front-manager.js', 'utf8');
const explorerMapSrc = readFileSync('js/explorer-map.js', 'utf8');

// --- Fake DOM (round-23 pattern) --------------------------------------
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
      _cls: new Set(),
      add(...c) { for (const x of c) el._cls.add(x); },
      remove(...c) { for (const x of c) el._cls.delete(x); },
      toggle(c, f) { if (f === undefined) f = !el._cls.has(c); if (f) el._cls.add(c); else el._cls.delete(c); return f; },
      contains(c) { return el._cls.has(c); },
    },
    appendChild(child) { el.children.push(child); child.parentNode = el; return child; },
    addEventListener(type, fn) { if (!el._listeners.has(type)) el._listeners.set(type, []); el._listeners.get(type).push(fn); },
    setAttribute(k, v) { el._attrs.set(k, String(v)); },
    getAttribute(k) { return el._attrs.has(k) ? el._attrs.get(k) : null; },
    remove() {},
  };
  return el;
}
globalThis.document = {
  createElement: (tag) => tag === 'canvas'
    ? {width: 0, height: 0, getContext: () => ctxStub()}
    : fakeElement(tag),
  head: fakeElement('head'),
  body: fakeElement('body'),
  getElementById: () => null,
  querySelector: () => null,
  hidden: false,
};
globalThis.requestAnimationFrame = () => 0;

// --- Bug 1: door fight with the REAL trial front manager ---------------
// One frame per 1/fps real seconds; game.time advances by simElapsed,
// game.realTime by the frame's real elapsed time — exactly as main.js
// frame() does. The manager runs once per frame, as adventure.update()
// calls it. Front status is sampled every real second and judged by
// the CENTRAL front (dist < 2.9, dot >= 0.9, fully visible on
// screen): the live discriminator wants the mob visibly in front,
// not at the screen edge (dot 0.5 is 60° off-axis, outside the ~56°
// horizontal half-FOV). Round 32 raised the line from dot > 0.7
// (45° — the orbit parked there live) to the screen number 0.9,
// and the window rule from every-sample to at-least-one-plus-no-edge
// (see the return below). The LOOSE front (dot > 0.3) is measured
// too: the pre-fix code passed the loose test on every seed while
// failing the central one — that gap IS the bug.
function doorFight({seedStr = 'CLAY-LOFI-ADVENTURE', yaw = -1.429, seconds = 60, fps = 1.5, flank = false, hp = 24} = {}) {
  const seed = [...seedStr].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);
  const scene = new THREE.Scene();
  const world = new World(seed, scene, {shared: {}});
  world.onChunkNew = null;
  world.setRadius(6);
  const sp0 = world.gen.findSpawn();
  const ensureChunks = (cx, cz, r) => {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++)
      if (!world.getChunk(cx + dx, cz + dz)) world.generate(cx + dx, cz + dz);
  };
  ensureChunks(Math.floor(sp0.x / 16), Math.floor(sp0.z / 16), 3);
  const spawn = {x: sp0.x, y: sp0.y + 1, z: sp0.z};
  const den = trialLocation(spawn, world.gen);
  ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, world.gen);
  for (const [x, y, z, id] of plan) if (world.getBlock(x, y, z) !== id) world.setBlock(x, y, z, id);
  const room = chamberPosition(den, 0);
  const door = dungeonEntrance(den);
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}, isDungeonActive: () => true},
    lightAt(x, y, z) {
      const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
    },
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: () => {}}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 0, realTime: 0, combatActive: true,
  };
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = yaw; p.pitch = 0; p.health = hp; p.healthCap = hp; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  const taken = [];
  const mobs = [0, 1].map((index) => {
    const spot = chooseTrialSpawn(room, B, world, p, index, taken);
    taken.push(spot);
    return new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: 2, trialId: 4242});
  });
  if (flank) {
    // The run-7 shape at t=0: mob 0 dead ahead at 2 blocks, mob 1 at
    // the player's right flank at 2 blocks (dot ~0), both in reach.
    const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
    const rightX = -fwdZ, rightZ = fwdX;
    mobs[0].x = p.x + fwdX * 2; mobs[0].z = p.z + fwdZ * 2;
    mobs[1].x = p.x + rightX * 2; mobs[1].z = p.z + rightZ * 2;
  }
  game.mobs = mobs;
  const mgr = createTrialFrontManager();
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  // SCREEN projection (round 32, ported here — the round-31 repro
  // measured dot > 0.7 and passed tautologically while the mob sat
  // at the screen edge live; this one measures the screen). 75°
  // vertical FOV, 1919x998 viewport (aspect 1.923) -> horizontal
  // half-angle atan(tan(37.5°) * 1.923) ≈ 55.9°, dot ~0.56 at the
  // screen edge. fullyVisible is a pure screen measurement (the
  // mob's 0.6-wide body fits inside the horizontal FOV), NOT melee
  // LOS — the swing line flickers on floor steps while the mob is
  // visibly in front. The CENTRAL front is dot >= 0.9 (25.8°
  // off-axis, 33% across the half-width).
  const HALF_H = Math.atan(Math.tan(37.5 * Math.PI / 180) * (1919 / 998));
  const frontAt = (m) => {
    const d = Math.hypot(m.x - p.x, m.z - p.z);
    const dot = d > 1e-6 ? ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / d : 0;
    const los = m.hasMeleeLOS(p);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    const screenFrac = +(Math.tan(ang) / Math.tan(HALF_H)).toFixed(2);
    const fullyVisible = (ang + Math.atan(0.3 / Math.max(d, 0.5))) < HALF_H;
    return {d: +d.toFixed(2), dot: +dot.toFixed(2), los, screenFrac, fullyVisible,
      loose: d < 2.9 && dot > 0.3 && los,
      central: d < 2.9 && dot >= 0.9 && fullyVisible};
  };
  const hitTimes = [];
  const samples = [];
  const rescues = [];
  let deathAt = null, hpAt70 = null;
  let realT = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) hitTimes.push(+realT.toFixed(1));
    if (p.health <= 0 && deathAt === null) deathAt = +realT.toFixed(1);
  };
  const frameDt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let f = 0; f < frames; f++) {
    realT = f * frameDt;
    const {steps, sdt, simElapsed} = simStepsFor(frameDt);
    game.time += simElapsed;
    game.realTime = (game.realTime || 0) + frameDt;
    if (hpAt70 === null && game.realTime >= 70) hpAt70 = p.health;
    if (p.dead) break;
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      for (const m of mobs) {
        if (m.dead) continue;
        ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
      }
    }
    const rescued = mgr.check(mobs, p, game.realTime, true);
    for (const m of rescued) rescues.push({t: +realT.toFixed(1), mob: mobs.indexOf(m)});
    if (f % Math.round(fps) === 0) {
      samples.push({t: Math.round(realT), m0: frontAt(mobs[0]), m1: frontAt(mobs[1])});
    }
  }
  const inWindow = (lo, hi) => samples.filter((s) => s.t >= lo && s.t <= hi);
  // Window rule (round 32, ported here): the live tester judges by
  // a screenshot at ~15 s and ~30 s, not by every instant — the
  // orbit oscillates ±0.01 around the 0.9 boundary and a rescue
  // landing needs 2-4 s to walk in, so a window passes when BOTH
  // mobs are central in at least one of its samples AND neither mob
  // is parked at the screen edge (dot < 0.7) in any of them. From
  // 10 s on, both mobs central in over half the samples.
  const bothOnce = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.some((s) => s.m0.central && s.m1.central);
  };
  const noEdge = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.every((s) => s.m0.dot >= 0.7 && s.m1.dot >= 0.7);
  };
  const later = samples.filter((s) => s.t >= 10);
  const bothCentralMostly = later.length > 0
    && later.filter((s) => s.m0.central && s.m1.central).length / later.length > 0.5;
  return {hitTimes, deathAt, hp: p.health, hpAt70, samples, rescues,
    bothCentralAt15: bothOnce(14, 16) && noEdge(14, 16),
    bothCentralAt30: bothOnce(29, 31) && noEdge(29, 31),
    bothCentralMostly};
}

test('round-31 bug 1 — door fight at 1.5 fps, yaw -1.429: BOTH trial mobs in the CENTRAL front (dot >= 0.9) at 15 s and 30 s, hits ~4.5 s combined, survive >=30 s, death follows', () => {
  const r = doorFight({seconds: 130});
  assert.ok(r.bothCentralAt15, 'both Frostlings in the central front at 15 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 14 && s.t <= 16)) + ')');
  assert.ok(r.bothCentralAt30, 'both Frostlings in the central front at 30 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 29 && s.t <= 31)) + ')');
  assert.ok(r.bothCentralMostly, 'both Frostlings central in over half the samples from 10 s on (the fight is mostly in front)');
  assert.ok(r.deathAt === null || r.deathAt >= 30, 'the player survives >=30 s standing still (died at ' + r.deathAt + ')');
  assert.ok(r.hpAt70 !== null && r.hpAt70 <= 16, 'HP falls steadily (HP ' + r.hpAt70 + ' at 70 s, from 24) — the fight is lethal, not a regen stalemate');
  assert.ok(r.deathAt !== null && r.deathAt <= 130, 'the player dies by ~130 s (died at ' + r.deathAt + '; a sim hit deals 1 HP at the ~4.5 s shared cadence, so 24 HP takes ~110-120 s — the live ~55-65 s death reads coarser HP drops)');
  assert.ok(r.hitTimes.length >= 8, 'hits land through the fight (got ' + r.hitTimes.length + ')');
  if (r.hitTimes.length >= 2) {
    const gaps = r.hitTimes.slice(1).map((t, i) => t - r.hitTimes[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    assert.ok(avg >= 3 && avg <= 7, 'hits come ~4.5 s apart combined (avg gap ' + avg.toFixed(1) + ' s)');
  }
});

test('round-31 bug 1 — forced flank (the run-7 shape at t=0): a mob starting at the right flank orbits into the CENTRAL front by 15 s and stays there at 30 s', () => {
  const r = doorFight({seconds: 60, flank: true});
  const s0 = r.samples[0];
  assert.ok(!s0.m1.central && s0.m1.dot < 0.3, 'mob 1 starts at the right flank, not in front (dot ' + s0.m1.dot + ')');
  assert.ok(r.bothCentralAt15, 'both Frostlings in the central front at 15 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 14 && s.t <= 16)) + ')');
  assert.ok(r.bothCentralAt30, 'both Frostlings in the central front at 30 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 29 && s.t <= 31)) + ')');
  assert.ok(r.bothCentralMostly, 'both Frostlings central in over half the samples from 10 s on (forced flank)');
});

test('round-31 bug 1 — the central front holds across dungeon layouts: door fight at yaw -1.429 on two other world seeds', () => {
  for (const seedStr of ['SEED-ALPHA', 'SEED-GAMMA']) {
    const r = doorFight({seedStr, seconds: 60});
    assert.ok(r.bothCentralAt15, seedStr + ': both Frostlings in the central front at 15 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 14 && s.t <= 16)) + ')');
    assert.ok(r.bothCentralAt30, seedStr + ': both Frostlings in the central front at 30 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 29 && s.t <= 31)) + ')');
    assert.ok(r.bothCentralMostly, seedStr + ': both Frostlings central in over half the samples from 10 s on');
  }
});

test('round-31 bug 1 — yaw 0: both trial mobs in the CENTRAL front at 15 s and 30 s', () => {
  const r = doorFight({yaw: 0, seconds: 60});
  assert.ok(r.bothCentralAt15, 'both Frostlings in the central front at 15 s (yaw 0)');
  assert.ok(r.bothCentralAt30, 'both Frostlings in the central front at 30 s (yaw 0)');
  assert.ok(r.bothCentralMostly, 'both Frostlings central in over half the samples from 10 s on (yaw 0)');
});

test('round-31 bug 1 — a close-ring mist-step lands in the CENTRAL front, not at the screen edge', () => {
  // Build a door scene directly (same helpers the round-28
  // close-ring test uses).
  const seed = [...'CLAY-LOFI-ADVENTURE'].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);
  const scene = new THREE.Scene();
  const world = new World(seed, scene, {shared: {}});
  world.onChunkNew = null;
  world.setRadius(6);
  const sp0 = world.gen.findSpawn();
  const ensureChunks = (cx, cz, r) => {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++)
      if (!world.getChunk(cx + dx, cz + dz)) world.generate(cx + dx, cz + dz);
  };
  ensureChunks(Math.floor(sp0.x / 16), Math.floor(sp0.z / 16), 3);
  const spawn = {x: sp0.x, y: sp0.y + 1, z: sp0.z};
  const den = trialLocation(spawn, world.gen);
  ensureChunks(Math.floor(den.x / 16), Math.floor(den.z / 16), 3);
  const plan = generateFrostDungeon(den, B, world.gen);
  for (const [x, y, z, id] of plan) if (world.getBlock(x, y, z) !== id) world.setBlock(x, y, z, id);
  const door = dungeonEntrance(den);
  const g = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}},
    lightAt(x, y, z) {
      const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
      return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
    },
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: () => {}}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 0, realTime: 0, combatActive: true,
  };
  const p = new Player(g);
  g.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = -1.429; p.pitch = 0; p.health = 24; p.hunger = 17;
  const groundAt = (w, x, z, fromY) => {
    for (let y = Math.floor(fromY) + 2; y > fromY - 8; y--) {
      if (B.SOLID[w.getBlock(Math.floor(x), y, Math.floor(z))]) return y + 1;
    }
    return Math.floor(fromY);
  };
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const mob = new Mob(g, 'frostling', p.x + fwdX * 8, groundAt(world, p.x + fwdX * 8, p.z + fwdZ * 8, p.y), p.z + fwdZ * 8,
    {level: 2, trialId: 4242});
  g.mobs = [mob];
  const ok = mob.mistStepToPlayer({close: true});
  assert.equal(ok, true, 'the close-ring mist-step lands');
  const d = Math.hypot(mob.x - p.x, mob.z - p.z);
  const dot = d > 1e-6 ? ((mob.x - p.x) * fwdX + (mob.z - p.z) * fwdZ) / d : 0;
  assert.ok(d < 2.9, 'the close landing is inside 2.9 blocks (got ' + d.toFixed(2) + ')');
  assert.ok(dot >= 0.9, 'the close landing is in the CENTRAL front (dot ' + dot.toFixed(2) + '), not at the screen edge');
  assert.ok(mob.hasMeleeLOS(p), 'the close landing has a clear swing line');
});

test('round-31 bug 1 — source: one central-front definition (dot >= 0.9 / orbit 0.93) in the manager, the orbit, the close ring and everFront', () => {
  assert.match(managerSrc, /dist < 2\.9 && dot >= 0\.9 && mob\.hasMeleeLOS/,
    'the trial front manager only counts a mob as seen-in-front in the central front (dot >= 0.9)');
  assert.match(mobsSrc, /if \(dot < 0\.93\) \{/,
    'the orbit walks a flank mob in until dot >= 0.93 (~21°, with 0.03 margin above the 0.9 definition so its oscillation settles above the line)');
  assert.match(mobsSrc, /if \(close && radius === 2\.6 && \(fwdX \* Math\.cos\(a\) \+ fwdZ \* Math\.sin\(a\)\) < 0\.9\) continue;/,
    'the close ring only lands in the central front (dot >= 0.9)');
  assert.match(mobsSrc, /if \(dot >= 0\.9 && losClose\) this\.everFront = true;/,
    'everFront (chase branch) only counts the central front');
  assert.match(mobsSrc, /if \(wdot >= 0\.9 && this\.hasMeleeLOS\(p\)\) this\.everFront = true;/,
    'everFront (wander branch) only counts the central front');
});

// --- Bug 2: pill / minimap / screen-reader agreement ------------------
// Fake DOM for initExplorerMap (round-29 El pattern). A FRESH document
// per harness: initExplorerMap appends the nav beacon and minimap
// button to document.body, so sharing one body across harnesses makes
// findById return the FIRST harness's (stale) elements.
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
    state: 'play', paused: false, worldId: 'r31-nav',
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
  const miniLabel = mini.children.find((c) => c.className === 'fc-mini-label');
  return {game, explorer, nav, mini, miniLabel,
    restore: () => { globalThis.document = priorDoc; }};
}
const parsePill = (t) => { const m = String(t).match(/(\d+) blocks · (\w+)/); return m ? {d: +m[1], turn: m[2]} : null; };
const parseAria = (a) => { const m = String(a || '').match(/(\d+) blocks?(?: away)?, (\w+)/); return m ? {d: +m[1], turn: m[2]} : null; };
const parseMini = (t) => { const m = String(t).match(/· ([←→↑↓]) (\d+)b/); return m ? {d: +m[2], arrow: m[1]} : null; };
const read4 = (h) => ({
  pill: parsePill(h.nav.renderedText),
  pillAria: parseAria(h.nav.getAttribute('aria-label')),
  miniAria: parseAria(h.mini.getAttribute('aria-label')),
  mini: parseMini(h.miniLabel.textContent),
});
const turnOf = (arrow) => arrow === '→' ? 'Right' : arrow === '←' ? 'Left' : arrow === '↓' ? 'Behind' : 'Ahead';
const agree4 = (r) => r.pill && r.pillAria && r.miniAria && r.mini
  && r.pill.d === r.pillAria.d && r.pill.turn === r.pillAria.turn
  && r.pill.d === r.miniAria.d && r.pill.turn === r.miniAria.turn
  && r.pill.d === r.mini.d && r.pill.turn === turnOf(r.mini.arrow);

test('round-31 bug 2 — pill visible text, pill aria-label, minimap label and minimap aria-label agree at EVERY instant across a trial sequence (boundary crossings, 1<->2 block flips, nearest-mob flips)', () => {
  const h = createMapHarness();
  try {
    assert.ok(h.nav, 'the nav beacon exists');
    assert.ok(h.mini, 'the minimap exists');
    assert.ok(h.miniLabel, 'the minimap label exists');
    const mobA = h.game.mobs[0], mobB = h.game.mobs[1];
    let checked = 0;
    for (let f = 0; f < 120; f++) {
      // mobA sweeps across the Ahead/Right boundary at 1-2 blocks
      // (angle -0.5..+0.5 rad, distance oscillating 1.2..2.4);
      // mobB closes in halfway and takes over as nearest, then backs
      // off — the nearest flips mid-sequence.
      const t = f * 0.05;
      const ang = -0.5 + (f % 40) * 0.025;
      const distA = 1.2 + 1.2 * Math.abs(Math.sin(t * 1.3));
      mobA.x = Math.sin(ang) * distA; mobA.z = -Math.cos(ang) * distA;
      if (f < 60) { mobB.x = 20 * Math.sin(0.3); mobB.z = -20 * Math.cos(0.3); }
      else if (f < 90) { mobB.x = 1.1 * Math.sin(-0.4); mobB.z = -1.1 * Math.cos(-0.4); }
      else { mobB.x = 1.6 * Math.sin(0.3); mobB.z = -1.6 * Math.cos(0.3); }
      h.explorer.update(0.05);
      const r = read4(h);
      assert.ok(agree4(r), 'frame ' + f + ': all four agree — got ' + JSON.stringify(r) + ' (label ' + JSON.stringify(h.miniLabel.textContent) + ')');
      checked++;
    }
    assert.equal(checked, 120, '120 frames checked');
  } finally { h.restore(); }
});

test('round-31 bug 2 — a STAGGERED read reproduces the live reports exactly: the values agree in one frame and disagree one frame apart, so the tool\'s sequential captures straddle frames', () => {
  const h = createMapHarness();
  try {
    const m = h.game.mobs[0];
    // 1-vs-2: the mob closes 2.4 -> 1.4 blocks on the Right.
    m.x = 2.4; m.z = 0; h.explorer.update(0.05);
    const pillAtN = read4(h).pill;
    assert.deepEqual(pillAtN, {d: 2, turn: 'Right'}, 'pill at frame N reads 2 blocks');
    m.x = 1.4; h.explorer.update(0.05);
    const srAtN1 = read4(h).miniAria;
    assert.deepEqual(srAtN1, {d: 1, turn: 'Right'}, 'minimap SR one frame later reads 1 block');
    assert.notEqual(pillAtN.d, srAtN1.d, 'one frame apart, the two reads disagree on distance — the round-30 1-vs-2 report, reproduced');
    // Ahead-vs-Right: the mob crosses the +0.22 rad sector boundary.
    m.x = Math.sin(0.30) * 2; m.z = -Math.cos(0.30) * 2; h.explorer.update(0.05);
    const pillRight = read4(h).pill;
    assert.deepEqual(pillRight, {d: 2, turn: 'Right'}, 'pill at frame N reads Right');
    m.x = Math.sin(0.10) * 2; m.z = -Math.cos(0.10) * 2; h.explorer.update(0.05);
    const srAhead = read4(h).miniAria;
    assert.deepEqual(srAhead, {d: 2, turn: 'Ahead'}, 'minimap SR one frame later reads Ahead');
    assert.notEqual(pillRight.turn, srAhead.turn, 'one frame apart, the two reads disagree on direction — the round-30 Ahead-vs-Right report, reproduced');
  } finally { h.restore(); }
});

test('round-31 bug 2 — stopNavigation during a trial no longer leaves the minimap label guiding while the accessible name says Expand world map', () => {
  const h = createMapHarness();
  try {
    const mob = h.game.mobs[0];
    mob.x = 1.5; mob.z = -0.5;
    // Guide to the mob with a pin 1 block from the player: the next
    // update() hits "Reached" (guided distance < 3) and calls
    // stopNavigation(), which nulls navDisplay and calls drawMini()
    // — whose fallback still renders a guiding label.
    h.explorer.guideTo({id: 'g1', name: 'Frostling', x: 1, z: 0, mobKind: 'frostling'});
    h.explorer.update(0.05);
    let r = read4(h);
    assert.ok(r.mini && r.miniAria, 'after stopNavigation the minimap still guides to the trial mob (label ' + JSON.stringify(h.miniLabel.textContent) + ', aria ' + JSON.stringify(h.mini.getAttribute('aria-label')) + ')');
    assert.deepEqual(r.miniAria, {d: r.mini.d, turn: turnOf(r.mini.arrow)},
      'the accessible name agrees with the visible label in the same instant (was Expand world map pre-fix)');
    // The guided mob dies mid-trial: update() calls stopNavigation()
    // again, and the fallback now guides to the other mob at 20 blocks.
    mob.dead = true; mob.deadT = 1;
    h.explorer.update(0.05);
    r = read4(h);
    assert.deepEqual(r.mini, {d: 20, arrow: '→'}, 'after the guided mob dies the label guides to the other trial mob at 20 blocks');
    assert.deepEqual(r.miniAria, {d: 20, turn: 'Right'}, 'the accessible name agrees with the label after the kill too');
  } finally { h.restore(); }
});

test('round-31 bug 2 — source: drawMini never writes the minimap button\'s accessible name (round 32: updateNavigation is the sole writer)', () => {
  // Round 32 removed drawMini's aria-label write entirely: it was
  // a second writer on a 0.22 s tick that could leave the two
  // visible labels one tick apart on a nearest-mob side flip
  // (round-31 re-test run B). updateNavigation now writes all four
  // nav values (pill text, pill aria, minimap label, minimap aria)
  // in the same synchronous call from the same navDisplay, including
  // the no-target branch (which resets the label to 'Map' and the
  // name to 'Expand world map').
  assert.doesNotMatch(explorerMapSrc, /if\(!navDisplay&&mini\)mini\.setAttribute\('aria-label','Open map\. Guiding to '\+labelName\+', '\+b\.distance\+' blocks away, '\+dir\.turn\);/,
    'drawMini no longer writes the accessible name from its fallback snapshot');
  assert.match(explorerMapSrc, /mini\.setAttribute\('aria-label','Open map\. Guiding to '\+\(target\.name\|\|active\?\.name\|\|''\)\+', '\+navDisplay\.distance\+' blocks away, '\+dir\.turn\)/,
    'updateNavigation writes the minimap aria-label from the shared navDisplay');
});
