// Round 29 — fix the three round-28 live leftovers (live re-test
// 2026-11-30 20:58-21:22 WAT, ?v=28, 24 min). Almost everything
// PASSED live (first Continue resolves the fresh demo exactly,
// no-save reload exact, trial both-mobs front in ~10 s, minimap/nav
// agree on direction AND distance, gate regen, death, false banner,
// all regressions). Three small things remained:
//
// Bug 1 (New Demo toast STILL absent): in TWO fresh New Demo starts
// the immediate post-click view showed NO toast element — only
// 'Welcome! Meet Lofi by the starter shack.' Root cause (proven in
// a headless-Chrome probe against ?v=28, /tmp/r29-toast-probe.mjs):
// the round-28 synchronous click-time toast DOES fire — it was in
// the DOM 0.3 s after the click — but toasts live 3.2 s and the
// fresh world's chunk meshing takes ~7 s, so it was gone by the
// first post-load view; the three welcome toasts fired at
// world-ready WERE in the DOM at world-ready. The single-toast
// overwrite theory was wrong (ui.toast stacks up to 3). Fix: the
// New Demo toast fires in prime()'s tail, at world-ready, replacing
// the generic welcome line for demo worlds (the flurry welcome
// toast still shows, so the 3-toast stack is not evicted), and
// ui.toast takes a duration so test-critical toasts stay up 8 s.
//
// Bug 2 ("World saved" toast not seen after the FIRST save — it WAS
// in the DOM after the second save): same 3.2 s lifetime against a
// screenshot capture that takes ~5-8 s. Fix: the save confirmation
// stays up 8 s (menu Save World via notify, and the bSave button).
// The Continue toast gets 8 s too — same class of discriminator.
//
// Bug 3 (stale minimap aria-label): one reading had the minimap
// button's accessible name saying '1 blocks away, Right' while the
// visible label and the pill said Left 2 blocks. Root cause:
// updateNavigation refreshes the visible label every frame from the
// shared navDisplay (round 28), but the minimap button's aria-label
// was only written inside drawMini, which runs every 0.22 s and
// falls back to a fresh nearest-mob measurement when navDisplay is
// null. Fix: updateNavigation refreshes the minimap button's
// aria-label every frame from the same shared display, and drawMini
// no longer writes the aria-label at all, so the fallback snapshot
// can never overwrite the per-frame value.
//
// Watch item (NOT a fail): hit cadence measured ~2 hits per 15 s in
// one live window (HP 10→4, −3/hit) vs the ~4.5 s combined target —
// but the measurement came from summed program/cooldown times, not
// a stopwatch, and entry→death was ~55–65 s with both mobs front
// within ~10 s. The round-25 Node sim at 1.5 fps already asserts
// combined gaps of 3.9–8 s (see round25-fixes.test.mjs); the full
// CI run covers it, so no new sim test here.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const mainSrc = readFileSync('js/main.js', 'utf8');
const flurrySrc = readFileSync('js/flurry.js', 'utf8');
const uiSrc = readFileSync('js/ui.js', 'utf8');
const mapSrc = readFileSync('js/explorer-map.js', 'utf8');

// --- Fake DOM: a minimal Element with the bits UI + explorer-map use ---
const ctxStub = () => ({
  fillStyle: '', fillRect() {}, clearRect() {},
  createImageData(w, h) { return {data: new Uint8ClampedArray(w * h * 4), width: w, height: h}; },
  putImageData() {}, getImageData() { return {data: []}; },
  drawImage() {}, save() {}, restore() {}, translate() {}, scale() {},
  beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {},
  setLineDash() {}, fillText() {}, closePath() {}, clip() {}, rotate() {},
  measureText() { return {width: 0}; }, strokeRect() {},
  toDataURL() { return 'data:image/png;base64,x'; },
});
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
function makeDocument() {
  const byId = new Map();
  const doc = {head: new El('head'), body: new El('body'),
    createElement: (tag) => (tag === 'canvas' ? new El('canvas') : new El(tag)),
    addEventListener() {},
    hidden: false};
  doc.getElementById = (id) => {
    if (!byId.has(id)) { const el = new El('div'); el.id = id; byId.set(id, el); doc.body.appendChild(el); }
    return byId.get(id);
  };
  return doc;
}

