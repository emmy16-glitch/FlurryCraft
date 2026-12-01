// Round 36 — the clipping fix, corrected with the camera geometry.
// The round-35 live re-test showed the 1.0-block clamp does NOT make
// the mobs fully visible: at entry a Frostling filled the right side
// as a flat blue wall, and in the stand-still both mobs repeatedly
// became heads-only blue blocks cut off at the bottom of the frame,
// with pale slabs floating separately in mid-frame — not two complete
// rectangles with visible outlines at 1-2 blocks at 30 s+. The
// round-35 claim that "a mob at 1.0 blocks is big but complete, with
// a visible outline" was WRONG, and the geometry says why:
//
//   Camera: 75 deg vertical FOV (main.js PerspectiveCamera), eye
//   1.62 blocks above the feet (main.js camY), level in the
//   stand-still (pitch 0). Frostling: 1.30 blocks tall (mobs.js).
//   The feet enter the frame only when atan(1.62/d) <= 37.5 deg,
//   i.e. d >= 1.62 / tan(37.5 deg) = 2.11 blocks.
//     d = 0.9  -> 29% of the mob visible (the "flat blue wall")
//     d = 1.0  -> 34% visible (head + shoulders, feet 58 deg below
//                 centre against a 37.5 deg half-FOV)
//     d = 1.9  -> 88% visible (still cut off — and 1.9 is the max
//                 melee reach, so the old floor could never fix this)
//     d = 2.0  -> 93% visible
//     d = 2.2  -> 100% visible, 0.09 of margin over 2.11
//   2.11 is OUTSIDE melee reach (1.9): a floor at 2.11 would break
//   the fight. The corrected design is a floor at 2.2 blocks — the
//   display distance — with the trial attack range raised to 2.6,
//   so the mob stays in hitting range while fully visible. The
//   hit clock, windup, cooldown and damage are UNTOUCHED: only
//   where the mob stands when it swings.
//
// Why the mobs were complete rectangles while frozen in the Menu
// (v48) but heads-only once they approached: the trial spawns are
// ~2.8 blocks from the player (chooseTrialSpawn offsets +-2 blocks
// from the room centre) — fully visible at spawn — and the mobs
// walk in to the orbit stop and park at ~0.96-1.0. The Menu froze
// them mid-approach at ~2+ blocks (complete rectangles); the
// stand-still caught them at ~1.0 (heads-only). The clamp call
// site IS reached live (main.js:1512, once per substep after the
// separation pass, inside the combatActive branch; the clamp gates
// only on trialId and |mob.y - player.y| < 1.7) — the clamp was
// working, the distance was wrong.
//
// The "pale slabs floating separately in mid-frame" are the
// Frostling's horns: the creature is a multi-part box (mobs.js
// winterCreature — body, head, arms, legs, horns at y=25 in
// near-white [205,249,255], group scale 0.93, horns at 1.16-1.30
// blocks height). At ~1.0 blocks the head is near the bottom edge
// while the horns sit ~18-25 deg below centre — in mid-frame,
// detached from the head. At 2.2 blocks the whole creature fits
// and the horns sit on the head where they belong.
//
// The round-35 harness only checked the HORIZONTAL half-angle for
// "fully visible", so a mob at 1.0 blocks passed while its feet
// were off-frame. The round-36 harness (doorFight36) adds the
// vertical check: feet angle atan(1.62/d) and head-top angle
// atan((1.62 - m.h)/d) must both be inside the 37.5 deg vertical
// half-FOV, and central now requires vertical visibility too.
//
// Also in this round:
//   - Gate regen: the full-heal shape is ~44 s (Node 43.9 s, live
//     42-46 s by the pill clock), not 30 s — the round-35 test was
//     updated to the full heal (HP 2 -> 24/24 in 40-50 s at Food
//     20). The rate is 1 HP per 2 s at Food 20.
//   - Apple second half: CLOSED as Node-verified only. Four live
//     leaf-punch attempts broke no leaves (pointer lock never
//     engages, so the crosshair cannot be aimed upward at leaves)
//     and there is no other live path to an Apple (no chest, no
//     demo starting inventory, no command). The test below drives
//     the REAL eat path in Node: hold an Apple, eat it (+4 hunger),
//     the food gate reopens and regen resumes.
//   - The hit clock is SETTLED (round 35, grace-pill calibrated:
//     HP ~19 at ~30 s, ~13 at ~60 s, death ~110-130 s wall). The
//     tests below pin it again with the new spacing, so a spacing
//     change cannot silently slow the fight.
//
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob, clampTrialPersonalSpace, TRIAL_PERSONAL_SPACE} from '../js/mobs.js';
import {winterMeleeSpacing, trialMeleeSpacing, TRIAL_DISPLAY_DISTANCE} from '../js/winter-survival-core.js';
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
const coreSrc = readFileSync('js/winter-survival-core.js', 'utf8');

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
function doorFight36({seedStr = 'CLAY-LOFI-ADVENTURE', yaw = -1.429, seconds = 130, fps = 1.5,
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
  let substeps = 0, subInside1 = 0, subInside06 = 0, subInside26 = 0, clampMoves = 0;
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
  const VERT_HALF = 37.5 * Math.PI / 180; // vertical half-FOV, from the 75 deg camera
  const EYE = 1.62; // camera eye height above the mob's feet (main.js camY)
  const frontAt = (m) => {
    const d = Math.hypot(m.x - p.x, m.z - p.z);
    const dot = d > 1e-6 ? ((m.x - p.x) * fwdX + (m.z - p.z) * fwdZ) / d : 0;
    const los = m.hasMeleeLOS(p);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    const screenFrac = +(Math.tan(ang) / Math.tan(HALF_H)).toFixed(2);
    const fullyVisible = (ang + Math.atan(0.3 / Math.max(d, 0.5))) < HALF_H;
    // Round 36 — VERTICAL visibility. The feet are at ground level
    // and the eye at 1.62, so the feet sit atan(1.62/d) below the
    // centre of the frame and the head-top atan((1.62 - m.h)/d);
    // both must be inside the 37.5 deg vertical half-FOV for the
    // mob to be fully in frame. visibleFrac is the fraction of the
    // mob's height that is in frame (1.0 = head to toe): the
    // frame's bottom edge at distance d is at height
    // 1.62 - d*tan(37.5 deg) above the feet.
    const feetAng = Math.atan(EYE / Math.max(d, 0.5));
    const headAng = Math.atan((EYE - m.h) / Math.max(d, 0.5));
    const vertVisible = feetAng <= VERT_HALF && Math.abs(headAng) <= VERT_HALF;
    const bottomCut = EYE - Math.tan(VERT_HALF) * d;
    const visibleFrac = +(Math.max(0, Math.min(1, (m.h - Math.max(bottomCut, 0)) / m.h))).toFixed(2);
    return {d: +d.toFixed(2), dot: +dot.toFixed(2), los, screenFrac, fullyVisible,
      vertVisible, visibleFrac,
      loose: d < 2.5 && dot > 0.3 && los,
      // Round 38: central is d <= 3.0 (the attack range), not d < 2.9.
      // The 2.9 bound is the front manager's "seen in front" bound
      // (display 2.6 + 0.3); the visual discriminator is whether the
      // mob is in the frame centre and fully visible, which holds at
      // the attack boundary. With 2 wild joiners crowding the front,
      // separation can push a trial mob to 3.0 blocks — still fully
      // visible head-to-toe, dot 0.93, nav reads "3 blocks" — and it
      // must count as central, not as a clipping failure.
      central: d <= 3.0 && dot >= 0.9 && fullyVisible && vertVisible};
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
      // Round 36 — the hard clamp at display distance, exactly as main.js calls it:
      // after the separation pass, once per substep.
      for (const m of mobs) if (clampTrialPersonalSpace(m, p, world)) clampMoves++;
      game.mobs = game.mobs.filter((m) => !m.dead);
      // Per-substep distance sampling: the round-34 harness sampled
      // once per frame, so a knockback flight that passes through a
      // mob mid-frame was invisible to it. The clamp's guarantee is
      // per substep, so it is measured per substep.
      substeps++;
      let anyInside1 = false, anyInside06 = false, anyInside26 = false;
      for (let i = 0; i < mobs.length; i++) {
        if (mobs[i].dead) continue;
        const d = Math.hypot(mobs[i].x - p.x, mobs[i].z - p.z);
        if (d < minDistSub[i]) minDistSub[i] = d;
        if (d < 1.0) anyInside1 = true;
        if (d < 0.6) anyInside06 = true;
        if (d < 2.59) anyInside26 = true;
      }
      if (anyInside1) subInside1++;
      if (anyInside06) subInside06++;
      if (anyInside26) subInside26++;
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
    subInside26Frac: substeps ? +(subInside26 / substeps).toFixed(3) : 0,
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
// --- Geometry: the minimum distance for a fully visible Frostling ---
test('round-36 geometry — a Frostling is fully visible only at d >= 2.11 blocks with a level camera', () => {
  // Read the real constants from source, not from memory.
  assert.ok(mainSrc.includes('PerspectiveCamera(75,'), 'the camera is 75 deg vertical FOV (main.js)');
  assert.ok(mainSrc.includes('camY = 1.62'), 'the camera eye height is 1.62 blocks (main.js camY)');
  assert.ok(mobsSrc.includes("frostling: {hw:.30,h:1.30,"), 'the Frostling is 1.30 blocks tall (mobs.js)');
  const fov = 75, eye = 1.62, h = 1.30;
  const half = (fov / 2) * Math.PI / 180;
  const visibleFrac = (d) => +(Math.max(0, Math.min(1, (h - Math.max(eye - Math.tan(half) * d, 0)) / h))).toFixed(2);
  // The minimum distance for full visibility: the feet (at ground
  // level) enter the frame when atan(1.62/d) <= 37.5 deg.
  const dMin = +(eye / Math.tan(half)).toFixed(2);
  assert.equal(dMin, 2.11, 'full visibility needs d >= 2.11 blocks');
  assert.equal(visibleFrac(1.0), 0.34, 'at 1.0 blocks only 34% of the mob is visible — the round-35 "big but complete" claim was wrong');
  assert.equal(visibleFrac(0.9), 0.29, 'at 0.9 blocks only 29% is visible — the live "flat blue wall"');
  assert.equal(visibleFrac(1.9), 0.88, 'at 1.9 blocks (max melee reach) 88% is visible — still cut off, so the old floor could never fix this');
  assert.equal(visibleFrac(2.0), 0.93, 'at 2.0 blocks 93% is visible');
  assert.equal(visibleFrac(2.2), 1, 'at 2.2 blocks 100% is visible, with 0.09 of margin over 2.11');
  assert.ok(2.11 > 1.9, 'full visibility at 2.11 is OUTSIDE the 1.9-block melee reach — the floor must be paired with a longer trial attack range');
  // The head-top is never the constraint: at 2.2 blocks it sits
  // 8.3 deg below centre; even at 0.5 blocks it is 32.6 deg below
  // centre, inside the 37.5 deg half-FOV. The feet decide.
  assert.ok(Math.atan((eye - h) / 2.2) * 180 / Math.PI < 10, 'the head-top at 2.2 blocks is ~8 deg below centre, well in frame');
});

// --- The corrected design: trial spacing at display distance ---
test('round-36 spacing — trial mobs fight from display distance 2.6; wild mobs outside a trial and tall kinds keep their own spacing (round 37: a wild joiner in an active trial fights from display distance too)', () => {
  assert.equal(TRIAL_DISPLAY_DISTANCE, 2.6, 'the display distance is 2.6 blocks (round 38: the feet at 2.2 sit behind the hotbar)');
  assert.deepEqual(trialMeleeSpacing('frostling'), {stop: 2.6, attack: 3.0},
    'a trial Frostling stops at 2.6 and can land from 3.0 — fully visible and still in hitting range (the 0.4 margin keeps it in reach through the windup crawl and the separation drift)');
  assert.deepEqual(trialMeleeSpacing('snow_prowler'), {stop: 2.6, attack: 3.0},
    'a trial Snow Prowler gets the same display distance');
  assert.deepEqual(trialMeleeSpacing('glacier_guardian'), {stop: 2.6, attack: 3.0},
    'glacier_guardian (base stop 2.35) is raised to the 2.6 display distance like the rest (round 38: 2.35 is below the new floor)');
  assert.deepEqual(trialMeleeSpacing('boreal_sovereign'), {stop: 2.8, attack: 3.3},
    'a tall kind keeps its own spacing');
  assert.deepEqual(trialMeleeSpacing('abyss_keeper'), {stop: 3.0, attack: 3.5},
    'a tall kind keeps its own spacing');
  assert.deepEqual(winterMeleeSpacing('frostling'), {stop: 1.65, attack: 1.9},
    'the wild spacing function is unchanged — a wild Frostling OUTSIDE a trial still fights at 1.65/1.9 (round 37: inside an active trial it fights from display distance instead)');
  assert.ok(coreSrc.includes('export const TRIAL_DISPLAY_DISTANCE = 2.6;'),
    'the display distance is a named constant in winter-survival-core.js');
  assert.ok(coreSrc.includes('export function trialMeleeSpacing(kind)'),
    'trialMeleeSpacing is exported from winter-survival-core.js');
  assert.ok(mobsSrc.includes('const spacing = inTrialFight ? trialMeleeSpacing(this.kind) : winterMeleeSpacing(this.kind);'),
    'the trial update uses the trial spacing for every mob in the trial fight (trialId OR dungeon active, round 37) — not only when the mob has a trialId');
  assert.ok(mobsSrc.includes('m.trialId ? trialMeleeSpacing(m.kind).attack : winterMeleeSpacing(m.kind).attack'),
    'mateCanFight judges trial mates at the trial range (3.0), so a mate at 2.6 still counts as able to fight — without this the turn-taking breaks');
  assert.ok(mobsSrc.includes('export const TRIAL_PERSONAL_SPACE = 2.6;'),
    'the hard clamp holds the same 2.6 display distance');
});

// --- The headline: the live stand-still shape, in Node ---------------
test('round-36 bug — stand-still at 1.5 fps: both Frostlings central, FULLY visible head to toe, within ~3 blocks, at 15 s and 30 s', () => {
  const r = doorFight36({grace: true});
  assert.ok(r.bothCentralAt15, 'both mobs central AND fully visible (head to toe) at 15 s (samples ' + JSON.stringify(r.samples.filter((s) => s.t >= 14 && s.t <= 16)) + ')');
  assert.ok(r.bothCentralAt30, 'both mobs central AND fully visible (head to toe) at 30 s (samples ' + JSON.stringify(r.samples.filter((s) => s.t >= 29 && s.t <= 31)) + ')');
  assert.ok(r.bothCentralMostly, 'both mobs central AND fully visible for most of the fight');
  assert.ok(r.minDistSub.every((d) => d >= 2.59),
    'no mob ends a substep inside 2.59 blocks (minDistSub ' + JSON.stringify(r.minDistSub.map((d) => +d.toFixed(3))) + ')');
  assert.equal(r.subInside26Frac, 0, 'no substep has a mob inside 2.6 blocks (subInside26Frac ' + r.subInside26Frac + ')');
  assert.ok(r.samples.length > 0 && r.samples.every((s) => s.m0.visibleFrac === 1 && s.m1.visibleFrac === 1),
    'every sampled frame shows both mobs 100% in frame (visibleFrac 1) — no heads-only frame anywhere');
  const at15 = r.samples.find((s) => s.t >= 15);
  assert.ok(at15 && at15.m0.d >= 2.4 && at15.m0.d <= 2.9 && at15.m1.d >= 2.4 && at15.m1.d <= 2.9,
    'at 15 s both mobs are ~3 blocks out — the nav pill reads "3 blocks" (got ' + (at15 && at15.m0.d) + ' / ' + (at15 && at15.m1.d) + ')');
  const at30 = r.samples.find((s) => s.t >= 30);
  assert.ok(at30 && at30.m0.d >= 2.4 && at30.m0.d <= 2.9 && at30.m1.d >= 2.4 && at30.m1.d <= 2.9,
    'at 30 s both mobs are still ~3 blocks out (got ' + (at30 && at30.m0.d) + ' / ' + (at30 && at30.m1.d) + ')');
  // The hit clock is SETTLED and untouched: the spacing change must
  // not slow the fight. Grace-pill calibrated live: HP ~19 at ~30 s,
  // ~13 at ~60 s, death ~110-130 s wall.
  assert.ok(r.avgGap !== null && r.avgGap >= 4.3, 'the hit rate is unchanged: avg gap ' + r.avgGap + ' s (settled ~4.5 s)');
  assert.ok(r.minGap >= 4.3, 'no hit lands faster than the 4 s clock + 0.5 s windup floor (min gap ' + r.minGap + ' s)');
  assert.ok(r.deathAtWall !== null && r.deathAtWall >= 100 && r.deathAtWall <= 135,
    'death ' + r.deathAtWall + ' s wall (settled 110-130 s)');
  assert.ok(r.hpAt30 !== undefined && r.hpAt30 >= 17 && r.hpAt30 <= 20,
    'HP ~19 at 30 s (got ' + r.hpAt30 + ')');
  assert.ok(r.hpAt60 !== undefined && r.hpAt60 >= 11 && r.hpAt60 <= 15,
    'HP ~13 at 60 s (got ' + r.hpAt60 + ')');
});

test('round-36 bug — the display distance holds in the variants that clipped pre-fix: stalls, third mob, SEED-ALPHA, high fps', () => {
  const variants = [
    ['grace + stalls 1.5 fps', doorFight36({grace: true, stalls: true})],
    ['third trial mob', doorFight36({third: true, grace: true})],
    ['SEED-ALPHA', doorFight36({seedStr: 'SEED-ALPHA', grace: true})],
    ['SEED-DELTA', doorFight36({seedStr: 'SEED-DELTA', grace: true})],
    ['5 fps', doorFight36({fps: 5, grace: true})],
    ['30 fps', doorFight36({fps: 30, grace: true})],
  ];
  for (const [label, r] of variants) {
    assert.ok(r.minDistSub.every((d) => d >= 2.59),
      label + ': every mob stays >= 2.59 blocks out at every substep (minDistSub ' + JSON.stringify(r.minDistSub.map((d) => +d.toFixed(3))) + ')');
    assert.equal(r.subInside26Frac, 0, label + ': no substep has a mob inside 2.6 blocks');
    assert.ok(r.bothCentralMostly, label + ': both mobs central and fully visible for most of the fight');
    assert.ok(r.deathAt !== null && r.deathAt >= 100 && r.deathAt <= 135,
      label + ': the spacing does not slow the fight (death ' + r.deathAt + ' s)');
    assert.ok(r.avgGap >= 4.3, label + ': the combined rate is unchanged (avg gap ' + r.avgGap + ')');
  }
});

test('round-36 bug — fighting player: both trial mobs still die fast, player survives with HP >= 18, mobs never inside 2.19', () => {
  const r = doorFight36({startClose: true, fight: true, seconds: 90, grace: true});
  assert.equal(r.kills.length, 2, 'both trial mobs die (kills ' + JSON.stringify(r.kills) + ')');
  assert.ok(r.kills.every((k) => k.t <= 15), 'both dead within 15 s of entry (kills ' + JSON.stringify(r.kills) + ')');
  assert.ok(r.hpAtReal[30] >= 18, 'the fighting player survives with HP >= 18 (got ' + r.hpAtReal[30] + ' at 30 s)');
  assert.ok(r.hitCount <= 4, 'the player takes at most 4 hits before both mobs die (got ' + r.hitCount + ')');
  assert.equal(r.deathAt, null, 'the fighting player does not die');
  assert.ok(r.minDistSub.every((d) => d >= 2.59),
    'the fighting run never has a mob inside 2.59 blocks either (minDistSub ' + JSON.stringify(r.minDistSub.map((d) => +d.toFixed(3))) + ')');
});

// --- The clamp's floor gate: a hop is not another floor ---------------
test('round-36 bug — clamp unit: a mob mid-hop (2.5 blocks above the player) is still clamped; a mob on another floor (3.5 up) is not', () => {
  const p = {x: 0, y: 20, z: 0};
  // The door-threshold hop peaks ~2.5 blocks above the player; at
  // the old 1.7 gate the clamp disengaged mid-hop and the mob
  // closed 2.2 -> 1.99 blocks before landing.
  const hopping = {x: 0.4, y: 22.5, z: 0, hw: 0.3, h: 1.3, trialId: 4242, dead: false};
  assert.equal(clampTrialPersonalSpace(hopping, p, null), true, 'a mob 2.5 blocks above the player (mid-hop) is clamped');
  assert.ok(Math.abs(Math.hypot(hopping.x - p.x, hopping.z - p.z) - 2.6) < 1e-9,
    'the hopping mob ends exactly 2.6 blocks out horizontally (got ' + Math.hypot(hopping.x - p.x, hopping.z - p.z) + ')');
  assert.equal(hopping.y, 22.5, 'the clamp never changes y — the hop itself is untouched');
  const otherFloor = {x: 0.4, y: 23.5, z: 0, hw: 0.3, h: 1.3, trialId: 4242, dead: false};
  assert.equal(clampTrialPersonalSpace(otherFloor, p, null), false, 'a mob 3.5 blocks above the player (another floor) is untouched');
  assert.equal(otherFloor.x, 0.4, 'its position does not move');
});

// --- Tall grass must not block a swing line ---------------------------
test('round-36 grass — tall grass does not block a mob swing line (but block targeting still sees it)', () => {
  // The round-36 door fight stalled for 10 s+ after the player was
  // knocked west to (-36.26, 41, 12.70): both Frostlings' chest
  // rays hit a tall-grass plant at (-36, 41, 12) and hasMeleeLOS
  // returned false, so neither mob could wind up until a mist-step
  // rescued one. Tall grass is solid:false — you walk through it —
  // so it cannot block a swing or a sight line.
  const {scene, world} = buildWorld();
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}, isDungeonActive: () => true, atDungeonGate: () => false, graceInfo: () => ({entranceSafe: false, seconds: 0})},
    lightAt: lightAt(world),
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: () => {}}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 0, realTime: 0, combatActive: true,
  };
  const p = new Player(game);
  game.player = p;
  p.x = -36.26; p.y = 41.00; p.z = 12.70; p.yaw = -1.429; p.pitch = 0; p.health = 15; p.healthCap = 24; p.hunger = 17;
  const m0 = new Mob(game, 'frostling', -34.51, 41.00, 11.37, {level: 2, trialId: 4242});
  const m1 = new Mob(game, 'frostling', -34.06, 41.00, 12.60, {level: 2, trialId: 4242});
  assert.equal(world.getBlock(-36, 41, 12), B.TALLGRASS, 'the cell between the mobs and the player really is tall grass');
  assert.equal(m0.hasMeleeLOS(p), true, 'tall grass does not block the swing line (m0)');
  assert.equal(m1.hasMeleeLOS(p), true, 'tall grass does not block the swing line (m1)');
  assert.equal(m0.hasLOS(p), true, 'tall grass does not block sight (m0)');
  // Block targeting is unchanged: the default raycast still sees
  // the grass (the player can punch it).
  const ex = m0.x, ey = m0.y + m0.h * 0.65, ez = m0.z;
  const dx = p.x - ex, dy = (p.y + 1.1) - ey, dz = p.z - ez, d = Math.hypot(dx, dy, dz);
  const hit = world.raycast(ex, ey, ez, dx / d, dy / d, dz / d, d);
  assert.ok(hit && hit.block === B.TALLGRASS, 'the default raycast still hits the grass (block targeting unchanged)');
  assert.equal(world.raycast(ex, ey, ez, dx / d, dy / d, dz / d, d, false, true), null, 'the solids-only raycast passes through the grass');
  // A real wall still blocks the swing: replace the grass with stone.
  world.setBlock(-36, 41, 12, B.STONE);
  assert.equal(m0.hasMeleeLOS(p), false, 'a solid stone block still blocks the swing line');
  world.setBlock(-36, 41, 12, B.TALLGRASS);
  assert.equal(m0.hasMeleeLOS(p), true, 'restoring the grass reopens the swing line');
});

