// Pure demo-Frostling placement for FlurryCraft's guided demo.
// The first fight must be fair: the Frostling stands on open snow with a
// clear line of sight to the player — never behind the Lofi shack, a tree
// or a hill — and it is leashed to its post, so it only engages a player
// who walks up to it and never chases anyone back to spawn.
// The post is ~8 blocks from spawn, visible in the initial forward view
// (the first accepted offset is ~40° off the Lofi direction — inside the
// ~75° forward cone a judge sees on entry). The round-15 live test
// watched the Frostling spawn 20 blocks out and stay there, so the demo
// kill was never reachable in the browser. The 6-block leash keeps it at
// least 2 blocks from spawn, and the engagement rule in mobs.js — not the
// radius — is what protects a player idling at spawn.
import * as B from './blocks.js?v=16';

export const DEMO_FROSTLING_DISTANCE = 8;
export const DEMO_FROSTLING_LEASH_RADIUS = 6;
export const DEMO_FROSTLING_MIN_LOFI_DIST = 5;

export function chooseDemoFrostling({world, player, spawn, shack, lofi, facing}) {
  // The player starts facing Lofi and the shack, so the Frostling must be
  // in that same forward view — off to one side of Lofi, never directly
  // behind the player's back. The old code started in the direction AWAY
  // from the shack, which is exactly behind the player: the first fight
  // was invisible until it had already walked up and attacked. Try both
  // sides of the Lofi direction first, then sweep wider; the away
  // direction is only a last resort.
  // `facing` is the player's yaw (game convention: facing a point is
  // atan2(-dx, -dz)); without it, fall back to the Lofi direction.
  const toLofiYaw = Math.atan2(-(lofi.x - player.x), -(lofi.z - player.z));
  const faceYaw = Number.isFinite(facing) ? facing : toLofiYaw;
  const yawToOffset = (yaw, d) => ({x: -Math.sin(yaw) * d, z: -Math.cos(yaw) * d});
  const away = Math.atan2(spawn.z - shack.z, spawn.x - shack.x);
  const attempts = [];
  for (const off of [0.7, -0.7, 1.2, -1.2, 0.25, -0.25, 2.2, -2.2])
    attempts.push({yaw: faceYaw + off, d: DEMO_FROSTLING_DISTANCE});
  for (let attempt = 0; attempt < 8; attempt++)
    attempts.push({angle: away + attempt * 0.9, d: DEMO_FROSTLING_DISTANCE + attempt * 1.0});
  for (const cand of attempts) {
    const off = cand.yaw !== undefined
      ? yawToOffset(cand.yaw, cand.d)
      : {x: Math.cos(cand.angle) * cand.d, z: Math.sin(cand.angle) * cand.d};
    const bx = Math.floor(spawn.x + off.x);
    const bz = Math.floor(spawn.z + off.z);
    const x = bx + 0.5, z = bz + 0.5;
    const y = world.gen.column(bx, bz).h + 1;
    if (!world.loaded(bx, bz)) continue;
    if (world.getBlock(bx, y, bz) !== B.AIR) continue;
    if (!B.SOLID[world.getBlock(bx, y - 1, bz)]) continue;
    if (Math.hypot(x - lofi.x, z - lofi.z) < DEMO_FROSTLING_MIN_LOFI_DIST) continue;
    // Clear line of sight to the player: no shack wall, tree or hill
    // between the Frostling and the player, so the first fight is visible.
    const ex = x, ey = y + 1.2, ez = z;
    const tx = player.x, ty = player.y + 1.4, tz = player.z;
    const dx = tx - ex, dy = ty - ey, dz = tz - ez;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-6) continue;
    if (world.raycast(ex, ey, ez, dx / dist, dy / dist, dz / dist, dist)) continue;
    // A walkable path, not just eye-level sight: the eye ray clears a
    // low wall, but a Frostling only jumps ~1.3 blocks and the player's
    // wall-aware sword ray is blocked by the same wall — the round-7
    // live test found the Frostling stuck behind a low wall and trees,
    // 5–18 blocks away, with every click doing 0 damage. Check the
    // chest-to-chest line too, and reject ground that steps up more
    // than one block along the way.
    const cdx = tx - ex, cdy = (player.y + 1.1) - (y + 0.7), cdz = tz - ez;
    const cdist = Math.hypot(cdx, cdy, cdz);
    if (cdist > 1e-6 && world.raycast(ex, y + 0.7, ez, cdx / cdist, cdy / cdist, cdz / cdist, cdist)) continue;
    let blocked = false;
    for (let s = 2; s < dist - 1 && !blocked; s += 2) {
      const px = Math.floor(ex + dx / dist * s), pz = Math.floor(ez + dz / dist * s);
      const gy = world.gen.column(px, pz).h;
      if (Math.abs(gy - (y - 1)) > 1) blocked = true;
      if (world.getBlock(px, gy + 1, pz) !== B.AIR) blocked = true;
    }
    if (blocked) continue;
    return {x, y, z, angle: cand.yaw !== undefined ? cand.yaw : cand.angle};
  }
  return null;
}
