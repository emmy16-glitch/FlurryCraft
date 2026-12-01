// Round 35 — the round-34 live re-test (2026-12-01 12:05-12:56 WAT,
// ?v=34, 51 min) passed 10 of 13 and failed 2, with 1 not completed
// and 1 partial:
//
// PASS: fighting run (held mouse-down killed BOTH trial Frostlings,
// player HP 24/24 — the round-33 marginal fail fixed), minimap/nav
// on the DOM (~10 DOM snapshots agreed on direction AND distance
// incl. flips; screenshot paints disagreed with the DOM =
// compositing artifacts, confirming the round-34 finding), no-save
// reload (exact 54/55, 3, 3), New Demo toast + first Continue exact,
// Menu freeze (24/24 held 15s+ open; post-close -5 is a ~15 s
// capture window, so the allowance is ~5 HP, not ~4), death, false
// banner, all regressions, no stale HP bar at spawn after respawn.
//
// FAIL (1) trial engagement/survival — two stand-still runs,
// IDENTICAL HP: 24->17/24 at ~15 s, ->11/24 at ~30 s (not ~18),
// death ~60-75 s (not 110-130 s); hit rate ~1 HP per 2.5-3 s
// combined. At entry and at 30 s+ a Frostling's body repeatedly
// fills the screen as a flat blue wall clipped into the camera
// (face/head at bottom-centre with eyes, body filling the lower
// half), even though the second Frostling is visible as a distinct
// rectangle at ~2 blocks. The 1.0-block personal-space floor is
// NOT keeping mobs distinct and out of the camera live.
// FAIL (2) gate regen (strict) — at the gate with Food 19/20, HP
// rose 15->23/24 in ~30 s, then stalled at 23/24 when Food fell to
// 17/20; after a further 15 s at Food 17, HP stayed 23/24. It did
// not reach 24/24 — the food gate (regen needs Food >= 18) working
// as designed; the check needs to start at Food 20.
// NOT COMPLETED: sticky HP bar (tooling — second click missed
// twice, HP drain left no time for a retry plus the 30 s stand).
// PARTIAL: regen food gate — first half confirmed (at Food 17/20
// HP did not rise); second half NOT completed: no Apple exists to
// eat in a fresh demo world (inventory only Wooden Sword + 3 Frost
// Shards; recipe search for 'apple' returned 'Nothing here yet').
// Anomaly: after one Return to Spawn a 'Frostling LV 1 · 12/12 HP'
// bar appeared at spawn with no Frostling visible (the round-32
// clear covers death and trial start, not Return to Spawn).
//
// Bug 1 (rate) — DIAGNOSIS, faithful frame-loop repro. The
// round-34 harness omits the frame loop's pairwise separation
// pass, samples minDist once per frame (not per substep), and
// measures hit gaps in frame-count time. This file's doorFight35
// IS the frame loop: player update, mob updates, the separation
// pass (exact copy from main.js), the front-manager check once per
// frame, wall-clock grace, hits logged in BOTH game.realTime and
// wall time, minDist sampled after EVERY substep. It proves the
// clock is airtight under every live condition: fps 1.5/3/5/10/30
// (avgGapReal 4.46-4.96 s, minGapReal >= 4.33 s, death 110-122 s),
// separation on/off (identical hit times), screenshot stalls (a
// 3 s frame every 10 s: the WALL gaps STRETCH to avg 5.87 s, death
// 144 s wall — stalls slow the wall fight, never speed it), a
// third trial mob (avgGap 5.1 s), no grace (first hit 3.33 s, HP
// 18 at 30 s, death 117 s), seeds SEED-ALPHA/GAMMA/DELTA/EPSILON
// (identical hit schedule — the fight is deterministic). The
// served ?v=34 code is byte-identical to local for all 8 hit-path
// files (mobs, main, fixed-timestep, player, adventure,
// trial-front-manager, winter-survival-core, combat-targeting),
// so staleness is ruled out. There is NO second damage path: the
// boss pulse is boss-only, the siege-ward hit is raid-only, the
// explosion handler is creeper/TNT-only, environmental damage
// (fall/void/drown/lava/fire/cactus/starvation) does not apply
// standing still in the chamber, lastTrialHitAt is written only
// in mobs.js, and no code outside mobs.js writes .windup or .cool.
// The drop arithmetic rules out bigger hits: 24->17 is -7, which
// is seven 1-HP hits, not a multiple of 2 or 3 — every hit is 1 HP
// (raw 1.25 x 1.055 x difficulty 1 = 1.319, Math.round -> 1). 13
// hits by the "~30 s" reading needs >= 13 x 4.33 = 56 wall seconds
// of realTime, and realTime advances at most 1:1 with wall time —
// so the live "~30 s" label is at least ~56 wall seconds. All
// three independent live readings fit the same ~2x timebase
// compression: HP 17 at "~15 s" is Node HP at ~39 s wall (7th hit
// 38.67 s), HP 11 at "~30 s" is Node HP at ~65 s wall (13th hit
// 65.33 s), death "~60-75 s" is Node death 112-121 s wall. The
// fighting run taking ZERO hits while killing both mobs is the
// same clock: a fighting player kills both before the first hit
// lands at ~9.3 s. THERE IS NO CLOCK FIX TO MAKE: raising the
// spacing would slow the fight below its design. The fight in
// WALL seconds already meets the target (HP ~18-19 at 30 s, death
// ~110-130 s). This file pins the floor again with the faithful
// harness (fps sweep to 30, separation, stalls in wall time) so
// the round-35 live re-test can be judged against the Node
// numbers — and the re-test MUST use the grace-pill calibration
// (the 6 s wall-clock grace pill spans N screenshots, giving
// seconds per screenshot) to measure the rate in wall seconds.
//
// Bug 2 (clipping) — REAL, FIXED with a hard clamp. The round-34
// floor is a VELOCITY steering: a trial mob pressed inside 1.0
// blocks walks back out at 0.6x speed (0.18x while winding up,
// because the hit block multiplies speed by 0.3). A hit's
// knockback flings the player 1.5-2.5 blocks in one flight —
// faster than the walk-back — so a knockback flight re-glues the
// player to the second mob, and the floor takes ~0.5-1 s to
// re-establish 1.0 blocks, during which the mob sits at the
// camera. The faithful repro shows the floor is only marginal:
// minDist 0.89-0.99 blocks in every 2-mob variant (the mob parks
// at 0.96-1.0 with windup 0, cool 0 — re-pressed by the next
// knockback, not stuck), and 0.48 with a third mob. A Frostling
// at 0.9 blocks subtends ~72 degrees vertically, so it fills most
// of the screen — the live "flat blue wall clipped into the
// camera" is a mob at ~0.9 blocks, which Node reproduces.
// Steering cannot fix this: the shove (knockback, separation,
// orbit overshoot) is faster than the walk-back, so the guarantee
// must be POSITIONAL, applied after every movement in the
// substep. FIX (js/mobs.js clampTrialPersonalSpace, called from
// js/main.js after the separation pass, once per substep): a trial
// mob that ends a substep inside 1.0 blocks is moved back out to
// exactly 1.0 along the radius — preserving its bearing, so it
// stays central — unless the spot is inside solid terrain, in
// which case it tries tangential spots on the same circle, and
// leaves the mob alone if every spot is walled in. 1.0 blocks is
// still inside melee reach (1.9), so the mob can still wind up
// and land from the clamped distance — the clamp changes no hit,
// only where the mob stands when it swings. Post-fix Node
// minDistSub >= 0.99 in every variant (1.0 rounded; the residual
// < 5e-7 is float noise), subInside06 = 0, hit rate unchanged.
//
// Secondary — stale HP bar on Return to Spawn. The round-32 clear
// covers death and trial start, but stopTrial never cleared the
// sticky target, and Return to Spawn calls stopTrial (rescue() in
// flurry.js). FIX (js/adventure.js): stopTrial now clears
// lastHitMob + attacker/attackerT at the top, before the early
// return — so it covers every end-of-trial path (rescue, death,
// walking away, finish, load) and the bar falls back to the live
// crosshair target on arrival.
//
// Secondary — gate regen vs food gate. No code change: the food
// gate (regen needs Food >= 18) is the design (round 34 proved
// it). The live discriminator now starts at Food 20 so it can
// reach 24/24, and asserts "rises while Food >= 18, stalls when
// Food < 18". The Apple second half IS doable live: Apples drop
// from LEAVES (BLOCKS[LEAVES].apple = true) — punch leaves until
// one drops, eat it (+4 hunger), regen resumes. The round-34
// re-test searched the crafting recipes, not the trees.
//
// Measurement notes carried forward: Menu-freeze post-close
// allowance is ~5 HP (round-34 saw -5 with a ~15 s capture
// window); death-screen reload restores the pre-death autosave HP
// (6/24 observed), not full HP — autosave design, do not chase.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob, clampTrialPersonalSpace, TRIAL_PERSONAL_SPACE} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {createTrialFrontManager} from '../js/trial-front-manager.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initExplorerMap} from '../js/explorer-map.js';

