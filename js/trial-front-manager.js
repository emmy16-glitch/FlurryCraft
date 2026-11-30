// Trial front manager (round 23): a trial-level rescue that no mob
// state machine can veto.
//
// The round-22 live test watched the second trial Frostling sit CLOSE
// (1.6-1.9 blocks) but BEHIND the player for 30+ s while every per-mob
// rescue stayed silent — reproduced in Node with 6 natural Frostlings
// crowding the fight (tests/r23-trace.mjs): the mob trails the player
// around the flank, its distance bobbing across the 1.9-block reach
// line and its angle to the front bobbing around 0.2-0.3. That shape
// trips NONE of the per-mob rescues:
//   - the convergence watchdog (round 22) only fires past 3 blocks
//     (convergeT reached 12-14 s, dist stayed ~1.7, mist-steps: 0);
//   - the front-visibility rescue needs 8 CONTINUOUS seconds in reach
//     with dot < 0.2 and no angle improvement over 0.05 — leaving reach
//     resets its clock, and every small improvement resets it too
//     (frontStaleT stuck at 0-0.3 s for the whole fight);
//   - the far/close stall rescues need a mob making no progress at all
//     (chaseStaleT/losStaleT > 3-8 s), but this mob IS closing on the
//     player — just never into the front.
// Natural mobs make the shape much more likely: their hits knock the
// player around (the player drifted ~9 blocks south in the repro),
// so the trial mob keeps re-approaching from the flank instead of
// settling in front, and the front slots stay crowded.
//
// This manager runs in adventure.update() once per frame, independent
// of each mob's branch/state. It tracks, per trial mob, the last
// game.time it was seen IN FRONT (within 2.5 blocks, dot > 0.3, clear
// melee LOS — the same front definition the watchdog uses) and
// mist-steps any trial mob that has not been seen there for 12 s.
// No distance gate, no branch gate, no timer the mob's own movement
// can reset. The mist-step itself validates the landing (front-first,
// clear LOS, distinct from the mate); a failed landing retries after
// the cooldown. 12 s leaves ~18 s for the walk in from a front-first
// landing — inside the 30 s discriminator — and a normally approaching
// mob reaches the front in ~3-6 s, so the manager never fires for one.
//
// Pure: no DOM, no adventure closure. adventure.js owns one instance
// and calls check() from update(); the tests import this module
// directly and drive it with stub mobs.
export function createTrialFrontManager({frontWindow = 12, rescueCooldown = 10} = {}) {
  // mob -> game.time it was last seen in front.
  const seenAt = new Map();
  // mob -> game.time before which no rescue may fire for it again.
  const rescueCd = new Map();
  return {
    // mobs: iterable of trial mobs (trial.remaining). player: {x, z, yaw}.
    // now: game.time. active: false while a menu is open or the player
    // is dead (the mob freeze) — the clock does not run while paused.
    // Returns the mobs rescued this frame (mist-stepped).
    check(mobs, player, now, active = true) {
      const rescued = [];
      if (!mobs || !player || !Number.isFinite(player.yaw)) return rescued;
      if (!active) return rescued;
      const fwdX = -Math.sin(player.yaw), fwdZ = -Math.cos(player.yaw);
      const live = new Set();
      for (const mob of mobs) {
        if (!mob || mob.dead) continue;
        live.add(mob);
        const dx = mob.x - player.x, dz = mob.z - player.z;
        const dist = Math.hypot(dx, dz);
        const dot = dist > 1e-6 ? (dx * fwdX + dz * fwdZ) / dist : 0;
        if (dist < 2.5 && dot > 0.3 && mob.hasMeleeLOS?.(player)) {
          seenAt.set(mob, now);
          continue;
        }
        // First sight of this mob is its baseline: a mob that never
        // reaches the front is rescued 12 s after it spawns (first
        // appears in trial.remaining), not 12 s after the trial start
        // (a wave-2 mob must not be rescued on wave-1's clock).
        if (!seenAt.has(mob)) seenAt.set(mob, now);
        if (now - seenAt.get(mob) > frontWindow && (rescueCd.get(mob) || 0) <= now) {
          rescueCd.set(mob, now + rescueCooldown);
          // Keep the per-mob rescues from re-firing on the same stall:
          // the watchdog and the front-visibility rescue have their own
          // cooldowns, and a mob this manager just moved must not be
          // teleported again by them in the same breath.
          if (typeof mob.convergeCd === 'number') mob.convergeCd = Math.max(mob.convergeCd, rescueCooldown);
          if (typeof mob.frontStepCd === 'number') mob.frontStepCd = Math.max(mob.frontStepCd, rescueCooldown);
          if (typeof mob.mistStepToPlayer === 'function') mob.mistStepToPlayer();
          rescued.push(mob);
        }
      }
      // Prune mobs that left the trial (died, wave changed, trial ended)
      // so a stale entry can never rescue a mob from a finished trial.
      for (const mob of seenAt.keys()) if (!live.has(mob)) seenAt.delete(mob);
      for (const mob of rescueCd.keys()) if (!live.has(mob)) rescueCd.delete(mob);
      return rescued;
    },
    reset() { seenAt.clear(); rescueCd.clear(); },
  };
}
