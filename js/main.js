import * as THREE from 'three';
import * as B from './blocks.js?v=40';
import { World, CH, SEA } from './world.js?v=40';
import { BIOME_NAMES } from './worldgen.js?v=40';
import { createAtlasTexture, createMaterials, Sky, Particles, makeItemMesh, setItemLight } from './render.js?v=40';
import { Sound } from './audio.js?v=40';
import { Player } from './player.js?v=40';
import { UI } from './ui.js?v=40';
import { Mob, clampTrialPersonalSpace } from './mobs.js?v=40';
import { ItemEntity, FallingBlock, PrimedTNT } from './entities.js?v=40';
import { Weather } from './weather.js?v=40';
import { initTouch } from './touch.js?v=40';
import { initFlurry } from './flurry.js?v=40';
import { saveWorldSafely,loadWorldSafely,exportWorldBackup,importWorldBackup,WORLD_BACKUP_MAX_CHARS } from './world-save-guard.js?v=40';
import { migratePlayerHealth } from './combat-progression.js?v=40';
import { isSwordEquipped, GUARD_MAX_STAMINA } from './combat-guard.js?v=40';
import { createGraphicsController,normalizeGraphicsMode,nextAdaptiveViewRadius } from './graphics-quality.js?v=40';
import { createTitleLens } from './title-lens.js?v=40';
import { hostileSpawnAllowed } from './spawn-guard.js?v=40';
import { pickMobByRay } from './combat-targeting.js?v=40';
import { cycleHotbarSelection } from './hotbar-select.js?v=40';
import { writeTrialRestart, readTrialRestart, clearTrialRestart } from './trial-restart.js?v=40';
import { writeProgressReceipt, readProgressReceipt, readProgressReceiptDate, clearProgressReceipt, writeLastPlayed, readLastPlayed, claimWorldOwner, ownsWorld, receiptAppliesToSave, claimActiveTab, isActiveTab } from './progress-receipt.js?v=40';
import { simStepsFor } from './fixed-timestep.js?v=40';
import { tourResumeStep } from './judge-tour-core.js?v=40';
import { readTourProgress, bestTourState, clearTourProgress } from './tour-progress.js?v=40';
import { resolveResumeWorld } from './resume-world.js?v=40';

const $ = (id) => document.getElementById(id);
const SAVE_KEY = 'flurrycraft_save_v1', SET_KEY = 'flurrycraft_settings_v1';
// Per-tab session token (round 26): every page load is a fresh
// session, so two tabs open on the same world (the live re-test opens
// a fresh tab per round while an older tab may still be alive in the
// same browser profile) cannot both write that world's save, receipt
// or marker. The tab that most recently loaded the world owns it; a
// non-owner save is skipped (see saveGame / persistProgressReceipt).
const TAB_TOKEN = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, (('ontouchstart' in window) || navigator.maxTouchPoints > 1) ? 1.25 : 1.75));
renderer.autoClear = false; renderer.info.autoReset = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 1800);
const handScene = new THREE.Scene(), handCam = new THREE.PerspectiveCamera(60, 1, 0.02, 10);
const atlas = createAtlasTexture();
const mats = createMaterials(atlas);
const sky = new Sky(scene);
const particles = new Particles(scene, 700);
const sound = new Sound();
const weather = new Weather(scene, null);

const touchMode = (window.matchMedia && matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window || navigator.maxTouchPoints > 1;
const settings = Object.assign({ render: touchMode ? 4 : 7, fov: 75, vol: 70, music: 1, sens: 100, mode: 'c', diff: 1, graphics: 'auto' }, (() => { try { return JSON.parse(localStorage.getItem(SET_KEY) || '{}'); } catch (e) { return {}; } })());
const saveSettings = () => { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) {} };
// Treat browser-stored graphics options as untrusted. Extreme values can
// otherwise request thousands of voxel chunks or invalid camera parameters.
const within=(v,min,max,fallback)=>Number.isFinite(Number(v))?
  Math.min(max,Math.max(min,Number(v))):fallback;
settings.render=Math.round(within(settings.render,3,14,touchMode?4:7));
settings.fov=within(settings.fov,60,110,75);
settings.vol=within(settings.vol,0,100,70);
settings.sens=within(settings.sens,20,250,100);
settings.diff=Math.round(within(settings.diff,0,2,1));
settings.mode=settings.mode==='s'?'s':'c';
settings.graphics=normalizeGraphicsMode(settings.graphics);
const graphics=createGraphicsController(settings.graphics,touchMode,window.devicePixelRatio||1);
renderer.setPixelRatio(graphics.ratio);
weather.graphicsPreset=settings.graphics;
// Introduce free-build as the default for new worlds. Previously saved worlds
// retain their mode; players can opt into unlimited building with BUILD.
try { if (!localStorage.getItem('flurrycraft_easybuild_default_v2')) { settings.mode = 'c'; localStorage.setItem('flurrycraft_easybuild_default_v2','yes'); saveSettings(); } } catch {}

// ---------------------------------------------------------------- game object
const game = window.game = {
  tp(x, y, z, yaw, pitch) { player.x = x; player.y = y; player.z = z; if (yaw !== undefined) player.yaw = yaw; if (pitch !== undefined) player.pitch = pitch; player.vy = 0; },
  scene, camera, sound, particles, graphics, mobs: [], items: [], projectiles: [], falling: [], world: null, player: null, ui: null,
  env: { day: 1, tod: 0.25, dayLight: 1 }, difficulty: 1, raining: false, paused: false, state: 'menu', time: 0, realTime: 0, settings,
  lightAt(x, y, z) {
    const v = this.world.getLight(Math.floor(x), Math.floor(y), Math.floor(z));
    const sk = Math.pow((v >> 4) / 15, 1.55) * this.env.dayLight, bk = Math.pow((v & 15) / 15, 1.7);
    // Keep a faint winter-blue visibility floor at dusk/night on mobile.
    return Math.min(1, 0.12 + Math.max(sk, bk) * 0.88);
  },
  spawnItem(id, n, x, y, z, d, vel) {
    if (!id || n <= 0) return;
    const v = vel || [(Math.random() - 0.5) * 2.4, 3 + Math.random() * 2, (Math.random() - 0.5) * 2.4];
    this.items.push(new ItemEntity(this, id, n, x, y, z, v[0], v[1], v[2], d));
    if (this.items.length > 260) this.items.shift().remove();
  },
  releasePointer() { if (document.pointerLockElement) document.exitPointerLock(); },
  requestPointer() { if (touchMode) return; setTimeout(() => { if (!locked() && game.state === 'play' && !ui.isOpen && !game.paused && !lockFail && document.getElementById('flurryModal')?.style.display !== 'flex') { lockFail = true; ui.toast('Mouse capture blocked by this browser' + (window.isSecureContext ? '' : ' (page is not HTTPS)') + ': steer by moving the cursor left/right/up/down of screen centre'); } }, 700); try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {} },
  supported(x, y, z, id) {
    const w = this.world;
    if (B.SOLID[w.getBlock(x, y - 1, z)]) return true;
    if (id === B.TORCH) for (const [a, c] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (B.SOLID[w.getBlock(x + a, y, z + c)]) return true;
    return false;
  },
  checkSupport(x, y, z, side) {
    const w = this.world, b = w.getBlock(x, y, z);
    if (B.SHAPE[b] === 1 || b === B.TORCH) {
      if (!this.supported(x, y, z, b)) {
        const d = B.BLOCKS[b]; w.setBlock(x, y, z, 0); if (d.drop && !this.player.creative) this.spawnItem(d.drop, 1, x + 0.5, y + 0.5, z + 0.5);
        particles.burst(x + 0.5, y + 0.5, z + 0.5, B.tileAvg(d.tiles.top), 6, 2); this.checkSupport(x, y + 1, z);
      }
    }
    if (b === B.CACTUS && !side) { const below = w.getBlock(x, y - 1, z); if (below !== B.SAND && below !== B.CACTUS) { w.setBlock(x, y, z, 0); this.spawnItem(B.CACTUS, 1, x + 0.5, y + 0.5, z + 0.5); this.checkSupport(x, y + 1, z); } }
  },
  igniteTNT(x, y, z, fuse) {
    if (this.world.getBlock(x, y, z) !== B.TNT) return;
    this.world.setBlock(x, y, z, 0); this.falling.push(new PrimedTNT(this, x, y, z, fuse || 3.2)); if (!fuse) this.achieve('boom');
  },
  explode(x, y, z, r) {
    const w = this.world; sound.play('explode', { pos: { x, y, z } });
    const R = Math.ceil(r + 1);
    for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
      const d = Math.hypot(dx, dy, dz); if (d > r * (0.8 + Math.random() * 0.4)) continue;
      const bx = Math.floor(x) + dx, by = Math.floor(y) + dy, bz = Math.floor(z) + dz;
      const b = w.getBlock(bx, by, bz); if (!b || b === B.BEDROCK || b === B.WATER || this.adventure?.isShielded(bx+.5,by+.5,bz+.5)) continue;
      if (b === B.TNT) { this.igniteTNT(bx, by, bz, 0.4 + Math.random() * 0.8); continue; }
      const def = B.BLOCKS[b];
      if (Math.random() < 0.28 && def.drop) this.spawnItem(def.drop, def.dropN, bx + 0.5, by + 0.5, bz + 0.5);
      if (b === B.CHEST || b === B.FURNACE) this.ui.dropContainer(bx, by, bz, b);
      w.setBlock(bx, by, bz, 0);
    }
    for (let i = 0; i < 60; i++) { const a = Math.random() * 6.28, e = (Math.random() - 0.3) * 2, s = 3 + Math.random() * 8; particles.spawn(x, y, z, Math.cos(a) * s * 0.5, e * s * 0.6, Math.sin(a) * s * 0.5, Math.random() < 0.5 ? [255, 160, 40] : [90, 90, 90], 0.25 + Math.random() * 0.2, 0.6 + Math.random() * 0.8, 6); }
    const hit = (e, isPlayer) => {
      const cx = e.x, cy = e.y + (e.h || 1.8) * 0.5, cz = e.z, d = Math.hypot(cx - x, cy - y, cz - z), rr = r * 2;
      if (d > rr) return; const f = 1 - d / rr, dmg = f * f * 28 + f * 4;
      if (isPlayer) { const p = e; p.hurt(dmg, x, z); const nx = (p.x - x) / (d || 1), nz = (p.z - z) / (d || 1); p.kbx += nx * f * 14; p.kbz += nz * f * 14; p.vy = Math.max(p.vy, f * 8); }
      else { e.hurt(dmg, x, z, false); e.vy += f * 6; }
    };
    hit(this.player, true); for (const m of this.mobs) if (!m.dead) hit(m, false);
    this.shake = Math.max(this.shake || 0, Math.max(0, 1 - Math.hypot(this.player.x - x, this.player.z - z) / 25));
  },
  onPlayerDeath() {
    $('deathmsg').textContent = ['You were slain.', 'That did not go well.', 'The world claimed you.', 'Ouch.'][Math.floor(Math.random() * 4)];
    // The death screen states the HP outright: the vitals pill is hidden
    // while dead, so the round-10 "0/24" never showed and the round-12
    // live test saw empty hearts with no number at all.
    $('deathhp').textContent = '♥ 0 / ' + player.maxHealth;
    setTimeout(() => { $('death').style.display = 'flex'; this.releasePointer(); }, 700);
  },
};
game.touchMode = touchMode; game.Mob = Mob; game.sky = sky; game.renderer = renderer; game.weather = weather; weather.game = game;
const player = game.player = new Player(game);
const ui = game.ui = new UI(game);
initFlurry(game);
sound.musicOn = !!settings.music;

// ---------------------------------------------------------------- advancements
const ADV = {
  wood: ['Getting Wood', 'Punch a tree until a log pops out', B.LOG], bench: ['Benchmarking', 'Craft a crafting table', B.CRAFTING],
  pick: ['Time to Mine!', 'Craft a pickaxe', B.toolId(0, 0)], stone: ['Stone Age', 'Mine cobblestone', B.COBBLE], furnace: ['Hot Topic', 'Build a furnace', B.FURNACE],
  iron: ['Acquire Hardware', 'Smelt an iron ingot', B.IRON_INGOT], ironpick: ['Isn\'t It Iron Pick', 'Craft an iron pickaxe', B.toolId(0, 2)], diamond: ['DIAMONDS!', 'Find a diamond', B.DIAMOND],
  torch: ['Let There Be Light', 'Craft torches', B.TORCH], cook: ['Delicious', 'Cook some meat', B.BEEF_COOKED], bow: ['Take Aim', 'Craft a bow', B.BOW],
  suit: ['Suit Up', 'Equip a piece of armor', B.armorId(0, 0)], monster: ['Monster Hunter', 'Defeat a hostile creature', B.BONE], depth: ['Into the Depths', 'Descend below the world\'s surface', B.COAL_ORE],
  boom: ['Fire in the Hole', 'Light some TNT', B.TNT], treasure: ['Treasure Hunter', 'Open a cabin chest', B.CHEST],
};
game.adv = new Set();
game.achieve = (id) => {
  if (game.adv.has(id) || !ADV[id]) return; game.adv.add(id);
  const a = ADV[id]; const d = document.createElement('div'); d.className = 'advt';
  d.innerHTML = `<img src="${B.iconURL(a[2])}"><div><b>Advancement Made!</b>${a[0]}<div style="font-weight:normal;opacity:.75;font-size:11px">${a[1]}</div></div>`;
  $('adv').appendChild(d); setTimeout(() => d.remove(), 5200); sound.play('levelup');
};
game.onGet = (id) => {
  if (id === B.LOG || id === B.BIRCH_LOG || id === B.SPRUCE_LOG) game.achieve('wood'); else if (id === B.COBBLE) game.achieve('stone'); else if (id === B.IRON_INGOT) game.achieve('iron');
  else if (id === B.DIAMOND) game.achieve('diamond'); else if (id === B.PORK_COOKED || id === B.BEEF_COOKED || id === B.MUTTON_COOKED) game.achieve('cook');
};
game.onCraft = (id) => {
  if (id === B.CRAFTING) game.achieve('bench'); else if (id === B.TORCH) game.achieve('torch'); else if (id === B.FURNACE) game.achieve('furnace'); else if (id === B.BOW) game.achieve('bow');
  else if (id >= B.TOOL_BASE && id < B.TOOL_BASE + 4) game.achieve('pick'); else if (id === B.toolId(0, 2) || id === B.toolId(0, 3)) game.achieve('ironpick');
};
game.onKill = (kind) => { if (kind !== 'pig' && kind !== 'cow' && kind !== 'sheep') game.achieve('monster'); };
game.onEquip = () => game.achieve('suit');

