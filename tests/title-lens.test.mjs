import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createTitleLens, parallaxShift, TITLE_BASE_FOV, TITLE_MAX_WIDTH} from '../js/title-lens.js';

test('reduced motion renders a still title frame', () => {
  const lens = createTitleLens({reducedMotion: true});
  lens.pointer(1, -1); lens.wheel(1000);
  const s = lens.update(1);
  assert.equal(s.fov, TITLE_BASE_FOV);
  assert.equal(s.offsetX, 0); assert.equal(s.offsetY, 0);
  assert.equal(s.yaw, 0); assert.equal(s.pitch, 0); assert.equal(s.w, 0);
});

test('parallax eases toward the pointer, never jumps', () => {
  const lens = createTitleLens();
  lens.pointer(1, -1);
  const first = lens.update(0.016);
  assert.ok(first.offsetX > 0 && first.offsetX < 0.9, 'small step toward target, not a jump');
  assert.ok(first.offsetY > 0 && first.offsetY < 0.45);
  let last = first;
  for (let i = 0; i < 200; i++) last = lens.update(0.016);
  assert.ok(Math.abs(last.offsetX - 0.9) < 0.01);
  assert.ok(Math.abs(last.offsetY - 0.45) < 0.01);
  assert.ok(Math.abs(last.yaw) <= 0.03 && Math.abs(last.pitch) <= 0.02);
});

test('wheel widens the lens mildly and clamps, then decays to idle drift', () => {
  const lens = createTitleLens();
  for (let i = 0; i < 20; i++) lens.wheel(1000); // far beyond the clamp
  let s = lens.update(0.016);
  assert.ok(lens.width <= TITLE_MAX_WIDTH);
  assert.ok(s.fov > TITLE_BASE_FOV && s.fov < 80, `mild widening, got ${s.fov}`);
  for (let i = 0; i < 600; i++) s = lens.update(0.016);
  assert.ok(s.fov < 72, 'wheel widening decays back toward the idle drift');
});

test('dolly zoom keeps the subject scale within a few percent (skill check)', () => {
  const lens = createTitleLens();
  lens.wheel(500);
  let s = lens.update(0.5);
  // Visible height at the subject: tan(fov/2) / spread must stay close
  // to the base tan(34°); only the small overscan curve may change it.
  const base = Math.tan(TITLE_BASE_FOV * Math.PI / 360);
  const kept = Math.tan(s.fov * Math.PI / 360) / s.spread;
  assert.ok(Math.abs(kept / base - 1) < 0.03, `subject scale drift ${(kept / base - 1) * 100}%`);
});

test('parallax depth ratio: near markers move ~10x farther than far ones', () => {
  const near = parallaxShift(10, 0.9), far = parallaxShift(100, 0.9);
  assert.ok(near / far > 9 && near / far < 11, `ratio ${near / far}`);
});

test('title lens is wired into the title screen only, never the gameplay camera', () => {
  const main = readFileSync('js/main.js', 'utf8');
  assert.match(main, /createTitleLens\(\{reducedMotion/);
  assert.match(main, /prefers-reduced-motion: reduce/);
  assert.match(main, /if \(game\.state === 'menu'\) titleLens\.pointer/);
  assert.match(main, /if \(game\.state === 'menu' && !e\.ctrlKey/);
  // menuFrame is the only place the lens is read.
  assert.equal((main.match(/titleLens\.update\(dt\)/g) || []).length, 1);
  assert.doesNotMatch(main, /titleLens\.update\(dt\)[\s\S]{0,200}player\.yaw/);
});