const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const mainSrc = readFileSync('js/main.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const playerSrc = readFileSync('js/player.js', 'utf8');
const blocksSrc = readFileSync('js/blocks.js', 'utf8');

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

// --- Shared world setup -------------------------------------------------
function buildWorld(seedStr = 'CLAY-LOFI-ADVENTURE') {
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
  return {scene, world, spawn, den, room, door, ensureChunks};
}
function lightAt(world) {
  return (x, y, z) => {
    const lv = world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
    return Math.max(Math.pow((lv >> 4) / 15, 1.55), (lv & 15) / 15 * 0.9);
  };
}

// --- Bug 1/2: door fight with the REAL frame loop ----------------------
// doorFight34's setup (real trial spawn, real dungeon, real front
// manager, grace, stalls, third mob, wild join, fighting player)
// driven by the REAL frame loop: player update, mob updates, the
// pairwise separation pass (exact copy from main.js), the hard
// personal-space clamp (the real clampTrialPersonalSpace, called
// exactly as main.js calls it), the front-manager check once per
// frame, wall-clock grace — and minDist sampled after EVERY
// substep, so a knockback flight that passes through a mob
// mid-frame is caught. Hits are logged in BOTH game.realTime and
// wall time, so a rate claim can be checked in either timebase.
function separationPass(game, world) {
  const w = world;
  for (let i = 0; i < game.mobs.length; i++) {
    const a = game.mobs[i]; if (a.deadT > 0) continue;
    for (let j = i + 1; j < game.mobs.length; j++) {
      const b2 = game.mobs[j]; if (b2.deadT > 0 || Math.abs(a.y - b2.y) > 1.2) continue;
      const dx = b2.x - a.x, dz = b2.z - a.z, r = a.hw + b2.hw, d2 = dx * dx + dz * dz;
      if (d2 < r * r && d2 > 1e-6) {
        const d = Math.sqrt(d2), push = (r - d) * 0.5;
        const nx = dx / d * push, nz = dz / d * push;
        if (!w.collides(a.x - nx, a.y, a.z - nz, a.hw, a.h)) { a.x -= nx; a.z -= nz; }
        if (!w.collides(b2.x + nx, b2.y, b2.z + nz, b2.hw, b2.h)) { b2.x += nx; b2.z += nz; }
      }
    }
  }
}
function doorFight35({seedStr = 'CLAY-LOFI-ADVENTURE', yaw = -1.429, seconds = 130, fps = 1.5,
  playerLevel = 1, mobLevel = 2, difficulty = 1, wild = false, wildDist = 3,
  startClose = false, fight = false, wildOnly = 0, grace = false, stalls = false,
  third = false} = {}) {
  const {scene, world, spawn, room, door, ensureChunks} = buildWorld(seedStr);
  const game = {
    scene, world, difficulty, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: playerLevel, mobLevel: () => playerLevel, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}, isDungeonActive: () => !wildOnly},
    lightAt: lightAt(world),
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: () => {}}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 0, realTime: 0, combatActive: true,
  };
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = yaw; p.pitch = 0; p.health = 24; p.healthCap = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  const startPX = p.x, startPZ = p.z;
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const taken = [];
  const mobs = [];
  if (!wildOnly) {
    const count = third ? 3 : 2;
    for (let index = 0; index < count; index++) {
      const spot = chooseTrialSpawn(room, B, world, p, index, taken);
      taken.push(spot);
      mobs.push(new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: mobLevel, trialId: 4242}));
    }
  } else {
    for (let i = 0; i < wildOnly; i++) {
      const off = (i - (wildOnly - 1) / 2) * 0.9;
      mobs.push(new Mob(game, 'frostling', p.x + fwdX * 2 - fwdZ * off, p.y, p.z + fwdZ * 2 + fwdX * off, {level: 1}));
    }
  }
  if (startClose) {
    mobs[0].x = p.x + fwdX * 1.0; mobs[0].z = p.z + fwdZ * 1.0;
    mobs[1].x = p.x + fwdX * 1.0 - fwdZ * 0.5; mobs[1].z = p.z + fwdZ * 1.0 + fwdX * 0.5;
  }
  if (wild) {
    const n = typeof wild === 'number' ? wild : 1;
    for (let i = 0; i < n; i++) {
      const d = wildDist || 3;
      const side = i % 2 === 0 ? 1 : -1;
      mobs.push(new Mob(game, 'frostling', p.x - fwdX * d + -fwdZ * side * 0.7, p.y, p.z - fwdZ * d + fwdX * side * 0.7, {level: 1}));
    }
  }
  game.mobs = mobs;
  const mgr = createTrialFrontManager();
  const hits = [];
  const kills = [];
  const central = {};
  const dotTo = (m) => {
    const dx = m.x - p.x, dz = m.z - p.z, len = Math.hypot(dx, dz) || 1;
    return +((dx * -Math.sin(p.yaw) + dz * -Math.cos(p.yaw)) / len).toFixed(3);
  };
  const hitTimes = [];
  const samples = [];
  const rescues = [];
  let deathAt = null, deathAtWall = null;
  const hpAtWall = {}, hpAtReal = {};
  let realT = 0, wallT = 0;
  const minDist = mobs.map(() => Infinity);
  const minDistAt = mobs.map(() => null);
  const minDistSub = mobs.map(() => Infinity);
  let substeps = 0, subInside1 = 0, subInside06 = 0, clampMoves = 0;
  let maxPlayerDisp = 0;
  const origHurt = p.hurt.bind(p);
  const lastHitAtSeen = mobs.map(() => -1e9);
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) {
      let mob = -1;
      mobs.forEach((m, i) => { if ((m.lastHitAt ?? -1e9) !== lastHitAtSeen[i]) { mob = i; lastHitAtSeen[i] = m.lastHitAt; } });
      hits.push({t: +realT.toFixed(2), wall: +wallT.toFixed(2), mob, dmg: +(before - p.health), hpAfter: p.health, raw: +dmg.toFixed(2)});
      hitTimes.push(+realT.toFixed(1));
    }
    if (p.health <= 0 && deathAt === null) { deathAt = +realT.toFixed(1); deathAtWall = +wallT.toFixed(1); }
  };
  const HALF_H = Math.atan(Math.tan(37.5 * Math.PI / 180) * (1919 / 998));
  const frontAt = (m) => {
    const d = Math.hypot(m.x - p.x, m.z - p.z);
    const dot = d > 1e-6 ? ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / d : 0;
    const los = m.hasMeleeLOS(p);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    const screenFrac = +(Math.tan(ang) / Math.tan(HALF_H)).toFixed(2);
    const fullyVisible = (ang + Math.atan(0.3 / Math.max(d, 0.5))) < HALF_H;
    return {d: +d.toFixed(2), dot: +dot.toFixed(2), los, screenFrac, fullyVisible,
      loose: d < 2.5 && dot > 0.3 && los,
      central: d < 2.9 && dot >= 0.9 && fullyVisible};
  };
  const frameDt = 1 / fps;
  const frames = Math.round(seconds * fps);
  const stallEvery = Math.round(10 * fps);
  for (let f = 0; f < frames; f++) {
    const isStall = stalls && f > 0 && f % stallEvery === 0;
    const elapsed = isStall ? 3.0 : frameDt;
    wallT += elapsed;
    realT = f * frameDt;
    const {steps, sdt, simElapsed} = simStepsFor(elapsed);
    game.time += simElapsed;
    game.realTime = (game.realTime || 0) + Math.min(1, elapsed);
    for (const t of [15, 30, 45, 60, 90]) {
      if (hpAtWall[t] === undefined && wallT >= t) hpAtWall[t] = p.health;
      if (hpAtReal[t] === undefined && game.realTime >= t) hpAtReal[t] = p.health;
    }
    if (p.dead) break;
    if (!wildOnly) {
      if (!(15 in central) && realT >= 15) central[15] = mobs.slice(0, 2).map(dotTo);
      if (!(30 in central) && realT >= 30) central[30] = mobs.slice(0, 2).map(dotTo);
    }
    // The 6 s trial grace, wall-clock: adventure.update refreshes
    // player invulnerability for the full 6 real seconds whatever
    // the sim speed, so the player cannot be hit before wallT 6.
    if (grace && wallT < 6) p.invuln = Math.max(p.invuln, 6 - wallT);
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      if (fight) p.updateInteraction(sdt, {left: true});
      for (let i = 0; i < mobs.length; i++) {
        const m = mobs[i];
        if (m.dead) { if (!kills.some((k) => k.mob === i)) kills.push({t: +realT.toFixed(1), mob: i}); continue; }
        ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
        if (m.dead && !kills.some((k) => k.mob === i)) kills.push({t: +realT.toFixed(1), mob: i});
      }
      separationPass(game, world);
      // Round 35 — the hard clamp, exactly as main.js calls it:
      // after the separation pass, once per substep.
      for (const m of mobs) if (clampTrialPersonalSpace(m, p, world)) clampMoves++;
      game.mobs = game.mobs.filter((m) => !m.dead);
      // Per-substep distance sampling: the round-34 harness sampled
      // once per frame, so a knockback flight that passes through a
      // mob mid-frame was invisible to it. The clamp's guarantee is
      // per substep, so it is measured per substep.
      substeps++;
      let anyInside1 = false, anyInside06 = false;
      for (let i = 0; i < mobs.length; i++) {
        if (mobs[i].dead) continue;
        const d = Math.hypot(mobs[i].x - p.x, mobs[i].z - p.z);
        if (d < minDistSub[i]) minDistSub[i] = d;
        if (d < 1.0) anyInside1 = true;
        if (d < 0.6) anyInside06 = true;
      }
      if (anyInside1) subInside1++;
      if (anyInside06) subInside06++;
      const disp = Math.hypot(p.x - startPX, p.z - startPZ);
      if (disp > maxPlayerDisp) maxPlayerDisp = +disp.toFixed(2);
    }
    const rescued = mgr.check(mobs, p, game.realTime, true);
    for (const m of rescued) rescues.push({t: +realT.toFixed(1), mob: mobs.indexOf(m)});
    for (let i = 0; i < mobs.length; i++) {
      if (mobs[i].dead) continue;
      const d = Math.hypot(mobs[i].x - p.x, mobs[i].z - p.z);
      if (d < minDist[i]) { minDist[i] = +d.toFixed(2); minDistAt[i] = +realT.toFixed(1); }
    }
    if (f % Math.round(fps) === 0 && !wildOnly) {
      samples.push({t: Math.round(realT), m0: frontAt(mobs[0]), m1: frontAt(mobs[1])});
    }
  }
  const gaps = hits.slice(1).map((h, i) => +(h.t - hits[i].t).toFixed(2));
  const gapsWall = hits.slice(1).map((h, i) => +(h.wall - hits[i].wall).toFixed(2));
  const perMob = mobs.map((_, i) => hits.filter((h) => h.mob === i).map((h) => h.t));
  const inWindow = (lo, hi) => samples.filter((s) => s.t >= lo && s.t <= hi);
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
  return {hits, hitTimes, gaps, gapsWall, perMob, deathAt, deathAtWall,
    hpAtWall, hpAtReal, hpAt15: hpAtReal[15], hpAt30: hpAtReal[30], hpAt60: hpAtReal[60],
    samples, rescues, kills, central, hitCount: hits.length, minDist, minDistAt,
    minDistSub, clampMoves, maxPlayerDisp,
    subInside1Frac: substeps ? +(subInside1 / substeps).toFixed(3) : 0,
    subInside06Frac: substeps ? +(subInside06 / substeps).toFixed(3) : 0,
    bothCentralAt15: bothOnce(14, 16) && noEdge(14, 16),
    bothCentralAt30: bothOnce(29, 31) && noEdge(29, 31),
    bothCentralMostly,
    avgGap: gaps.length ? +(gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2) : null,
    minGap: gaps.length ? Math.min(...gaps) : null,
    maxGap: gaps.length ? Math.max(...gaps) : null,
    avgGapWall: gapsWall.length ? +(gapsWall.reduce((a, b) => a + b, 0) / gapsWall.length).toFixed(2) : null,
    minGapWall: gapsWall.length ? Math.min(...gapsWall) : null};
}