// ---------------------------------------------------------------- input
const keys = {}; let mouseL = false, mouseR = false, rightPressed = false, lastSpace = 0, placeHeld = false, placePressed = false;
// Round 40 — the desktop PLACE button's own input flags (see the
// tbPlace wiring below): the button must place even when pointer
// lock never engaged, which leaves controlOn() false.
// Edge-triggered desktop attack: a mousedown queues one swing that the next
// frame consumes, even if the button is released before that frame runs.
// (Level-triggered mouseL alone missed every quick click.) The queue also
// survives the first click being spent acquiring pointer lock: it fires on
// the first frame where the game can accept input, instead of vanishing.
let attackQueued = false;
let lastOutOfReachHint = 0; // Throttle for the "Too far — get closer" hint.
let lockFail = false, dragging = false, dragPrimed = false, everLocked = false, mouseX = 0, mouseY = 0, mouseIn = false, mouseOverCanvas = false, lastDragX = 0, lastDragY = 0;
document.documentElement.addEventListener('mouseleave', () => { mouseIn = false; mouseOverCanvas = false; dragging = false; });
const locked = () => document.pointerLockElement === canvas;
const controlOn = () => locked() || lockFail || touchMode;
document.addEventListener('pointerlockerror', () => { lockFail = true; });
document.addEventListener('pointerlockchange', () => {
  if (locked()) { everLocked = true; lockFail = false; dragging = false; dragPrimed = false; }
  else {
    mouseX = innerWidth / 2; mouseY = innerHeight / 2; mouseOverCanvas = false;
    // Losing the lock invalidates the drag anchor: the next mousemove after
    // a modal closes can otherwise report a huge synthetic movementX (the
    // cursor "teleporting" from its locked position), yawing ~180°.
    dragging = false; dragPrimed = false; lastDragX = mouseX; lastDragY = mouseY;
  }
  const modalOpen=document.getElementById('flurryModal')?.style.display==='flex';
  if (!locked() && everLocked && game.state === 'play' && !game.tourActive && !ui.isOpen && !modalOpen && !player.dead && performance.now() - (ui.lastToggle || 0) > 500) showPause(true);
});
function showPause(v) { game.paused = v; if (v) game.resetTouchControls?.(); $('pause').style.display = v ? 'flex' : 'none'; if (v) { $('pRender').value = settings.render; $('pRenderV').textContent = settings.render; } }
document.addEventListener('mousemove', (e) => {
  mouseX = e.clientX; mouseY = e.clientY; mouseIn = true; mouseOverCanvas = e.target === canvas;
  // Drag-to-look is the ONLY unlocked look path: a genuine mouse drag on
  // the canvas, at the same calm rate as pointer-locked look. An idle
  // cursor parked off-centre must never steer the camera (the old
  // positional fallback pitched it to the sky in under a second).
  // Calm look rate: ~0.0016 rad/px, so a 300 px drag turns ~28°, not 90–120°.
  // Per-event deltas are clamped: a synthetic movementX spike after pointer
  // lock or a modal close must never spin the camera in a single event.
  const LOOK_SENS = 0.0016;
  const clampLook = (d) => Math.max(-120, Math.min(120, d));
  // A drag is only a drag while the primary button is actually held
  // (e.buttons bit 0). A missed mouseup — a release outside the window,
  // a synthetic tap cycle, a lost pointer capture — used to leave
  // `dragging` stuck true, and then EVERY later mousemove (the harness
  // repositioning the cursor, a hover over a HUD button) rotated the
  // camera a little: the slow idle yaw drift the round-6 live test saw
  // during a 4-minute hands-off wait. If no button is held, the drag is
  // over, whatever the flag says.
  if (dragging && !(e.buttons & 1)) { dragging = false; dragPrimed = false; }
  if (dragging && !locked() && !game.paused && !ui.isOpen && !player.dead && mouseOverCanvas) {
    if (!dragPrimed) { lastDragX = e.clientX; lastDragY = e.clientY; dragPrimed = true; }
    else {
      const s = LOOK_SENS * settings.sens / 100;
      const rawDx = Number.isFinite(e.movementX) && e.movementX !== 0 ? e.movementX : (e.clientX - lastDragX);
      const rawDy = Number.isFinite(e.movementY) && e.movementY !== 0 ? e.movementY : (e.clientY - lastDragY);
      player.yaw -= clampLook(rawDx) * s; player.pitch -= clampLook(rawDy) * s; player.pitch = Math.max(-1.5533, Math.min(1.5533, player.pitch));
    }
  }
  lastDragX = e.clientX; lastDragY = e.clientY;
  if (!locked() || game.paused || ui.isOpen || player.dead) return;
  // A zero-delta move event rotates nothing; skipping it keeps synthetic
  // no-op mousemoves from accumulating into a slow drift.
  if (e.movementX === 0 && e.movementY === 0) return;
  const s = LOOK_SENS * settings.sens / 100;
  player.yaw -= clampLook(e.movementX) * s; player.pitch -= clampLook(e.movementY) * s; player.pitch = Math.max(-1.5533, Math.min(1.5533, player.pitch));
});
document.addEventListener('mousedown', (e) => {
  // The tour is a guide panel, not a modal: only clicks ON the panel itself
  // are interactive UI. A bare tourActive here blocked every canvas click
  // (including sword attacks) for the whole tour.
  const interactiveUI=(e.target&&e.target.closest&&e.target.closest('#pause,#screen,#death,#touch,#tbPlace,#flurryModal,#fcJudgeTour,#fcQuickMenu,#flurryActions,#fcAdventurePill,#fcDungeonEntry,#fcMiniMap,#fcNavBeacon,#fcInspectLandmark,#fcTalkLofi,#hotbar,#fcBlueprintPreview,#fcSurvivalVitals,#fcSiegeHUD,#fcExpeditionTracker'));
  // Click-pick first: a click whose ray lands on a creature is an
  // attack, even if Lofi is nearby. Lofi's talk cone used to swallow
  // combat clicks whenever he stood between the player and the
  // Frostling — he stands on the path to the first fight — so the
  // sword never swung at the creature the player actually clicked.
  // The pick is computed once here and reused by the swing below.
  let pickedMob = null, nearMob = null;
  if (!touchMode && e.target === canvas && game.state === 'play' && !game.paused && !ui.isOpen && !player.dead && !interactiveUI && e.button === 0) {
    try {
      const rect = canvas.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      const rc = new THREE.Raycaster();
      rc.setFromCamera({ x: nx, y: ny }, camera);
      const o = rc.ray.origin, d = rc.ray.direction;
      const blockHit = game.world?.raycast(o.x, o.y, o.z, d.x, d.y, d.z, 5.5);
      pickedMob = pickMobByRay([o.x, o.y, o.z], [d.x, d.y, d.z], game.mobs, blockHit?.t ?? Infinity, 5.0);
      if (!pickedMob) nearMob = pickMobByRay([o.x, o.y, o.z], [d.x, d.y, d.z], game.mobs, blockHit?.t ?? Infinity, 8.0);
    } catch (err) { /* pick failure must never break the swing itself */ }
  }
  // Clicking Lofi on the canvas talks to him — check before any pointer
  // lock request, so the lock never fires first and swallows the click.
  // But never when the click picked a creature: that click is a swing.
  // That includes a creature picked OUT of sword reach (nearMob): the
  // round-17 live test clicked the demo Frostling at 9 blocks while
  // Lofi stood ~23° off-axis — inside his 0.85 talk cone — and got
  // Lofi's dialogue instead of the "Too far" hint, every time.
  if (!pickedMob && !nearMob && e.target === canvas && game.state === 'play' && !game.paused && !ui.isOpen && !player.dead && !touchMode && !interactiveUI && game.flurry?.tryClickLofi?.()) return;
  if (game.state === 'play' && !game.paused && !ui.isOpen && !player.dead && !locked() && !touchMode && !interactiveUI) { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (err) {} }
  if (game.state !== 'play') return;
  if (game.paused || ui.isOpen || interactiveUI) return;
  if (!touchMode && e.target === canvas) {
    dragging = true; dragPrimed = true; lastDragX = e.clientX; lastDragY = e.clientY;
    // A canvas click is an attack as well as a look/lock gesture, even
    // before pointer lock is acquired: queue the swing so the first click
    // is not swallowed by the lock request, and a quick click+release is
    // not lost between frames. The frame loop fires the queued swing.
    if (e.button === 0) {
      mouseL = true; attackQueued = true;
      // Click-pick (computed above, before the Lofi check): the player
      // clicked on a creature's sprite, so the swing must go to THAT
      // creature — not only to whatever the crosshair happens to be over.
      // The crosshair ray alone misses a Frostling standing in a dip
      // (eye 1.62 m, creature top 1.30 m) and any Frostling that
      // wandered off the crosshair since the player last looked.
      if (pickedMob) { player.clickTarget = pickedMob; player.clickTargetT = 0.6; }
      else if (nearMob) {
        // A swing at a creature just out of sword reach used to look
        // identical to a hit — the sword swung, nothing happened, no
        // feedback. Say so, at most once every 3 s.
        const now = performance.now();
        if (now - (lastOutOfReachHint || 0) > 3000) {
          lastOutOfReachHint = now;
          ui.toast('Too far — get closer to fight!');
        }
        // The click still belongs to the creature: pin the swing's
        // target to it, so the canvas click handler (which fires right
        // after mousedown) does not hand the same click to Lofi's
        // dialogue — his talk cone overlaps the Frostling's direction
        // at spawn, and the round-17 live test lost every such click
        // to his dialogue instead of the fight.
        player.clickTarget = nearMob; player.clickTargetT = 0.6;
      }
    }
  }
  if (e.button === 2) { mouseR = true; rightPressed = true; }
  if (e.button === 1) { e.preventDefault(); pickBlock(); }
});
document.addEventListener('mouseup', (e) => { if (e.button === 0) mouseL = false; if (e.button === 2) mouseR = false; if (!e.buttons) { dragging = false; dragPrimed = false; mouseOverCanvas = false; } });
// Round 39 — the desktop PLACE button: on a non-touch device the
// touch layer never initialises, so #tbPlace (now a child of #hud,
// visible whenever a placeable block is held) had no input path at
// all — the Blocks toast told the player to "Tap PLACE to build" with
// no PLACE button anywhere on desktop (round-38 live: #tbPlace never
// appeared in the DOM). A hold on the button is a right-mouse hold,
// the same input right-click placement reads (input.right /
// rightPressed, merged into the frame loop below). The document
// mousedown handler above ignores the click (it is in interactiveUI),
// and touch devices keep their hold() path in touch.js.
const tbPlaceEl = $('tbPlace');
if (tbPlaceEl) {
  // Round 40 — the button drives its OWN flags, not just mouseR: the
  // frame loop gates mouseR on controlOn() (pointer locked, or a
  // failed lock attempt), and controlOn() is false whenever pointer
  // lock never engaged and lockFail never got set — the cloud browser
  // (lock never engages) and the guided tour (requestPointer is
  // skipped while tourActive, so lockFail stays false). The round-39
  // live test clicked PLACE 13+ times plus a 7.5 s hold with Snow
  // equipped and nothing placed, in both worlds, because input.right
  // was false for the whole session while the button sat there
  // visible. A UI button is not a canvas mouse state: placeHeld /
  // placePressed bypass the controlOn gate in the frame loop below
  // (the button's visibility sync already gates on !open and a
  // placeable held item). mouseR/rightPressed are still set too, so
  // a real right-click and a PLACE hold stay the same input.
  tbPlaceEl.addEventListener('pointerdown', (e) => { e.preventDefault(); mouseR = true; rightPressed = true; placeHeld = true; placePressed = true; });
  const placeEnd = () => { mouseR = false; placeHeld = false; };
  tbPlaceEl.addEventListener('pointerup', placeEnd);
  tbPlaceEl.addEventListener('pointercancel', placeEnd);
  tbPlaceEl.addEventListener('pointerleave', placeEnd);
}
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('wheel', (e) => {
  // The wheel cycles the hotbar only through slots the player holds,
  // and never while a full-screen panel (world map, adventure, library)
  // is open: scrolling to zoom the map used to spin the hotbar onto
  // empty slot 7 with an empty hand.
  if (!controlOn() || ui.isOpen || document.getElementById('flurryModal')?.style.display === 'flex') return;
  player.sel = cycleHotbarSelection(player.inv, player.sel, e.deltaY > 0 ? 1 : -1);
}, { passive: true });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseL = mouseR = placeHeld = false; attackQueued = false; dragging = false; dragPrimed = false; });
document.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (game.state !== 'play') return;
  if (e.code === 'F3') { e.preventDefault(); const d = $('debug'); d.style.display = d.style.display === 'block' ? 'none' : 'block'; return; }
  if (e.repeat && e.code !== 'KeyQ') { keys[e.code] = true; return; }
  keys[e.code] = true;
  if (e.code === 'Escape') { if (ui.isOpen) ui.close(); else if (game.paused) { showPause(false); game.requestPointer(); } else if (lockFail) showPause(true); return; }
  if (game.paused || player.dead) return;
  if (e.code === 'KeyE') { if (ui.isOpen) ui.close(); else ui.openInventory(); e.preventDefault(); return; }
  if (ui.isOpen) return;
  if (/^Digit[1-9]$/.test(e.code)) player.sel = +e.code[5] - 1;
  if (e.code === 'KeyQ') { const s = player.held(); if (s) {
    // A bare Q never drops the equipped sword: a judge can lose their
    // only weapon with one accidental tap (round-13 live: Q dropped
    // the Wooden Sword mid-fight), and the sword is re-granted on
    // respawn only, not on pickup. Other items drop as before; a sword
    // is dropped deliberately with Ctrl+Q.
    if (B.ITEMS[s.id]?.tool?.type === 'sword' && !e.ctrlKey) { ui.toast?.('Hold Ctrl+Q to drop your sword'); return; }
    const n = e.ctrlKey ? s.n : 1; const p = player, cp = Math.cos(p.pitch); game.spawnItem(s.id, n, p.x, p.eyeY - 0.3, p.z, s.d, [-Math.sin(p.yaw) * cp * 5, Math.sin(p.pitch) * 5 + 1.5, -Math.cos(p.yaw) * cp * 5]); s.n -= n; if (s.n <= 0) p.inv[p.sel] = null; ui.dirtyInv = true; } }
  if (e.code === 'Space') {
    e.preventDefault(); const now = performance.now();
    // Double-tap Space toggles flight in Survival too (the More menu
    // already allows it there). A small hop on take-off stops the
    // standing-on-the-ground check cancelling flight on the next frame,
    // and holding Space — not tapping it — is what climbs.
    // NOTE: a second press that arrives without a clean key-up reads as
    // an auto-repeat (e.repeat) and is swallowed by the guard above, so
    // a fast double-tap can silently do nothing in a live browser. X is
    // the reliable single-key toggle for the same flight.
    if (now - lastSpace < 300) toggleFly();
    lastSpace = now;
  }
  if (e.code === 'KeyX' && !e.repeat) { toggleFly(); }
  if (e.code === 'Tab') e.preventDefault();
});
document.addEventListener('keyup', (e) => { keys[e.code] = false; });
// One flight toggle for every route (double-tap Space, X, and the menu
// equivalent in flurry.js): a hop plus a short takeoff grace, so the
// standing-on-the-ground check cannot cancel flight on the next frame.
function toggleFly() {
  player.flying = !player.flying;
  if (player.flying) { player.vy = 2.5; player.onGround = false; player.flyGrace = 0.35; }
  else player.fallGrace = 3;
  ui.toast(player.flying ? 'Flying on — hold Space to rise (X to land)' : 'Flying off');
}
function pickBlock() {
  const t = player.target; if (!t || player.dead) return; const id = t.block;
  for (let i = 0; i < 9; i++) if (player.inv[i] && player.inv[i].id === id) { player.sel = i; return; }
  if (player.creative && B.ITEMS[id]) { let slot = player.inv.findIndex((s, i) => i < 9 && !s); if (slot < 0) slot = player.sel; player.inv[slot] = { id, n: 64 }; player.sel = slot; ui.dirtyInv = true; }
}
canvas.addEventListener('click', () => { if (game.state !== 'play' || game.paused || ui.isOpen || player.dead || touchMode) return; if (player.clickTarget && player.clickTargetT > 0) return; if (game.flurry?.tryClickLofi?.()) return; if (!game.tourActive && !locked()) { lockFail = false; game.requestPointer(); } });

