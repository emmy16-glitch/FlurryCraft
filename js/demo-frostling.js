// Pure demo-Frostling placement for FlurryCraft's guided demo.
// The first fight must be fair: the Frostling stands on open snow with a
// clear line of sight to the player — never behind the Lofi shack, a tree
// or a hill — and it is leashed to its post, so it only engages a player
// who walks up to it and never chases anyone back to spawn.
import * as B from './blocks.js?v=4';

export const DEMO_FROSTLING_DISTANCE = 20;
export const DEMO_FROSTLING_LEASH_RADIUS = 18;
export const DEMO_FROSTLING_MIN_LOFI_DIST = 8;

export function chooseDemoFrostling({world, player, spawn, shack, lofi}) {
  // Start in the direction away from the Lofi shack, then sweep around
  // the compass; the first candidate on open ground with a clear line of
  // sight to the player wins.
  const away = Math.atan2(spawn.z - shack.z, spawn.x - shack.x);
  for (let attempt = 0; attempt < 8; attempt++) {
    const a = away + attempt * 0.9, d = DEMO_FROSTLING_DISTANCE + attempt * 1.0;
    const bx = Math.floor(spawn.x + Math.cos(a) * d);
    const bz = Math.floor(spawn.z + Math.sin(a) * d);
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
    return {x, y, z, angle: a};
  }
  return null;
}
