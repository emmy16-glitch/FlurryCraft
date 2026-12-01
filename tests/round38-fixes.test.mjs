// Round 38 — the clipping fix, corrected with the LIVE shape (live
// re-test 2026-12-01 15:40-16:17 WAT, ?v=37, 36 min, 8 of 14 PASS,
// 5 FAIL, 1 NOT COMPLETED).
//
// Bug 1 (CLIPPING, third consecutive fail): Node proved visibleFrac
// 1.0 at 2.2 for all mobs, but live in all four trials one mob was
// fully visible at right while the other was head-and-shoulders only,
// body/legs cut off at the bottom of the frame, ears as two pale mint
// slabs floating ~100-300 px above its head, detached with a clear
// gap; the wild joiner showed the same floating ears; the spawn/demo
// Frostling showed the same detached ears, less dramatically. Nav pill
// (DOM) read "2 blocks" but the visual did not match.
//
// The round-38 investigation (repro at r38-visual-repro.mjs, since
// deleted) found the live shape is THREE effects, not one:
//   (a) The horns FLOAT above the head in the model itself. Horns
//       span 1.45-1.80 blocks above the feet, head 0.70-1.28 — a
//       genuine 0.17-block gap in the model (the round-36 agent's
//       "horns at 1.16-1.30" was WRONG). The repro's pure projection
//       put the live ear slabs at y~430-550 — matching d=2.2
//       exactly, not d=1.0 — so the mobs ARE at 2.2 live and the
//       ears really are detached in the model. FIX: horn pos y 25
//       -> 21, horn bottom 1.45 -> 1.22, overlapping the head top
//       (1.28) by 0.06.
//   (b) The frame geometry ignored the HUD. At 2.2 the feet sit at
//       y~995 of a 998 px frame — behind the centred hotbar (~56 px
//       tall, bottom:10 px) and the bars above it — so a mob dead
//       centre fills the frame vertically and its feet are hidden
//       behind the HUD, while the same mob off-axis appears smaller
//       (larger 3D distance) and fully visible — which is exactly
//       "one fully visible at right, the other heads-only at centre".
//       FIX: display distance 2.2 -> 2.6 (attack auto-becomes 3.0),
//       personal-space clamp 2.2 -> 2.6, front-manager /
//       everFront / mist-step close ring 2.5 -> 2.9 / 2.6. At 2.6
//       the feet sit at ~924 px (above the hotbar top, 932 px) and
//       the whole creature (horns ~514 px to feet ~924 px) is in
//       frame with margin. Nav pill now reads "3 blocks".
//   (c) The visual group lagged the logical position by one substep:
//       Mob.update writes group.position BEFORE the clamp runs in
//       that substep, so the render showed the pre-clamp position —
//       ~0.12 blocks inside display distance, enough to put the
//       rendered feet just past the 37.5 deg frame edge at 2.2.
//       FIX: Mob.syncGroupPosition() (mobs.js) re-syncs the group
//       after the clamp, once per substep (main.js calls it right
//       after the clamp line), so the render matches the logical
//       position the clamp left the mob at.
//
// Bug 2 (false banner at entry, trial 5): the banner fired
// immediately (Protected 5 s, HP 24->23, nav Right 2 blocks) and
// persisted while both mobs were in front. The trigger is
// shouldWarnUnseenAttack (dot < 0.5 OR no LOS) — correct for a
// genuine flanking hit, but at trial entry the mobs are still
// arriving and being brought to the front, so a hit then is an
// arrival, not a flanking. FIX: startTrial records trial.startedAt
// (game-realTime base) and trialSnapshot() returns it; the banner
// site suppresses the toast while trialAge < 12 (the front
// manager's 12 s window). After 12 s a mob still hitting from
// behind/side deserves the warning. Toast text unchanged.
//
// Check 3 (hit rate): NOT proven broken, clock UNTOUCHED. Re-verified
// here that a wild joiner does NOT accelerate the combined rate under
// the round-37 predicate change (avg gap >= 4.3 s, no double-hit
// within 4 s, death 100-135 s). The re-test must calibrate with the
// gate Protected pill (60 s countdown at the gate, before entering).
//
// Checks 4/5 (fighting run, sticky bar): tester error (Snow selected,
// "Hit -1" instead of "Hit -4" with the Wooden Sword). No code change;
// the re-test must equip the Wooden Sword FIRST and verify "Hit -4".
//
// Check 12 (block placement): the PLACE button IS a live path —
// #tbPlace (index.html, right:24 px; bottom:200 px) is a touch
// button, .tb is display:flex always (NOT hidden on desktop), and
// touch.js wires hold('tbPlace',...) to set T.right (the right-click
// / place input). The re-test can click/hold it. Placement in Node
// through the real right-click path is pinned in round-37.
//
// Also fixed while updating the tests: the chase-stale arrival reset
// used a hardcoded 2.5 — at the new 2.6 stop a trial mob is never
// within 2.5, so chaseStaleT never reset and the far stall
// mist-stepped a mob that was in front, in reach and hitting
// (round-23 healthy fight: three rescues at t=15/28.2/45.8). It is
// now spacing.stop + 0.3.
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
import {shouldWarnUnseenAttack} from '../js/combat-targeting.js';