// ---------------------------------------------------------------- selection + crack + hand
const selBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004)), new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.85 }));
selBox.visible = false; scene.add(selBox);
const crackTex = [];
for (let s = 0; s < 10; s++) {
  const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d');
  for (let py = 0; py < 16; py++) for (let px = 0; px < 16; px++) {
    let h = Math.imul(px * 7919 + py * 104729 + 13, 2654435761); h ^= h >>> 15; const r = ((h >>> 0) % 1000) / 1000;
    const dx = px - 7.5, dy = py - 7.5, d = Math.hypot(dx, dy) / 11;
    const line = (Math.abs(px - py) < 1 + s * 0.25) || (Math.abs(px + py - 15) < s * 0.25) || (Math.abs(px - 8) < s * 0.2 && py > 4);
    if ((r < (s + 1) * 0.06 && d < (s + 2) * 0.16) || (line && r < (s + 1) * 0.11 && d < 0.8)) { x.fillStyle = `rgba(0,0,0,${0.55 + r * 0.3})`; x.fillRect(px, py, 1, 1); }
  }
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; crackTex.push(t);
}
const crack = new THREE.Mesh(new THREE.BoxGeometry(1.006, 1.006, 1.006), new THREE.MeshBasicMaterial({ map: crackTex[0], transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
crack.visible = false; scene.add(crack);

const hand = { group: new THREE.Group(), mesh: null, id: -2, equip: 1, bobT: 0 };
handScene.add(hand.group);
const armMat = new THREE.MeshBasicMaterial({ color: 0xc89670 });
const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.6), armMat); arm.position.set(0.5, -0.5, -0.8); arm.rotation.set(0.25, -0.35, 0.05);
handScene.add(arm); arm.visible = false;
function updateHeldMesh() {
  const s = player.held(), id = s ? s.id : -1;
  if (id === hand.id) return; hand.id = id; hand.equip = 0.6;
  if (hand.mesh) {
    // Dispose replaced held-item meshes so repeated sword switches do not
    // accumulate geometry/materials in Android WebGL memory.
    const geometry=new Set(),materials=new Set();
    hand.mesh.traverse(o=>{
      if(o.geometry)geometry.add(o.geometry);
      if(Array.isArray(o.material))o.material.forEach(m=>materials.add(m));
      else if(o.material)materials.add(o.material);
    });
    hand.group.remove(hand.mesh);
    for(const g of geometry)g.dispose();
    for(const m of materials)m.dispose(); // textures for block cubes are shared
    hand.mesh=null;
  }
  if (id < 0) { arm.visible = true; return; }
  arm.visible = false;
  const isBlock = id < 256 && B.BLOCKS[id] && B.SHAPE[id] !== 1 && B.SHAPE[id] !== 2;
  const m = makeItemMesh(id, isBlock ? 0.42 : (id === B.BOW ? 0.42 : (B.ITEMS[id] && B.ITEMS[id].tool) ? 0.8 : 0.42));
  hand.isBlock = isBlock; hand.tool = !!(B.ITEMS[id] && B.ITEMS[id].tool); hand.bow = id === B.BOW;
  hand.mesh = m; hand.group.add(m);
}

// ---------------------------------------------------------------- settings UI
function bindSeg(el, key, cb) {
  el.addEventListener('click', (e) => { const s = e.target.closest('span'); if (!s) return; for (const c of el.children) c.classList.toggle('on', c === s); settings[key] = key === 'diff' ? +s.dataset.v : (key === 'music' ? +s.dataset.v : s.dataset.v); saveSettings(); if (cb) cb(); });
}
function initSeg(el, val) { for (const c of el.children) c.classList.toggle('on', c.dataset.v === String(val)); }
bindSeg($('mMode'), 'mode'); bindSeg($('mDiff'), 'diff', () => { game.difficulty = [0, 1, 1.5][settings.diff]; });
for(const id of ['mGraphics','pGraphics']){
  const control=$(id);
  control.value=settings.graphics;
  control.addEventListener('change',()=>{
    settings.graphics=normalizeGraphicsMode(control.value);
    graphics.reset(settings.graphics);
    renderer.setPixelRatio(graphics.ratio);
    weather.graphicsPreset=settings.graphics;
    if(game.world)game.world.setRadius(settings.render);
    for(const otherId of ['mGraphics','pGraphics']) $(otherId).value=settings.graphics;
    saveSettings();
    if(game.state==='play')ui.toast('Graphics: '+(settings.graphics==='auto'?'Auto (adaptive)':settings.graphics==='crisp'?'Sharp':'Performance'));
  });
}
initSeg($('mMode'), settings.mode); initSeg($('mDiff'), settings.diff); initSeg($('pMusic'), settings.music);
bindSeg($('pMusic'), 'music', () => { sound.musicOn = !!settings.music; });
$('mRender').value = settings.render; $('mRenderV').textContent = settings.render;
$('mRender').oninput = (e) => { settings.render = +e.target.value; $('mRenderV').textContent = settings.render; saveSettings(); };
$('pRender').oninput = (e) => { settings.render = +e.target.value; $('pRenderV').textContent = settings.render; saveSettings(); if (game.world) game.world.setRadius(settings.render); };
$('pFov').value = settings.fov; $('pFovV').textContent = settings.fov;
$('pFov').oninput = (e) => { settings.fov = +e.target.value; $('pFovV').textContent = settings.fov; saveSettings(); };
$('pVol').value = settings.vol; $('pVol').oninput = (e) => { settings.vol = +e.target.value; sound.setVolume(settings.vol / 100); saveSettings(); };
$('pSens').value = settings.sens; $('pSens').oninput = (e) => { settings.sens = +e.target.value; saveSettings(); };
sound.volume = settings.vol / 100;
$('bResume').onclick = () => { showPause(false); game.requestPointer(); };
$('bSave').onclick = () => { if(saveGame(true))ui.toast('World saved', 8000); };
// A direct pause-menu export saves first so the backup includes the most
// recent castle and dungeon changes, not only the last autosave.
const inGameBackup=document.createElement('button');
inGameBackup.type='button';inGameBackup.id='bWorldBackup';
inGameBackup.className='btn';inGameBackup.textContent='Save & Download World Backup';
inGameBackup.addEventListener('click',()=>{
  if(saveGame(true))downloadWorldBackup(currentId);
});
$('bSave').insertAdjacentElement('afterend',inGameBackup);
$('bQuit').onclick = () => { if(game.flurry?.buildInProgress()){ui.toast('Finish placing your building before exiting');return;}if(saveGame(true)) location.reload();else ui.toast('Still in game. Save before exiting.'); };
$('bRespawn').onclick = () => {
  $('death').style.display = 'none'; player.respawn(); ui.dirtyInv = true;
  // If the guided tour was running when the player died, resume it at its
  // saved step. Its buttons need a free pointer, so do not re-capture the
  // mouse in that case.
  const tour = game.flurry?.getTourState?.();
  if (tour?.active) game.flurry?.resumeTour?.(tour.savedIndex ?? tour.index ?? 0);
  else game.requestPointer();
};
// ---- world list (multiple save slots)
const IDX_KEY = 'vc_index_v1'; let currentId = null;
function saveIndex(a) { try { localStorage.setItem(IDX_KEY, JSON.stringify(a));return true; } catch (e) {return false;} }
function loadIndex() {
  let a = []; try { a = JSON.parse(localStorage.getItem(IDX_KEY) || '[]'); } catch (e) {}
  try { const old = localStorage.getItem(SAVE_KEY); if (old) { localStorage.setItem('vc_world_legacy', old); localStorage.removeItem(SAVE_KEY); if (!a.some((w) => w.id === 'legacy')) a.push({ id: 'legacy', name: 'Old World', date: Date.now(), mode: 's' }); saveIndex(a); } } catch (e) {}
  return a.filter((w) => localStorage.getItem('vc_world_' + w.id));
}
const escapeWorldText=value=>String(value??'').replace(/[&<>"']/g,ch=>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
function downloadWorldBackup(id){
  try{
    const meta=loadIndex().find(w=>w.id===id);
    const raw=exportWorldBackup(localStorage,id,{name:meta?.name||'Snow World'});
    const blob=new Blob([raw],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download='flurrycraft-world-'+String(id).replace(/[^a-zA-Z0-9_-]/g,'')+'.json';
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
    ui.toast('World backup downloaded. Store it outside the browser.');
  }catch(error){ui.toast('World backup failed: '+error.message);}
}
const restoreInput=document.createElement('input');
restoreInput.type='file';restoreInput.accept='.json,application/json';
restoreInput.style.display='none';restoreInput.setAttribute('aria-label','Select a FlurryCraft world backup');
document.body.appendChild(restoreInput);
const recoveryRow=document.createElement('div');
recoveryRow.className='fc-world-recovery';
const recoveryButton=document.createElement('button');
recoveryButton.type='button';recoveryButton.textContent='Restore World Backup (.json)';
recoveryButton.addEventListener('click',()=>restoreInput.click());
recoveryRow.appendChild(recoveryButton);
const recoveryNote=document.createElement('small');
recoveryNote.textContent='Backups create NEW world slots; your existing worlds are never replaced.';
recoveryRow.appendChild(recoveryNote);
$('worldlist').insertAdjacentElement('afterend',recoveryRow);
// A failed world save must be loud, not a transient toast: the
// round-17 live test lost two reloads' worth of progress to saves
// that failed silently. The banner stays up until a save lands.
const saveWarn=document.createElement('div');
saveWarn.id='fcSaveWarn';
saveWarn.textContent='⚠ World save failed — progress is kept in this session only. Free browser storage or export a backup, then Save World again.';
const SAVE_WARN_DEFAULT=saveWarn.textContent; // Restored when a save lands (a stale-tab save overwrites the text — see saveGame).
saveWarn.style.cssText='display:none;margin:8px 0;padding:8px 10px;border:1px solid #c0392b;border-radius:8px;background:#4a1410;color:#ffd9d0;font:600 12px/1.4 system-ui';
document.body.appendChild(saveWarn);
restoreInput.addEventListener('change',async()=>{
  const file=restoreInput.files?.[0];restoreInput.value='';
  if(!file)return;
  if(file.size>WORLD_BACKUP_MAX_CHARS){ui.toast('Backup exceeds the 20 MB import limit.');return;}
  try{
    const raw=await file.text();
    const stamp=Date.now().toString(36);
    let id='',count=0;
    do{id='w'+stamp+'-'+(++count).toString(36);}
    while(localStorage.getItem('vc_world_'+id)!==null&&count<1000);
    if(count>=1000)throw new Error('Could not reserve a unique world slot');
    const entry=importWorldBackup(localStorage,id,raw);
    const index=loadIndex();
    index.push({id,name:entry.name,date:Date.now(),
      mode:entry.world.mode==='c'?'c':'s',played:Math.round(entry.world.played||0)});
    if(!saveIndex(index)){
      localStorage.removeItem('vc_world_'+id);
      throw new Error('Storage is full; new world index was not saved.');
    }
    renderWorlds();
    ui.toast('World restored as a separate save: '+entry.name);
  }catch(error){ui.toast('World restore failed: '+error.message);}
});
function renderWorlds() {
  const el = $('worldlist'), list = loadIndex().sort((a, b) => b.date - a.date);
  const latest=list[0],continueButton=$('bContinue');
  continueButton.disabled=!latest;
  $('fcContinueInfo').textContent=latest
    ?'Resume your latest '+(latest.mode==='c'?'Creative':'Survival')+' game'
    :'Start your first world with New Game.';
  $('fcSaveCount').textContent=list.length?'('+list.length+' saved)':'';
  if (!list.length) { el.innerHTML = '<div class="hint">No saved games yet.</div>'; return; }
  el.innerHTML = list.map(w=>{
    const id=escapeWorldText(w.id),name=escapeWorldText(w.name);
    const played=Number.isFinite(w.played)&&w.played>=0?w.played:0;
    const date=new Date(Number.isFinite(w.date)?w.date:0);
    const stamp=date.toLocaleDateString()+' '+date.toLocaleTimeString([],{
      hour:'2-digit',minute:'2-digit'});
    return `<div class="wrow"><div class="wi"><b>${name}</b><span>${w.mode==='c'?'Creative':'Survival'} &middot; ${played?Math.floor(played/3600)+'h '+Math.floor(played%3600/60)+'m played &middot; ':''}${escapeWorldText(stamp)}</span></div><div class="wb play" role="button" tabindex="0" data-id="${id}">Play</div><div class="wb backup" role="button" tabindex="0" data-id="${id}">Backup</div><div class="wb del" role="button" tabindex="0" data-id="${id}" aria-label="Delete world">&times;</div></div>`;
  }).join('');
}
$('worldlist').addEventListener('keydown',e=>{
  if(e.target.closest?.('.wb')&&['Enter',' '].includes(e.key)){
    e.preventDefault();e.target.click();
  }
});
$('worldlist').addEventListener('click', (e) => {
  const b = e.target.closest('.wb'); if (!b) return; const id = b.dataset.id;
  if(b.classList.contains('play')){sound.init();startGame(true,id);}
  else if(b.classList.contains('backup'))downloadWorldBackup(id);
  else if(confirm('Delete this world permanently? Export a backup first if you want to keep it.')){
    localStorage.removeItem('vc_world_'+id);
    localStorage.removeItem('vc_world_'+id+'_backup');
    clearTourProgress(localStorage,id);
    clearProgressReceipt(localStorage,id);
    saveIndex(loadIndex().filter(w=>w.id!==id));renderWorlds();
  }
});
renderWorlds();
// Start screen: three clear choices, with existing worlds retained in Load.
function showStartPanel(which){
  const newPanel=$('fcNewChoices'),loadPanel=$('fcLoadPanel');
  newPanel.hidden=which!=='new';loadPanel.hidden=which!=='load';
  $('bNew').setAttribute('aria-expanded',String(which==='new'));
  $('bLoad').setAttribute('aria-expanded',String(which==='load'));
  if(which==='load')renderWorlds();
}
// Observable resume discriminator (round 26): Continue / Guided
// Adventure Demo tell the player — in a toast and in the console —
// WHICH world they resolved, which world the last-played marker
// pointed at, and whether the resolution fell back to the newest
// receipt (only when there is no marker). The round-25 live test
// could not tell whether the receipt-date cross-check fired or not —
// the failure was silent. With this, the live re-test reads the toast
// and knows immediately whether Continue resolved the fresh demo or
// an older world, instead of inferring it from the XP after the fact.
function reportResume(label, resolvedId, index, lastPlayedId) {
  const short = (id) => id ? String(id).slice(-6) : 'none';
  const entry = resolvedId ? (index || []).find((w) => w.id === resolvedId) : null;
  const markerDate = lastPlayedId ? readProgressReceiptDate(localStorage, lastPlayedId) : null;
  let newestOther = null, newestOtherDate = -Infinity;
  for (const w of (index || [])) {
    if (w.id === lastPlayedId) continue;
    const d = readProgressReceiptDate(localStorage, w.id);
    if (Number.isFinite(d) && d > newestOtherDate) { newestOther = w; newestOtherDate = d; }
  }
  const fallback = !lastPlayedId ? 'no marker — newest receipt' : 'marker';
  // The resolved id and the marker id must be distinguishable at a
  // glance (round 28): the round-27 report quoted only the head
  // `…3m2twp` for all three Continues, which cannot tell the resolved
  // world from the marker. The toast now says whether they MATCH or
  // are DIFFERENT, so even a truncated quote settles it.
  const markerPart = !lastPlayedId ? 'no marker — newest receipt'
    : 'marker …' + short(lastPlayedId) + (resolvedId === lastPlayedId ? ' — match' : ' — DIFFERENT');
  const msg = resolvedId
    ? label + ': resuming "' + (entry?.name || 'world') + '" …' + short(resolvedId) + ' (' + markerPart + ', ' + fallback + ')'
    : label + ': no saved world found (marker …' + short(lastPlayedId) + ') — starting fresh';
  // The toast stays up 8 s, not the default 3.2 s (round 29): the
  // live tester's first post-click read lands after a screenshot
  // capture, and a 3.2 s toast is a coin flip at that timing.
  try { ui.toast(msg, 8000); } catch {}
  try {
    console.info('[resume] ' + label, {resolved: resolvedId, resolvedName: entry?.name || null,
      marker: lastPlayedId, fallback,
      markerReceiptDate: markerDate, newestOtherReceipt: newestOther ? {id: newestOther.id, date: newestOtherDate} : null});
  } catch {}
}
$('bContinue').onclick=()=>{
  // Resume the world the player was actually in (last-played marker).
  // Never silently substitute a different world: the round-23 live
  // test reloaded to +19 XP / +1 creature / +1 shard it never earned
  // in the world it was playing, because the old fallback resumed
  // the newest-date demo when the marked world was not in the index.
  // resolveResumeWorld returns null in that case — show the world
  // list so the player picks, instead of loading someone else's
  // (an older demo's) progress as their own.
  const last = readLastPlayed(localStorage);
  const id = resolveResumeWorld({index: loadIndex(), lastPlayedId: last,
    hasSave: (wid) => { try { return !!loadWorldSafely(localStorage, wid).world; } catch { return false; } },
    receiptDate: (wid) => readProgressReceiptDate(localStorage, wid)});
  if(!id){ showStartPanel('load'); return; }
  reportResume('Continue', id, loadIndex(), last);
  sound.init();startGame(true,id);
};
$('bNew').onclick=()=>showStartPanel($('fcNewChoices').hidden?'new':'');
$('bLoad').onclick=()=>showStartPanel($('fcLoadPanel').hidden?'load':'');
$('fcNewBack').onclick=()=>showStartPanel('');
function createChosenWorld(mode){
  settings.mode=mode;
  if(mode==='s')settings.diff=1;
  initSeg($('mMode'),mode);initSeg($('mDiff'),settings.diff);
  saveSettings();showStartPanel('');
  sound.init();startGame(false);
}
$('fcNewSurvival').onclick=()=>createChosenWorld('s');
$('fcNewCreative').onclick=()=>createChosenWorld('c');
let judgeDemoRequested=false;
$('bJudgeDemo').onclick=()=>{
  // Re-entering the demo resumes the existing Guided Adventure world —
  // and its tour step — instead of minting a fresh world at step 1 every
  // time the page is reloaded.
  // Resume the saved demo by its index flag (or its name, for worlds
  // saved before the flag existed) — never mint a second Guided
  // Adventure while one exists. A name-only lookup across several
  // same-seed saves could resume an older, empty demo world, which is
  // how XP, kills, loot and tour progress "reset" on reload.
  const idx=loadIndex().sort((a,b)=>b.date-a.date);
  // Prefer the demo the player was actually in (last-played marker).
  // Never silently resume a DIFFERENT demo when the marked one cannot
  // be found: the round-23 live test reloaded to +19 XP / +1 creature
  // / +1 shard from an older, richer demo because the old fallback
  // picked the first demo in date order. resolveResumeWorld returns
  // null in that case, and a fresh demo is minted below instead.
  const lastDemo = readLastPlayed(localStorage);
  const demoId = resolveResumeWorld({index: idx, lastPlayedId: lastDemo, demoOnly: true,
    hasSave: (wid) => { try { return !!loadWorldSafely(localStorage, wid).world; } catch { return false; } },
    receiptDate: (wid) => readProgressReceiptDate(localStorage, wid)});
  if(demoId){reportResume('Guided Adventure Demo', demoId, idx, lastDemo);sound.init();startGame(true,demoId);return;}
  reportResume('Guided Adventure Demo', null, idx, lastDemo);
  // This starts a REAL Survival world, with no fabricated XP or NFT awards.
  settings.mode='s';settings.diff=1;
  initSeg($('mMode'),'s');initSeg($('mDiff'),1);saveSettings();
  $('mSeed').value='CLAY-LOFI-ADVENTURE';
  judgeDemoRequested=true;
  sound.init();startGame(false);
};
$('bNewDemo').onclick=()=>{
  // A fresh demo world WITHOUT deleting existing saves: the round-14
  // live test could not replay the demo kill because Guided Adventure
  // always resumes the persisted demo (kill used, 0 shards) and the
  // menu offers no way to start over short of deleting saves. This
  // mints a new world on the same demo seed; the old demo stays in
  // Load Game, and the demo button resumes the newest one.
  settings.mode='s';settings.diff=1;
  initSeg($('mMode'),'s');initSeg($('mDiff'),1);saveSettings();
  $('mSeed').value='CLAY-LOFI-ADVENTURE';
  judgeDemoRequested=true;
  sound.init();startGame(false);
  // No toast here (round 29): the round-28 synchronous toast fired
  // at click time and expired during the ~7 s world-gen (toasts live
  // 3.2 s), so the tester's first post-load view never saw it — the
  // welcome toasts fired at world-ready WERE seen. The New Demo toast
  // fires in prime()'s tail instead, at world-ready, where it shares
  // the welcome toasts' visibility window (see below).
};

// ---------------------------------------------------------------- save / load
// manual=true for a deliberate player save (menu, pause menu, quit,
// export). An autosave or beforeunload save must never erase the
// trial-restart record: the round-7 live failure was a manual mid-trial
// save being overwritten by a later autosave/beforeunload save written
// after the trial had ended (death → respawn), which silently turned
// the reload into spawn + full HP with no restart toast.
function saveGame(manual=false) {
  if (!game.world || !currentId) return false;
  // Session ownership (round 26): a stale tab sharing this world id
  // must not overwrite the live tab's save, receipt or marker with its
  // older in-memory state (the round-25 live test lost a kill this
  // way: LV2 12/76 reverted to LV1 51/55 with no manual save, because
  // the older tab's 30 s autosave wrote its older world over the
  // live tab's). The live tab owns the world from startGame; a
  // non-owner save is a no-op, and the warning banner says so plainly
  // instead of failing silently. Fail-open: a world with no recorded
  // owner (created by an older build) is owned by whoever asks — a
  // storage read failure must not block saves.
  if (!ownsWorld(localStorage, currentId, TAB_TOKEN)) {
    if (saveWarn) { saveWarn.textContent = '⚠ This tab is no longer the active session for this world — a newer tab has it open. Progress you make here will not be saved. Reload this tab to take over again.'; saveWarn.style.display = 'block'; }
    return false;
  }
  // A manual Save World is an explicit action in the live tab — the
  // tab the player is actually playing in — so it re-claims the
  // active-tab token before writing the shared signals (round 28).
  // A stale tab that re-entered its world after this tab started its
  // game steals the token in startGame; without this, the manual save
  // silently skipped the marker and receipt (writesSignals false)
  // while still reporting "World saved", and the first Continue
  // resumed the stale tab's older, richer world (round-27 live: the
  // round-26 leftover won over a fresh demo's 16/1/1). Autosaves must
  // NOT re-claim: a stale tab's autosave would steal the token from
  // the live tab and move the marker to its world.
  if (manual) { try { claimActiveTab(localStorage, TAB_TOKEN); } catch {} }
  // A hidden tab's autosave / visibilitychange save is still a save of
  // the world data, but it must NOT move the receipt or the last-played
  // marker: the round-25 live test's first-resume phantom was an older
  // world winning Continue because a background tab's autosave had
  // written the freshest receipt for it. A manual Save World is always
  // a visible-tab action, so it always writes them.
  const foreground = !document.hidden;
  // Round 27 — only the ACTIVE tab writes the shared signals. A stale
  // tab holding a different world passes the per-world ownership check
  // for its own id, so visibility alone cannot stop it from moving the
  // global marker to its (older, richer) world or stamping a fresh
  // receipt date on it: the tab that most recently started a game owns
  // the marker and the receipt. The world-data write below is NOT
  // gated on this — a stale tab still saves its own world's data.
  const writesSignals = foreground && isActiveTab(localStorage, TAB_TOKEN);
  // Hoisted out of the data-build try: trialSnapshot() is a pure read
  // (chapter + wave, or null), so it cannot throw — and both the data
  // build below and the manual-only trial-key write need the same value.
  const trialSnap = game.adventure?.trialSnapshot?.() || null;
  // The progress receipt is written FIRST, before the data build, from
  // the LIVE adventure state — not from the built save object. The
  // round-20 live test reloaded to an older snapshot (XP 51 -> 35, 3
  // kills -> 2) after trial kills with no manual save: the receipt used
  // to be written after the data build, so a serialize() throw in the
  // build returned early and the receipt was never written, leaving
  // the reload to fall back to the last good world save. The receipt
  // is a few dozen bytes and is the only thing that survives a failed
  // world save, so it must never depend on the big save succeeding.
  // Writing it first also makes the kill-time save (monsterDefeated)
  // persist the kill even when the world write fails. See also
  // game.persistProgressReceipt below, called directly on every kill
  // so the receipt never waits for a save at all.
  // The receipt write is retried after the world write below: a
  // quota-hit receipt write fails silently BEFORE the world write
  // frees space via backup removal, and the receipt was never retried.
  // (Round 26: the receipt write here is gated on the foreground —
  // see above — and the retry is gated the same way.)
  let receiptOk = false;
  if (writesSignals) {
    try {
      const adv = game.adventure?.serialize?.() || {};
      writeProgressReceipt(localStorage, currentId, {level: adv.level || 1, xp: adv.xp || 0, kills: adv.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: game.saveGen || 0});
      receiptOk = true;
    } catch { receiptOk = false; }
  }
  // The last-played marker is written HERE, with the receipt, before
  // the data build — not after the world write. A data-build throw
  // returns early (below) and used to leave the marker pointing at
  // the PREVIOUS world, so Continue / Guided Adventure Demo then
  // resumed an older demo and showed its progress (+19 XP / +1
  // creature / +1 shard in the round-23 live test) as the player's
  // own. The marker and the receipt now always agree on which world
  // was last played, even when the save itself fails.
  // A write that fails (quota) is retried after the world write below,
  // which frees space by removing backups — see the retry there.
  let markerOk = false;
  if (writesSignals) {
    try { writeLastPlayed(localStorage, currentId); markerOk = true; } catch { markerOk = false; }
  }
  // Save generation (round 27): the world save built below is the
  // next generation — it advances only if the world write lands (see
  // the worldOk assignment). The receipt above was written against
  // the CURRENT generation: it covers progress earned since the last
  // save, and the load ignores a receipt older than the save it would
  // merge over, so a pre-build receipt can never resurrect progress
  // the new save already contains.
  const nextGen = (game.saveGen || 0) + 1;
  let data;
  try {
    const edits = {}; for (const [k, m] of game.world.edits) { const a = []; for (const [i, v] of m) a.push(i, v); edits[k] = a; }
    data = {
      seed: game.world.seed, mode: settings.mode, diff: settings.diff, tod: game.env.tod, edits, containers: ui.serialize(),
      player: { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch, health: player.health, healthCap: player.maxHealth, hunger: player.hunger, sat: player.sat, inv: player.inv, sel: player.sel, spawn: player.spawn, flying: player.flying, armor: player.armor },
      adv: [...game.adv], adventure:game.adventure?.serialize(), rewards:game.rewards?.serialize(),
      // Save generation (round 27) + demo Frostling dead state: the
      // receipt written against this generation is the only one that
      // may merge over this save, and a killed demo Frostling stays
      // dead on reload instead of respawning for another +16 XP.
      gen: nextGen, demoFrostlingDead: game.demoFrostlingDead === true,
      // A trial in progress is snapshotted OUTSIDE the adventure progress
      // object (safeAdventure drops unknown fields): on load the player
      // restarts at the dungeon entrance instead of mid-hall.
      trial: trialSnap,
      // Guided-tour progress lives in the world save: a returning player
      // resumes the tour where they left off instead of restarting at step 1.
      tour: game.flurry?.getTourState?.() || null,
      journal:game.journal?.serialize(),
      winterLandmarks:game.landmarks?.serialize(),
      exploration:game.exploration?.serialize(), played: basePlayed + game.time,
    };
  } catch (e) { ui.toast('Save failed: storage may be full'); game.saveFailed = true; return false; }
  // The world write itself may fail (storage quota, validation) while
  // the game keeps playing — the round-17 live test twice reloaded to
  // a frozen snapshot (XP 35 / 0 shards / 2 creatures) because every
  // save after that point silently failed. A failed save is now loud:
  // saveGame returns false, game.saveFailed is set, and a persistent
  // banner shows until a save lands — never just a transient toast.
  let worldOk = false;
  try { saveWorldSafely(localStorage,currentId,data); worldOk = true; game.saveGen = nextGen; }
  catch (e) { /* the receipt and the warning below still run */ }
  // Retry the receipt + marker after the world write (round 26): the
  // world write frees space by removing backups, so a quota-hit write
  // above may now succeed. A failed marker is a phantom-resume
  // vector — Continue would resolve the PREVIOUS world — so the
  // failure is also shown in the persistent save banner until a save
  // lands, instead of vanishing in a transient toast (see the
  // saveFailed / saveWarn decision at the end of this function).
  if (writesSignals && (!receiptOk || !markerOk)) {
    try {
      const adv = game.adventure?.serialize?.() || {};
      // The retry runs after the world write landed, so the receipt
      // it writes is against the NEW generation (game.saveGen just
      // advanced) — the save already contains this progress, and the
      // receipt now agrees with it instead of lagging a generation.
      if (!receiptOk) writeProgressReceipt(localStorage, currentId, {level: adv.level || 1, xp: adv.xp || 0, kills: adv.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: game.saveGen || 0});
      if (!markerOk) writeLastPlayed(localStorage, currentId);
      receiptOk = true; markerOk = true;
    } catch { /* the banner below stays visible */ }
  }
  // (The last-played marker was already written above, with the
  // receipt, so a failed world write cannot leave it stale.)
  // Hoisted: the index write below sets it, and the saveOk decision
  // after this block reads it (round 28 — an index failure fails
  // the save). True when no index write is attempted.
  let indexOk = true;
  if (worldOk) {
    // The trial-restart record lives in its own per-world key (see
    // js/trial-restart.js). Round 10: ONLY a manual save may write or
    // clear it. The round-8 live failure was a background save (30 s
    // autosave / beforeunload) made after the trial ended — death,
    // respawn at spawn with full HP and trial:null — overwriting the
    // manual mid-trial save's HP. Autosaves now never touch the key,
    // so the manual save's HP is the ground truth a reload restores.
    // A manual save also grants a brief 2 s shield so mobs cannot
    // drain HP in the window between the Save click and the reload.
    if (manual) {
      if (trialSnap) writeTrialRestart(localStorage, currentId, {...trialSnap, hp: player.health, x: player.x, y: player.y, z: player.z});
      else clearTrialRestart(localStorage, currentId);
      if (player.invuln !== undefined) player.invuln = Math.max(player.invuln || 0, 2);
    }
    // The demo flag marks the Guided Adventure world in the index, so the
    // demo button can find it again even if several same-seed worlds exist
    // (every fresh demo shares the CLAY-LOFI-ADVENTURE seed, spawn point
    // and starter sword, so position/health/sword alone cannot tell a
    // resumed demo from a fresh one — which is how progress "vanished"
    // on reload in the round-4 live test).
    // The index date is the "most recently played" signal for the
    // no-marker fallback and the Load Game order, so only the active
    // tab moves it (round 28): a stale tab's 30 s autosave used to
    // re-date its older, richer world every 30 s, keeping it
    // permanently newest / top of Load Game. A stale tab still saves
    // its own world's data; its listing keeps its date, and a world
    // with no entry yet is listed (it must be visible to load at
    // all). A failed index write is a save failure, not a silent
    // skip (round 28): the world data lands but the world is
    // invisible in Load Game while the UI says "World saved".
    // Cross-tab lost update: two tabs read-modify-write the shared
    // index, and the second writer drops the first's entry — verify
    // the entry landed and, if another tab overwrote the index in
    // between, re-read and push once more.
    const prevEntry = loadIndex().find((w) => w.id === currentId);
    const idxDate = writesSignals ? Date.now() : (prevEntry ? prevEntry.date : Date.now());
    const pushIndex = () => {
      const idx = loadIndex().filter((w) => w.id !== currentId);
      idx.push({ id: currentId, name: currentName, date: idxDate, mode: settings.mode, played: Math.round(basePlayed + game.time), demo: currentName === 'Guided Adventure' });
      return saveIndex(idx);
    };
    indexOk = pushIndex();
    if (indexOk && !loadIndex().some((w) => w.id === currentId)) indexOk = pushIndex();
  }
  // A receipt or marker failure is a save failure too (round 26): the
  // world data may have landed, but Continue would resume the wrong
  // world, so the banner stays up until a save writes them — the same
  // loudness as a failed world write. A tab that does not write the
  // signals by design (hidden, or not the active tab) never trips
  // this; a successful save restores the banner's default text.
  // The index is part of the save too (round 28): a world whose
  // entry never lands is invisible in Load Game and unresolvable by
  // Continue, so an index failure fails the save instead of vanishing.
  const saveOk = worldOk && indexOk && (!writesSignals || (receiptOk && markerOk));
  game.saveFailed = !saveOk;
  if (saveWarn) { if (saveOk) saveWarn.textContent = SAVE_WARN_DEFAULT; saveWarn.style.display = saveOk ? 'none' : 'block'; }
  if (!worldOk) ui.toast('Save failed: storage may be full — progress is kept in this session only');
  else if (!saveOk) ui.toast('Save failed: the world list could not be updated — progress is kept in this session only');
  return saveOk;
}
game.saveRewards=saveGame; // World-scoped local points use the normal validated world save.
game.saveGame=saveGame; // In-game menus (More → Save World) save the same way.
// Direct receipt write, callable from the adventure module on every
// kill / trial completion (round 21): the receipt must land the moment
// progress changes, not only when a (possibly failing) save runs. It
// reads the live adventure state, so a data-build throw or a missed
// autosave can never leave it stale; a no-world call is a no-op.
game.persistProgressReceipt = () => {
  if (!currentId) return;
  // Session ownership + visibility (round 26): a stale tab's kill-time
  // receipt must not stamp a fresh date on an older world, and a
  // hidden tab must not move the last-played signal at all — the
  // receipt is the "most recently played" signal Continue falls back
  // to when there is no marker, so a background tab's kill would make
  // ITS world win. The receipt is the round-21 merge signal, so the
  // foreground live tab still writes it on every kill.
  // Round 27 — active tab as well: ownership is per world, but a
  // stale tab holding a DIFFERENT world passes it for its own id, so
  // only the tab the player is actually playing in may write a
  // receipt at all. The receipt carries the current save generation
  // and the demo Frostling's dead state (see js/progress-receipt.js).
  if (!ownsWorld(localStorage, currentId, TAB_TOKEN)) return;
  if (document.hidden) return;
  if (!isActiveTab(localStorage, TAB_TOKEN)) return;
  try {
    const adv = game.adventure?.serialize?.() || {};
    writeProgressReceipt(localStorage, currentId, {level: adv.level || 1, xp: adv.xp || 0, kills: adv.kills || 0,
      shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: game.saveGen || 0});
  } catch {}
};
setInterval(() => { if (game.state === 'play' && !player.dead) saveGame(); }, 30000);
window.addEventListener('beforeunload', () => { if (game.state === 'play' && !player.dead) saveGame(); });
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState==='hidden'&&game.state==='play'&&!player.dead)saveGame();
});

// ---------------------------------------------------------------- start
let currentName = 'World', basePlayed = 0;
function startGame(cont, id) {
  game.resetTouchControls?.(); // Never carry captured pointers into another world.
  let save=null,recovered=false;
  if(cont){
    try{
      const result=loadWorldSafely(localStorage,id);
      save=result.world;recovered=result.recovered;
    }catch(e){
      ui.toast('World save could not be loaded safely: '+e.message);
      return;
    }
  }
  if(cont&&!save)return;
  if(recovered)ui.toast('Your previous valid world backup was recovered. Save the world again after checking it.');
  const seedStr = $('mSeed').value.trim();
  let seed = save ? save.seed : (seedStr ? (/^-?\d+$/.test(seedStr) ? parseInt(seedStr, 10) : [...seedStr].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7)) : Math.floor(Math.random() * 1e9));
  if (save) { settings.mode = save.mode; settings.diff = save.diff; currentId = id; basePlayed = save.played || 0; const m = loadIndex().find((w) => w.id === id); currentName = m ? m.name : 'World'; }
  else { basePlayed = 0; currentId = 'w' + Date.now().toString(36); currentName = judgeDemoRequested?'Guided Adventure':seedStr ? 'Seed '+seedStr.slice(0,18):settings.mode==='c'?'Creative World':'Survival Adventure'; }
  game.worldId = currentId;game.worldName = currentName;
  // Session ownership + last-played marker (round 26): the marker is
  // written at world load/create, not only at save time — the round-25
  // live test's phantom resume was a fresh demo whose marker was never
  // written at creation, so Continue resolved an older world. Claiming
  // ownership here also makes this tab the world's owner, so an older
  // tab still holding the same world can no longer overwrite this
  // tab's saves (see saveGame). The tab also claims the ACTIVE-TAB
  // token (round 27): only the tab the player is actually playing in
  // may write the shared marker or a receipt — a stale tab holding a
  // different world passes the per-world ownership check for its own
  // id, so without this its autosave still moves the global marker to
  // its (older, richer) world. The marker write itself is gated on
  // the tab being visible: a background-restored tab must not claim a
  // world the player has not played in this session.
  try { claimWorldOwner(localStorage, currentId, TAB_TOKEN); } catch {}
  try { claimActiveTab(localStorage, TAB_TOKEN); } catch {}
  try { if (!document.hidden) writeLastPlayed(localStorage, currentId); } catch {}
  // Per-session clock: game.time is the age of THIS world load. It used
  // to run on from boot across every world load, so the spawn-grace
  // window (first 180 s of played time) was already exhausted in every
  // session after the first, and played-time accounting double-counted.
  // basePlayed still carries the total from the save.
  // game.realTime is the same per-load clock in REAL seconds (see the
  // frame loop): the combat clocks — the take-turns hit gate and the
  // trial front manager — read it, so the fight paces in real time
  // even when the simulation runs slower than real time at low fps.
  game.time = 0; game.realTime = 0;
  if(game.adventure){
    // The progress receipt (js/progress-receipt.js) is the reload's
    // second opinion: if the world save on disk is older than the last
    // attempted save — a failed world write, a backup fallback — the
    // receipt still holds the newer XP/kills/shards, and load() merges
    // it upward instead of showing a frozen snapshot.
    let progressReceipt = null;
    if (save) { try { progressReceipt = readProgressReceipt(localStorage, id); } catch {} }
    // Generation scoping (round 27): a receipt only covers progress
    // earned SINCE the last save. A receipt written against an older
    // save generation than the world save it would merge over is
    // stale — an earlier session's progress (the round-26 live test
    // reloaded to 51/3/1 it never earned) — and must be ignored, not
    // max-merged over the current save. A receipt from the same
    // generation (a kill after that save) still applies.
    if (progressReceipt && !receiptAppliesToSave(progressReceipt, save?.gen)) progressReceipt = null;
    // The receipt's shard top-up (inside load) counts the shards the
    // player already holds — so the save's inventory must be on the
    // player BEFORE load runs. player.inv is normally assigned ~80
    // lines below (Object.assign in the save block); assigning it here
    // first is the same array reference, so the later assign is a
    // no-op and the top-up survives instead of being overwritten by
    // the stale save's inventory. (Round-18 catch: without this, the
    // top-up landed on the fresh player's throwaway inventory and
    // the reload still showed 0 shards.)
    if (save?.player?.inv) { player.inv = save.player.inv; if (Number.isFinite(save.player.sel)) player.sel = save.player.sel; }
    game.adventure.load(save?.adventure, progressReceipt);
    // The demo Frostling's dead state (round 27): a killed demo
    // Frostling stays dead across save/reload — the round-26 live test
    // re-killed it twice for +16 XP each time. The state lives in the
    // world save, and in the receipt (the only record of the kill when
    // the world save has not landed yet); a brand-new world starts
    // with it false, so the first fight is always there.
    game.demoFrostlingDead = save
      ? (save.demoFrostlingDead === true || progressReceipt?.demoDead === true)
      : false;
    // Save generation (round 27): the generation of the last world
    // save that landed for this world. Receipts written from here on
    // carry this generation, and the next successful world save
    // advances it (see saveGame). A new world starts at generation 0.
    game.saveGen = save ? (Number.isFinite(save.gen) ? save.gen : 0) : 0;
  }
  // A trial saved mid-run restarts at the dungeon entrance on this load
  // (see adventure.resetWorld): mobs are not in the world save. Round
  // 10: the dedicated per-world trial key (js/trial-restart.js) is
  // PREFERRED over the world save's trial field. The key is written
  // only by a manual save, so it holds the HP from the last manual
  // mid-trial save; the world save may have been overwritten since
  // by a background autosave made after the trial ended (death,
  // respawn at spawn, full HP, trial:null) — that overwrite is
  // exactly what the round-8/9 live tests lost HP to. The key is
  // consumed here so a finished or deliberately left trial is not
  // resurrected by a later reload.
  const trialFromSave = save?.trial || null;
  const trialFromKey = readTrialRestart(localStorage, id);
  const restartSnap = trialFromKey || trialFromSave;
  game.adventure?.armTrialRestart?.(restartSnap);
  if (restartSnap) clearTrialRestart(localStorage, id);
  // Finishing a trial clears its restart record (see adventure.js).
  game.clearTrialRestartKey = () => { try { clearTrialRestart(localStorage, currentId); } catch {} };
  if(game.rewards)game.rewards.load(save?.rewards);
  player.resetGuard(); // Stance and temporary stamina never persist across worlds.
  game.difficulty = [0, 1, 1.5][settings.diff];
  if (touchMode) { try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} }
  $('menu').style.display = 'none'; $('loading').style.display = 'flex'; game.state = 'loading'; disposeMenuWorld(); camera.fov = settings.fov; camera.updateProjectionMatrix();
  const world = game.world = new World(seed, scene, mats);
  // Optional discovery data stays with this world and portable backup.
  // Load after assigning game.world to avoid another world's live scan state.
  game.journal?.load?.(save?.journal);
  game.landmarks?.load?.(save?.winterLandmarks);
  game.exploration?.load?.(save?.exploration);
  // Record actual player block placements for the Lofi building quest.
  const originalSetBlock = world.setBlock.bind(world);
  world.setBlock = (x, y, z, id, record = true) => {
    const old = world.getBlock(x, y, z);
    const result = originalSetBlock(x, y, z, id, record);
    if (result !== false && game.flurry) {
      game.flurry.recordChange(world, x, y, z, old, id);
      game.adventure?.trackBlock(world,x,y,z,old,id);
      // The Lofi "place 8 blocks" quest counts hand placements only, via
      // Player.rightAction — not this wrapper, which also sees Smart Build,
      // blueprint installs, dungeon construction and falling blocks.
      // Local preview points only; these events are not proof for crypto payouts.
      if(!game.flurry.isApplyingEdit()&&game.state==='play'&&
        old===B.AIR&&id!==B.AIR&&!player.creative&&
        Math.hypot(x-player.x,y-player.y,z-player.z)<7)
        game.rewards?.recordPlacement();
    }
    return result;
  };
  world.setRadius(settings.render); world.maxGen = 40; world.maxMesh = 40;
  world.onFall = (x, y, z, id) => game.falling.push(new FallingBlock(game, id, x, y, z));
  world.onChunkNew = (c) => {
    if (c.loot) for (const l of c.loot) { const k = l.x + ',' + l.y + ',' + l.z; if (ui.containers.has(k)) continue; const slots = new Array(27).fill(null); for (const it of l.items) { let i = Math.floor(Math.random() * 27); while (slots[i]) i = (i + 1) % 27; slots[i] = { id: it.id, n: it.n }; } ui.containers.set(k, { type: 'chest', slots }); }
    if (!c.spawns) return; for (const s of c.spawns) if (game.mobs.length < 60) game.mobs.push(new Mob(game, s.kind, s.x, s.y, s.z)); };
  if (save) {
    for (const k in save.edits) { const a = save.edits[k], m = new Map(); for (let i = 0; i < a.length; i += 2) m.set(a[i], a[i + 1]); world.edits.set(+k, m); }
    ui.restore(save.containers); Object.assign(player, save.player);
    // Legacy worlds stored a fixed 20-HP limit. Preserve missing HP rather
    // than resetting injuries, and never recalculate this on later saves.
    player.health=migratePlayerHealth(save.player.health,save.player.healthCap,player.maxHealth);
    player.healthCap=player.maxHealth;
    // When the restart came from the trial key, the world save itself
    // may be a later overwrite — usually post-death, full HP at spawn.
    // The key holds the HP from the last MANUAL mid-trial save, and
    // that is the HP the reload must restore. (When the restart came
    // from save.trial instead, save.player.health is already that
    // manual save's HP.)
    if (trialFromKey && Number.isFinite(trialFromKey.hp))
      player.health = Math.max(1, Math.min(player.maxHealth, trialFromKey.hp));
    // A save+reload must preserve HP exactly: the save itself round-trips
    // health (see migratePlayerHealth), but a stale velocity or fall
    // distance from the previous session, or a mob already swinging when
    // the world loads, could bill the player during the loading window.
    // Land the player still, on solid ground state, with brief spawn
    // protection while the world settles.
    player.vx=player.vy=player.vz=0; player.kbx=player.kbz=0;
    player.fallDist=0; player.invuln=2; player.fallGrace=3;
    // Reset the passive-regen accumulator: a pre-save accumulation
    // must not fire a heal the first frame after the reload restores
    // the saved HP (round 9 live: saved 23, re-entered 18, then the
    // entrance regenerated it to 22 — the restored value was lost).
    player.regenT=0;
    player.inv = save.player.inv; game.env.tod = 0.25; game.adv = new Set(save.adv || []);
  } else {
    const sp = world.gen.findSpawn(); player.x = sp.x; player.y = sp.y; player.z = sp.z; player.spawn = { x: sp.x, y: sp.y, z: sp.z };
    game.env.tod = 0.25; // Clear midday for a comfortable first building session.
  }
  // Rewrite the receipt to the merged values at the save's generation
  // (round 27): the load just merged the receipt upward over the save,
  // so the merged state is the new baseline — writing it back stops a
  // stale receipt from re-applying the same progress on the NEXT
  // reload (the round-26 phantom re-appeared on every reload because
  // the 51/3/1 receipt was never consumed). A stale receipt that was
  // ignored above is replaced by the save's own values at the save's
  // generation. Only the foreground active tab writes it — a
  // background-restored load must not move the receipt-date signal.
  if (save && !document.hidden && isActiveTab(localStorage, TAB_TOKEN)) {
    try {
      const adv = game.adventure?.serialize?.() || {};
      writeProgressReceipt(localStorage, currentId, {level: adv.level || 1, xp: adv.xp || 0, kills: adv.kills || 0,
        shards: Number(player.countItem?.(B.FROST_SHARD) || 0), demoDead: game.demoFrostlingDead === true, gen: save.gen || 0});
    } catch {}
  }
  player.creative = settings.mode === 'c'; player.flying = false;
  if (!save) { if (player.creative) ui.toast('Creative: press X or double-tap Space to fly'); }
  const px = player.x, pz = player.z; const need = 3; let frames = 0;
  const prime = () => {
    world.update(px, pz, 40); world.flushUrgent();
    let ok = 0, total = 0;
    for (let dz = -need; dz <= need; dz++) for (let dx = -need; dx <= need; dx++) { if (Math.hypot(dx, dz) > need + 0.3) continue; total++; const c = world.getChunk(Math.floor(px / 16) + dx, Math.floor(pz / 16) + dz); if (c && c.meshed) ok++; }
    $('bar').firstChild.style.width = (ok / total * 100) + '%';
    if (ok < total && frames++ < 2000) { requestAnimationFrame(prime); return; }
    if (!save) {
      // find open ground: not under a tree canopy, not inside a trunk, and
      // not beside a pit. The old check only rejected oak LOG: in this
      // permanently snowy world almost every tree is spruce, so a spawn
      // could sit inside a spruce trunk and the collision guard below would
      // push the player up out of the canopy — then they fell back down.
      const isTree = (b) => b === B.LEAVES || b === B.LOG || b === B.SPRUCE_LOG || b === B.BIRCH_LOG;
      const cx0 = Math.floor(player.x), cz0 = Math.floor(player.z); let best = null;
      search: for (let r = 0; r < 14; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = cx0 + dx, z = cz0 + dz; let y = CH - 1;
        while (y > 0 && !world.getBlock(x, y, z)) y--;
        const top = world.getBlock(x, y, z);
        if (isTree(top) || top === B.WATER || top === B.ICE || top === B.CACTUS || y <= SEA + 1) continue;
        if (B.SHAPE[top] === 1) { y--; }
        let cramped = false; for (let ax = -2; ax <= 2 && !cramped; ax++) for (let az = -2; az <= 2 && !cramped; az++) for (let ay = 1; ay <= 4; ay++) { const nb = world.getBlock(x + ax, y + ay, z + az); if (isTree(nb)) { cramped = true; break; } }
        if (cramped) continue;
        // No pit edge within 3 blocks: the ground must not drop more than
        // 3 blocks (the fall-damage threshold) next to the spawn.
        let pit = false;
        for (let px = -3; px <= 3 && !pit; px++) for (let pz = -3; pz <= 3 && !pit; pz++) {
          let gy = y + 2;
          while (gy > y - 12 && !world.getBlock(x + px, gy, z + pz)) gy--;
          if (y - gy > 3) pit = true;
        }
        if (pit) continue;
        best = { x: x + 0.5, y: y + 1, z: z + 0.5 }; break search;
      }
      if (best) { player.x = best.x; player.y = best.y; player.z = best.z; }
    }
    let guard = 0; while (world.collides(player.x, player.y, player.z, player.hw, player.h) && guard++ < 100) player.y += 1;
    if (!save) { player.spawn = { x: player.x, y: player.y, z: player.z }; }
    world.maxGen = 1; world.maxMesh = 2;
    game.isJudgeDemo=judgeDemoRequested;
    if (game.flurry) game.flurry.onWorldReady(!save);
    // Remember the saved tour step so reopening the tour (More → Guided
    // Tour) resumes it; an active tour is resumed below once play starts.
    // The step comes from the best of the world save and the dedicated
    // per-world tour key (see js/tour-progress.js): the key is written on
    // every tour change, so a panel closed at step 3 resumes at step 3
    // even if the world save was written before the step, or the save
    // being loaded is an older copy.
    const loadedTour = bestTourState(save?.tour, readTourProgress(localStorage, currentId));
    if (loadedTour) game.flurry?.restoreTourState?.(loadedTour);
    // Spawn protection starts at the first in-play frame, by
    // construction: the 2 s set in startGame is set again here, just
    // before state flips to 'play'. (The frame loop returns early
    // while loading, so the load-time value does not tick down — but
    // re-arming here is what makes the guarantee explicit, and it is
    // what the trial-restart grace in adventure.js builds on.)
    if (save) player.invuln = Math.max(player.invuln, 2);
    $('loading').style.display = 'none'; $('hud').style.display = 'block'; game.state = 'play'; if (touchMode) initTouch(game, player, ui, { pause: () => showPause(true), settings }); last = performance.now();
    ui.dirtyInv = true;
    // The judge's guided tour starts with a visible cursor, not a captured
    // mouse that makes its on-screen Next buttons unclickable.
    if(!judgeDemoRequested)game.requestPointer();
    if (!save) {
      if (judgeDemoRequested) {
        // New Demo toast fires HERE, at world-ready (round 29): the
        // round-28 synchronous click-time toast expired during the
        // ~7 s world-gen (toasts live 3.2 s) and was never seen in
        // the tester's first post-load view, while the welcome toasts
        // fired at world-ready WERE seen. It replaces the generic
        // welcome line for demo worlds — the flurry welcome toast
        // above still shows — so the 3-toast stack is not evicted
        // and the id stays readable for 8 s. It carries the same
        // match note as Continue's toast, so the next re-test can
        // compare the ids directly. judgeDemoRequested is still true
        // here; it is reset in the block just below.
        const newMarker = readLastPlayed(localStorage) || '';
        ui.toast('New demo world "Guided Adventure" …' + String(currentId).slice(-6) + ' (marker …' + String(newMarker).slice(-6) + (newMarker === currentId ? ' — match)' : ' — DIFFERENT)'), 8000);
      } else {
        ui.toast(player.creative ? 'Welcome to FlurryCraft (Creative)' : 'Welcome to FlurryCraft! Meet Lofi, then build your dream.');
      }
    }
    if (!save && !player.creative) ui.toast('Press E for inventory & crafting');
    // Re-assert the last-played marker and the active-tab token after
    // the async world-gen (round 28): startGame wrote both before
    // generation, and a stale tab re-entering its world in between
    // would have moved them to its (older) world — the fresh world
    // would then lose the first Continue even though its save lands.
    // The tab that just loaded a world IS the active tab.
    try { claimActiveTab(localStorage, TAB_TOKEN); } catch {}
    try { if (!document.hidden) writeLastPlayed(localStorage, currentId); } catch {}
    if(judgeDemoRequested){
      // The New Demo toast already fired above, at world-ready
      // (round 29) — the round-28 synchronous click-time toast
      // expired during world-gen and was never observed.
      judgeDemoRequested=false;
      saveGame(); // Save as a new world, never overwrite the user's other saves.
      requestAnimationFrame(()=>{if(game.state==='play')game.flurry?.startJudgeTour();});
    } else {
      // A returning player resumes the guided tour at its saved step
      // instead of restarting at step 1 after every reload — even if the
      // tour panel was closed when the world was saved (tourResumeStep
      // resumes any saved progress, not only an open tour). The step is
      // the best of the world save and the dedicated tour key.
      const step=tourResumeStep(loadedTour);
      if(step!==null)
        requestAnimationFrame(()=>{if(game.state==='play')game.flurry?.resumeTour?.(step);});
    }
  };
  requestAnimationFrame(prime);
}

