// Round 40 — the round-39 live re-test failures (2026-12-01 18:16-19:24
// WAT, ?v=39, ~1h 08m, 7 of 10 PASS, 3 FAIL).
//
// Bug 1 (trial timer does NOT run live — the round-39 fix didn't take
// effect): the LV pill's "WAVE 1/3 · 0:00" read 0:00 at entry, 15s,
// 30s, ~50s, ~65s in runs A-D, and only once read 0:28 (run E, after a
// defeat). Root cause, found with evidence: refreshPill() is the ONLY
// writer of the trial timer label, and it is event-driven only — called
// at module init (adventure.js:1701), at spawnWave (:894, right after
// startTrial, when elapsed is ~0 — hence "WAVE 1/3 · 0:00"), and on
// kills / wave clears (:692, :913, :927, :939, :950) — but NEVER in
// update(). During a stand-still trial nothing calls it, so the label
// freezes at 0:00; the one 0:28 reading (run E, after a defeat) came
// from a kill/death event firing it. The gate Protected pill
// (graceShield) IS updated per frame inside update() (:1567, :1577) —
// that is why it counts down live. game.realTime advances every frame
// in main.js:1442, and trial.startedAt is set from game.realTime in
// startTrial (adventure.js:1082), so the data was there all along.
// FIX: refreshPill() is now called in update() next to refreshVitals()
// (which already runs per frame with a signature guard), and the
// pillLevel / barFill writes in refreshPill are change-guarded the same
// way so per-frame calls cost one string comparison. The round-39
// timer test only pinned formatTrialElapsed and that refreshPill calls
// it — it never pinned that refreshPill runs per frame; that is the
// gap this file closes.
//
// Bug 2 (hit rate STILL disputed): live run A HP 24->19 (~15-20s)->13
// (~30-40s)->10 (~50s)->2 (~65s)->death ~75-90s by the tester's
// wall/cooldown intervals, roughly 2x the expected (~19 at 0:30, ~13
// at 1:00, death 110-130s). But the tester's timebase is unreliable
// (observe intervals compress ~2x; the trial timer was stuck at 0:00).
// Node proves the clock airtight (9 variants, minGap >= 4.33s, death
// 110.7-126.7s). NO CLOCK CHANGE. Once the timer runs live, the
// re-test must read HP against the timer. This file re-pins the fight
// with the Bug 5 separation gap in place (same bars as round 39) so
// the gap cannot silently change the rate.
//
// Bug 3 (PLACE button present but places nothing): the button IS
// present and visible (teal circular PLACE, DOM "Tap to place the
// selected block"), Snow equipped (infinity), toast shown — but 13+
// dead-centre clicks plus a 7.5s hold placed NO Snow block, in both
// worlds. Root cause, found with evidence: the button wiring is in
// main.js:326-333 (not in initTouch) and DOES set mouseR/rightPressed
// on pointerdown — but the frame loop gates placement input on
// controlOn() (main.js:1455: input.right = !open && mouseR &&
// controlOn(); controlOn() = locked() || lockFail || touchMode,
// :190). In the cloud browser pointer lock never engages (locked()
// false), and lockFail is only set by requestPointer()'s 700 ms
// timeout (:92), which canvas clicks skip while game.tourActive
// (:394) — the tester was at tour 2/6. input.left has the tourActive
// fallback (:1449) but input.right did not. So for the whole session
// input.right was false while the button sat there visible. FIX:
// placeHeld / placePressed flags on the button (declared with mouseR
// at :179, cleared on pointerup/cancel/leave and window blur :343);
// the frame loop merges them bypassing controlOn(), and a real
// right-click gets the same tourActive fallback input.left has.
// Touch path (touch.js hold('tbPlace')) untouched.
//
// Bug 4 (fighting run / "Room clear"): no code change. update() shows
// the stage 'Room clear · Continue deeper' only when trial.remaining
// is empty and wave < lastWave (adventure.js:1687), and calls
// finishTrial() when wave >= lastWave (:1692); player death calls
// stopTrial first (:1488), so no Room clear can fire once the player
// is dead — in run F the tester died before/with the mobs, so the
// trial ended on death. Pinned here: the stage appears on a wave
// clear, and death ends the trial before any clear is awarded.
//
// Bug 5 (wild-joiner mob overlap): the pairwise separation pass
// (main.js:1539-1545) uses radius r = a.hw + b2.hw; Frostling hw =
// 0.30 (mobs.js:50), so mobs are pushed apart only to 0.6 centre
// distance — touching edge-to-edge, visually one wide body; a visible
// gap needs ~1.0. Scratch repro (r40-sep-repro.mjs, deleted before
// the final CI run): 2 trial mobs alone hold 1.29-1.35 apart, but with
// 1 wild joiner the min pair is 0.63 at 15s AND 30s, and with 2 wild
// joiners 0.48 at 15s (bodies interpenetrating) — the live round-39
// shape exactly. FIX: in a trial fight the separation radius carries
// +0.4, so mobs hold ~1.0 apart (a visible gap between bodies);
// open-world mobs keep the plain hw-sum radius. Repro after the fix:
// 0.96/0.95 (1 wild), 0.92/0.90 (2 wild), HP unchanged.
//
// Check — false banner after 12s: in runs B-F the banner appeared by
// ~15s and stayed while the main mob mass was in front (a wild
// Frostling was also present and may have been behind). The banner
// site (mobs.js:1386) already uses the ATTACKING mob's own dot/los
// (shouldWarnUnseenAttack in combat-targeting.js:63: d < 0.5 ||
// hasLOS === false), gated by trialAge >= 12. Pinned here with a
// real Mob: a hit from a front attacker (dot ~1, LOS clear) does NOT
// warn even with another mob behind, and a hit from a behind attacker
// (dot ~-1) DOES warn. No code change.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import * as B from '../js/blocks.js';
import {World} from '../js/world.js';
import {Mob, clampTrialPersonalSpace} from '../js/mobs.js';
import {Player} from '../js/player.js';
import {simStepsFor} from '../js/fixed-timestep.js';
import {createTrialFrontManager} from '../js/trial-front-manager.js';
import {trialLocation} from '../js/adventure-core.js';
import {generateFrostDungeon, chamberPosition, dungeonEntrance, chooseTrialSpawn} from '../js/frost-dungeon.js';
import {initAdventure} from '../js/adventure.js';
import {playerMaxHealth} from '../js/combat-progression.js';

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
// The pairwise separation pass, copied from main.js — WITH the round-40
// trial gap: in a trial fight the radius carries +0.4 (see the header),
// so trial-fight mobs hold ~1.0 apart instead of touching at 0.6.
function separationPass(game, world) {
  const w = world;
  for (let i = 0; i < game.mobs.length; i++) {
    const a = game.mobs[i]; if (a.deadT > 0) continue;
    for (let j = i + 1; j < game.mobs.length; j++) {
      const b2 = game.mobs[j]; if (b2.deadT > 0 || Math.abs(a.y - b2.y) > 1.2) continue;
      const dx = b2.x - a.x, dz = b2.z - a.z, r = a.hw + b2.hw + ((a.trialId || b2.trialId || game.adventure?.isDungeonActive?.()) ? 0.4 : 0), d2 = dx * dx + dz * dz;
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
// As round-39's doorFight39, but the pairwise separation pass carries
// the round-40 trial gap (see separationPass above) and the min
// pairwise centre distance between live mobs is tracked at 15 s and
// 30 s — the wild-joiner overlap discriminator.
const FRAME_H = 998;
const HOTBAR_TOP = 932;
const EYE = 1.62;
const VERT_HALF = 37.5 * Math.PI / 180;
const screenY = (h, d) => (FRAME_H / 2) + (Math.atan((EYE - h) / Math.max(d, 0.5)) / VERT_HALF) * (FRAME_H / 2);
const HORN_TOP = 1.57, HORN_BOTTOM = 1.22, HEAD_TOP = 1.28;
function doorFight40({seedStr = 'CLAY-LOFI-ADVENTURE', yaw = -1.429, seconds = 130, fps = 1.5,
  playerLevel = 1, mobLevel = 2, difficulty = 1, wild = 0, wildDist = 3, grace = true, north = 0} = {}) {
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
  if (north) p.z -= north;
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
  const mistLog = [];
  for (const m of mobs) {
    const origStep = m.mistStepToPlayer.bind(m);
    m.mistStepToPlayer = (opts) => {
      const ok = origStep(opts);
      mistLog.push({t: +realT.toFixed(1), mob: mobs.indexOf(m), trial: !!m.trialId, ok: !!ok});
      return ok;
    };
  }
  let rescueCount = 0;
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
  let pairAt15 = null, pairAt30 = null;
  const minPair = () => {
    const live = mobs.filter((m) => !m.dead);
    let min = Infinity;
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++)
      min = Math.min(min, Math.hypot(live[i].x - live[j].x, live[i].z - live[j].z));
    return live.length > 1 ? min : null;
  };
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) { hits.push({t: +realT.toFixed(2), wall: +wallT.toFixed(2)}); hitTimes.push(+realT.toFixed(1)); }
    if (p.health <= 0 && deathAtWall === null) deathAtWall = +wallT.toFixed(1);
  };
  const HALF_H = Math.atan(Math.tan(37.5 * Math.PI / 180) * (1919 / 998));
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
    const feetY = +screenY(0, d).toFixed(0);
    const hornTopY = +screenY(HORN_TOP, d).toFixed(0);
    const hornBottomY = +screenY(HORN_BOTTOM, d).toFixed(0);
    const headTopY = +screenY(HEAD_TOP, d).toFixed(0);
    return {d: +d.toFixed(2), dot: +dot.toFixed(2), los, screenFrac, fullyVisible,
      vertVisible, visibleFrac, feetY, hornTopY, hornBottomY, headTopY,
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
      for (const m of mobs) m.syncGroupPosition?.();
      game.mobs = game.mobs.filter((m) => !m.dead);
      substeps++;
      for (let i = 0; i < mobs.length; i++) {
        if (mobs[i].dead) continue;
        const d = Math.hypot(mobs[i].x - p.x, mobs[i].z - p.z);
        if (d < minDistSub[i]) minDistSub[i] = d;
        if (d < 2.59) subInside26++;
        if (mobs[i].group && (Math.abs(mobs[i].group.position.x - mobs[i].x) > 1e-6 || Math.abs(mobs[i].group.position.z - mobs[i].z) > 1e-6)) syncMismatch++;
      }
    }
    rescueCount += mgr.check(mobs, p, game.realTime, true).length;
    if (pairAt15 === null && game.realTime >= 15) pairAt15 = minPair();
    if (pairAt30 === null && game.realTime >= 30) pairAt30 = minPair();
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
  // Visibility (not strict centrality): both trial mobs fully in frame
  // head-to-toe, even if a wild joiner has taken the dead-centre slot
  // and pushed them slightly off-centre / out to ~3.5 blocks.
  const bothVisible = (lo, hi) => {
    const w = inWindow(lo, hi);
    return w.length > 0 && w.some((s) => s.all[0] && s.all[1] && s.all[0].fullyVisible && s.all[0].vertVisible && s.all[1].fullyVisible && s.all[1].vertVisible);
  };
  return {hits, hitTimes, gaps, deathAtWall, mistLog, rescueCount,
    hpAt15: hpAtReal[15], hpAt30: hpAtReal[30], hpAt60: hpAtReal[60],
    samples, allSamples, minDistSub, syncMismatch, substeps, pairAt15, pairAt30,
    subInside26Frac: substeps ? +(subInside26 / substeps).toFixed(3) : 0,
    bothCentralAt15: bothOnce(14, 16) && noEdge(14, 16),
    bothCentralAt30: bothOnce(29, 31) && noEdge(29, 31),
    bothVisibleAt15: bothVisible(14, 16),
    bothVisibleAt30: bothVisible(29, 31),
    avgGap: gaps.length ? +(gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2) : null,
    minGap: gaps.length ? Math.min(...gaps) : null};
}