// --- Bug 1 + 2: ui.toast honours a duration (real UI class) ---
test('round-29 toast lifetime — default stays 3.2 s; a long toast stays up 8 s', async () => {
  const priorDoc = globalThis.document;
  const doc = makeDocument();
  globalThis.document = doc;
  const delays = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { delays.push(ms); return 0; };
  try {
    const {UI} = await import('../js/ui.js');
    const ui = new UI({touchMode: false, player: {pitch: 0}, spawnItem() {}});
    const root = doc.getElementById('toasts');
    ui.toast('hello');
    assert.equal(root.children.length, 1, 'the toast is in the DOM immediately');
    assert.equal(root.children[0].textContent, 'hello');
    assert.equal(root.children[0].style.animationDuration, '3.5s', 'default fade is unchanged');
    assert.equal(delays[delays.length - 1], 3200, 'default removal is still scheduled at 3.2 s');
    ui.toast('hello');
    assert.equal(root.children.length, 1, 'an identical toast is still deduped');
    ui.toast('New demo world "Guided Adventure" …abcdef (marker …abcdef — match)', 8000);
    assert.equal(root.children.length, 2, 'the long toast is added');
    assert.equal(root.children[1].style.animationDuration, '8.3s', 'the fade scales with the duration');
    assert.equal(delays[delays.length - 1], 8000, 'the long toast is removed at 8 s, not 3.2 s');
    ui.toast('a'); ui.toast('b'); ui.toast('c'); ui.toast('d');
    assert.equal(root.children.length, 3, 'the 3-toast stack limit still holds with long toasts');
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.document = priorDoc;
  }
});

test('round-29 source — ui.toast takes a duration, defaulting to 3200 ms', () => {
  assert.match(uiSrc, /toast\(msg, ms=3200\)/, 'toast accepts an optional ms');
  assert.match(uiSrc, /d\.style\.animationDuration=\(\(life\+300\)\/1000\)\+'s'/,
    'the fade duration scales with the lifetime');
  assert.match(uiSrc, /setTimeout\(\(\)=>d\.remove\(\),life\)/,
    'removal follows the lifetime, not a hard-coded 3200');
});

test('round-29 source — the New Demo toast fires at world-ready (prime tail), not at click time', () => {
  const handlerAt = mainSrc.indexOf("$('bNewDemo').onclick=()=>{");
  const toastAt = mainSrc.indexOf('New demo world "Guided Adventure"');
  const primeAt = mainSrc.indexOf('const prime = () => {');
  assert.ok(handlerAt > 0 && toastAt > 0 && primeAt > 0);
  assert.ok(toastAt > primeAt, 'the toast is in prime()’s tail, at world-ready');
  const handlerEnd = mainSrc.indexOf('};', handlerAt);
  assert.ok(!mainSrc.slice(handlerAt, handlerEnd).includes('ui.toast'),
    'the bNewDemo click handler fires no toast — the round-28 click-time toast expired during world-gen');
  assert.equal(mainSrc.indexOf('New demo world "Guided Adventure"', toastAt + 1), -1,
    'the toast text occurs exactly once');
  assert.match(mainSrc, /judgeDemoRequested\) \{\s*\n(\s*\/\/[^\n]*\n)*\s*const newMarker = readLastPlayed/,
    'the world-ready toast is gated on a fresh demo world');
  assert.match(mainSrc, /New demo world "Guided Adventure"[^;]{0,400}, 8000\)/,
    'the world-ready toast stays up 8 s');
});

test('round-29 source — reportResume and both "World saved" toasts stay up 8 s', () => {
  assert.match(mainSrc, /try \{ ui\.toast\(msg, 8000\); \} catch \{\}/,
    'the Continue toast stays up 8 s');
  assert.match(mainSrc, /\$\('bSave'\)\.onclick = \(\) => \{ if\(saveGame\(true\)\)ui\.toast\('World saved', 8000\); \};/,
    'the bSave "World saved" toast stays up 8 s');
  assert.match(flurrySrc, /const notify = \(game, message, ms\) => game\.ui \? game\.ui\.toast\(message, ms\) : alert\(message\);/,
    'notify forwards a duration');
  assert.match(flurrySrc, /notify\(game,'World saved',8000\)/,
    'the menu Save World toast stays up 8 s');
});

