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
// game.time it was seen IN FRONT (within 2.9 blocks, dot >= 0.9, clear
// melee LOS) and mist-steps any trial mob that has not been seen there
// for 12 s. The front is the CENTRAL front, not the loose dot > 0.3
// the manager used before round 31, and not the dot > 0.7 round 31
// used: 0.7 is 45° off-axis, and the orbit parks a mob at dot
// 0.72-0.76 — 41-44° off-axis, 57-61% across the half-width at the
// 1919x998 viewport, its body spanning to the screen edge — while
// the manager counted it as front, so the second Frostling sat at
// the right edge for 60 s live (round-31 re-test run A) and the
// round-31 Node repro passed anyway, because it measured dot > 0.7
// instead of screen position. 0.9 is ~26° off-axis, 33% across the
// half-width: at 1 block the mob spans ~9°-43°, fully on screen and
// clearly visible, not at the edge. No distance gate, no branch gate,
// no timer the mob's own movement can reset. The mist-step itself validates the landing
// (front-first, clear LOS, distinct from the mate); a failed landing
// retries after the cooldown. 12 s leaves ~18 s for the walk in from
// a front-first landing — inside the 30 s discriminator — and a
// normally approaching mob reaches the front in ~3-6 s, so the
// manager never fires for one.
//
// Pure: no DOM, no adventure closure. adventure.js owns one instance
// and calls check() from update(); the tests import this module
// directly and drive it with stub mobs.
//
// Hold-front (round 26): a rescue must HOLD the mob in front, not just
// visit. The round-25 live test watched the second Frostling reach the
// front and then drift back to the flank (knockback drift + the mate's
// separation pushing it out), so the 15 s / 30 s observation points
// caught it at Right, never front — and with only one mob landing, the
// hit cadence stretched to ~7-8 s (the take-turns gate waits up to 8 s
// for a mate that never lands). A successful rescue therefore holds
// the mob for 15 real seconds (mob.frontHoldUntil, read by mobs.js,
// which dampens the mate separation while held) and shortens the
// re-rescue window to 4 s while held, so a held mob that does drift
// out is brought back within ~4 s instead of waiting out the 12 s
// window. A failed mist-step (no clear landing) does NOT burn the
// 10 s cooldown: it retries after 2 s, and the per-mob rescues are
// left free to try — the old code set the cooldowns before checking
// the result, so a mob whose front slots were all blocked was
// re-attempted only once every 10 s.
export function createTrialFrontManager({frontWindow = 12, rescueCooldown = 10, holdSeconds = 15, heldWindow = 4, heldCooldown = 4, failedRetrySeconds = 2} = {}) {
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
        if (dist < 2.9 && dot >= 0.9 && mob.hasMeleeLOS?.(player)) {
          seenAt.set(mob, now);
          continue;
        }
        // First sight of this mob is its baseline: a mob that never
        // reaches the front is rescued 12 s after it spawns (first
        // appears in trial.remaining), not 12 s after the trial start
        // (a wave-2 mob must not be rescued on wave-1's clock).
        if (!seenAt.has(mob)) seenAt.set(mob, now);
        // A held mob is re-rescued quickly if it drifts out: the hold
        // is the promise that it stays front, so the window that
        // proves it left is short, not the full 12 s.
        const held = (mob.frontHoldUntil || 0) > now;
        const window = held ? heldWindow : frontWindow;
        if (now - seenAt.get(mob) > window && (rescueCd.get(mob) || 0) <= now) {
          // Keep the per-mob rescues from re-firing on the same stall:
          // the watchdog and the front-visibility rescue have their own
          // cooldowns, and a mob this manager just moved must not be
          // teleported again by them in the same breath. Only when the
          // mist-step actually lands — a failed step leaves them free
          // to try, and retries after a short backoff instead of the
          // full cooldown.
          // Close landing (round 28): the standard rings (4.5/3.2/6.0)
          // leave the mob to walk in, and a mob whose walk stalls on
          // trees/terrain never counts as "in front" within the 30 s
          // discriminator even though the rescue fires (round-27 live:
          // one Frostling stayed 7–10 blocks ahead, stationary, for
          // 30 s). Landing at ~2.6 blocks in front IS the fight
          // immediately, instead of a walk-in that may never arrive.
          const stepped = typeof mob.mistStepToPlayer === 'function' ? mob.mistStepToPlayer({close: true}) : false;
          const landed = stepped !== false;
          if (landed) {
            // The rescue just established the hold (below), so the
            // re-rescue cooldown is the short held one (4 s): a held
            // mob that drifts out is brought back within ~4 s, not
            // after the old 10 s. The 10 s cooldown only applies when
            // no hold is established (holdSeconds 0, or the field
            // cannot be set on this mob).
            let holdSet = false;
            // Hold the front: the rescued mob keeps its front slot
            // against knockback drift and its mate's separation for
            // 15 real seconds (see mobs.js). The hold refreshes on
            // every successful rescue.
            try { mob.frontHoldUntil = now + holdSeconds; holdSet = holdSeconds > 0; } catch {}
            rescueCd.set(mob, now + (holdSet ? heldCooldown : rescueCooldown));
            if (typeof mob.convergeCd === 'number') mob.convergeCd = Math.max(mob.convergeCd, rescueCooldown);
            if (typeof mob.frontStepCd === 'number') mob.frontStepCd = Math.max(mob.frontStepCd, rescueCooldown);
            rescued.push(mob);
          } else {
            rescueCd.set(mob, now + failedRetrySeconds);
          }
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