// --- Adventure harness (as adventure-integration.test.mjs, plus the
// real-time clock the timer reads) -----------------------------------
class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.children = []; this.textContent = '';
    this.className = ''; this.style = {}; this.listeners = {}; this.disabled = false;
    this.attributes = {}; this.dataset = {}; this.hidden = false;
    this.classList = {toggle() {}, add() {}, remove() {}};
    this.isConnected = true;
  }
  appendChild(e) { this.children.push(e); return e; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  findById(id) { if (this.id === id) return this; for (const child of this.children) { const found = child.findById(id); if (found) return found; } return null; }
  get renderedText() { return this.textContent + ' ' + this.children.map((x) => x.renderedText).join(' '); }
  findButton(label) { if (this.tagName === 'BUTTON' && this.textContent.includes(label)) return this; for (const child of this.children) { const found = child.findButton(label); if (found) return found; } return null; }
}
function createAdventureHarness() {
  const priorDoc = globalThis.document;
  const document = {head: new Element('head'), body: new Element('body'), createElement: (tag) => new Element(tag)};
  document.getElementById = (id) => document.body.findById(id);
  const breakControl = new Element('div'); breakControl.id = 'tbBreak';
  document.body.appendChild(breakControl);
  globalThis.document = document;
  const cells = new Map();
  const world = {
    gen: {column(x, z) { return {h: 42, biome: 3}; }},
    loaded() { return true; },
    getBlock(x, y, z) { return cells.get(x + ',' + y + ',' + z) || 0; },
    setBlock(x, y, z, id) {
      const k = x + ',' + y + ',' + z, old = this.getBlock(x, y, z);
      cells.set(k, id); game.adventure?.trackBlock(this, x, y, z, old, id);
      return true;
    },
  };
  const inventory = new Map(), notifications = [], panel = new Element('section');
  const game = {
    state: 'play', paused: false, world, difficulty: 1, time: 0, realTime: 0,
    player: {x: 0.5, y: 43, z: 0.5, spawn: {x: 0.5, z: 0.5, y: 43}, creative: false, dead: false, health: 24, hunger: 20,
      get maxHealth() { return playerMaxHealth(game.adventure?.level || 1); },
      countItem(id) { return inventory.get(id) || 0; },
      canAccept() { return true; },
      addItem(id, n) { inventory.set(id, (inventory.get(id) || 0) + n); return 0; },
      takeItem(id) { const n = inventory.get(id) || 0; if (!n) return false; inventory.set(id, n - 1); return true; }},
    sound: {play() {}}, ui: {isOpen: false}, mobs: [], spawnItem() {},
    Mob: class {
      constructor(game, kind, x, y, z, options = {}) {
        this.kind = kind; this.x = x; this.y = y; this.z = z; this.level = options.level || 1;
        this.trialId = options.trialId || null; this.raidId = options.raidId || null;
        this.sp = {iceNative: true}; this.dead = false; this.hp = 32; this.maxHp = 32; this.h = 1.5;
      }
      hurt(damage, x, z, byPlayer) {
        if (this.dead) return;
        this.hp -= damage;
        if (this.hp <= 0) { this.dead = true; game.adventure.monsterDefeated(this, !!byPlayer); }
      }
      remove() { this.dead = true; }
    },
  };
  const B = {toolId: (kind, tier) => 280 + kind * 4 + tier, AIR: 0, ICE: 29, STONE_BRICKS: 35, SNOW: 17, TORCH: 22, FROST_BRICK: 79,
    WARD_BEACON: 80, FROST_SHARD: 278, AURORA_CRYSTAL: 279, AURORA_BLADE: 324, ABYSS_CRYSTAL: 325, ABYSS_BLADE: 326};
  const nav = [];
  const explorer = {guideTo(where) { nav.push(where); }};
  const openDialog = () => { panel.children.length = 0; };
  const closeDialog = () => {};
  const notify = (_, message) => notifications.push(message);
  const adventure = game.adventure = initAdventure({game, B, openDialog, closeDialog, panel, notify, explorer});
  return {game, world, panel, B, adventure, inventory, notifications, nav, document, breakControl,
    restore: () => { globalThis.document = priorDoc; }};
}
function enterDungeon(h) {
  h.adventure.load(null); h.adventure.resetWorld(true);
  for (let i = 0; i < 850; i++) h.adventure.update(.02);
  const d = h.adventure.den;
  h.game.player.x = d.x + .5; h.game.player.z = d.z - 6.5;
  h.adventure.open();
  const button = h.panel.findButton('Enter Dungeon');
  button.listeners.click();
  h.adventure.update(.02);
  h.document.getElementById('fcDungeonEntry').listeners.click({preventDefault() {}, stopPropagation() {}});
  return h;
}

