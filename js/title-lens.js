// Title-screen-only camera lens: damped mouse parallax + a mild
// fisheye / dolly-zoom feel. Pure math, no DOM, no THREE, no network —
// so it can be unit-tested in Node and can never touch the gameplay
// camera (menuFrame is the only caller, and frame() overwrites the
// camera every frame once a game starts).
//
// Follows docs/skills/scroll-fisheye-dolly-zoom (spread = 1 + 0.72*w,
// curve = 0.30*w*w, subject size preserved by dollying in as the FOV
// widens) and docs/skills/endless-riding-parallax (depth-dependent
// motion: a lateral camera move shifts near terrain far more than far
// mountains/sky, because it is a real camera translation, not a
// per-layer DOM transform — the HTML buttons never move at all).
//
// Width is kept mild by design: w is clamped to 0.25, so the FOV moves
// 68° → ~79° at most and the subject scale changes by only the ~2%
// overscan curve. prefers-reduced-motion renders a still frame.
export const TITLE_BASE_FOV = 68;
export const TITLE_MAX_WIDTH = 0.25;

export function createTitleLens({reducedMotion = false} = {}) {
  let px = 0, py = 0, tx = 0, ty = 0, w = 0, wTarget = 0.05, t = 0;
  return {
    get reducedMotion() { return reducedMotion; },
    get width() { return w; },
    // Pointer position, normalised to -1..1 from screen centre.
    pointer(nx, ny) {
      if (reducedMotion) return;
      tx = Math.max(-1, Math.min(1, nx));
      ty = Math.max(-1, Math.min(1, ny));
    },
    // Positive wheel delta widens the lens (skill step 2). Modified
    // wheel gestures are left to the browser by the caller.
    wheel(deltaY) {
      if (reducedMotion) return;
      wTarget = Math.max(0, Math.min(TITLE_MAX_WIDTH, wTarget + deltaY * 0.0004));
    },
    update(dt) {
      t += dt;
      if (reducedMotion) { px = 0; py = 0; w = 0; return {yaw: 0, pitch: 0, offsetX: 0, offsetY: 0, fov: TITLE_BASE_FOV, w: 0, spread: 1}; }
      // Damped parallax: exponential easing, no sudden jumps.
      const k = 1 - Math.exp(-dt * 4);
      px += (tx - px) * k; py += (ty - py) * k;
      // Slow idle drift, plus decay of any wheel widening back to it.
      const idle = 0.05 + 0.03 * Math.sin(t * 0.25);
      wTarget += (idle - wTarget) * Math.min(1, dt * 0.5);
      w += (wTarget - w) * (1 - Math.exp(-dt * 3));
      const spread = 1 + 0.72 * w;
      const curve = 0.30 * w * w;
      const fov = 2 * Math.atan(Math.tan(TITLE_BASE_FOV * Math.PI / 360) * spread * (1 + curve)) * 180 / Math.PI;
      return {
        yaw: px * 0.03, pitch: -py * 0.02,
        offsetX: px * 0.9, offsetY: -py * 0.45,
        fov, w, spread
      };
    },
    reset() { px = 0; py = 0; tx = 0; ty = 0; w = 0; wTarget = 0.05; }
  };
}

// Angular shift of a marker at `distance` when the camera translates
// laterally by `offset` — used to check the parallax depth ratio:
// a marker at 10 units moves ~10x as far as one at 100 units.
export function parallaxShift(distance, offset) {
  return Math.atan(offset / distance);
}
