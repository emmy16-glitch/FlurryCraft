// FlurryCraft round 6 judge-blocker tests.
// Live re-test of round 5 (?v=5, 12:19-13:39 WAT): spawn safety, Frostling
// visibility, 4 dmg, X fly, tour resume after explicit Save, sword on
// respawn and Enter Dungeon all PASS. Remaining failures fixed here:
//  1. Tour does not auto-save on panel close (advance to step 3, close
//     with X, reload -> step 1; explicit Save World at step 3 resumed).
//  2. Map labels: distinct same-name sites (Cave Mouth x11, Cabin Cache
//     x8, Treasure Chest x6, Crypt x3, Territory x3, Refuge x2).
//  3. Camera drifts slowly left when idle with no input.
//  4. Dungeon trial not saved (saved mid-trial, reloaded outside it).
//  5. Dungeon HUD labels linger after Return to Spawn.
//  6. Hotbar slot 7 highlighted while the sword is held in slot 1.
//  7. Kill chain: Frostlings retreat after a hit; desktop clicks must
//     still be able to finish one (numbers left alone — see test below).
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
const explorerCore = read('js/explorer-map-core.js');
const html = read('index.html');
const mobsSrc = read('js/mobs.js');
const playerSrc = read('js/player.js');

import { tourProgressKey, writeTourProgress, readTourProgress, clearTourProgress, bestTourState } from '../js/tour-progress.js';
import { tourResumeStep } from '../js/judge-tour-core.js';
import { clusterMapLabels, shortenMapLabel, placeMapLabel } from '../js/explorer-map-core.js';

// --- Issue 1: tour progress is persisted on panel close, not only on Save World ---
test('tour progress key round-trips per world and never leaks between worlds', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  assert.equal(writeTourProgress(storage, 'wDemo', { index: 3, savedIndex: 3, active: false }), true);
  assert.deepEqual(readTourProgress(storage, 'wDemo'), { index: 3, savedIndex: 3, active: false });
  assert.equal(readTourProgress(storage, 'wOther'), null, 'a different world has no tour progress');
  assert.equal(writeTourProgress(storage, 'wDemo', { index: 99, savedIndex: 99, active: false }), false, 'out-of-range steps are rejected');
  assert.deepEqual(readTourProgress(storage, 'wDemo'), { index: 3, savedIndex: 3, active: false }, 'a rejected write does not clobber the good step');
  clearTourProgress(storage, 'wDemo');
  assert.equal(readTourProgress(storage, 'wDemo'), null, 'deleting a world clears its tour key');
  assert.match(tourProgressKey('wDemo'), /^flurrycraft_tour_v1_wDemo$/);
});

test('bestTourState takes the higher step from key or world save, and a finished tour stays finished', () => {
  assert.deepEqual(bestTourState({ index: 1, savedIndex: 1, active: false }, { index: 3, savedIndex: 3, active: false }),
    { index: 3, savedIndex: 3, active: false }, 'the key at step 3 beats a stale save at step 1');
  assert.deepEqual(bestTourState({ index: 3, savedIndex: 3, active: false }, null),
    { index: 3, savedIndex: 3, active: false }, 'a missing key falls back to the save');
  assert.deepEqual(bestTourState(null, null), null);
  // Finished tour (step 0, inactive) in the key must not resurrect progress.
  assert.equal(tourResumeStep(bestTourState({ index: 3, savedIndex: 3, active: false }, { index: 0, savedIndex: 0, active: false })), 3,
    'a finished key does not erase the save — the higher step wins');
  assert.equal(tourResumeStep({ index: 0, savedIndex: 0, active: false }), null, 'a finished tour never auto-opens');
});