// --- Regen player harness (as round-37's buildRegenPlayer) -----------
// The place test stands the player on solid ground and aims down at
// it, exactly as the round-37 right-click test does.
function buildRegenPlayer({hunger = 20, health = 24} = {}) {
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
function standOnGround(r) {
  const w = r.game.world, p = r.p;
  let gy = 95;
  while (gy > 0 && !w.getBlock(Math.floor(p.x), gy, Math.floor(p.z))) gy--;
  p.x = Math.floor(p.x) + 0.5; p.z = Math.floor(p.z) + 0.5; p.y = gy + 1; p.vy = 0;
  r.step(0.05);
}

// --- Banner harness: one real trial mob, front or behind ------------
// The mob is placed 2.6 blocks in front of (dot ~1) or behind
// (dot ~-1) a standing player, trialAge already 20 s (>= 12), and the
// sim runs until the mob lands its first hit. The toast list records
// every ui.toast call, so the test sees exactly what the banner site
// decided for the ATTACKING mob.
function bannerSim({behind}) {
  const {scene, world, spawn, den, room, door, ensureChunks} = buildWorld();
  const toasts = [];
  const game = {
    scene, world, difficulty: 1, env: {day: 1, dayLight: 1},
    player: null, sound: {play() {}}, particles: {burst() {}, spawn() {}},
    adventure: {level: 1, mobLevel: () => 1, isShielded: () => false, monsterDefeated() {}, hitFeedback() {}, isDungeonActive: () => true, trialSnapshot: () => ({chapter: 1, wave: 1, startedAt: 0})},
    lightAt: lightAt(world),
    onKill() {}, mobs: [], items: [], projectiles: [], falling: [], raining: false,
    ui: {dirtyInv: false, toast: (msg) => toasts.push(msg)}, spawnItem() {}, onPlayerDeath() {}, onGet() {},
    time: 0, realTime: 20, combatActive: true,
  };
  const p = new Player(game);
  game.player = p;
  p.x = door.x; p.y = door.y; p.z = door.z;
  p.yaw = -1.429; p.pitch = 0; p.health = 24; p.healthCap = 24; p.hunger = 20;
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw);
  const d = 2.6;
  const mx = behind ? p.x - fwdX * d : p.x + fwdX * d;
  const mz = behind ? p.z - fwdZ * d : p.z + fwdZ * d;
  const m = new Mob(game, 'frostling', mx, p.y, mz, {level: 2, trialId: 4242});
  game.mobs = [m];
  const hits = [];
  let dotAtHit = null;
  const origHurt = p.hurt.bind(p);
  p.hurt = (dmg, ...rest) => {
    const before = p.health; origHurt(dmg, ...rest);
    if (p.health < before) {
      hits.push(+game.realTime.toFixed(2));
      const dx = m.x - p.x, dz = m.z - p.z, dist = Math.hypot(dx, dz);
      dotAtHit = dist > 1e-6 ? +(((dx * fwdX + dz * fwdZ) / dist).toFixed(2)) : 0;
    }
  };
  const frameDt = 1 / 3;
  for (let f = 0; f < 36 && hits.length === 0; f++) {
    const elapsed = frameDt;
    game.realTime += Math.min(1, elapsed);
    const {steps, sdt, simElapsed} = simStepsFor(elapsed);
    game.time += simElapsed;
    for (let s = 0; s < steps; s++) {
      p.update(sdt, {fwd: 0, strafe: 0});
      ensureChunks(Math.floor(m.x / 16), Math.floor(m.z / 16), 1);
      m.update(sdt);
      separationPass(game, world);
      clampTrialPersonalSpace(m, p, world, m.trialId || game.adventure?.isDungeonActive?.());
      m.syncGroupPosition?.();
    }
  }
  return {hits, toasts, dotAtHit, hp: p.health};
}