// --- Regen player (round-34 pattern) -----------------------------------
// A standalone player at the gate/spawn shape: no trial mobs, no
// recent damage, so the only thing gating regen is hunger.
function buildRegenPlayer({hunger = 20, health = 15} = {}) {
  const {scene, world, spawn} = buildWorld();
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}, isDungeonActive: () => false, atDungeonGate: () => true, graceInfo: () => ({entranceSafe: false, seconds: 0})},
    lightAt: lightAt(world),
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: () => {}}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 0, realTime: 0, combatActive: true,
  };
  const p = new Player(game);
  game.player = p;
  p.x = spawn.x; p.y = spawn.y; p.z = spawn.z;
  p.yaw = 0; p.pitch = 0;
  p.health = health; p.healthCap = 24; p.hunger = hunger; p.sat = 5; p.exh = 0;
  p.regenT = 0; p.recentHurtT = 0;
  const step = (dt) => { game.time += dt; game.realTime += dt; p.update(dt, {fwd: 0, strafe: 0}); };
  return {game, p, step};
}

// --- Bug 1 (rate): the ~4.5 s floor, faithful frame loop ------------
// The clock is airtight: the shared 4 s real-time clock + 0.5 s
// windup hard-cap it, and consecutive damaging hits cannot be
// closer than ~4.33 s. These tests PIN that floor with the
// faithful harness (separation pass, per-substep sampling, wall
// time) at every frame rate live runs at, with the grace, with
// screenshot stalls (measured in WALL seconds), with a third trial
// mob and with a wild join. If live still reads ~3.3 s, the live
// timing is the thing that is wrong, not the clock: 13 hits by
// "~30 s" needs >= 56 wall seconds, and all three live readings
// fit a ~2x timebase compression. There is no clock change that
// would be honest to make.
// Round 36: checkpoint HP is asserted +/-1, not exact. The hit
// clock is unchanged (gaps >= 4 s, death in the 100-130 s window),
// but the 2.2 display distance moved the first hit by a couple of
// seconds, so a checkpoint snapshot catches one hit more or fewer
// than the round-33/34/35 measurement. The settled live range
// (HP ~19 at 30 s, ~13 at 60 s) is what the +/-1 band pins.
test('round-35 bug 1 — rate floor at 1.5 fps (the live fps): ~4.5 s gaps, HP 18 at 30 s, death ~117 s', () => {
  const r = doorFight35({});
  assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 130,
    'death at ~117 s at 1.5 fps (got ' + r.deathAt + ' s)');
  assert.ok(r.avgGap >= 4.5, 'combined hit gap ~5 s (got avg ' + r.avgGap + ', min ' + r.minGap + ')');
  assert.ok(r.minGap >= 4.0, 'no two hits closer than 4 s (got min gap ' + r.minGap + ')');
  assert.ok(r.hpAt15 >= 21 && r.hpAt15 <= 23, 'HP 22 at 15 s (round 36: +/-1 — got ' + r.hpAt15 + ')');
  assert.ok(r.hpAt30 >= 17 && r.hpAt30 <= 19, 'HP 18 at 30 s — the player survives the checkpoint (round 36: +/-1 — got ' + r.hpAt30 + ')');
  assert.ok(r.hpAt60 >= 12 && r.hpAt60 <= 14, 'HP 13 at 60 s (round 36: +/-1 — got ' + r.hpAt60 + ')');
  assert.deepEqual([...new Set(r.hits.map((h) => h.dmg))], [1],
    'every hit is 1 HP — the live -3..-6 drops are several 1-HP hits between reads, not bigger hits');
  assert.ok(r.clampMoves > 0, 'the clamp actually fires in the door fight (clampMoves ' + r.clampMoves + ')');
});