const mobsSrc = readFileSync('js/mobs.js', 'utf8');
const mainSrc = readFileSync('js/main.js', 'utf8');
const adventureSrc = readFileSync('js/adventure.js', 'utf8');
const coreSrc = readFileSync('js/winter-survival-core.js', 'utf8');
const indexHtml = readFileSync('index.html', 'utf8');

// Mob rendering uses document.createElement('canvas') for its skins.
// Headless stub: the sims below run the real World + Mob + Player code, no GPU.
const ctxStub = () => ({
  createElement: (tag) => {
    if (tag === 'canvas') return {width: 0, height: 0, getContext: () => ({
      fillStyle: '', fillRect() {}, getImageData: () => ({data: new Uint8ClampedArray(4)}),
      putImageData() {}, drawImage() {}, createLinearGradient: () => ({addColorStop() {}}),
    }), toDataURL: () => ''};
    return {style: {}, appendChild() {}, setAttribute() {}};
  },
  body: {appendChild() {}},
});
globalThis.document = ctxStub();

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

// --- Door fight with the REAL frame loop + the round-38 group sync ---
// As round-37's doorFight36, but the visual projection reads the mob's
// VISUAL group position (group.position, after the clamp + sync), not
// its logical x/z — the round-38 fix is precisely that the render
// matches the logical position, so the test must measure what the
// player sees. The frame is 998 px tall (the live re-test viewport);
// the hotbar top is 998 - 10 (bottom) - 56 (slot 46 + padding/border)
// = 932 px, so a mob's feet must project at y <= 932 to clear it.
const FRAME_H = 998;
const HOTBAR_TOP = 932;
const EYE = 1.62;
const VERT_HALF = 37.5 * Math.PI / 180;
const screenY = (h, d) => (FRAME_H / 2) + (Math.atan((EYE - h) / Math.max(d, 0.5)) / VERT_HALF) * (FRAME_H / 2);
// Frostling visual heights (mobs.js winterCreature, group scale 0.93,
// S = 1/16): horns 1.22-1.57, head top 1.28, body top 0.90, feet 0.
const HORN_TOP = 1.57, HORN_BOTTOM = 1.22, HEAD_TOP = 1.28;
function doorFight38({seedStr = 'CLAY-LOFI-ADVENTURE', yaw = -1.429, seconds = 130, fps = 1.5,
  playerLevel = 1, mobLevel = 2, difficulty = 1, wild = 0, wildDist = 3, grace = true} = {}) {
  const {scene, world, spawn, room, door, ensureChunks} = buildWorld(seedStr);
  const game = {
    scene, world, difficulty, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: playerLevel, mobLevel: () => playerLevel, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}, isDungeonActive: () => true, trialSnapshot: () => ({chapter: 1, wave: 1, startedAt: 0})},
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
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const taken = [];
  const mobs = [];
  for (let index = 0; index < 2; index++) {
    const spot = chooseTrialSpawn(room, B, world, p, index, taken);
    taken.push(spot);
    mobs.push(new Mob(game, 'frostling', spot.x, spot.y, spot.z, {level: mobLevel, trialId: 4242}));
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
  const hitTimes = [];
  const samples = [];
  const allSamples = [];
  let deathAtWall = null;
  const hpAtReal = {};
  let realT = 0, wallT = 0;
  const minDistSub = mobs.map(() => Infinity);
  let substeps = 0, subInside26 = 0, syncMismatch = 0;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) { hits.push({t: +realT.toFixed(2), wall: +wallT.toFixed(2)}); hitTimes.push(+realT.toFixed(1)); }
    if (p.health <= 0 && deathAtWall === null) deathAtWall = +wallT.toFixed(1);
  };
  const HALF_H = Math.atan(Math.tan(37.5 * Math.PI / 180) * (1919 / 998));
  // The VISUAL sample: reads the mob's group position (what the
  // player sees), not its logical x/z.
  const sampleMob = (m) => {
    const gx = m.group ? m.group.position.x : m.x;
    const gz = m.group ? m.group.position.z : m.z;
    const d = Math.hypot(gx - p.x, gz - p.z);
    const dot = d > 1e-6 ? ((gx - p.x) * fwdX + (gz - p.z) * fwdZ) / d : 0;
    const los = m.hasMeleeLOS(p);
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    const screenFrac = +(Math.tan(ang) / Math.tan(HALF_H)).toFixed(2);
    const fullyVisible = (ang + Math.atan(0.3 / Math.max(d, 0.5))) < HALF_H;
    const feetAng = Math.atan(EYE / Math.max(d, 0.5));
    const headAng = Math.atan((EYE - m.h) / Math.max(d, 0.5));
    const vertVisible = feetAng <= VERT_HALF && Math.abs(headAng) <= VERT_HALF;
    const bottomCut = EYE - Math.tan(VERT_HALF) * d;
    const visibleFrac = +(Math.max(0, Math.min(1, (m.h - Math.max(bottomCut, 0)) / m.h))).toFixed(2);
    // HUD-aware screen Y: feet, horn bottom/top, head top.
    const feetY = +screenY(0, d).toFixed(0);
    const hornTopY = +screenY(HORN_TOP, d).toFixed(0);
    const hornBottomY = +screenY(HORN_BOTTOM, d).toFixed(0);
    const headTopY = +screenY(HEAD_TOP, d).toFixed(0);
    return {d: +d.toFixed(2), dot: +dot.toFixed(2), los, screenFrac, fullyVisible,
      vertVisible, visibleFrac, feetY, hornTopY, hornBottomY, headTopY,
      // Negative gap = the horn bottom projects BELOW the head top
      // on screen (they overlap); positive = a floating gap.
      hornGapPx: headTopY - hornBottomY,
      central: d <= 3.0 && dot >= 0.9 && fullyVisible && vertVisible};
  };
  const frameDt = 1 / fps;
  const frames = Math.round(seconds * fps);
  for (let f = 0; f < frames; f++) {
    const elapsed = frameDt;
    wallT += elapsed;
    realT = f * frameDt;
    const {steps, sdt, simElapsed} = simStepsFor(elapsed);
    game.time += simElapsed;
    game.realTime = (game.realTime || 0) + Math.min(1, elapsed);
    for (const t of [15, 30, 60]) if (hpAtReal[t] === undefined && game.realTime >= t) hpAtReal[t] = p.health;
    if (p.dead) break;
    if (grace && wallT < 6) p.invuln = Math.max(p.invuln, 6 - wallT);
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      for (let i = 0; i < mobs.length; i++) {
        const m = mobs[i];
        if (m.dead) continue;
        ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
        m.update(sdt);
      }
      separationPass(game, world);
      for (const m of mobs) clampTrialPersonalSpace(m, p, world, m.trialId || game.adventure?.isDungeonActive?.());
      // Round 38 — the group sync after the clamp, exactly as main.js
      // calls it: once per substep, for every mob.
      for (const m of mobs) m.syncGroupPosition?.();
      game.mobs = game.mobs.filter((m) => !m.dead);
      substeps++;
      for (let i = 0; i < mobs.length; i++) {
        if (mobs[i].dead) continue;
        const d = Math.hypot(mobs[i].x - p.x, mobs[i].z - p.z);
        if (d < minDistSub[i]) minDistSub[i] = d;
        if (d < 2.59) subInside26++;
        // The sync must hold: the visual group matches the logical
        // position the clamp left the mob at, after every substep.
        if (mobs[i].group && (Math.abs(mobs[i].group.position.x - mobs[i].x) > 1e-6 || Math.abs(mobs[i].group.position.z - mobs[i].z) > 1e-6)) syncMismatch++;
      }
    }
    mgr.check(mobs, p, game.realTime, true);
    const vis = mobs.map((m) => (m.dead ? null : sampleMob(m)));
    samples.push({t: Math.round(realT), all: vis});
    allSamples.push({t: Math.round(realT), all: vis});
  }
  const gaps = hits.slice(1).map((h, i) => +(h.t - hits[i].t).toFixed(2));
  const inWindow = (lo, hi) => samples.filter((s) => s.t >= lo && s.t <= hi);
  const bothOnce = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.some((s) => s.all[0] && s.all[1] && s.all[0].central && s.all[1].central);
  };
  const noEdge = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.every((s) => s.all[0] && s.all[1] && s.all[0].dot >= 0.7 && s.all[1].dot >= 0.7);
  };
  return {hits, hitTimes, gaps, deathAtWall,
    hpAt15: hpAtReal[15], hpAt30: hpAtReal[30], hpAt60: hpAtReal[60],
    samples, allSamples, minDistSub, syncMismatch, substeps,
    subInside26Frac: substeps ? +(subInside26 / substeps).toFixed(3) : 0,
    bothCentralAt15: bothOnce(14, 16) && noEdge(14, 16),
    bothCentralAt30: bothOnce(29, 31) && noEdge(29, 31),
    avgGap: gaps.length ? +(gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2) : null,
    minGap: gaps.length ? Math.min(...gaps) : null};
}