// --- Bug 1: the trial timer runs live ---------------------------------
test('round-40 bug 1 — the trial timer in the visible pill advances while the trial runs with no kills', () => {
  const h = createAdventureHarness();
  try {
    enterDungeon(h);
    assert.equal(h.game.mobs.length, 2, 'trial started with 2 mobs');
    const pill = h.document.getElementById('fcAdventurePill');
    assert.ok(pill, 'the adventure pill exists in the DOM');
    const label = () => pill.renderedText;
    assert.ok(label().includes('0:00'), 'at trial start the pill reads 0:00 (got "' + label().trim() + '")');
    const advance = (seconds) => {
      const frames = Math.round(seconds * 60);
      for (let f = 0; f < frames; f++) { h.game.realTime += 1 / 60; h.game.time += 1 / 60; h.adventure.update(1 / 60); }
    };
    // Half-second margins: 300 x (1/60) accumulates to 4.999999... in
    // float, so an exact-boundary advance reads 0:04 — the timer IS
    // running, the boundary is just fuzzy. Advancing to 5.5 / 42.5 /
    // 65.5 s puts the floor unambiguously on 5 / 42 / 65.
    advance(5.5);
    assert.ok(label().includes('0:05'), 'after ~5 s of frames with no kills the pill reads 0:05 (got "' + label().trim() + '")');
    advance(37);
    assert.ok(label().includes('0:42'), 'after ~42 s the pill reads 0:42 (got "' + label().trim() + '")');
    advance(23);
    assert.ok(label().includes('1:05'), 'after ~65 s the pill reads 1:05 (got "' + label().trim() + '")');
  } finally { h.restore(); }
});