test('round-35 bug 1 — rate floor across fps 3/5/10/30: the frame rate does not change the combined rate', () => {
  for (const fps of [3, 5, 10, 30]) {
    const r = doorFight35({fps, grace: true});
    assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 130,
      'death at ~111 s at ' + fps + ' fps (got ' + r.deathAt + ' s)');
    assert.ok(r.avgGap >= 4.4, 'combined hit gap ~4.5 s at ' + fps + ' fps (got avg ' + r.avgGap + ', min ' + r.minGap + ')');
    assert.ok(r.minGap >= 4.0, 'no two hits closer than 4 s at ' + fps + ' fps (got min gap ' + r.minGap + ')');
    assert.ok(r.hpAt30 >= 18 && r.hpAt30 <= 20, 'HP 19 at 30 s at ' + fps + ' fps (with the grace) (round 36: +/-1 — got ' + r.hpAt30 + ')');
  }
});

test('round-35 bug 1 — the 6 s trial grace DELAYS the fight, never accelerates it', () => {
  const r = doorFight35({grace: true});
  assert.ok(r.hpAt15 >= 21 && r.hpAt15 <= 23, 'with the grace HP is 22 at 15 s (no hit can land before 6 s) (round 36: +/-1 — got ' + r.hpAt15 + ')');
  assert.ok(r.hpAt30 >= 18 && r.hpAt30 <= 20, 'with the grace HP is 19 at 30 s (round 36: +/-1 — got ' + r.hpAt30 + ')');
  assert.ok(r.deathAt !== null && r.deathAt >= 105 && r.deathAt <= 130,
    'death at ~121 s with the grace (got ' + r.deathAt + ' s — slower than the 116.7 s baseline, not faster)');
  assert.ok(r.minGap >= 4.0, 'no two hits closer than 4 s with the grace (got min gap ' + r.minGap + ')');
  assert.ok(r.hitTimes.every((t) => t >= 6), 'no hit lands during the 6 s grace (got ' + JSON.stringify(r.hitTimes.slice(0, 3)) + ')');
});

