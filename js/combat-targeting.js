// A small, unobtrusive touch-only melee aim assist.
// Works in world coordinates; walls still block hits.
//
// Round 36: the lateral budget is HORIZONTAL only, and the vertical
// drop is gated separately. The old single 3D lateral conflated
// them, and the two broke in opposite directions when the trial
// fight moved from 1.65 to 2.2 blocks: a Frostling parked at the
// orbit stop (dot 0.93, 21 deg off-axis) sits 0.81 blocks sideways
// of the level ray at 2.2 blocks — outside the old 0.69 budget —
// so a held sword swing whiffed forever on a mob that was central,
// fully visible and 2.2 blocks out (Node: mobTarget null for 90 s
// while the mob kept hitting the player). But widening the single
// budget enough to cover it also let the assist reach a Frostling
// standing in a dip 0.5 m below the player (round 7: the assist
// must NOT reach it — that is the click-pick's job). The two cases
// differ vertically, not horizontally: the parked mob's aim point
// is 0.39 blocks below the level ray, the dipped mob's is 0.89
// below. So the horizontal angle is forgiven up to the game's own
// central-front line (dot >= 0.9) at melee range, while an aim
// point more than 0.5 blocks below (or above) the ray is never an
// assist target — a mob in a dip, or on a ledge, still needs an
// aimed click.
export function assistedMeleeTarget(origin,dir,mobs,blockDistance=Infinity,maxReach=5.2){  if(!origin||!dir||!Array.isArray(mobs))return null;
  const [ox,oy,oz]=origin,[dx,dy,dz]=dir;
  if(![ox,oy,oz,dx,dy,dz].every(Number.isFinite))return null;
  let best=null,bestScore=Infinity;
  for(const m of mobs){
    if(!m||m.dead||m.deadT>0||!(m.hp>0)||!Number.isFinite(m.x)||!Number.isFinite(m.y)||!Number.isFinite(m.z))continue;
    const height=Math.max(.5,Number(m.h)||1.5),radius=Math.max(.28,Number(m.hw)||.35);
    for(const proportion of [.45,.73,.95]){
      const ax=m.x-ox,ay=m.y+height*proportion-oy,az=m.z-oz;
      const forward=ax*dx+ay*dy+az*dz;
      if(forward<.05||forward>maxReach+radius)continue;
      // The block raycast must not terminate in front of the creature.
      if(Number.isFinite(blockDistance)&&blockDistance<forward-Math.max(.4,radius))continue;
      // Horizontal lateral only: how far off-axis the mob is, in the
      // plane the player is looking across. The vertical drop of the
      // aim point below the ray is gated separately below.
      const lateral=Math.hypot(ax-dx*forward,az-dz*forward);
      const allowed=radius+.28+Math.min(.45,forward*.20);
      if(lateral>allowed)continue;
      // Vertical gate: the aim point must be within half a block of
      // the ray's height at that distance. A same-floor Frostling's
      // 95% point is 0.39 below a level ray; a Frostling in a 0.5 m
      // dip is 0.89 below it and stays a click-pick target only.
      const rayY=oy+dy*forward;
      if(Math.abs(m.y+height*proportion-rayY)>.5)continue;
      const score=lateral/allowed+forward*.16;
      if(score<bestScore){bestScore=score;best=m;}
    }
  }
  return best;
}

// A melee hit from an attacker the player cannot see must be named.
// Round 7's gate only warned when the attacker was more than ~78° off
// the forward axis (dot < 0.2): a Frostling at the screen edge, or
// behind a pillar but still inside the forward cone, hit with no warning
// at all — the attacker health bar appeared, but no toast ever fired.
// The player sees roughly a 100° horizontal field, so anything more than
// ~60° off-axis (dot < 0.5) is off-screen, and anything occluded by
// terrain is invisible even dead-centre. Warn on either.
export function shouldWarnUnseenAttack(dot, hasLOS) {
  const d = Number.isFinite(dot) ? dot : 1;
  return d < 0.5 || hasLOS === false;
}

// Ray vs an axis-aligned box (slab test), no dependencies: the click-pick
// below must not import player.js, which imports this module.
function rayBox(origin, dir, x0, y0, z0, x1, y1, z1) {
  let tmin = 0, tmax = 1e9;
  for (const [o, d, lo, hi] of [[origin[0], dir[0], x0, x1], [origin[1], dir[1], y0, y1], [origin[2], dir[2], z0, z1]]) {
    if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; }
    else { let t1 = (lo - o) / d, t2 = (hi - o) / d; if (t1 > t2) { const t = t1; t1 = t2; t2 = t; } tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); if (tmin > tmax) return null; }
  }
  return tmin;
}

// Pick a mob by an arbitrary ray — the ray through the point the player
// actually clicked, not only the crosshair ray. A mouse player clicks on
// the creature they see: on uneven snow a Frostling standing in a dip is
// below the level crosshair ray (eye 1.62 m, creature top 1.30 m), so the
// crosshair assist misses it even when the sprite is dead-centre on the
// click point, and a wandering Frostling leaves the crosshair between the
// screenshot and the click. The pick ray is wall-aware (blockDistance
// still blocks) and limited to sword reach. Returns the nearest mob hit,
// or null.
export function pickMobByRay(origin, dir, mobs, blockDistance = Infinity, maxReach = 5.0) {
  if (!origin || !dir || !Array.isArray(mobs)) return null;
  const [ox, oy, oz] = origin, [dx, dy, dz] = dir;
  if (![ox, oy, oz, dx, dy, dz].every(Number.isFinite)) return null;
  // A Frostling is only 0.60 m wide; at 3–4 blocks its sprite is a
  // small target and a click a pixel off its edge whiffed silently.
  // A quarter-block margin forgives that without reaching through
  // walls (the block raycast still blocks) or past sword reach.
  const margin = 0.25;
  let best = null, bestT = Infinity;
  for (const m of mobs) {
    if (!m || m.dead || m.deadT > 0 || !(m.hp > 0)) continue;
    if (![m.x, m.y, m.z].every(Number.isFinite)) continue;
    const hw = Math.max(0.28, Number(m.hw) || 0.35), h = Math.max(0.5, Number(m.h) || 1.5);
    const t = rayBox(origin, dir, m.x - hw - margin, m.y - margin, m.z - hw - margin,
      m.x + hw + margin, m.y + h + margin, m.z + hw + margin);
    if (t === null || t < 0 || t > maxReach + margin) continue;
    if (Number.isFinite(blockDistance) && blockDistance < t) continue;
    if (t < bestT) { bestT = t; best = m; }
  }
  return best;
}