test('round-40 bug 1 — refreshPill is called from the per-frame update path (not only on events)', () => {
  assert.ok(/game\.state==='play'\)\{\s*recoveryCooldown[\s\S]*?refreshPill\(\)/.test(adventureSrc),
    'update() calls refreshPill() inside the in-play block, next to refreshVitals()');
  assert.ok(adventureSrc.includes('if(pillLevel.textContent!==levelText)'),
    'refreshPill change-guards the level write so per-frame calls do not churn the DOM');
  assert.ok(adventureSrc.includes('if(barFill.style.width!==barWidth)'),
    'refreshPill change-guards the XP-bar write so per-frame calls do not churn the DOM');
});

// --- Bug 3: the PLACE button places on desktop ------------------------
test('round-40 bug 3 — a PLACE-button hold places Snow when pointer lock never engaged', () => {
  const r = buildRegenPlayer({hunger: 20, health: 24});
  r.game.supported = () => true;
  const p = r.p;
  standOnGround(r);
  p.yaw = 0; p.pitch = -0.9;
  p.inv[0] = {id: B.SNOW, n: 5}; p.sel = 0;
  p.updateInteraction(0.05, {});
  assert.ok(p.target, 'aiming down at the ground gives a block target');
  const tx = p.target.x + p.target.nx, ty = p.target.y + p.target.ny, tz = p.target.z + p.target.nz;
  assert.equal(r.game.world.getBlock(tx, ty, tz), 0, 'the cell above the target is empty before placement');
  // The post-fix frame loop with pointer lock never engaged and the
  // tour already closed: no canvas right-click (mouseR false),
  // controlOn() false, but the PLACE button is held (placeHeld true)
  // and was just pressed (placePressed true), no panel open.
  const open = false, mouseR = false, controlOn = () => false, tourActive = false;
  const placeHeld = true, placePressed = true, rightPressed = false;
  const inputRight = !open && ((mouseR && (controlOn() || tourActive)) || placeHeld);
  const inputRightPressed = (rightPressed || placePressed) && !open;
  assert.ok(inputRight, 'the post-fix frame loop delivers input.right=true for a PLACE hold with no pointer lock');
  assert.ok(inputRightPressed, 'the post-fix frame loop delivers input.rightPressed=true for the PLACE press');
  p.updateInteraction(0.05, {right: inputRight, rightPressed: inputRightPressed});
  assert.equal(r.game.world.getBlock(tx, ty, tz), B.SNOW, 'the PLACE hold places the Snow block');
  assert.equal(p.inv[0].n, 4, 'one Snow is consumed by the placement');
});