test('tour survives the exact live sequence: advance, close panel, reload, resume at step 3', async () => {
  // Minimal DOM stub (same shape as the round-5 reload test).
  class El {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase(); this.children = []; this.textContent = '';
      this.className = ''; this.style = {}; this.listeners = {}; this.disabled = false;
      this.hidden = false; this.isConnected = true;
      this.classList = { toggle() {}, add() {}, remove() {} };
    }
    set innerHTML(html) {
      this.children = [];
      for (const m of String(html).matchAll(/<(\w+)[^>]*class="([^"]+)"/g)) {
        const el = new El(m[1]); el.className = m[2]; this.children.push(el);
      }
    }
    get innerHTML() { return ''; }
    appendChild(e) { this.children.push(e); return e; }
    setAttribute() {}
    addEventListener(t, fn) { this.listeners[t] = fn; }
    querySelector(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      const q = (el) => { for (const c of el.children) { if (cls && c.className.split(' ').includes(cls)) return c; const f = q(c); if (f) return f; } };
      return q(this);
    }
  }
  const priorDoc = globalThis.document;
  const doc = { head: new El('head'), body: new El('body'), createElement: (t) => new El(t) };
  globalThis.document = doc;
  try {
    const { initJudgeTour } = await import('../js/judge-tour.js');
    // Fake localStorage standing in for the dedicated tour key.
    const store = new Map();
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    const mk = () => {
      const g = { state: 'play', paused: false, tourActive: false, releasePointer() {}, player: { dead: false }, ui: { isOpen: false } };
      // This mirrors flurry.js onTourChange: every change writes the world
      // save AND the dedicated per-world key.
      const t = initJudgeTour({
        game: g, openAdventure() {}, openBlocks() {}, openRewards() {},
        openStudio() {}, openMarketplace() {}, isDialogOpen: () => false,
        onTourChange: (st) => writeTourProgress(storage, 'wDemo', st),
      });
      return { g, t };
    };
    const first = mk();
    first.t.start();
    const root = doc.body.children[doc.body.children.length - 1];
    const next = root.querySelector('.fc-tour-next');
    next.listeners.click(); next.listeners.click(); next.listeners.click();
    assert.equal(first.t.getState().index, 3, 'tour advanced to step 3');
    // THE live step round 5 never tested: close the panel with X, then reload.
    const closeBtn = root.querySelector('.fc-tour-close');
    closeBtn.listeners.click();
    assert.equal(first.t.getState().index, 3, 'closing the panel keeps step 3 in memory');
    // Reload: brand-new tour instance. The world save is stale at step 1
    // (as if the big save never carried the close); the key must carry it.
    const staleSaveTour = { index: 1, savedIndex: 1, active: false };
    const loadedTour = bestTourState(staleSaveTour, readTourProgress(storage, 'wDemo'));
    assert.equal(loadedTour.savedIndex, 3, 'the dedicated key rescues step 3 from a stale save');
    const second = mk();
    second.t.restore(loadedTour);
    const step = tourResumeStep(loadedTour);
    assert.equal(step, 3, 'prime() resumes at step 3, not step 1');
    assert.equal(second.t.start(step), true, 'tour starts on the fresh page');
    assert.equal(second.t.getState().index, 3, 'fresh page resumes at step 3 after a panel close');
  } finally { globalThis.document = priorDoc; }
});