// --- Apple second half: Node-verified only, closed ---------------------
test('round-36 apple — Node-verified only: eating an Apple (+4 hunger) reopens the food gate and regen resumes', () => {
  // Live: four leaf-punch attempts broke no leaves (pointer lock
  // never engages, so the crosshair cannot be aimed upward at
  // leaves), and there is no other live path to an Apple — no
  // chest, no demo starting inventory, no command. So the second
  // half is proven here through the REAL eat path, not a source
  // string: hold an Apple, eat it (1.6 s of holding right), and
  // the food gate reopens.
  const r = buildRegenPlayer({hunger: 17, health: 15});
  for (let t = 0; t < 30; t += 0.05) r.step(0.05);
  assert.equal(r.p.health, 15, 'at Food 17/20 HP stays 15/24 for 30 s — the gate is closed before the apple (got ' + r.p.health + ')');
  r.p.target = null;
  r.p.inv[r.p.sel] = {id: B.APPLE, n: 1};
  assert.equal(B.ITEMS[B.APPLE].food, 4, 'an Apple is +4 food');
  for (let t = 0; t < 2; t += 0.05) r.p.updateInteraction(0.05, {right: true});
  assert.equal(r.p.hunger, 20, 'eating the Apple restores hunger 17 -> 20 (17 + 4, capped at 20)');
  assert.equal(r.p.inv[r.p.sel], null, 'the Apple is consumed');
  for (let t = 0; t < 30; t += 0.05) r.step(0.05);
  assert.ok(r.p.health > 15, 'regen resumes after the apple: HP rises from 15 to ' + r.p.health + ' in 30 s');
  assert.ok(r.p.health >= 24 || r.p.hunger >= 18, 'the gate stays open through the heals (HP ' + r.p.health + ', hunger ' + r.p.hunger + ')');
});