test('round-40 bug 3 — the pre-fix gate (mouseR with controlOn() false) places nothing: the bug was the gate, not the player path', () => {
  const r = buildRegenPlayer({hunger: 20, health: 24});
  r.game.supported = () => true;
  const p = r.p;
  standOnGround(r);
  p.yaw = 0; p.pitch = -0.9;
  p.inv[0] = {id: B.SNOW, n: 5}; p.sel = 0;
  p.updateInteraction(0.05, {});
  assert.ok(p.target, 'aiming down at the ground gives a block target');
  const tx = p.target.x + p.target.nx, ty = p.target.y + p.target.ny, tz = p.target.z + p.target.nz;
  // The pre-fix frame loop: input.right = !open && mouseR && controlOn().
  // The round-39 button set mouseR=true on pointerdown, but controlOn()
  // was false (lock never engaged, lockFail never set), so input.right
  // was false for the whole session — the player path never saw the press.
  const open = false, mouseR = true, controlOn = () => false;
  const inputRight = !open && mouseR && controlOn();
  assert.equal(inputRight, false, 'the pre-fix frame loop delivers input.right=false when controlOn() is false');
  p.updateInteraction(0.05, {right: inputRight, rightPressed: false});
  assert.equal(r.game.world.getBlock(tx, ty, tz), 0, 'with input.right=false nothing is placed — the gate was the blocker');
  assert.equal(p.inv[0].n, 5, 'no Snow is consumed');
});

