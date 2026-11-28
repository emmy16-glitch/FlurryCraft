// Pure hostile-spawn guard for FlurryCraft.
// A judge must be able to meet Lofi and learn to fight before being swarmed:
// natural hostile spawns never land inside a safe ring around spawn, and
// while the player is still near spawn during the first minutes of a world
// (the grace window) no natural hostiles spawn at all. The one demo
// Frostling placed 20+ blocks out is unaffected — it is the first fight,
// not a swarm. Frostlings still spawn everywhere else, so combat stays real.
export const SPAWN_GRACE_SECONDS = 180;
export const SPAWN_SAFE_RADIUS = 28;
export const SPAWN_GRACE_RADIUS = 32;

export function hostileSpawnAllowed({spawnDistToSpawn, playerDistToSpawn, worldAgeSeconds}) {
  const d = Number(spawnDistToSpawn);
  if (!Number.isFinite(d) || d < SPAWN_SAFE_RADIUS) return false;
  const age = Number(worldAgeSeconds);
  const playerNear = Number(playerDistToSpawn);
  if (Number.isFinite(age) && age < SPAWN_GRACE_SECONDS &&
      Number.isFinite(playerNear) && playerNear < SPAWN_GRACE_RADIUS) return false;
  return true;
}