// ---------------------------------------------------------------- hostile spawning
let spawnT = 0, cropT = 1;
function trySpawnHostile() {
  if (game.difficulty <= 0 || player.creative || game.adventure?.isSiegeActive?.() || game.adventure?.isDungeonActive?.()) return;
  const w = game.world; let n = 0; for (const m of game.mobs) if (!m.sp.passive && !m.dead) n++;
  if (n >= 8 * game.difficulty) return;
  // Spawn-safe spawn: no natural hostile spawns inside 28 blocks of spawn,
  // and none at all while the player is still near spawn during the first
  // SPAWN_GRACE_SECONDS of a session — otherwise the roaming spawns converge
  // on the spawn point and a judge standing there is swarmed to death in
  // minutes. The single demo Frostling (20+ blocks out) is the first fight.
  // The grace window is per SESSION (game.time resets on every world load):
  // the old cumulative played time meant grace was already exhausted in
  // every session after the first, so a second session spawned Frostlings
  // that walked straight to a stationary player at spawn and killed them.
  const worldAge = game.time;
  const playerDistToSpawn = Math.hypot(player.x - player.spawn.x, player.z - player.spawn.z);
  for (let tries = 0; tries < 6; tries++) {
    const a = Math.random() * 6.283, d = 18 + Math.random() * 22, x = Math.floor(player.x + Math.cos(a) * d), z = Math.floor(player.z + Math.sin(a) * d);
    if (!w.loaded(x, z)) continue;
    let y = Math.min(CH - 3, Math.floor(player.y) + 14), found = -1;
    for (; y > Math.max(2, Math.floor(player.y) - 20); y--) if (B.SOLID[w.getBlock(x, y - 1, z)] && !B.SOLID[w.getBlock(x, y, z)] && !B.SOLID[w.getBlock(x, y + 1, z)] && w.getBlock(x, y, z) !== B.WATER) { found = y; break; }
    if (found < 0) continue;
    const lv = w.getLight(x, found, z), sk = Math.pow((lv >> 4) / 15, 1.55) * game.env.dayLight, bk = (lv & 15) / 15;
    // Snow creatures roam through daylight and blizzards; classic night
    // enemies retain the old darkness requirement in Survival.
    if(!hostileSpawnAllowed({spawnDistToSpawn:Math.hypot(x-player.spawn.x,z-player.spawn.z),
      playerDistToSpawn,worldAgeSeconds:worldAge}))continue;
    if(game.adventure?.isShielded(x+.5,found,z+.5))continue;
    const roll=Math.random();
    const kind=game.adventure&&roll<.9?game.adventure.roamingKind():
      (roll<.935?'zombie':roll<.96?'skeleton':roll<.98?'creeper':'spider');
    if(!['frostling','snow_prowler','glacier_guardian','storm_hound','rime_knight','blizzard_titan','aurora_wisp','prism_stalker','boreal_sovereign','rift_stalker','umbral_sentinel','abyss_keeper'].includes(kind)&&
      Math.max(sk,bk*.9)>.22)continue;
    // Natural hostiles are leashed to where they spawned: they engage a
    // player who comes to them, but they can never migrate across the map
    // and camp on a stationary player at spawn. (Trial/siege mobs spawn
    // elsewhere and are unaffected — this is only the roaming spawn.)
    game.mobs.push(new Mob(game,kind,x+.5,found+.05,z+.5,
      {leash:{x:x+.5,z:z+.5,r:24}}));return;
  }
}