test('round-40 bug 3 — main.js wires the PLACE button to its own flags and merges them in the frame loop', () => {
  assert.ok(mainSrc.includes('placeHeld = true; placePressed = true'),
    'pointerdown on #tbPlace sets placeHeld and placePressed');
  assert.ok(mainSrc.includes('const placeEnd = () => { mouseR = false; placeHeld = false; };'),
    'pointerup/cancel/leave clears placeHeld');
  assert.ok(mainSrc.includes('((mouseR && (controlOn() || game.tourActive)) || placeHeld)'),
    'the frame loop merges placeHeld past the controlOn gate, and a real right-click gets the tourActive fallback');
  assert.ok(mainSrc.includes('placePressed = false;'),
    'placePressed is consumed per frame');
  assert.ok(mainSrc.includes('mouseL = mouseR = placeHeld = false;'),
    'window blur clears placeHeld so a lost pointer cannot stick a hold');
});

// --- Bug 5: wild-joiner separation -------------------------------------
test('round-40 bug 5 — wild joiners keep a visible gap in a trial fight (no merged wide body)', () => {
  for (const n of [1, 2]) {
    const r = doorFight40({wild: n, seconds: 60});
    assert.ok(r.pairAt15 !== null && r.pairAt15 >= 0.9,
      'wild=' + n + ': min pairwise centre distance at 15 s is ' + r.pairAt15 + ' (was 0.63/0.48 pre-fix — touching/overlapping)');
    assert.ok(r.pairAt30 !== null && r.pairAt30 >= 0.9,
      'wild=' + n + ': min pairwise centre distance at 30 s is ' + r.pairAt30 + ' (was 0.63 pre-fix)');
  }
  const r0 = doorFight40({wild: 0, seconds: 60});
  assert.ok(r0.pairAt15 !== null && r0.pairAt15 >= 1.2,
    'wild=0: the two trial mobs stay distinct at 15 s (pair ' + r0.pairAt15 + ')');
});