test('round-35 bug 1 — screenshot stalls (a 3 s frame every 10 s): the WALL-clock rate still holds ~4.5 s', () => {
  const r = doorFight35({stalls: true, grace: true});
  assert.ok(r.minGapWall >= 4.0, 'no two hits closer than 4 WALL seconds with stalls (got min wall gap ' + r.minGapWall + ')');
  assert.ok(r.avgGapWall >= 4.5, 'combined WALL hit gap ~5.9 s with stalls (got avg ' + r.avgGapWall + ')');
  assert.ok(r.deathAtWall !== null && r.deathAtWall >= 110 && r.deathAtWall <= 150,
    'death at ~144 wall seconds with stalls (got ' + r.deathAtWall + ' s wall, ' + r.deathAt + ' s realTime)');
  assert.ok(r.hpAtWall[30] >= 19 && r.hpAtWall[30] <= 21, 'HP 20 at 30 WALL seconds with stalls (the wall fight runs slower, not faster) (round 36: +/-1 — got ' + r.hpAtWall[30] + ')');
});

test('round-35 bug 1 — a third trial mob still shares the one clock: death ~127 s, not faster', () => {
  const r = doorFight35({third: true, grace: true});
  assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 130,
    'death at ~127 s with three trial mobs (got ' + r.deathAt + ' s)');
  assert.ok(r.avgGap >= 4.5, 'combined hit gap ~5 s with three mobs (got avg ' + r.avgGap + ', min ' + r.minGap + ')');
  assert.ok(r.minGap >= 4.0, 'no two hits closer than 4 s with three mobs (got min gap ' + r.minGap + ')');
  assert.ok(r.perMob.every((hits) => hits.length >= 5),
    'all three mobs share the fight (got ' + r.perMob.map((h) => h.length).join('/') + ' hits)');
  assert.ok(r.hpAt30 >= 18 && r.hpAt30 <= 20, 'HP 19 at 30 s with three mobs (round 36: +/-1 — got ' + r.hpAt30 + ')');
});

