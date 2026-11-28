// Pure demo-Frostling placement for FlurryCraft's guided demo.
// The first fight must be fair: the Frostling stands on open snow with a
// clear line of sight to the player — never behind the Lofi shack, a tree
// or a hill — and it is leashed to its post, so it only engages a player
// who walks up to it and never chases anyone back to spawn.
import * as B from './blocks.js?v=6';

export const DEMO_FROSTLING_DISTANCE = 20;
export const DEMO_FROSTLING_LEASH_RADIUS = 18;
export const DEMO_FROSTLING_MIN_LOFI_DIST = 8;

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
    return {x, y, z, angle: cand.yaw !== undefined ? cand.yaw : cand.angle};
  }
  return null;
}