test('tour wiring: every tour change writes the dedicated key, world load reads the best of key and save', () => {
  // Round 11: the callback also re-aims at Lofi when the tour goes Back
  // to step 1, so the assertion pins the two writes, not the exact body.
  assert.match(flurry, /onTourChange:\(state\)=>\{game\.saveGame\?\.\(\);if\(game\.worldId\)writeTourProgress\(localStorage,game\.worldId,state\);/,
    'onTourChange writes both the world save and the per-world tour key');
  assert.match(flurry, /if\(state\.active&&state\.index===0\)faceLofiIfAtSpawn\(\);/,
    'going Back to tour step 1 re-aims the camera at Lofi (round 11)');
  assert.match(flurry, pinRegex('from \'./tour-progress.js', '\''), 'flurry imports the tour-progress module');
  assert.match(main, /bestTourState\(save\?\.tour, readTourProgress\(localStorage, currentId\)\)/,
    'prime() takes the best of the world save and the tour key');
  assert.match(main, /tourResumeStep\(loadedTour\)/, 'prime() auto-resumes from the merged tour state');
  assert.match(main, /clearTourProgress\(localStorage,id\)/, 'deleting a world clears its tour key');
});

// --- Issue 2: map labels cluster same-name distinct sites ---
test('clusterMapLabels collapses 11 same-name sites into one counted label', () => {
  // A realistic dense centre cluster, as listed in the round-6 live test.
  const mk = (name, x, z) => ({ name, x, z, kind: 'cave' });
  const items = [
    ...Array.from({ length: 11 }, (_, i) => mk('Natural Cave Mouth', -4 + i, 2 + (i % 3))),
    ...Array.from({ length: 8 }, (_, i) => mk('Abandoned Cabin Cache', 3 + i, -2 + (i % 2))),
    ...Array.from({ length: 6 }, (_, i) => mk('Crypt Treasure Chest', -2 + i, 6)),
    ...Array.from({ length: 3 }, (_, i) => mk('Buried Crypt', 10 + i * 2, 10)),
    { name: 'Frost Ruins', x: -31, z: 13, kind: 'dungeon' },
    { name: 'Spawn', x: 0, z: 0, kind: 'spawn' },
  ];
  const project = (m) => ({ x: 168 + m.x * 2, y: 168 + m.z * 2 });
  const labels = clusterMapLabels(items, project);
  const shown = [...labels.values()].filter(Boolean);
  assert.equal(shown.length, 6, '33 markers collapse to 6 labels: one per distinct site group');
  assert.ok(shown.includes('Natural Cave Mouth ×11'), 'cave mouths counted, not listed 11 times');
  assert.ok(shown.includes('Abandoned Cabin Cache ×8'));
  assert.ok(shown.includes('Crypt Treasure Chest ×6'));
  assert.ok(shown.includes('Buried Crypt ×3'));
  assert.ok(shown.includes('Frost Ruins'), 'a lone site keeps its plain name');
  assert.ok(shown.includes('Spawn'));
  // Every marker still gets a dot: only the label is suppressed.
  assert.equal(labels.size, items.length, 'every marker keeps an entry (dot or label)');
  assert.equal([...labels.values()].filter((v) => v === '').length, items.length - 6, 'non-representatives are dot-only');
});

test('clusterMapLabels keeps same-name sites apart when they are far apart', () => {
  const items = [
    { name: 'Natural Cave Mouth', x: 0, z: 0 },
    { name: 'Natural Cave Mouth', x: 200, z: 200 },
  ];
  const labels = clusterMapLabels(items, (m) => ({ x: m.x, y: m.z }));
  assert.deepEqual([...labels.values()].sort(), ['Natural Cave Mouth', 'Natural Cave Mouth'],
    'distant same-name sites stay separate labels, not one misleading count');
});

test('map labels are never truncated mid-word', () => {
  const measure = (t) => t.length * 7; // ~7px per char at 11px font
  assert.equal(shortenMapLabel('Natural Cave Mouth ×11', 200, measure), 'Natural Cave Mouth ×11', 'fits as-is');
  assert.equal(shortenMapLabel('Natural Cave Mouth ×11', 130, measure), 'Natural Cave Mouth', 'count dropped first (18 chars × 7px = 126 fits in 130)');
  assert.equal(shortenMapLabel('Natural Cave Mouth ×11', 100, measure), 'Natural Cave…', 'then whole words, with a trailing ellipsis');
  assert.equal(shortenMapLabel('Spawn', 60, measure), 'Spawn', 'a short name is never mangled');
  assert.equal(shortenMapLabel('Supercalifragilisticexpialidocious', 40, measure), '', 'a single word that cannot fit is dropped, not cut');
  assert.doesNotMatch(explorerMap, /fillText\(label,at\.px\+6,at\.py,Math\.max\(10,width-10\)\)/,
    'fillText no longer squeezes text with a maxWidth (the "...awn" cause)');
  assert.match(explorerMap, /clusterMapLabels\(\[\.\.\.dungeonMs,\.\.\.landmarkMs,\.\.\.exploreMs\]/,
    'drawOverlay clusters the labelled sources before drawing');
  assert.match(read('js/explorer-map-core.js'), /shortenMapLabel\(shown, maxLabelWidth - 12/,
    'the label planner shortens labels at word boundaries');
});

// --- Issue 3: camera must not drift with no input ---
test('drag-to-look only steers while the primary button is actually held', () => {
  assert.match(main, /if \(dragging && !\(e\.buttons & 1\)\) \{ dragging = false; dragPrimed = false; \}/,
    'a drag whose button is no longer held self-cancels instead of steering on every later mousemove');
  assert.match(main, /if \(e\.movementX === 0 && e\.movementY === 0\) return;/,
    'zero-delta mousemoves cannot accumulate into drift while pointer-locked');
  assert.match(main, /if \(locked\(\)\) \{ everLocked = true; lockFail = false; dragging = false; dragPrimed = false; \}/,
    'acquiring pointer lock hands look to the locked path and clears the drag flag');
  assert.match(main, /window\.addEventListener\('blur', \(\) => \{[^}]*dragging = false; dragPrimed = false; \}\)/,
    'losing the window clears any in-progress drag');
  assert.doesNotMatch(main, /if \(dragging && !locked\(\) && !game\.paused && !ui\.isOpen && !player\.dead && mouseOverCanvas\) \{[^}]*e\.buttons/,
    'the drag branch no longer trusts the flag alone');
});

// --- Issue 4/5: dungeon trial restart + lingering labels ---
test('trial snapshot is stored outside adventure progress and the player restarts at the entrance', () => {
  assert.match(adventure, /function trialSnapshot\(\)\{ return trial\?\{chapter:trial\.chapter,wave:trial\.wave,startedAt:trial\.startedAt\}:null; \}/,
    'a mid-trial save records chapter and wave (round 38: plus the trial start, for the banner entry window)');
  assert.match(adventure, /function armTrialRestart\(snapshot\)/,
    'load arms a restart from the snapshot');
  assert.match(adventure, /game\.tp\?\.\(at\.x,at\.y,at\.z\);/,
    'resetWorld teleports a saved-mid-trial player to the entrance');
  assert.match(adventure, /trial was in progress — it restarts from Wave 1/,
    'the player is told the wave restarts, not silently reset');
  assert.match(main, /const trialSnap = game\.adventure\?\.trialSnapshot\?\.\(\) \|\| null;/,
    'saveGame stores the trial snapshot beside (not inside) the adventure progress');
  assert.match(main, /game\.adventure\?\.armTrialRestart\?\.\(restartSnap\)/,
    'world load arms the trial restart from the save, falling back to the trial key');
  assert.match(adventure, /stopTrial,trialSnapshot,armTrialRestart/,
    'adventure exports the trial controls the game needs');
});

test('Return to Spawn ends the trial so its HUD labels cannot linger', () => {
  assert.match(flurry, /game\.adventure\?\.stopTrial\?\.\('Returned to spawn · dungeon trial ended'\)/,
    'rescue() stops the trial before teleporting');
  // Spawn sits ~34 blocks from Frost Ruins, inside the trial's 38-block
  // auto-end radius — that is why the distance check alone never ended it.
  assert.match(adventure, /Math\.hypot\(p\.x-d\.x,p\.z-d\.z\)>\(abyssRun\?85:auroraRun\?73:stormRun\?54:38\)/,
    'the auto-end radius is confirmed as the reason rescue() must end it explicitly');
});

// --- Issue 6: empty hotbar slots must not steal the selection ---
test('tapping an empty hotbar slot opens the library without moving the selection', () => {
  assert.match(flurry, /if\(!game\.player\.inv\[i\]\)\{showBuildMenu\(i\);return;\}\s*\n\s*game\.player\.sel=i;/,
    'pointerdown on an empty slot opens the library and returns before touching sel');
  assert.match(flurry, /if\(e\.key==='Enter'\|\|e\.key===' '\)\{e\.preventDefault\(\);if\(!game\.player\.inv\[i\]\)\{showBuildMenu\(i\);return;\}game\.player\.sel=i;/,
    'keyboard activation of an empty slot behaves the same way');
});

// --- Issue 7: kill chain is a harness limit, not a balance bug (numbers left alone) ---
test('a desktop player can catch and finish a Frostling: no flee, faster than the chase, 5m reach', () => {
  // Frostling spec: no `passive` flag, so hurt() never sets fleeT — it
  // does not run away when hit. The "retreat ~8 blocks" the live tester
  // saw is the knockback impulse plus the leashed walk-home, not a flee
  // behaviour. Round 9 halved the impulse for non-boss mobs (6 -> 3
  // m/s, hop 5 -> 2.5) because the old throw landed the Frostling 3-4
  // blocks away after every hit, outside effective melee range.
  assert.doesNotMatch(mobsSrc, /frostling: \{[^}]*passive/,
    'Frostling is not passive, so it never flees on hurt');
  assert.match(mobsSrc, /if \(this\.sp\.passive\) \{ this\.fleeT = 5;/,
    'only passive mobs flee when hurt');
  assert.match(mobsSrc, /const kb = this\.sp\.boss \? 6 : 3;/,
    'knockback is halved for non-boss mobs; bosses keep the full throw');
  assert.match(mobsSrc, /this\.vx \+= dx \/ d \* kb; this\.vz \+= dz \/ d \* kb; this\.vy = this\.sp\.boss \? 5 : 2\.5;/,
    'the retreat is the knockback impulse, not a flee');
  // Player walk 4.3 / sprint 5.7 m/s vs Frostling chase 2.35 m/s; sword
  // reach 5.0 m with a 0.42 s cooldown: three clicks land in a few
  // seconds of chasing. The browser harness's tap-only input is slow by
  // construction; weakening the Frostling would be the wrong fix.
  const walk = Number(playerSrc.match(/let speed = ([\d.]+);/)?.[1]);
  const frostSpd = Number(mobsSrc.match(/frostling: \{[^}]*spd:([\d.]+)/)?.[1]);
  assert.ok(walk > frostSpd, `player walk ${walk} m/s outruns Frostling chase ${frostSpd} m/s`);
  assert.match(playerSrc, /const REACH = 5\.0;/, 'sword reach is 5.0 m');
});

// --- Cache-bust: the new build is ?v=23 ---
test('game modules are cache-busted with ?v=23 from the title page down', () => {
  assert.match(html, pinRegex('js/main.js'));
  assert.match(main, pinRegex('from \'./flurry.js', '\''));
  assert.match(main, pinRegex('from \'./tour-progress.js', '\''));
  assert.match(flurry, pinRegex('from \'./tour-progress.js', '\''));
  assert.doesNotMatch(main, /\?v=5/);
  assert.doesNotMatch(flurry, /\?v=5/);
  assert.doesNotMatch(adventure, /\?v=5/);
  assert.doesNotMatch(explorerMap, /\?v=5/);
  assert.doesNotMatch(explorerCore, /\?v=5/);
});