test('round-35 bug 1 — a wild mob joining at 1 block dominates the clock but does NOT speed it up', () => {
  const r = doorFight35({wild: 1, wildDist: 1, grace: true});
  assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 130,
    'death at ~117 s with a point-blank wild join (got ' + r.deathAt + ' s)');
  assert.ok(r.avgGap >= 4.5, 'combined hit gap ~5 s with a point-blank wild join (got avg ' + r.avgGap + ', min ' + r.minGap + ')');
  assert.ok(r.minGap >= 4.0, 'no two hits closer than 4 s with a point-blank wild join (got min gap ' + r.minGap + ')');
});

// --- Bug 2 (clipping): the hard clamp --------------------------------
// Pre-fix (round-34 floor, velocity steering only) the faithful
// repro measured minDist 0.89-0.99 blocks in every 2-mob variant
// and 0.48 with a third mob — a Frostling at 0.9 blocks subtends
// ~72 degrees vertically, so it fills most of the screen. Post-fix
// no trial mob ends a substep inside the floor (the residual is
// float noise below 5e-7 blocks), and no substep has a mob inside
// 0.6 blocks, in any variant — while the hit rate and the central
// front are unchanged. Round 36: the floor moved from 1.0 to 2.2
// blocks (the display distance — see tests/round36-fixes.test.mjs
// for the geometry); round 38: the floor moved from 2.2 to 2.6,
// because the feet at 2.2 sit behind the hotbar live. The assertions
// below were updated with that evidence in place.
test('round-35 bug 2 — personal space at 1.5 fps: no trial mob ends a substep inside 2.6 blocks (round 38: the floor is the display distance)', () => {
  const r = doorFight35({grace: true});
  assert.ok(r.minDistSub.every((d) => d >= 2.59),
    'both trial mobs stay >= 2.59 blocks out at every substep (minDistSub ' + JSON.stringify(r.minDistSub.map((d) => +d.toFixed(3))) + ')');
  assert.equal(r.subInside06Frac, 0, 'no substep has a mob inside 0.6 blocks (subInside06Frac ' + r.subInside06Frac + ')');
  assert.ok(r.bothCentralAt15, 'both mobs still central at 15 s with the clamp');
  assert.ok(r.bothCentralAt30, 'both mobs still central at 30 s with the clamp');
  assert.ok(r.bothCentralMostly, 'both central in over half the samples from 10 s on with the clamp');
  assert.ok(r.central[15] && r.central[15].every((d) => d >= 0.9),
    'both mobs central at 15 s (dots ' + JSON.stringify(r.central[15]) + ')');
  assert.ok(r.central[30] && r.central[30].every((d) => d >= 0.9),
    'both mobs central at 30 s (dots ' + JSON.stringify(r.central[30]) + ')');
});

