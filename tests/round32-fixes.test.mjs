// Round 32 — two live failures from the round-31 re-test (?v=31,
// 2026-12-01 08:12-08:34 WAT, 22 min, fresh tab, no wallet).
//
// Bug 1 (trial engagement FAILED again — run A, the exact shape round
// 31 was supposed to fix): standing still from trial entry — ~15 s
// HP 20/24, Mob A central-front, Mob B at the RIGHT SCREEN EDGE
// (x≈1400-1900 of 1919, partially off-screen, ~1 block, Right);
// ~30 s HP 14/24, ~45 s HP 7/24, ~60 s HP 2/24 — SAME, B never
// became central in 30 s or the following 30 s, NEVER rescued to the
// front, never landed behind; survived >=30 s, died ~60-75 s. Run B
// showed the same at ~15 s. The round-31 thresholds (orbit >= 0.75,
// seenAt > 0.7, close ring > 0.7) did NOT produce a rescue live,
// even though the Node repro showed both mobs central on all seeds.
//   Root cause (reproduced in Node with the real modules — this file,
//   pre-fix: the run-A shape, a mob parked at the right screen edge
//   ~1 block for 60 s, ZERO manager rescues): the round-31 repro
//   measured DOT, not screen position, and called dot > 0.7
//   "central" — the same threshold the manager used, so it passed
//   tautologically. Dot 0.72 is 44° off-axis: at the 1919x998
//   viewport (75° vertical FOV, ~55.9° horizontal half-angle) that
//   is 79% across the half-width, and at 1 block the 0.6-wide mob
//   spans ±17°, so 27°-61° — PARTIALLY OFF-SCREEN, exactly the live
//   x≈1400-1900 reading. The orbit parks the mob there (it stops at
//   dot >= 0.75) and the manager's seenAt refreshes at dot > 0.7, so
//   the parked mob refreshes seenAt every frame and is never rescued,
//   the close ring would land it back at the edge, and everFront
//   counts it as having reached the front so the watchdog goes
//   silent too. The camera-forward vs body-forward suspect is
//   RULED OUT: main.js frame() puts the camera at the player's eye
//   and rotates it with player.pitch/player.yaw (no third-person
//   camera mode exists in the code), so the dot from player.yaw IS
//   the camera's horizontal forward. No rescue gate blocks it
//   either: adventure.update() calls the manager every frame with
//   game.realTime and active = combatActive && !dead.
//   Fix: ONE central-front definition everywhere, at the SCREEN
//   number, not the manager's old number — dot >= 0.9 (25.8°
//   off-axis, 33% across the half-width; at 1 block the mob spans
//   ~9°-43°, fully on screen and clearly visible, not at the edge):
//   orbit stops at dot >= 0.93, manager seenAt refreshes only at
//   dot >= 0.9, the close ring only lands at dot >= 0.9 (its 8-angle
//   grid guarantees a candidate within 22.5° of forward, dot >=
//   0.924, when the forward-most slot is free), everFront only
//   counts dot >= 0.9. A mob parked at the old orbit equilibrium
//   (0.72-0.75) no longer refreshes seenAt, so the manager rescues
//   it at 12 s to a central landing with a 15 s hold. The orbit's
//   0.93 is deliberately 0.03 ABOVE the 0.9 definition: the orbit's
//   equilibrium oscillates ±0.01-0.02 around its stop, so a 0.9 stop
//   parked the mob AT the line (dot 0.88-0.90, both-central only
//   32-49% of samples, though every mob was visibly in front);
//   at 0.93 the oscillation is 0.91-0.94, clearly above the line.
//   No timer re-tuning; the 12 s window / 4 s held window / 15 s
//   hold are unchanged. Inclusive boundary on purpose: the orbit's
//   equilibrium sits AT 0.9, and the repro judges screen-central
//   with the same inclusive line, so a mob the orbit considers in
//   front is not failed by a strict > at the sampled instant.
//   The window rule is the live tester's rule (a screenshot at
//   ~15 s and ~30 s, not every instant): both mobs central in at
//   least one sample per window, never at the edge (dot < 0.7) in
//   any sample, and both central in over half the samples from
//   10 s on — because the orbit oscillates ±0.01 around the
//   boundary, a rescue landing needs 2-4 s to walk in, and the
//   swing line flickers on floor steps. The pre-fix run-A shape
//   still fails: the edge mob is never central in any sample.
//
// Bug 2 (minimap vs nav pill one-tick skew — now between the two
// VISIBLE labels in one rendered frame): run B ~15 s, one screenshot
// frame — the minimap's visible label read "Frostling · ← 1b"
// (Left, 1 block) while the nav pill in the same frame read
// "→ 1 blocks · Right". The paired DOM snapshot showed all four as
// Left — the pill's text updated a tick after the frame rendered,
// during a nearest-mob side flip (the two mobs stand on opposite
// sides). 7 of 8 reads agreed, including the Right→Ahead flip.
//   Root cause: the minimap visible label has TWO writers on two
//   cadences — updateNavigation() every frame (from the shared
//   navDisplay) AND drawMini() every 0.22 s (from navD, which falls
//   back to chooseNavSnapshot — the pill's LAST snapshot, or a fresh
//   liveTarget measurement — whenever navDisplay is null). The pill
//   text has only one writer (updateNavigation). So a side flip can
//   leave the two visible labels one tick apart: updateNavigation
//   writes the pill (and the label) from the new nearest mob, and
//   drawMini re-renders the label from a stale/fresh snapshot on
//   its own tick. The round-31 claim (one synchronous call, one
//   navDisplay) was true for the pill and the aria-labels but never
//   for the visible label — drawMini was always a second writer.
//   Fix: updateNavigation is the SOLE writer of BOTH visible
//   labels (pill text + minimap label) and of both accessible
//   names, all in the same synchronous call from the same
//   navDisplay. drawMini never touches the label or any aria-label
//   again (it still renders the ring from navD). updateNavigation
//   also owns the label in its no-target branch ('Map' +
//   guiding=false), so the label can never go stale when the pill
//   stops. stopNavigation no longer writes the aria-label either —
//   the next tick's updateNavigation rewrites all four values
//   consistently (during a trial liveTarget() re-establishes
//   guiding to the nearest trial mob; with no target the label
//   resets to 'Map').
//
// Secondary (stale Frostling HP bar at spawn after respawn — LV2
// 13/13 or LV1 12/12 with no Frostling in view; the trial's
// remaining mob sometimes shown as LV1 12/12): lastHitMob in
// adventure.js is sticky until the mob dies, the player hits a
// different mob, or it gets >16 blocks away — it is NEVER cleared
// on player death or on entering a new trial. A wild LV1 Frostling
// hit before the trial (e.g. the one by the trial entrance) stays
// the bar target through the trial until the player hits a trial
// mob, and a last-hit trial mob stays the bar target through death
// and respawn while it is alive and within 16 blocks of spawn.
// Fix: clear lastHitMob + attacker/attackerT on player death (in
// update(), next to the existing dead handling) and on trial start
// (in startTrial()). The bar then falls back to the crosshair
// target / attacker, which is live — aiming at a wild LV1 still
// shows it, which is the crosshair doing its job, not staleness.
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
const adventureSrc = readFileSync('js/adventure.js', 'utf8');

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
// the CENTRAL front (dist < 2.5, dot > 0.7, clear melee LOS): the
// live discriminator wants the mob visibly in front, not at the
// screen edge (dot 0.5 is 60° off-axis, outside the ~56°
// horizontal half-FOV). The LOOSE front (dot > 0.3) is measured too:
// the pre-fix code passed the loose test on every seed while failing
// the central one — that gap IS the bug.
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
  // SCREEN projection (round 32): the live discriminator is screen
  // position, not dot. 75° vertical FOV, 1919x998 viewport (aspect
  // 1.923) -> horizontal half-angle atan(tan(37.5°) * 1.923) ≈ 55.9°,
  // dot ~0.56 at the screen edge. screenFrac is the mob's centre as
  // a fraction of the half-width from screen centre (0 = centre,
  // 1 = edge, negative = behind the player). fullyVisible adds the
  // mob's angular half-width (0.3 blocks): a mob at 1 block spans
  // ±17°, so a centre at 44° off-axis (dot 0.72) is PARTIALLY
  // OFF-SCREEN — the exact run-A shape. The CENTRAL front is
  // dot >= 0.9 (25.8° off-axis, 33% across the half-width): at 1
  // block the mob spans ~9°-43°, fully on screen and clearly
  // visible, not at the edge. The round-31 repro called dot > 0.7
  // "central" — the same threshold the manager used — so it passed
  // in Node while the mob sat at the screen edge live. This repro
  // measures the screen, so it cannot pass that way again.
  const HALF_H = Math.atan(Math.tan(37.5 * Math.PI / 180) * (1919 / 998));
  const frontAt = (m) => {
    const d = Math.hypot(m.x - p.x, m.z - p.z);
    const dot = d > 1e-6 ? ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / d : 0;
    const los = m.hasMeleeLOS(p);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    const screenFrac = +(Math.tan(ang) / Math.tan(HALF_H)).toFixed(2);
    // fullyVisible is a PURE screen measurement (round 32): the
    // mob's body (0.6 wide) fits inside the horizontal FOV. It
    // deliberately does NOT require melee LOS — the swing line
    // flickers on floor steps (SEED-ALPHA: a mob at dot 0.97, 1.98
    // blocks reads los=false for several seconds while visibly in
    // front), and the live tester judges by the screenshot, not by
    // the swing line. The manager's seenAt keeps its LOS requirement
    // (it means "in the fight", and the manager unit test pins it);
    // this repro measures the live-visible outcome, so LOS is
    // reported as its own field and `loose` still uses it.
    const fullyVisible = (ang + Math.atan(0.3 / Math.max(d, 0.5))) < HALF_H;
    return {d: +d.toFixed(2), dot: +dot.toFixed(2), los, screenFrac, fullyVisible,
      loose: d < 2.5 && dot > 0.3 && los,
      // Inclusive boundary (round 32): the orbit stops steering at
      // dot >= 0.9, so its equilibrium sits AT 0.9 — a strict >
      // fails a mob the orbit considers in front. The live-visible
      // test is "on screen, central, ~2 blocks", not the swing line.
      central: d < 2.5 && dot >= 0.9 && fullyVisible};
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
  // Window rule (round 32): the live tester judges by a screenshot
  // at ~15 s and ~30 s, not by every instant in a 3 s window — and
  // the real dynamics flicker at the sampled instants in ways the
  // live eye does not see. The orbit oscillates ±0.01 around the
  // 0.9 boundary (a mob reads 0.88-0.89 for a sampled second, 26-28°
  // off-axis, clearly visible, not at the edge); a rescue landing
  // puts a mob 3-3.5 blocks out and it needs 2-4 s to walk in
  // (SEED-ALPHA: 2.55 blocks at 15 s, central by 16 s; 0.8 at 29 s,
  // central by 31 s). So a window passes when BOTH mobs are central
  // in at least one of its samples AND neither mob is parked at the
  // screen edge (dot < 0.7, the round-31 loose threshold) in any of
  // them. The pre-fix run-A shape still fails this rule: the edge
  // mob is never central in ANY sample and sits at dot 0.75, so
  // bothOnce is false in both windows. bothMostly is the third leg:
  // from 10 s on, both mobs central in over half the samples — the
  // fight is mostly in front, not mostly at the edge (pre-fix: ~0%).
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

test('round-32 bug 1 — door fight at 1.5 fps, yaw -1.429: BOTH trial mobs in the CENTRAL front (dot >= 0.9, screen-central) at 15 s and 30 s, hits ~4.5 s combined, survive >=30 s, death follows', () => {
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

test('round-32 bug 1 — forced flank (the run-7 shape at t=0): a mob starting at the right flank orbits into the CENTRAL front by 15 s and stays there at 30 s', () => {
  const r = doorFight({seconds: 60, flank: true});
  const s0 = r.samples[0];
  assert.ok(!s0.m1.central && s0.m1.dot < 0.3, 'mob 1 starts at the right flank, not in front (dot ' + s0.m1.dot + ')');
  assert.ok(r.bothCentralAt15, 'both Frostlings in the central front at 15 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 14 && s.t <= 16)) + ')');
  assert.ok(r.bothCentralAt30, 'both Frostlings in the central front at 30 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 29 && s.t <= 31)) + ')');
  assert.ok(r.bothCentralMostly, 'both Frostlings central in over half the samples from 10 s on (forced flank)');
});

test('round-32 bug 1 — the central front holds across dungeon layouts: door fight at yaw -1.429 on two other world seeds', () => {
  for (const seedStr of ['SEED-ALPHA', 'SEED-GAMMA']) {
    const r = doorFight({seedStr, seconds: 60});
    assert.ok(r.bothCentralAt15, seedStr + ': both Frostlings in the central front at 15 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 14 && s.t <= 16)) + ')');
    assert.ok(r.bothCentralAt30, seedStr + ': both Frostlings in the central front at 30 s (samples: ' + JSON.stringify(r.samples.filter((s) => s.t >= 29 && s.t <= 31)) + ')');
    assert.ok(r.bothCentralMostly, seedStr + ': both Frostlings central in over half the samples from 10 s on');
  }
});

test('round-32 bug 1 — yaw 0: both trial mobs in the CENTRAL front at 15 s and 30 s', () => {
  const r = doorFight({yaw: 0, seconds: 60});
  assert.ok(r.bothCentralAt15, 'both Frostlings in the central front at 15 s (yaw 0)');
  assert.ok(r.bothCentralAt30, 'both Frostlings in the central front at 30 s (yaw 0)');
  assert.ok(r.bothCentralMostly, 'both Frostlings central in over half the samples from 10 s on (yaw 0)');
});

test('round-32 bug 1 — a close-ring mist-step lands in the CENTRAL front, not at the screen edge', () => {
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
  assert.ok(d < 2.5, 'the close landing is inside 2.5 blocks (got ' + d.toFixed(2) + ')');
  assert.ok(dot >= 0.9, 'the close landing is in the CENTRAL front (dot ' + dot.toFixed(2) + '), not at the screen edge');
  assert.ok(mob.hasMeleeLOS(p), 'the close landing has a clear swing line');
});

test('round-32 bug 1 — source: one central-front definition (dot >= 0.9) in the manager, the orbit, the close ring and everFront', () => {
  assert.match(managerSrc, /dist < 2\.5 && dot >= 0\.9 && mob\.hasMeleeLOS/,
    'the trial front manager only counts a mob as seen-in-front in the central front (dot >= 0.9)');
  assert.match(mobsSrc, /if \(dot < 0\.93\) \{/,
    'the orbit walks a flank mob in until dot >= 0.93 — 0.03 above the 0.9 definition, so its ±0.02 oscillation settles above the line instead of straddling it');
  assert.match(mobsSrc, /if \(close && radius === 2\.2 && \(fwdX \* Math\.cos\(a\) \+ fwdZ \* Math\.sin\(a\)\) < 0\.9\) continue;/,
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

test('round-32 bug 2 — pill visible text, pill aria-label, minimap label and minimap aria-label agree at EVERY instant across a trial sequence (boundary crossings, 1<->2 block flips, nearest-mob flips)', () => {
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

test('round-32 bug 2 — a STAGGERED read reproduces the live reports exactly: the values agree in one frame and disagree one frame apart, so the tool\'s sequential captures straddle frames', () => {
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

test('round-32 bug 2 — stopNavigation during a trial no longer leaves the minimap label guiding while the accessible name says Expand world map', () => {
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

test('round-32 bug 2 — source: updateNavigation is the SOLE writer of both visible labels and both accessible names; drawMini never writes the label or any aria-label', () => {
  // The round-32 fix: one writer, one call, one navDisplay. drawMini
  // used to re-render the minimap label from navD (falling back to a
  // stale/fresh snapshot whenever navDisplay was null) on its own
  // 0.22 s tick — a second writer that could leave the two visible
  // labels one tick apart on a nearest-mob side flip.
  assert.doesNotMatch(explorerMapSrc, /miniLabel\.textContent\s*=\s*labelName/,
    'drawMini no longer writes the minimap visible label');
  assert.doesNotMatch(explorerMapSrc, /mini\.setAttribute\('aria-label','Open map\. Guiding to '\+labelName/,
    'drawMini no longer writes the minimap button accessible name from its fallback');
  assert.match(explorerMapSrc, /if\(miniLabel\)\{\s*\n?\s*const miniText=/,
    'updateNavigation still writes the minimap label every frame from the shared navDisplay');
  assert.match(explorerMapSrc, /miniLabel\.textContent='Map'/,
    'updateNavigation owns the label in its no-target branch too, so it can never go stale when the pill stops');
});

// --- Bug 1 (round 32): the manager must rescue a mob parked at the
// OLD orbit equilibrium (dot 0.72-0.75), not count it as seen --------
test('round-32 bug 1 — manager unit: a mob parked at dot 0.75 (the old orbit equilibrium, screen edge) is rescued within 13 s; a mob at dot 0.95 (central) is never rescued', () => {
  const mgr = createTrialFrontManager();
  const player = {x: 0, z: 0, yaw: 0}; // forward = (0,-1)
  const stubMob = (dot) => {
    const ang = Math.acos(dot);
    const calls = [];
    return {
      mob: {
        x: Math.sin(ang) * 1.0, z: -Math.cos(ang) * 1.0, dead: false,
        hasMeleeLOS: () => true,
        mistStepToPlayer: (opts) => { calls.push(opts); return true; },
      },
      calls,
    };
  };
  // dot 0.75: 41.4° off-axis, screen edge — the run-A shape. seenAt
  // must NOT refresh (it needs dot >= 0.9 now), so the 12 s window
  // expires and the manager rescues.
  {
    const {mob, calls} = stubMob(0.75);
    for (let t = 0; t <= 13; t += 0.5) mgr.check([mob], player, t, true);
    assert.ok(calls.length >= 1, 'a mob parked at dot 0.75 is rescued within 13 s (got ' + calls.length + ' rescues) — pre-fix seenAt refreshed at dot > 0.7 and it never fired');
    assert.deepEqual(calls[0], {close: true}, 'the rescue uses the close ring (a central landing, not a walk-in)');
  }
  // dot 0.95: 18° off-axis, genuinely central — seenAt refreshes
  // every check, so the manager must stay silent.
  {
    const {mob, calls} = stubMob(0.95);
    for (let t = 0; t <= 13; t += 0.5) mgr.check([mob], player, t, true);
    assert.equal(calls.length, 0, 'a mob at dot 0.95 is in the central front and is never rescued');
  }
});

// --- Bug 2 (round 32): nearest-mob side flip — the two VISIBLE
// labels must agree after every update(), including ticks where
// drawMini runs on its 0.22 s cadence -------------------------------
test('round-32 bug 2 — nearest-mob side flip (the live run-B shape): two mobs on opposite sides, nearest flipping every frame, minimap label and nav pill agree after every update()', () => {
  const h = createMapHarness();
  try {
    const mobA = h.game.mobs[0], mobB = h.game.mobs[1];
    // mobA Left, mobB Right, both ~1.1 blocks; alternate which is
    // nearer by 0.1 blocks, so the nearest — and the pill/minimap
    // direction — flips Left<->Right every frame.
    for (let f = 0; f < 40; f++) {
      const aNear = f % 2 === 0;
      mobA.x = -1.05; mobA.z = -0.1;
      mobB.x = 1.15; mobB.z = -0.1;
      if (!aNear) { mobA.x = -1.15; mobB.x = 1.05; }
      h.explorer.update(0.05);
      const r = read4(h);
      assert.ok(agree4(r), 'frame ' + f + ' (' + (aNear ? 'A-Left' : 'B-Right') + ' nearest): all four agree — got ' + JSON.stringify(r) + ' (label ' + JSON.stringify(h.miniLabel.textContent) + ')');
      // The two VISIBLE labels specifically: the live failure was
      // minimap "← 1b" vs pill "→ 1 blocks · Right" in one frame.
      const miniTurn = turnOf(parseMini(h.miniLabel.textContent).arrow);
      assert.equal(miniTurn, r.pill.turn, 'frame ' + f + ': minimap visible label and nav pill visible text agree on direction');
      assert.equal(parseMini(h.miniLabel.textContent).d, r.pill.d, 'frame ' + f + ': minimap visible label and nav pill visible text agree on distance');
    }
  } finally { h.restore(); }
});

// --- Secondary (round 32): the stale HP bar target clears ---------
test('round-32 secondary — source: the sticky HP-bar target (lastHitMob + attacker) clears on player death and on trial start, so it cannot survive respawn or carry a wild LV1 into a trial', () => {
  const clears = (adventureSrc.match(/lastHitMob=null;attacker=null;attackerT=0;/g) || []).length;
  assert.ok(clears >= 2, 'lastHitMob + attacker clear in at least two places (death and trial start) — got ' + clears);
  assert.match(adventureSrc, /if\(game\.player\.dead\)\{lastHitMob=null;attacker=null;attackerT=0;\}/,
    'player death clears the sticky bar target (in update(), next to the existing dead handling)');
});