// --- Bug 1a: the horns sit ON the head, not above it ---------------
test('round-38 bug 1 — horn bottom overlaps the head top (no floating ears)', () => {
  // winterCreature: makePart(group, parts, name, size, pos, off, mat).
  // Horn: size [3,6,4], pos [side*4, 21, -1], off [0,3,0] — bottom =
  // pos y 21 + off 3 - half-height 3 = 21 px. Head: size [11,10,10],
  // pos [0,16,0], off [0,1,0] — top = 16 + 1 + 5 = 22 px. Group
  // scale 0.93, S = 1/16: horn bottom 21/16*0.93 = 1.22 blocks, head
  // top 22/16*0.93 = 1.28 blocks — the horn overlaps the head by
  // 0.06 blocks. At the old pos y 25 the horn bottom was 1.45 — 0.17
  // above the head top — and live (rounds 35-37) the horns rendered
  // as two pale slabs floating ~55 px above the head.
  const horn = mobsSrc.match(/makePart\(group,parts,'horn'\+side,\[3,6,4\],\[side\*4,(\d+),-1\],\[0,3,0\]/);
  assert.ok(horn, 'the horn makePart call exists');
  const hornPosY = Number(horn[1]);
  const head = mobsSrc.match(/makePart\(group,parts,'head',\[11,10,10\],\[0,(\d+),0\],\[0,(\d+),0\]/);
  assert.ok(head, 'the head makePart call exists');
  const headTopPx = Number(head[1]) + Number(head[2]) + 5; // pos + off + half-height
  const hornBottomPx = hornPosY + 3 - 3; // pos + off - half-height
  assert.ok(hornBottomPx <= headTopPx,
    'horn bottom (' + hornBottomPx + ' px) must be at or below the head top (' + headTopPx + ' px), got horn pos y ' + hornPosY);
  const hornBottomBlocks = hornBottomPx / 16 * 0.93;
  const headTopBlocks = headTopPx / 16 * 0.93;
  assert.ok(hornBottomBlocks <= headTopBlocks,
    'horn bottom ' + hornBottomBlocks.toFixed(2) + ' blocks must overlap head top ' + headTopBlocks.toFixed(2) + ' blocks');
});

// --- Bug 1b: the display distance is 2.6, attack 3.0 ---------------
test('round-38 bug 1 — trial display distance 2.6, attack 3.0, clamp 2.6', () => {
  assert.equal(TRIAL_DISPLAY_DISTANCE, 2.6, 'TRIAL_DISPLAY_DISTANCE is 2.6');
  assert.equal(TRIAL_PERSONAL_SPACE, 2.6, 'TRIAL_PERSONAL_SPACE is 2.6');
  const frostling = trialMeleeSpacing('frostling');
  assert.deepEqual(frostling, {stop: 2.6, attack: 3.0},
    'a trial Frostling fights from stop 2.6 / attack 3.0, got ' + JSON.stringify(frostling));
  // glacier_guardian (base stop 2.35) is raised to the display
  // distance; boreal_sovereign (2.8) and abyss_keeper (3.0) keep
  // their own spacing.
  assert.equal(trialMeleeSpacing('glacier_guardian').stop, 2.6, 'glacier_guardian raised to 2.6');
  assert.equal(trialMeleeSpacing('boreal_sovereign').stop, 2.8, 'boreal_sovereign keeps 2.8');
  assert.equal(trialMeleeSpacing('abyss_keeper').stop, 3.0, 'abyss_keeper keeps 3.0');
  // A wild Frostling keeps its own spacing OUTSIDE a trial.
  assert.deepEqual(winterMeleeSpacing('frostling'), {stop: 1.65, attack: 1.9},
    'wild spacing unchanged outside a trial');
  // The front manager counts a mob as seen-in-front at display + 0.3.
  assert.match(readFileSync('js/trial-front-manager.js', 'utf8'), /dist < 2\.9 && dot >= 0\.9/,
    'the front manager "in front" bound is display 2.6 + 0.3 = 2.9');
  assert.match(coreSrc, /TRIAL_DISPLAY_DISTANCE = 2\.6/, 'the display distance constant is 2.6');
});

// --- Bug 1c: HUD-aware visual — whole mob in frame, above the hotbar
test('round-38 bug 1 — both trial mobs + wild joiner fully visible head-to-toe at 15 s and 30 s, feet above the hotbar', () => {
  const r = doorFight38({grace: true, wild: 1});
  assert.equal(r.syncMismatch, 0, 'the visual group matches the logical position after every substep (no pre-clamp lag)');
  assert.equal(r.subInside26Frac, 0, 'no substep has any mob inside 2.6 blocks');
  assert.ok(r.bothCentralAt15, 'both trial mobs central AND fully visible at 15 s');
  assert.ok(r.bothCentralAt30, 'both trial mobs central AND fully visible at 30 s');
  for (const t of [15, 30]) {
    const s = r.allSamples.find((x) => x.t >= t);
    assert.ok(s, 'a sample exists at ' + t + ' s');
    for (let i = 0; i < s.all.length; i++) {
      const a = s.all[i];
      assert.ok(a, 'mob ' + i + ' is alive at ' + t + ' s');
      assert.equal(a.visibleFrac, 1, 'mob ' + i + ' is 100% in frame at ' + t + ' s (visibleFrac ' + a.visibleFrac + ', d ' + a.d + ', dot ' + a.dot + ')');
      assert.ok(a.feetY <= HOTBAR_TOP, 'mob ' + i + ' feet project at y ' + a.feetY + ' px at ' + t + ' s — above the hotbar top (' + HOTBAR_TOP + ' px), not hidden behind the HUD (d ' + a.d + ')');
      assert.ok(a.hornTopY >= 0, 'mob ' + i + ' horns are in frame at ' + t + ' s (horn top y ' + a.hornTopY + ' px)');
      assert.ok(a.hornGapPx <= 0, 'mob ' + i + ' horns are attached to the head at ' + t + ' s (horn-head gap ' + a.hornGapPx + ' px — negative = overlap, not floating ears)');
      assert.ok(a.d >= 2.4 && a.d <= 3.1, 'mob ' + i + ' is ~3 blocks out at ' + t + ' s (d ' + a.d + ' — nav reads "3 blocks")');
    }
  }
});

// --- Bug 1d: the group sync after the clamp (main.js call site) -----
test('round-38 bug 1 — main.js re-syncs the visual groups right after the clamp', () => {
  assert.match(mainSrc, /clampTrialPersonalSpace\(m, player, w, m\.trialId \|\| game\.adventure\?\.isDungeonActive\?\.?\(\)\)/,
    'main.js passes the trial-fight predicate (trialId OR dungeon active) to the clamp');
  assert.match(mainSrc, /for \(const m of game\.mobs\) m\.syncGroupPosition\?\.?\(\);/,
    'main.js calls syncGroupPosition for every mob right after the clamp, once per substep');
  assert.match(mobsSrc, /syncGroupPosition\(\) \{/,
    'Mob.syncGroupPosition exists');
  // The sync replicates the old update-time set (including the
  // aurora_wisp bob), so the render matches the logical position.
  assert.match(mobsSrc, /this\.group\.position\.set\(this\.x, this\.y \+ \(this\.kind === 'aurora_wisp'/,
    'syncGroupPosition sets the group from the logical x/y/z');
});

// --- Bug 2: the banner is suppressed for the first 12 s of a trial -
function bannerHit(trialAge) {
  // A trial Frostling hits the player from directly behind (dot -1)
  // at a controlled trial age. Returns the toasts that fired.
  const {scene, world, spawn, room, door, ensureChunks} = buildWorld();
  const toasts = [];
  const startedAt = 100 - trialAge;
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false, monsterDefeated() {}, hitFeedback() {},
      isDungeonActive: () => true,
      trialSnapshot: () => ({chapter: 1, wave: 1, startedAt}),
      showAttacker() {}},
    lightAt: lightAt(world),
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: (msg) => toasts.push(msg)}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 100, realTime: 100, combatActive: true,
  };
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = 0; p.pitch = 0; p.health = 24; p.healthCap = 24; p.hunger = 17;
  p.inv[0] = {id: B.toolId(3, 0), n: 1}; p.sel = 0;
  p.spawn = {x: spawn.x, y: spawn.y, z: spawn.z};
  // Directly behind the player: forward is (0,-1) at yaw 0, so behind
  // is +Z, 2.6 blocks out — in reach (attack 3.0), with a clear swing.
  const m = new Mob(game, 'frostling', p.x, p.y + 0.05, p.z + 2.6, {level: 2, trialId: 4242});
  game.mobs = [m];
  const dt = 0.05;
  let hitAt = null;
  for (let t = 0; t < 10; t += dt) {
    game.time = 100 + t;
    game.realTime = 100 + t;
    if (p.dead) break;
    p.update(dt, {fwd: 0, strafe: 0});
    if (m.dead) break;
    ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
    m.update(dt);
    // Keep the mob behind the player: its orbit would walk it around
    // to the front, which is the fight working — but this test is
    // about the banner gate, so the arrival direction is held.
    m.x = p.x; m.z = p.z + 2.6;
    if (p.health < 24 && hitAt === null) hitAt = +t.toFixed(2);
    if (hitAt !== null && t - hitAt > 1) break;
  }
  return {toasts, hitAt, hp: p.health};
}
test('round-38 bug 2 — no "hit you from behind" banner in the first 12 s of a trial', () => {
  // The trigger itself is unchanged: a hit from behind (dot < 0.5)
  // with no LOS warns.
  assert.equal(shouldWarnUnseenAttack(-1, true), true, 'a hit from directly behind warns');
  assert.equal(shouldWarnUnseenAttack(0.9, true), false, 'a hit from the central front does not warn');
  // startTrial records startedAt and trialSnapshot returns it.
  assert.match(adventureSrc, /startedAt:\(typeof game\.realTime/,
    'startTrial records trial.startedAt in the game-realTime base');
  assert.match(adventureSrc, /trialSnapshot\(\)\{ return trial\?\{chapter:trial\.chapter,wave:trial\.wave,startedAt:trial\.startedAt\}:null; \}/,
    'trialSnapshot returns {chapter, wave, startedAt}');
  const young = bannerHit(5);
  assert.ok(young.hitAt !== null, 'the mob lands a real hit from behind at trial age 5 s (HP ' + young.hp + ')');
  assert.ok(!young.toasts.some((t) => t.includes('from behind')),
    'no "from behind" banner at trial age 5 s — the mobs are still arriving (toasts: ' + JSON.stringify(young.toasts) + ')');
  const old = bannerHit(15);
  assert.ok(old.hitAt !== null, 'the mob lands a real hit from behind at trial age 15 s (HP ' + old.hp + ')');
  assert.ok(old.toasts.some((t) => t.includes('hit you from behind')),
    'the banner DOES fire at trial age 15 s — a mob still hitting from behind then has evaded the front-keeping (toasts: ' + JSON.stringify(old.toasts) + ')');
});

// --- Check 3: the hit rate is unchanged with a wild joiner --------
test('round-38 check 3 — wild joiner does NOT accelerate the hit rate (clock untouched)', () => {
  for (const n of [1, 2]) {
    const r = doorFight38({grace: true, wild: n});
    assert.ok(r.avgGap !== null && r.avgGap >= 4.3,
      'wild=' + n + ': the hit rate is unchanged (avg gap ' + r.avgGap + ' s, settled ~4.5 s)');
    assert.ok(r.minGap >= 4.3,
      'wild=' + n + ': no hit lands faster than the 4 s clock + 0.5 s windup floor (min gap ' + r.minGap + ' s)');
    assert.ok(r.deathAtWall !== null && r.deathAtWall >= 100 && r.deathAtWall <= 135,
      'wild=' + n + ': death ' + r.deathAtWall + ' s wall (settled 110-130 s)');
    assert.ok(r.hpAt30 !== undefined && r.hpAt30 >= 17 && r.hpAt30 <= 20,
      'wild=' + n + ': HP ~19 at 30 s (got ' + r.hpAt30 + ')');
    assert.ok(r.hpAt60 !== undefined && r.hpAt60 >= 11 && r.hpAt60 <= 15,
      'wild=' + n + ': HP ~13 at 60 s (got ' + r.hpAt60 + ')');
    assert.ok(r.minDistSub.every((d) => d >= 2.59),
      'wild=' + n + ': every mob (trial + wild) stays >= 2.59 blocks out at every substep (minDistSub ' + JSON.stringify(r.minDistSub.map((d) => +d.toFixed(3))) + ')');
  }
});

// --- Check 12: the PLACE button is a live placement path ----------
test('round-38 check 12 — the PLACE button is a live placement path (not a dead toast)', () => {
  assert.match(indexHtml, /id="tbPlace"/, '#tbPlace exists in index.html');
  assert.match(indexHtml, /#tbPlace\{right:24px;bottom:200px/,
    '#tbPlace is positioned on screen (right:24px; bottom:200px)');
  assert.match(indexHtml, /\.tb\{position:absolute;display:flex/,
    '.tb buttons are display:flex always — NOT hidden on desktop, so a program click can hit PLACE');
  assert.match(indexHtml, /#tbPlace:after\{content:'PLACE'/,
    '#tbPlace is labelled PLACE');
  const touchSrc = readFileSync('js/touch.js', 'utf8');
  assert.match(touchSrc, /hold\('tbPlace',/,
    "touch.js wires hold('tbPlace',...) to the place input (T.right — the right-click / place path)");
  // The Blocks panel toast tells the player to use it.
  assert.match(readFileSync('js/flurry.js', 'utf8'), /Tap PLACE to build/, 'the toast points at the PLACE button');
});