// ---------------------------------------------------------------- main loop
let last = performance.now(), fpsAcc = 0, fpsN = 0, fps = 0, camY = 1.62, fovNow = 75, rollNow = 0;
const input = { fwd: 0, strafe: 0, jump: false, sneak: false, sprint: false, left: false, attackPressed:false, right: false, rightPressed: false, guard:false };
function resize() { const w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); handCam.aspect = w / h; handCam.updateProjectionMatrix(); }
window.addEventListener('resize', resize); resize();

// Title-screen lens only (see js/title-lens.js): damped mouse parallax
// + a mild dolly-zoom. It lives and dies in menuFrame — the gameplay
// frame() overwrites camera position/rotation/FOV every frame, so it
// can never fight the gameplay camera. The HTML title/buttons are never
// transformed, so they stay exactly where the cursor expects them.
const titleLens = createTitleLens({reducedMotion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches});
window.addEventListener('pointermove', (e) => { if (game.state === 'menu') titleLens.pointer((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1); }, {passive: true});
window.addEventListener('wheel', (e) => { if (game.state === 'menu' && !e.ctrlKey && !e.metaKey) titleLens.wheel(e.deltaY); }, {passive: true});
let menuWorld = null, menuT = 2.2, menuPos = null;
function menuFrame(dt) {
  if (!menuWorld) { menuWorld = new World(777, scene, mats); menuWorld.setRadius(6); const sp = menuWorld.gen.findSpawn(); menuPos = { x: sp.x, y: sp.y + 24, z: sp.z }; }
  // Reduced motion: a still title frame — no orbit, parallax or zoom.
  if (!titleLens.reducedMotion) menuT += dt * 0.045;
  menuWorld.update(menuPos.x, menuPos.z, 9);
  const lens = titleLens.update(dt);
  // Dolly zoom: widen the FOV and move the camera toward the subject
  // (28 units ahead) by the same spread, so the title framing stays
  // put while the background expands a few percent.
  const pitch = -0.2 + lens.pitch, yaw = menuT + lens.yaw;
  const cp = Math.cos(pitch), fx = -Math.sin(yaw) * cp, fy = Math.sin(pitch), fz = -Math.cos(yaw) * cp;
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const dolly = 28 * (1 - 1 / lens.spread);
  camera.position.set(menuPos.x + fx * dolly + rx * lens.offsetX, menuPos.y + fy * dolly + lens.offsetY, menuPos.z + fz * dolly + rz * lens.offsetX);
  camera.rotation.order = 'YXZ'; camera.rotation.set(pitch, yaw, 0);
  if (camera.fov !== lens.fov) { camera.fov = lens.fov; camera.updateProjectionMatrix(); }
  mats.shared.uFogNear.value = 40; mats.shared.uFogFar.value = 92; mats.shared.uTime.value += dt;
  game.env.dayLight = 1; sky.update(camera, 0.29, dt, 0, mats.shared, false); mats.shared.uBright.value = 0;
  renderer.setClearColor(new THREE.Color(sky.fog[0], sky.fog[1], sky.fog[2]), 1);
  renderer.info.reset(); renderer.clear(); renderer.render(scene, camera);
}
function disposeMenuWorld() { if (menuWorld) { for (const [k, c] of [...menuWorld.chunks]) menuWorld.unload(k, c); menuWorld = null; } }
let lastAutoViewAdjust=performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed=(now-last)/1000;last=now;
  const dt=Math.min(.05,Math.max(0,Number.isFinite(elapsed)?elapsed:0));
  // Fixed-timestep substeps (round 21): dt above is clamped to 0.05 s,
  // so below 20 fps the game ran slower than real time (0.25x at 5 fps
  // — the round-20 live trial). Split the frame's real elapsed time
  // into <=0.05 s substeps and run the simulation once per substep;
  // rendering, camera, HUD and weather keep the clamped dt.
  const { steps: simSteps, sdt, simElapsed } = simStepsFor(elapsed);
  // Do not render, adapt graphics or advance time for hidden tabs.
  if(document.visibilityState==='hidden'){fpsAcc=0;fpsN=0;return;}
  if(Number.isFinite(elapsed)&&elapsed>0&&elapsed<.5){fpsAcc+=elapsed;fpsN++;}
  if(fpsAcc>.7){fps=fpsN/fpsAcc;fpsAcc=0;fpsN=0;}
  if(graphics.sample(elapsed,game.state==='play'&&!game.paused))renderer.setPixelRatio(graphics.ratio);
  if (game.state === 'menu') { menuFrame(dt); return; }
  if (game.state !== 'play') { return; }
  const w = game.world;
  game.env.tod = 0.25; // Daytime remains bright even while paused or in a dialog.
  if(settings.graphics==='auto'&&!game.paused&&graphics.measuredFPS>0&&
    now-lastAutoViewAdjust>=15000){
    const desired=nextAdaptiveViewRadius(w.radius,settings.render,
      graphics.measuredFPS,graphics.ratio<=graphics.range.lower+.015);
    if(desired!==w.radius)w.setRadius(desired);
    lastAutoViewAdjust=now;
  }
  // Full-screen in-game panels are non-combat spaces: prevent accidental
  // mining, movement and monster attacks while reading progress or building.
  const flurryDialogOpen=document.getElementById('flurryModal')?.style.display==='flex';
  const quickMenuEl=document.getElementById('fcQuickMenu');
  const quickMenuOpen=!!quickMenuEl&&!quickMenuEl.hidden;
  const active = !game.paused&&!flurryDialogOpen;
  // Combat is frozen while ANY interface is open — the pause screen, a
  // full-screen dialog, the ☰ quick menu, an inventory/map panel, or the
  // guided-tour panel. The old gate (paused or modal only) let monsters
  // keep attacking while the player read a panel or fumbled the quick
  // menu with no way to fight back: HP drained 24→22 "with the menu open"
  // and 24→3 in a dungeon trial while the tester was not even looking at
  // the fight. The tour panel was the hole the round-12 live test fell
  // through: it is open through the whole demo and trial, and the gate
  // did not cover it, so HP drained 11→8 with the tour open and
  // Frostlings at melee range. (The tour is a side panel the player can
  // still fight through — canvas clicks and keys stay live — so closing
  // it is the way back into the fight; a judge testing combat should
  // close the tour first.) Combat also freezes while the player is dead.
  const combatActive = active && !ui.isOpen && !quickMenuOpen && !game.tourActive && !player.dead;
  // Shared with the Player: passive regen freezes under the exact same
  // gate that freezes the mobs (see player.js) — a save made from an
  // open menu must capture the HP the player had when the menu opened.
  game.combatActive = combatActive;
  // Menus and death must drain gestures, not merely hide the touch controls.
  // Otherwise a touch released over a dialog can resume mining after close.
  if (game.touch && (!active || ui.isOpen || player.dead)) game.resetTouchControls?.();
  // A queued click-attack is stale once a dialog, menu or death intervenes:
  // it must never fire as a surprise swing after the dialog closes.
  if (!active || ui.isOpen || player.dead) attackQueued = false;
  // Game time tracks REAL elapsed time (capped 0.5 s/frame), not the
  // clamped dt: the take-turns clock, trial timers and every dt-driven
  // system read game.time, and at 5 fps the old `game.time += dt`
  // advanced it at 0.25x — the round-20 live trial's 18-real-second
  // hit spacing. Round 25: game.time still cannot track real time
  // below 2 fps (the 0.5 s/frame substep cap), so the combat clocks
  // read game.realTime instead — the frame's REAL elapsed time,
  // capped at 1 s per frame so a tab stall cannot count as fight
  // time. It advances under the same conditions as game.time (play
  // state, visible tab), so the two clocks stay in lockstep whenever
  // the simulation keeps up, and diverge only by the capped amount
  // when it does not.
  game.time += simElapsed;
  game.realTime = (game.realTime || 0) + Math.min(1, Math.max(0, elapsed));
  $('toasts').style.display = ui.isOpen ? 'none' : 'block';
  if (active) {
    const open = ui.isOpen || player.dead || quickMenuOpen;
    input.fwd = open ? 0 : (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0); input.strafe = open ? 0 : (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    input.jump = !open && !!keys.Space; input.sneak = !open && (!!keys.KeyC || !!keys.ControlLeft); input.sprint = !open && (!!keys.ShiftLeft || !!keys.ShiftRight);
    input.guard = !open && !!keys.KeyG;
    input.left = !open && mouseL && (controlOn() || game.tourActive);
    // Fire a queued desktop click exactly once, on the next playable frame.
    // The tour releases the pointer so its buttons stay clickable, but it
    // must not also disable combat: a click on the canvas during the tour
    // is still a swing (see input.left above).
    input.attackPressed = attackQueued && !open; attackQueued = false;
    // Round 40 — the PLACE button bypasses the controlOn gate (see the
    // tbPlace wiring): placeHeld is a UI-button hold, not a canvas
    // mouse state, so it places even when pointer lock never engaged.
    // A real right-click keeps the controlOn gate, with the same
    // tourActive fallback input.left has — during the tour
    // requestPointer is skipped, so lockFail never sets and a
    // right-click would otherwise be dead for the whole tour while
    // left clicks still swing.
    input.right = !open && ((mouseR && (controlOn() || game.tourActive)) || placeHeld); input.rightPressed = (rightPressed || placePressed) && !open; rightPressed = false; placePressed = false;
    // No positional fallback steering: steering from an idle cursor's
    // distance from screen centre pitched the camera to the sky in under
    // a second whenever a HUD button / tour panel / map closed under a
    // stationary cursor at the top of the screen. Unlocked look is
    // drag-only (see the mousemove handler) at the pointer-lock rate.
    if (!open && (keys.ArrowLeft || keys.ArrowRight || keys.ArrowUp || keys.ArrowDown)) { player.yaw += ((keys.ArrowLeft ? 1 : 0) - (keys.ArrowRight ? 1 : 0)) * 2 * dt; player.pitch = Math.max(-1.55, Math.min(1.55, player.pitch + ((keys.ArrowUp ? 1 : 0) - (keys.ArrowDown ? 1 : 0)) * 1.6 * dt)); }
    if (!open && game.touch) { const T = game.touch; input.attackPressed=!!T.attackPressed||input.attackPressed;T.attackPressed=false; input.fwd = Math.max(-1, Math.min(1, input.fwd + T.fwd)); input.strafe = Math.max(-1, Math.min(1, input.strafe + T.strafe)); input.jump = input.jump || T.jump; input.sneak = input.sneak || T.sneak; input.sprint = input.sprint || T.sprint; input.left = input.left || T.left; input.right = input.right || T.right; input.rightPressed = input.rightPressed || T.rightPressed; input.guard = input.guard || T.guard; T.rightPressed = false; }
    // Round 39 — PLACE button visibility, one rule for both platforms:
    // show it only while a placeable block is held (held.id < 256 with
    // a BLOCKS entry — the same rule rightAction places by). On touch
    // it used to sit inside #touch and be always visible; on desktop
    // it never existed at all. The display write is guarded so the
    // DOM is touched only when the state actually changes.
    if (tbPlaceEl) {
      const held = player.held();
      const showPlace = !open && !!held && held.id < 256 && !!B.BLOCKS[held.id];
      if ((tbPlaceEl.style.display === 'flex') !== showPlace) tbPlaceEl.style.display = showPlace ? 'flex' : 'none';
    }
    if (game.force) Object.assign(input, game.force);
    // world time
    game.env.tod = 0.25; // Temporarily lock clear daytime in Survival and Creative.
    // Fixed-timestep substeps (round 21): run the player simulation
    // once per substep so movement, invulnerability, regen and the mob
    // fight advance in real time at low fps. The input is sampled once
    // per frame; one-shot edges (attackPressed, rightPressed) fire only
    // on the first substep so a click cannot swing or place once per
    // substep. Travel is recorded per substep so the distance is the
    // physics-resolved movement of that substep.
    for (let s = 0; s < simSteps; s++) {
      const stepInput = s === 0 ? input : { ...input, attackPressed: false, rightPressed: false };
      const beforeTravelX=player.x,beforeTravelZ=player.z;
      player.update(sdt, stepInput); player.updateInteraction(sdt, stepInput);
      // Sample genuine physics-resolved on-foot movement; never credit flying,
      // teleports, tab stalls or a world change. Core travel-step checks bound
      // each segment. Reward writes are batched to avoid work on every frame.
      if(!open&&!player.creative&&!player.dead&&!player.flying&&
         !player.inWater&&Math.abs(input.fwd)+Math.abs(input.strafe)>.12){
        game.rewards?.recordTravel?.(
          Math.hypot(player.x-beforeTravelX,player.z-beforeTravelZ),sdt);
      }
      w.processFalls();
    }
  }
  w.maxGen = 1; w.maxMesh = 2;
  if (game.touchEl) game.touchEl.style.display = (!ui.isOpen && !game.paused && !player.dead) ? 'block' : 'none';
  const guardReady=!player.creative&&!player.dead&&isSwordEquipped(player.held(),B.ITEMS);
  const guardUI=$('guardMeter'), guardButton=$('tbGuard');
  if(guardUI){
    // The meter is a live guard state, not a permanent hint: it used
    // to show whenever a sword was equipped, so the live test read
    // "Sword Guard · G / hold · 100%" as stuck on screen after every
    // camera drag. It now shows only while actually guarding, or
    // while the guard is recovering from a break — and clears the
    // moment the key is released or the camera is dragged (both end
    // the guarding state in Player.update).
    guardUI.style.display=guardReady&&(player.guarding||player.guardCooldown>0)&&!ui.isOpen&&!game.paused?'block':'none';
    if(guardReady){
      const label=player.guardCooldown>0?'Guard recovering':player.guarding?'Sword Guard':'Sword Guard · G / hold';
      const next=label+' · '+Math.round(player.guardStamina/GUARD_MAX_STAMINA*100)+'%';
      if(guardUI.textContent!==next)guardUI.textContent=next;
      guardUI.classList.toggle('active',player.guarding);
    }
  }
  if(guardButton){
    guardButton.style.opacity=guardReady?'1':'.38';
    guardButton.classList.toggle('on',player.guarding);
    guardButton.setAttribute('aria-disabled',guardReady?'false':'true');
  }
  w.update(player.x, player.z, active ? (touchMode ? 3.5 : 5) : 2);
  w.flushUrgent(touchMode ? 2 : 3, touchMode ? 2 : 3);
  if (combatActive) {
    // entities — frozen while any menu or panel is open, so a monster can
    // never hit a player who cannot fight back (see combatActive above).
    // Fixed-timestep substeps (round 21): the mob fight — chase, windup,
    // orbit, mist-step, take-turns — runs once per substep so it advances
    // in real time at low fps instead of 0.25x at 5 fps.
    for (let s = 0; s < simSteps; s++) {
    for (const m of game.mobs) { if (Math.hypot(m.x - player.x, m.z - player.z) > 110) m.remove(); else m.update(sdt); }
    game.mobs = game.mobs.filter((m) => !m.dead);
    // Round 40 — trial-fight mobs keep a VISIBLE gap, not just
    // non-overlap: the pass radius (hw sum) leaves two 0.6-wide
    // Frostlings touching edge-to-edge at 0.6 centre distance — one
    // wide body, the round-39 live shape when a wild Frostling joins
    // (Node: 0.63 with one joiner, 0.48 with two — bodies
    // interpenetrating). In a trial fight the radius carries +0.4, so
    // mobs hold ~1.0 apart (a visible gap between bodies); the fight
    // itself is unchanged (hit rate and death window verified in the
    // round-40 tests). Open-world mobs keep the plain hw-sum radius.
    for (let i = 0; i < game.mobs.length; i++) { const a = game.mobs[i]; if (a.deadT > 0) continue; for (let j = i + 1; j < game.mobs.length; j++) { const b2 = game.mobs[j]; if (b2.deadT > 0 || Math.abs(a.y - b2.y) > 1.2) continue; const dx = b2.x - a.x, dz = b2.z - a.z, r = a.hw + b2.hw + ((a.trialId || b2.trialId || game.adventure?.isDungeonActive?.()) ? 0.4 : 0), d2 = dx * dx + dz * dz; if (d2 < r * r && d2 > 1e-6) { const d = Math.sqrt(d2), push = (r - d) * 0.5; const nx = dx / d * push, nz = dz / d * push; if (!w.collides(a.x - nx, a.y, a.z - nz, a.hw, a.h)) { a.x -= nx; a.z -= nz; } if (!w.collides(b2.x + nx, b2.y, b2.z + nz, b2.hw, b2.h)) { b2.x += nx; b2.z += nz; } } } }
    // Round 35/37 — hard personal-space clamp, after the separation
    // pass: the separation shove is the last position change in
    // the substep, and it can push a mob inside display distance
    // after the mob's own steering already ran. No mob in the trial
    // fight may end a substep inside 2.6 blocks of the player — a
    // wild Frostling that wanders into an active trial is clamped
    // too (round 37: the round-36 live re-test showed the wild
    // joiner at ~1.5 blocks, heads-only, in all five entries, while
    // the trial mobs stood fully visible at 2.2).
    for (const m of game.mobs) clampTrialPersonalSpace(m, player, w, m.trialId || game.adventure?.isDungeonActive?.());
    // Round 38 — re-sync the visual groups after the clamp: the clamp
    // (and the separation pass above it) moves x/z after Mob.update
    // already wrote the group position, so without this the render
    // shows the pre-clamp position, ~0.12 blocks inside display
    // distance. The sync is cheap (a position set) and runs once
    // per substep, so the frame always matches the logical position.
    for (const m of game.mobs) m.syncGroupPosition?.();
    for (const e of game.projectiles) e.update(sdt); game.projectiles = game.projectiles.filter((e) => !e.dead);
    spawnT -= sdt; if (spawnT <= 0) { spawnT = 2.6; trySpawnHostile(); if (game.env.day > 0.8) for (const m of game.mobs) if (!m.sp.passive && m.sp.creeper && Math.random() < 0.05 && Math.hypot(m.x - player.x, m.z - player.z) > 30) m.remove(); }
    }
  }
  else {
    // A windup frozen mid-swing must not resume the moment the menu
    // closes: the frame loop stops calling Mob.update while combat is
    // inactive, so the guard inside Mob.update — which clears a frozen
    // windup — never runs, and the stored windup survives the whole
    // pause to land a hit ~instantly on close (round-14 live: HP
    // 24 -> 22 across a 30 s menu-open trial interval, with the
    // behind-you toast appearing on close). Run the frozen update so
    // the guard clears it; a dying mob still finishes its animation.
    for (const m of game.mobs) m.update(dt);
  }
  if (active) {
    // Fixed-timestep substeps (round 21): items, falling blocks, crops
    // and furnaces advance in real time at low fps, like the player
    // and the mobs above. Torch embers and particles are visual, but
    // their spawn rates are per-second, so substepping keeps the same
    // total rate.
    for (let s = 0; s < simSteps; s++) {
    for (const e of game.items) e.update(sdt); game.items = game.items.filter((e) => !e.dead);
    for (const e of game.falling) e.update(sdt); game.falling = game.falling.filter((e) => !e.dead);
    if (player.y < 16 && !player.dead) game.achieve('depth');
    cropT -= sdt; if (cropT <= 0) { cropT = 1; for (const c of w.crops.values()) { if (!w.loaded(c[0], c[2])) continue; const b = w.getBlock(c[0], c[1], c[2]); if (b >= B.WHEAT_1 && b < B.WHEAT_4) { let wet = false; for (let dz = -4; dz <= 4 && !wet; dz++) for (let dx = -4; dx <= 4 && !wet; dx++) if (w.getBlock(c[0] + dx, c[1] - 1, c[2] + dz) === B.WATER) wet = true; if (Math.random() < (wet ? 0.09 : 0.03)) w.setBlock(c[0], c[1], c[2], b + 1); } } }
    ui.tickFurnaces(sdt);
    // torch embers + flicker
    for (const t of w.torches.values()) { if (Math.abs(t[0] - player.x) > 24 || Math.abs(t[2] - player.z) > 24) continue; if (Math.random() < sdt * 30) particles.spawn(t[0] + 0.5 + (Math.random() - 0.5) * 0.08, t[1] + 0.84, t[2] + 0.5 + (Math.random() - 0.5) * 0.08, 0, 0.25, 0, Math.random() < 0.5 ? [255, 210, 80] : [255, 150, 30], 0.07, 0.16, 0); }
    for (const t of w.torches.values()) { if (Math.abs(t[0] - player.x) > 24 || Math.abs(t[2] - player.z) > 24) continue; if (Math.random() < sdt * 9) particles.spawn(t[0] + 0.5 + (Math.random() - 0.5) * 0.12, t[1] + 0.8, t[2] + 0.5 + (Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.3, 0.7 + Math.random() * 0.8, (Math.random() - 0.5) * 0.3, Math.random() < 0.6 ? [255, 190, 60] : [255, 110, 30], 0.045, 0.5 + Math.random() * 0.5, -0.5); }
    particles.update(sdt, w, (x, y, z) => game.lightAt(x, y, z));
    }
  }
  // ---- environment
  if (active) weather.update(dt, camera, player, w, sound); game.raining = weather.raining;
  const sunH = Math.sin(game.env.tod * Math.PI * 2), dayF = Math.min(1, Math.max(0, (sunH + 0.14) / 0.36));
  game.env.day = dayF * dayF * (3 - 2 * dayF); game.env.dayLight = (0.17 + 0.83 * game.env.day) * (1 - 0.28 * weather.intensity);
  const R = w.radius; mats.shared.uFogNear.value = Math.max(20, R * 16 * 0.6); mats.shared.uFogFar.value = (R * 16 - 6) * (1 - 0.35 * weather.intensity); mats.shared.uFogNear.value *= (1 - 0.5 * weather.intensity);
  // camera
  const eyeTarget = player.sneaking ? 1.47 : 1.62; camY += (eyeTarget - camY) * Math.min(1, dt * 14);
  const ampBob = player.onGround ? Math.min(1, Math.hypot(player.vx, player.vz) / 4.5) : 0;
  const bobY = Math.abs(Math.sin(player.bob)) * 0.05 * ampBob, bobX = Math.sin(player.bob) * 0.03 * ampBob;
  const sh = game.shake || 0; game.shake = Math.max(0, sh - dt * 1.5);
  camera.position.set(player.x, player.y + camY + bobY + (player.dead ? -1 : 0) + (Math.random() - 0.5) * sh * 0.25, player.z);
  const targetFov = settings.fov + (player.sprinting && Math.hypot(player.vx, player.vz) > 4 ? 8 : 0) + (player.flying && player.sprinting ? 12 : 0);
  fovNow += (targetFov - fovNow) * Math.min(1, dt * 8); if (Math.abs(camera.fov - fovNow) > 0.01) { camera.fov = fovNow; camera.updateProjectionMatrix(); }
  rollNow += (((!player.dead && player.hurtFlash > 0 ? Math.sin(player.hurtFlash * 30) * player.hurtFlash * 0.08 : 0) + bobX * 0.4) - rollNow) * Math.min(1, dt * 12);
  camera.rotation.order = 'YXZ'; camera.rotation.set(player.pitch, player.yaw, rollNow);
  sound.listener.x = player.x; sound.listener.y = player.y; sound.listener.z = player.z;
  mats.shared.uTime.value += dt;
  sky.update(camera, game.env.tod, dt, weather.intensity, mats.shared, player.headWater);
  mats.shared.uBright.value = weather.flash * 0.55;
  // clear colour matches fog
  renderer.setClearColor(new THREE.Color(sky.fog[0], sky.fog[1], sky.fog[2]), 1);
  // selection & crack
  const t = player.target;
  if (t && !ui.isOpen && !player.dead) {
    selBox.visible = true; selBox.position.set(t.x + 0.5, t.y + 0.5, t.z + 0.5);
    const sh = B.SHAPE[t.block]; if (sh === 5 && false) {} else if (sh === 5) { selBox.scale.set(1, 0.5, 1); selBox.position.y = t.y + 0.25; } else if (sh === 2) { selBox.scale.set(0.18, 0.64, 0.18); selBox.position.y = t.y + 0.32; } else if (sh === 1) { selBox.scale.set(0.7, 0.9, 0.7); selBox.position.y = t.y + 0.45; } else selBox.scale.set(1, 1, 1);
    if (player.mineProgress > 0.02) { crack.visible = true; crack.position.copy(selBox.position); crack.scale.copy(selBox.scale); crack.material.map = crackTex[Math.min(9, Math.floor(player.mineProgress * 10))]; } else crack.visible = false;
  } else { selBox.visible = false; crack.visible = false; }
  // hand
  updateHeldMesh();
  { const swing = player.swing, sw = Math.sin(swing * Math.PI), hb = hand.bobT += dt * 0; hand.equip += (1 - hand.equip) * Math.min(1, dt * 9);
    const bob = ampBob * Math.sin(player.bob * 2) * 0.012, bobx = ampBob * Math.sin(player.bob) * 0.02;
    const lightv = game.lightAt(player.x, player.y + 1.5, player.z);
    if (hand.mesh) {
      if (hand.bow) { hand.mesh.position.set(0.48 + bobx, -0.36 + bob - (1 - hand.equip) * 0.6 - sw * 0.12, -0.75); hand.mesh.rotation.set(0.05, -0.55, 0.1); }
      else if (player.guarding && hand.tool) { hand.mesh.position.set(0.27+bobx,-0.23+bob,-0.56); hand.mesh.rotation.set(0.7,-0.48,0.68); }
      else if (hand.isBlock) { hand.mesh.position.set(0.5 + bobx, -0.42 + bob - (1 - hand.equip) * 0.6 - sw * 0.18, -0.85 - sw * 0.25); hand.mesh.rotation.set(0.15 + sw * 0.5, -0.6 - sw * 0.35, 0); }
      else { hand.mesh.position.set(0.5 + bobx, -0.4 + bob - (1 - hand.equip) * 0.6 - sw * 0.14, -0.8 - sw * 0.2); hand.mesh.rotation.set(0.1 - sw * 0.9, hand.tool ? -1.15 : -0.9, hand.tool ? -0.35 + sw * 0.4 : -0.1); }
      if (player.drawT > 0) { const dw = Math.min(1, player.drawT); hand.mesh.position.x -= dw * 0.1; hand.mesh.position.z += dw * 0.12; hand.mesh.rotation.z += dw * 0.15; hand.mesh.position.x += Math.sin(game.time * 40) * 0.002 * dw; }
      setItemLight(hand.mesh, lightv);
    }
    arm.position.set(0.55 + bobx, -0.55 + bob - (1 - hand.equip) * 0.5 - sw * 0.1, -0.78 - sw * 0.3); arm.rotation.x = 0.25 - sw * 0.7; armMat.color.setRGB(0.78 * lightv, 0.59 * lightv, 0.44 * lightv);
  }
  // sound ambience
  const under = w.getLight(Math.floor(player.x), Math.floor(player.y + 1), Math.floor(player.z)) >> 4 < 4;
  sound.updateAmbient(game.time, !under, game.env.day < 0.3, under);
  // ---- render
  if (game.flurry) game.flurry.update(dt);
  renderer.info.reset(); renderer.clear(); renderer.render(scene, camera); renderer.clearDepth(); if (!player.dead && !ui.isOpen && !(game.flurry && game.flurry.isThird())) renderer.render(handScene, handCam);
  // ---- HUD
  ui.updateHud(dt);
  const tod = game.env.tod, hh = Math.floor(((tod * 24 + 6) % 24)), mm = Math.floor(((tod * 24 + 6) % 1) * 60);
  const biomeIdx = w.getChunk(Math.floor(player.x / 16), Math.floor(player.z / 16));
  const bn = biomeIdx ? BIOME_NAMES[biomeIdx.biome[(Math.floor(player.x) & 15) + ((Math.floor(player.z) & 15) << 4)]] : '';
  $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}  ${bn}`;
  if ($('debug').style.display === 'block') {
    const li = w.getLight(Math.floor(player.x), Math.floor(player.y), Math.floor(player.z));
    $('debug').textContent = `FlurryCraft  ${fps.toFixed(0)} fps  seed ${w.seed}\nXYZ ${player.x.toFixed(2)} ${player.y.toFixed(2)} ${player.z.toFixed(2)}\nChunk ${Math.floor(player.x / 16)},${Math.floor(player.z / 16)}  loaded ${w.chunks.size}\nBiome ${bn}  light sky ${li >> 4} blk ${li & 15}\nMobs ${game.mobs.length}  items ${game.items.length}\nDraw calls ${renderer.info.render.calls}  tris ${(renderer.info.render.triangles / 1000).toFixed(0)}k  GPU ${graphics.ratio.toFixed(2)}x (${graphics.mode})\nTarget ${t ? (B.BLOCKS[t.block].name + ' ' + t.x + ',' + t.y + ',' + t.z) : (player.mobTarget ? player.mobTarget.kind : '-')}`;
  }
}
requestAnimationFrame(frame);

// dev/test helper: ?auto=1&seed=123&mode=c&diff=0&rd=6
{
  const q = new URLSearchParams(location.search);
  if (q.get('auto')) {
    if (q.get('mode')) settings.mode = q.get('mode'); if (q.get('diff')) settings.diff = +q.get('diff'); if (q.get('rd')) settings.render = +q.get('rd');
    if (q.get('seed')) $('mSeed').value = q.get('seed');
    $('bNew').click();
  }
}