// --- Bug 1: prime-tail welcome sequence (glue replication) ---
// The real sequence lives in main.js prime()'s tail (not importable);
// this replicates its decision so the test pins the intended
// behaviour, and the source test above pins the real code to it.
function primeTailToasts({freshDemo, creative, currentId, marker}) {
  const out = [];
  const toast = (m, ms) => out.push({msg: m, ms});
  toast('❄️ Welcome! Meet Lofi by the starter shack.'); // onWorldReady, fresh world
  if (freshDemo) {
    toast('New demo world "Guided Adventure" …' + String(currentId).slice(-6) +
      ' (marker …' + String(marker).slice(-6) + (marker === currentId ? ' — match)' : ' — DIFFERENT)'), 8000);
  } else {
    toast(creative ? 'Welcome to FlurryCraft (Creative)' : 'Welcome to FlurryCraft! Meet Lofi, then build your dream.');
  }
  if (!creative) toast('Press E for inventory & crafting');
  return out;
}
test('round-29 bug 1 — world-ready fires the New Demo toast for a fresh demo, 8 s, and no generic welcome', () => {
  const toasts = primeTailToasts({freshDemo: true, creative: false, currentId: 'wabc123', marker: 'wabc123'});
  assert.equal(toasts.length, 3, 'flurry welcome + New Demo toast + Press E — the 3-toast stack is not evicted');
  assert.match(toasts[0].msg, /Welcome! Meet Lofi by the starter shack/, 'the flurry welcome still shows');
  assert.match(toasts[1].msg, /New demo world "Guided Adventure" …abc123 \(marker …abc123 — match\)/,
    'the toast names the new world id and the matching marker');
  assert.equal(toasts[1].ms, 8000, 'the New Demo toast stays up 8 s');
  assert.doesNotMatch(toasts.map((t) => t.msg).join('\n'), /Welcome to FlurryCraft! Meet Lofi, then build/,
    'the generic welcome line is replaced, not stacked on top');
});
test('round-29 bug 1 — a fresh non-demo world keeps the generic welcome and gets no New Demo toast', () => {
  const toasts = primeTailToasts({freshDemo: false, creative: false, currentId: 'wxyz999', marker: 'wxyz999'});
  assert.match(toasts[1].msg, /Welcome to FlurryCraft! Meet Lofi, then build your dream\./,
    'the generic welcome still fires for non-demo worlds');
  assert.doesNotMatch(toasts.map((t) => t.msg).join('\n'), /New demo world/,
    'no New Demo toast outside a demo world');
});