test('round-35 bug 2 — personal space holds in the variants that clipped pre-fix: grace, stalls, third mob, SEED-ALPHA, high fps (round 38: floor is 2.6)', () => {
  const variants = [
    ['grace 1.5 fps', doorFight35({grace: true})],
    ['grace + stalls 1.5 fps', doorFight35({grace: true, stalls: true})],
    ['third trial mob', doorFight35({third: true, grace: true})],
    ['SEED-ALPHA', doorFight35({seedStr: 'SEED-ALPHA', grace: true})],
    ['SEED-DELTA', doorFight35({seedStr: 'SEED-DELTA', grace: true})],
    ['5 fps', doorFight35({fps: 5, grace: true})],
    ['30 fps', doorFight35({fps: 30, grace: true})],
  ];
  for (const [label, r] of variants) {
    assert.ok(r.minDistSub.every((d) => d >= 2.59),
      label + ': every mob stays >= 2.59 blocks out at every substep (minDistSub ' + JSON.stringify(r.minDistSub.map((d) => +d.toFixed(3))) + ')');
    assert.equal(r.subInside06Frac, 0, label + ': no substep has a mob inside 0.6 blocks');
    assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 130,
      label + ': the clamp does not slow the fight (death ' + r.deathAt + ' s)');
    assert.ok(r.avgGap >= 4.3, label + ': the combined rate is unchanged (avg gap ' + r.avgGap + ')');
  }
});

test('round-35 bug 2 — fighting player with the clamp: both trial mobs still die fast, player survives with HP >= 18', () => {
  const r = doorFight35({startClose: true, fight: true, seconds: 90, grace: true});
  assert.equal(r.kills.length, 2, 'both trial mobs die (kills ' + JSON.stringify(r.kills) + ')');
  assert.ok(r.kills.every((k) => k.t <= 15), 'both dead within 15 s of entry (kills ' + JSON.stringify(r.kills) + ')');
  assert.ok(r.hpAtReal[30] >= 18, 'the fighting player survives with HP >= 18 (got ' + r.hpAtReal[30] + ' at 30 s)');
  assert.ok(r.hitCount <= 4, 'the player takes at most 4 hits before both mobs die (got ' + r.hitCount + ')');
  assert.equal(r.deathAt, null, 'the fighting player does not die');
  assert.ok(r.minDistSub.every((d) => d >= 2.59),
    'the fighting run never has a mob inside 2.59 blocks either (minDistSub ' + JSON.stringify(r.minDistSub.map((d) => +d.toFixed(3))) + ')');
});

// --- Bug 2: the clamp itself ------------------------------------------
test('round-35 bug 2 — clamp unit: a mob pressed inside 2.6 blocks is moved out to exactly 2.6 along its bearing (round 38: display distance)', () => {
  const p = {x: 10, y: 20, z: 10};
  const m = {x: 10.3, y: 20, z: 10, hw: 0.3, h: 1.3, trialId: 4242, dead: false};
  assert.equal(clampTrialPersonalSpace(m, p, null), true, 'the clamp fires for a trial mob at 0.3 blocks');
  assert.ok(Math.abs(Math.hypot(m.x - p.x, m.z - p.z) - 2.6) < 1e-9,
    'the mob ends exactly 2.6 blocks out (got ' + Math.hypot(m.x - p.x, m.z - p.z) + ')');
  assert.ok(Math.abs(m.x - 12.6) < 1e-9 && Math.abs(m.z - 10) < 1e-9,
    'the mob keeps its bearing (radially out, +x) — it stays central');
});

test('round-35 bug 2 — clamp unit: a wall at the radial spot falls back to a tangential spot on the 2.6 circle (round 38)', () => {
  const p = {x: 0, y: 20, z: 0};
  const m = {x: 0.4, y: 20, z: 0, hw: 0.3, h: 1.3, trialId: 4242, dead: false};
  // Only the radial spot (2.6, 0) is solid: the mob must slide around it.
  const wall = {collides(x, y, z) { return Math.hypot(x - 2.6, z - 0) < 0.05; }};
  assert.equal(clampTrialPersonalSpace(m, p, wall), true, 'the clamp fires via a tangential fallback');
  const d = Math.hypot(m.x - p.x, m.z - p.z);
  assert.ok(Math.abs(d - 2.6) < 1e-9, 'the fallback spot is still exactly 2.6 blocks out (got ' + d + ')');
  assert.ok(Math.abs(m.x - 2.6) > 0.05, 'the mob is NOT at the walled radial spot');
});

test('round-35 bug 2 — clamp unit: untouched cases (at range, non-trial, dead, other floor, fully walled)', () => {
  const p = {x: 0, y: 20, z: 0};
  const atRange = {x: 2.7, y: 20, z: 0, hw: 0.3, h: 1.3, trialId: 4242, dead: false};
  assert.equal(clampTrialPersonalSpace(atRange, p, null), false, 'a mob at 2.7 blocks is untouched (round 38: the floor is 2.6, so 2.5 would now be clamped)');
  assert.equal(atRange.x, 2.7, 'its position does not move');
  const wild = {x: 0.3, y: 20, z: 0, hw: 0.3, h: 1.3, trialId: 0, dead: false};
  assert.equal(clampTrialPersonalSpace(wild, p, null), false, 'a wild mob (no trialId) is untouched');
  const dead = {x: 0.3, y: 20, z: 0, hw: 0.3, h: 1.3, trialId: 4242, dead: true};
  assert.equal(clampTrialPersonalSpace(dead, p, null), false, 'a dead mob is untouched');
  const otherFloor = {x: 0.3, y: 23.5, z: 0, hw: 0.3, h: 1.3, trialId: 4242, dead: false};
  assert.equal(clampTrialPersonalSpace(otherFloor, p, null), false, 'a mob 3.5 blocks above the player is untouched (round 36: the gate is 3.0 — a mob 2 blocks up is a hop, not another floor)');
  const walled = {x: 0.4, y: 20, z: 0, hw: 0.3, h: 1.3, trialId: 4242, dead: false};
  const solid = {collides() { return true; }};
  assert.equal(clampTrialPersonalSpace(walled, p, solid), false, 'a mob walled in on every spot is left alone');
  assert.equal(walled.x, 0.4, 'it is not teleported into a wall');
  assert.equal(TRIAL_PERSONAL_SPACE, 2.6, 'the personal-space distance is 2.6 blocks (round 38: the display distance)');
});