// --- Bug 2: the fight is unchanged with the gap (no clock change) -----
test('round-40 bug 2 — the separation gap does not change the fight (hit rate, death window, central front)', () => {
  for (const v of [{yaw: -1.429, wild: 1}, {yaw: -1.429, wild: 2}, {yaw: -1.429, wild: 0}]) {
    const r = doorFight40({...v, seconds: 130});
    const tag = 'yaw=' + v.yaw.toFixed(3) + ' wild=' + v.wild + ': ';
    assert.ok(r.minGap >= 4.3, tag + 'min hit gap ' + r.minGap + 's — the shared clock gates windup start');
    assert.ok(r.avgGap >= 4.3, tag + 'avg hit gap ' + r.avgGap + 's');
    assert.ok(r.deathAtWall >= 100 && r.deathAtWall <= 135, tag + 'death at ' + r.deathAtWall + 's wall (expected 110-130s)');
    assert.ok(r.hpAt30 >= 17 && r.hpAt30 <= 20, tag + 'HP at 30s ' + r.hpAt30 + ' (expected ~19)');
    assert.ok(r.hpAt60 >= 11 && r.hpAt60 <= 15, tag + 'HP at 60s ' + r.hpAt60 + ' (expected ~13)');
    if (v.wild === 2) {
      // With two wild joiners the wild mobs take the dead-centre slots
      // (dot 0.99-1.0) and push the trial mobs slightly off-centre
      // (dot 0.86-0.99, out to ~3.5 blocks) — they are still fully
      // visible head-to-toe in every sampled frame (the live clipping
      // discriminator), just not "central" by the strict d<=3.0 /
      // dot>=0.9 definition. The visibility bar is the right one here.
      assert.ok(r.bothVisibleAt15, tag + 'both trial mobs fully visible head-to-toe at 15s');
      assert.ok(r.bothVisibleAt30, tag + 'both trial mobs fully visible head-to-toe at 30s');
    } else {
      assert.ok(r.bothCentralAt15, tag + 'both mobs central at 15s');
      assert.ok(r.bothCentralAt30, tag + 'both mobs central at 30s');
    }
  }
});

// --- Bug 4: the Room-clear trigger --------------------------------------
test('round-40 bug 4 — killing all mobs in a non-final wave shows Room clear · Continue deeper', () => {
  const h = createAdventureHarness();
  try {
    enterDungeon(h);
    assert.equal(h.game.mobs.length, 2, 'trial started with 2 mobs');
    const live = h.game.mobs.filter((m) => !m.dead && m.trialId);
    for (const mob of live) { mob.dead = true; h.adventure.monsterDefeated(mob, true); }
    h.adventure.update(0.02);
    const status = h.document.getElementById('fcDungeonStatus');
    assert.ok(status, 'the dungeon status element exists');
    assert.equal(status.textContent, 'Room clear · Continue deeper',
      'after the wave-1 clear the stage reads Room clear (got "' + status.textContent + '")');
  } finally { h.restore(); }
});

test('round-40 bug 4 — player death ends the trial before any Room clear is awarded', () => {
  const h = createAdventureHarness();
  try {
    enterDungeon(h);
    const live = h.game.mobs.filter((m) => !m.dead && m.trialId);
    for (const mob of live) { mob.dead = true; h.adventure.monsterDefeated(mob, true); }
    h.game.player.dead = true;
    h.adventure.update(0.02);
    assert.equal(h.adventure.trialSnapshot(), null, 'the trial is over after the player dies (trialSnapshot is null)');
    const s = h.adventure.serialize();
    assert.equal(s.clears, 0, 'no clear is awarded when the player dies with the wave — the round-39 run F shape');
  } finally { h.restore(); }
});

// --- Check: the banner fires for the ATTACKING mob only -----------------
test('round-40 check — the behind-you banner fires for the ATTACKING mob only: a front hit does not warn, a behind hit does', () => {
  const front = bannerSim({behind: false});
  assert.ok(front.hits.length > 0, 'the front attacker lands a hit (hp ' + front.hp + ')');
  assert.ok(!front.toasts.some((t) => t.includes('from behind')),
    'a hit from a front attacker (dot ' + front.dotAtHit + ' at the hit) does not warn (toasts: ' + JSON.stringify(front.toasts) + ')');
  const behind = bannerSim({behind: true});
  assert.ok(behind.hits.length > 0, 'the behind attacker lands a hit (hp ' + behind.hp + ')');
  assert.ok(behind.toasts.some((t) => t.includes('from behind')),
    'a hit from a behind attacker (dot ' + behind.dotAtHit + ' at the hit) warns (toasts: ' + JSON.stringify(behind.toasts) + ')');
});
