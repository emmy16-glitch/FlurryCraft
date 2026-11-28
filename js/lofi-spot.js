// Pure Lofi placement for FlurryCraft's starter area.
// The guide must be VISIBLE from spawn and REACHABLE on foot: the
// round-8 live test never saw him in a full 360° turn at spawn, and
// ~40 minutes following "Find Lofi" left him 10–12 blocks away behind
// the shack wall, with 1-block snow terraces blocking the path. The
// round-8 spot (east side of the shack, spawn+12,+3) sits directly
// behind the shack from spawn's point of view — the player faces Lofi
// on entry, so the first thing they see is the shack wall, not him.
// A valid spot has a clear eye-level line of sight from spawn, a
// walkable path from spawn (ground steps of at most one block, head
// room all the way), sits outside Lofi's own 6.2-block talk radius
// from spawn (so the prompt does not fire before the player walks to
// him), and stays close to the shack ("by the starter shack").
import * as B from './blocks.js?v=11';
import { LOFI_TALK_RADIUS } from './expedition-guide.js?v=11';

// The player yaw that faces a target from a position. Player yaw 0
// faces north (-Z); positive yaw faces west (-X). The inverse of the
// directionTo bearing in explorer-map-core.js.
export function aimYawAt(from, target) {
  return Math.atan2(-(target.x - from.x), -(target.z - from.z));
}

export function chooseLofiSpot({ world, spawn, shack }) {
  const sx = spawn.x, sz = spawn.z, sy = spawn.y;
  const bx = shack.x, bz = shack.z;
  const candidates = [];
  // Ring around the shack at radius 3–6, every 30°; nearer the shack
  // is better, and nearer spawn breaks ties.
  for (let r = 3; r <= 6; r++) {
    for (let a = 0; a < 12; a++) {
      const ang = a * Math.PI / 6;
      const x = Math.floor(bx + Math.cos(ang) * r) + 0.5;
      const z = Math.floor(bz + Math.sin(ang) * r) + 0.5;
      candidates.push({ x, z });
    }
  }
  const groundAt = (x, z) => world.gen.column(Math.floor(x), Math.floor(z)).h;
  const headroom = (x, z, gy) =>
    world.getBlock(Math.floor(x), gy + 1, Math.floor(z)) === B.AIR &&
    world.getBlock(Math.floor(x), gy + 2, Math.floor(z)) === B.AIR;
  const walkablePath = (tx, tz, ty) => {
    const dist = Math.hypot(tx - sx, tz - sz);
    const steps = Math.max(1, Math.ceil(dist));
    let prevGy = groundAt(sx, sz);
    for (let i = 1; i <= steps; i++) {
      const px = sx + (tx - sx) * i / steps;
      const pz = sz + (tz - sz) * i / steps;
      const gy = groundAt(px, pz);
      if (Math.abs(gy - prevGy) > 1) return false;
      if (!headroom(px, pz, gy)) return false;
      prevGy = gy;
    }
    return Math.abs(ty - 1 - prevGy) <= 1;
  };
  let best = null, bestScore = Infinity;
  for (const c of candidates) {
    // Never inside the shack's own 5×5 footprint.
    if (Math.abs(c.x - bx) <= 2.5 && Math.abs(c.z - bz) <= 2.5) continue;
    const distSpawn = Math.hypot(c.x - sx, c.z - sz);
    if (distSpawn < LOFI_TALK_RADIUS + 0.5 || distSpawn > 14) continue;
    const gy = groundAt(c.x, c.z);
    const y = gy + 1;
    if (!headroom(c.x, c.z, gy)) continue;
    // Clear eye-level line of sight from spawn: the player must be able
    // to SEE Lofi the moment the demo starts.
    const ex = sx, ey = sy + 1.62, ez = sz;
    const tx = c.x, ty = y + 1.0, tz = c.z;
    const dx = tx - ex, dy = ty - ey, dz = tz - ez;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-6) continue;
    if (world.raycast(ex, ey, ez, dx / dist, dy / dist, dz / dist, dist)) continue;
    if (!walkablePath(c.x, c.z, y)) continue;
    const distShack = Math.hypot(c.x - bx, c.z - bz);
    const score = distShack + 0.25 * distSpawn;
    if (score < bestScore) { bestScore = score; best = { x: c.x, y, z: c.z }; }
  }
  return best;
}