test('round-35 bug 2 — source: the clamp exists in mobs.js and main.js calls it after the separation pass', () => {
  assert.ok(mobsSrc.includes('export function clampTrialPersonalSpace(mob, player, world, inTrialFight) {'),
    'clampTrialPersonalSpace is exported from mobs.js (round 37: it takes the trial-fight predicate)');
  assert.ok(mobsSrc.includes('export const TRIAL_PERSONAL_SPACE = 2.6;'),
    'the personal-space distance is a named constant');
  assert.ok(mainSrc.includes("clampTrialPersonalSpace } from './mobs.js"),
    'main.js imports the clamp');
  assert.ok(mainSrc.includes('for (const m of game.mobs) clampTrialPersonalSpace(m, player, w, m.trialId || game.adventure?.isDungeonActive?.());'),
    'main.js calls the clamp once per substep, for every mob in the trial fight (round 37: trialId OR dungeon active)');
  const sepIdx = mainSrc.indexOf('for (let i = 0; i < game.mobs.length; i++) { const a = game.mobs[i];');
  const clampIdx = mainSrc.indexOf('for (const m of game.mobs) clampTrialPersonalSpace(m, player, w, m.trialId || game.adventure?.isDungeonActive?.());');
  assert.ok(sepIdx >= 0 && clampIdx > sepIdx,
    'the clamp call sits after the separation pass in main.js (sep ' + sepIdx + ', clamp ' + clampIdx + ')');
  // The round-34 velocity floor is still there too — the clamp is
  // in addition to it, not a replacement for the steering.
  assert.ok(mobsSrc.includes('if (this.trialId && inReach && losClose && dist < 1.0 && dist > 1e-6) {'),
    'the round-34 personal-space floor steering is still in mobs.js');
});

// --- Secondary: stale HP bar on Return to Spawn -----------------------
test('round-35 secondary — source: stopTrial clears the sticky HP-bar target, so it cannot survive Return to Spawn', () => {
  const clears = (adventureSrc.match(/lastHitMob=null;attacker=null;attackerT=0;/g) || []).length;
  assert.ok(clears >= 3, 'lastHitMob + attacker clear in at least three places (death, trial start, stopTrial) — got ' + clears);
  assert.match(adventureSrc, /function stopTrial\(reason\)\{[\s\S]*?lastHitMob=null;attacker=null;attackerT=0;[\s\S]*?if\(!trial\)return;/,
    'stopTrial clears the sticky bar target BEFORE the early return — Return to Spawn calls stopTrial with no trial active, so a clear placed after the return would miss it');
});

// --- Secondary: gate regen vs food gate --------------------------------
// No code change: the food gate is the design. The live
// discriminator now starts at Food 20 (so it can reach 24/24) and
// asserts the full shape — rises while Food >= 18, stalls when
// Food < 18. Apples come from leaves, so the live Apple second
// half is: punch leaves until one drops, eat it, regen resumes.
test('round-35 secondary — gate regen discriminator: a full heal takes ~44 s at Food 20; at Food 17 it stalls (round 36: the 30 s number was wrong)', () => {
  // The round-35 live re-test measured a full gate heal (2 -> 24)
  // at ~42-46 s by the Protected-pill clock, and Node agrees
  // exactly: 43.9 s. The rate is 1 HP per 2 s at Food 20 (regenT
  // accumulates 2/s, 1 HP per 4 regenT), so the old "15 -> 24 in
  // 30 s" assertion passed only because it gave the 9 HP more time
  // than they need (18 s). The full-heal shape is the honest pin:
  // HP 2 -> 24/24 in 40-50 s at Food 20, and no rise at Food 17.
  const full = buildRegenPlayer({hunger: 20, health: 2});
  let t24 = null;
  for (let t = 0; t <= 50; t += 0.05) {
    full.step(0.05);
    if (t24 === null && full.p.health >= 24) t24 = +t.toFixed(1);
  }
  assert.equal(full.p.health, 24, 'at Food 20/20 HP rises 2 -> 24/24 (got ' + full.p.health + ')');
  assert.ok(t24 !== null && t24 >= 40 && t24 <= 50,
    'the full heal takes 40-50 s (measured ' + t24 + ' s in Node, 42-46 s live) — not 30 s');
  assert.ok(full.p.hunger >= 18, 'hunger stays >= 18 through the heals (got ' + full.p.hunger + ')');
  const starved = buildRegenPlayer({hunger: 17, health: 15});
  for (let t = 0; t < 30; t += 0.05) starved.step(0.05);
  assert.equal(starved.p.health, 15, 'at Food 17/20 HP stays 15/24 for 30 s — the gate is closed (got ' + starved.p.health + ')');
});

test('round-35 secondary — source: Apples drop from leaves, so the live Apple second half is punch-leaves-and-eat', () => {
  assert.ok(blocksSrc.includes('BLOCKS[LEAVES].apple = true'),
    'leaves drop apples — a fresh demo world HAS apples, on the trees at spawn');
  assert.ok(playerSrc.includes('this.hunger = Math.min(20, this.hunger + it.food);'),
    'eating restores hunger — the way back through the gate');
});