// --- Bug 3: minimap aria-label refreshes every frame (real initExplorerMap) ---
import {initExplorerMap} from '../js/explorer-map.js';
function createMapHarness() {
  const priorDoc = globalThis.document;
  const document = {head: new El('head'), body: new El('body'),
    createElement: (tag) => new El(tag)};
  document.getElementById = (id) => document.body.findById(id);
  globalThis.document = document;
  const game = {
    state: 'play', paused: false, worldId: 'r29-aria',
    world: {seed: 7, gen: {column(x, z) { return {h: 42, biome: 3}; }}},
    player: {x: 0, y: 43, z: 0, yaw: 0, dead: false},
    mobs: [
      {kind: 'frostling', x: 2, z: 0, trialId: 4242, dead: false, deadT: 0, sp: {passive: false}},
      {kind: 'frostling', x: -2, z: 0, trialId: 4242, dead: false, deadT: 0, sp: {passive: false}},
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
  return {game, explorer, nav, mini,
    restore: () => { globalThis.document = priorDoc; }};
}
function ariaDistanceTurn(aria) {
  const m = String(aria || '').match(/(\d+) blocks?(?: away)?, (\w+)/);
  return m ? {distance: Number(m[1]), turn: m[2]} : null;
}
test('round-29 bug 3 — the minimap aria-label tracks the pill within one frame of the nearest mob flipping', () => {
  const h = createMapHarness();
  try {
    assert.ok(h.nav, 'the nav beacon exists');
    assert.ok(h.mini, 'the minimap exists');
    // Settle: 6 frames runs drawMini twice (0.22 s tick), so the
    // label and aria-label start in agreement.
    for (let i = 0; i < 6; i++) h.explorer.update(0.05);
    let pill = ariaDistanceTurn(h.nav.getAttribute('aria-label'));
    let miniAria = ariaDistanceTurn(h.mini.getAttribute('aria-label'));
    assert.ok(pill && miniAria, 'both aria-labels name a distance and a turn');
    assert.deepEqual(miniAria, pill, 'minimap aria-label agrees with the pill before the flip');
    // Flip the nearest mob: move the first trial Frostling 20 blocks
    // away, so the second (opposite side) becomes nearest.
    h.game.mobs[0].x = 20;
    // Exactly ONE frame: drawMini's 0.22 s timer has NOT expired
    // (0.22 - 0.05 = 0.17 s left), so only the per-frame refresh in
    // updateNavigation can have moved the aria-label. The old code
    // left it stale here — '1 blocks away, Right' while the pill
    // said Left 2 blocks.
    h.explorer.update(0.05);
    pill = ariaDistanceTurn(h.nav.getAttribute('aria-label'));
    miniAria = ariaDistanceTurn(h.mini.getAttribute('aria-label'));
    assert.ok(pill && miniAria, 'both aria-labels still name a distance and a turn after the flip');
    assert.deepEqual(miniAria, pill,
      'minimap aria-label agrees with the pill one frame after the flip, got pill ' +
      JSON.stringify(pill) + ' vs mini ' + JSON.stringify(miniAria));
    // The visible label agrees too.
    assert.match(h.mini.renderedText, new RegExp(pill.distance + 'b'),
      'the visible minimap label shows the same distance');
  } finally { h.restore(); }
});
test('round-29 bug 3 — stopping navigation resets the minimap aria-label', () => {
  const h = createMapHarness();
  try {
    for (let i = 0; i < 6; i++) h.explorer.update(0.05);
    assert.match(h.mini.getAttribute('aria-label') || '', /Guiding to/,
      'the aria-label names the guide while a trial mob is tracked');
    h.explorer.stop();
    // Round 31: stopNavigation still writes 'Expand world map' first,
    // but it then calls drawMini(), whose fallback renders a guiding
    // label from liveTarget() while a trial mob is near — and drawMini
    // now writes the aria-label from the SAME navD it renders. So the
    // aria-label agrees with the visible label in the same instant
    // instead of the label guiding while the name says 'Expand world
    // map' (the round-30 same-DOM-view disagreement). The guide after
    // a stop is a FRESH nearest-mob guide, not a stale one.
    const aria = h.mini.getAttribute('aria-label') || '';
    const label = h.mini.renderedText;
    const m = label.match(/· ([←→↑↓]) (\d+)b/);
    if (m) {
      const turn = m[1] === '→' ? 'Right' : m[1] === '←' ? 'Left' : m[1] === '↓' ? 'Behind' : 'Ahead';
      assert.match(aria, new RegExp('Guiding to Frostling, ' + m[2] + ' blocks away, ' + turn),
        'after stopping, the aria-label agrees with the guiding label drawMini renders (got ' + aria + ')');
    } else {
      assert.equal(aria, 'Expand world map', 'no stale guide survives after navigation stops when nothing is guided to');
    }
  } finally { h.restore(); }
});
test('round-29 bug 3 — source: drawMini no longer writes the aria-label from its fallback snapshot', () => {
  // Round 31 narrowed this: drawMini no longer writes the aria-label
  // from a SECOND measurement while updateNavigation is running, but
  // it DOES write it from the SAME navD it renders the label from
  // while navDisplay is null (after a stop) — so the name and the
  // label can never disagree in the same instant. The stale-value
  // write (a fresh liveTarget() measurement into the aria-label while
  // the label came from navDisplay) is gone.
  // Round 32 removed drawMini's aria-label write entirely: it was
  // a second writer on a 0.22 s tick that could leave the two
  // VISIBLE labels one tick apart on a nearest-mob side flip
  // (round-31 re-test run B). updateNavigation is now the SOLE
  // writer of both visible labels and both accessible names, all
  // in the same synchronous call from the same navDisplay.
  assert.doesNotMatch(mapSrc, /if\(!navDisplay&&mini\)mini\.setAttribute\('aria-label','Open map\. Guiding to '\+labelName\+', '\+b\.distance\+' blocks away, '\+dir\.turn\);/,
    'drawMini no longer writes the aria-label from its fallback snapshot (round 32: updateNavigation owns it)');
  assert.match(mapSrc, /mini\.setAttribute\('aria-label','Open map\. Guiding to '\+\(target\.name\|\|active\?\.name\|\|''\)\+', '\+navDisplay\.distance\+' blocks away, '\+dir\.turn\)/,
    'updateNavigation writes the minimap aria-label from the shared navDisplay');
  assert.match(mapSrc, /if\(mini\)mini\.setAttribute\('aria-label','Expand world map'\)/,
    'stopping navigation resets the minimap aria-label');
});
