import * as THREE from 'three';
import * as B from './blocks.js?v=39';
import { Arrow } from './entities.js?v=39';
import { assistedMeleeTarget } from './combat-targeting.js?v=39';
import { playerAttackDamage,playerMaxHealth } from './combat-progression.js?v=39';
import {guardDamage,isSwordEquipped,GUARD_MAX_STAMINA,GUARD_DRAIN_PER_SECOND,
  GUARD_REGEN_PER_SECOND,GUARD_BREAK_COOLDOWN} from './combat-guard.js?v=39';

const REACH = 5.0;
// Earned progress is not loot to lose on death: a Frost Shard (and the
// other trial/crafting currencies) dropped at the death spot is left
// where the player died, the respawn is elsewhere, the autosave then
// persists the emptied inventory, and the dropped stack despawns after
// 300 s — so death silently reverses earned progress (round-12 live: a
// shard went 1 -> 0 with no spend action). These stay in the inventory;
// everything else still drops as before.
const KEPT_ON_DEATH = new Set([B.FROST_SHARD, B.FROST_BRICK, B.AURORA_CRYSTAL, B.ABYSS_CRYSTAL]);
export class Player {
  constructor(game) {
    this.game = game;
    this.x = 0; this.y = 80; this.z = 0; this.vx = this.vy = this.vz = 0; this.hw = 0.3; this.h = 1.8;
    this.yaw = 0; this.pitch = 0; this.onGround = false; this.flying = false; this.creative = false;
    this.health = playerMaxHealth(1); this.hunger = 20; this.sat = 5; this.exh = 0; this.air = 10; this.dead = false; this.invuln = 0;
    this.inv = new Array(36).fill(null); this.sel = 0; this.xp = 0; this.armor = [null, null, null, null]; this.drawT = 0;
    this.fallDist = 0; this.regenT = 0; this.starveT = 0; this.stepT = 0; this.bob = 0; this.hurtFlash = 0; this.recentHurtT = 0;
    this.mineT = 0; this.mineKey = ''; this.attackCd = 0; this.placeCd = 0; this.eatT = 0; this.swing = 0;
    // Short fall-damage grace granted when flight ends mid-air or after a
    // Return to Spawn teleport, so landing from Fly Off is never a trap.
    this.fallGrace = 0;
    this.resetGuard();
    this.target = null; this.mobTarget = null; this.jumpCd = 0; this.lastSpace = 0; this.inWater = false; this.headWater = false; this.flyGrace = 0;
    // Click-pick target: the mob under the point the player actually
    // clicked (see pickMobByRay). It outlives one frame so the queued
    // swing fires on it, then expires; aim() falls back to the crosshair
    // ray once it does.
    this.clickTarget = null; this.clickTargetT = 0;
    this.spawn = { x: 0, y: 80, z: 0 }; this.kbx = 0; this.kbz = 0; this.step = true;
  }
  resetGuard() {
    this.guarding=false; this.guardStamina=GUARD_MAX_STAMINA;
    this.guardElapsed=0; this.guardCooldown=0;
  }
  get eyeY() { return this.y + (this.sneaking ? 1.47 : 1.62); }
  get maxHealth() { return playerMaxHealth(this.game.adventure?.level||1); }
  held() { return this.inv[this.sel]; }
  // ------------------------------------------------------------ inventory
  maxStack(id) { return (B.ITEMS[id] && B.ITEMS[id].stack) || 64; }
  canAccept(id) {
    const ms = this.maxStack(id);
    for (const s of this.inv) if (!s || (s.id === id && s.n < ms)) return true; return false;
  }
  addItem(id, n, d) {
    const ms = this.maxStack(id);
    if (ms > 1) for (let i = 0; i < 36 && n > 0; i++) { const s = this.inv[i]; if (s && s.id === id && s.n < ms) { const t = Math.min(n, ms - s.n); s.n += t; n -= t; } }
    for (let i = 0; i < 36 && n > 0; i++) if (!this.inv[i]) { const t = Math.min(n, ms); this.inv[i] = { id, n: t }; if (d !== undefined) this.inv[i].d = d; n -= t; }
    this.game.ui.dirtyInv = true;
    if (this.game.onGet) this.game.onGet(id);
    return n;
  }
  countItem(id) { let c = 0; for (const s of this.inv) if (s && s.id === id) c += s.n; return c; }
  takeItem(id) { for (let i = 0; i < 36; i++) { const s = this.inv[i]; if (s && s.id === id) { s.n--; if (s.n <= 0) this.inv[i] = null; this.game.ui.dirtyInv = true; return true; } } return false; }
  armorPts() { let p = 0; for (const a of this.armor) if (a) p += B.ITEMS[a.id].armor.pts; return p; }
  useHeld(dur = 1) {
    const s = this.held(); if (!s || this.creative) return;
    const it = B.ITEMS[s.id]; if (!it || !it.tool) return;
    if (s.d === undefined) s.d = it.tool.dur;
    s.d -= dur;
    if (s.d <= 0) { this.inv[this.sel] = null; this.game.sound.play('break', { sound: 'wood', vol: 0.8 }); }
    this.game.ui.dirtyInv = true;
  }
  consumeHeld() { const s = this.held(); if (!s || this.creative || s.flurryUnlimited) return; s.n--; if (s.n <= 0) this.inv[this.sel] = null; this.game.ui.dirtyInv = true; }
  // ------------------------------------------------------------ damage
  hurt(dmg, sx, sz, type='environment') {
    if (this.dead || this.creative || this.invuln > 0) return;
    const pts = this.armorPts();
    if (pts > 0 && dmg > 0.5) { dmg *= 1 - Math.min(20, pts) * 0.04; for (let i = 0; i < 4; i++) { const a = this.armor[i]; if (a) { if (a.d === undefined) a.d = B.ITEMS[a.id].armor.dur; a.d--; if (a.d <= 0) { this.armor[i] = null; this.game.sound.play('break', { sound: 'stone', vol: 0.8 }); } } } this.game.ui.dirtyInv = true; this.game.ui.armorSig = ''; }
    // Winter Wards reduce incoming damage without making a castle invincible.
    if(Number.isFinite(sx)&&Number.isFinite(sz)&&this.game.adventure?.isShielded(this.x,this.y,this.z))
      dmg=Math.max(.4,dmg*.4);
    const guard=guardDamage({damage:dmg,guarding:this.guarding,
      elapsed:this.guardElapsed,stamina:this.guardStamina,yaw:this.yaw,
      x:this.x,z:this.z,sourceX:sx,sourceZ:sz,type});
    if(guard.staminaCost>0){
      this.guardStamina=Math.max(0,this.guardStamina-guard.staminaCost);
      if(this.guardStamina===0){this.guarding=false;this.guardCooldown=GUARD_BREAK_COOLDOWN;}
    }
    if(guard.blocked){
      dmg=guard.damage;
      this.game.sound.play('hit',{vol:guard.perfect?.75:.4});
      if(guard.perfect){
        this.game.ui?.toast?.('✦ Perfect Parry!');
        // Only a real frontal, stamina-paid hit enters the Winter Trial ledger.
        this.game.rewards?.recordParry?.();
      }
    }
    // Health stays on whole hearts: damage used to sit on the half-heart
    // grid (a 1.32-HP Frostling hit dealt 1.5), and the vitals text (ceil)
    // then read 1 higher than a reader counting full hearts — "8 / 24"
    // against 3 full hearts — after every mob hit. A damaging hit always
    // deals at least 1 HP; a blocked hit that rounds to nothing is
    // negated outright (a parried blow deals no chip).
    const rawDmg = dmg;
    dmg = Math.round(dmg);
    if (dmg < 0) dmg = 0;
    if (rawDmg > 0 && dmg === 0 && !guard.blocked) dmg = 1;
    this.health -= dmg; this.invuln = 0.5; this.hurtFlash = guard.blocked ? .22 : .5;
    // A damaging hit starts the trial-regen clock: while a trial is
    // active, regen stays paused for 20 s after any damage (see the
    // regen branch in update()). A blocked hit that deals nothing does
    // not start it.
    if (dmg > 0) this.recentHurtT = 20;
    if (Number.isFinite(sx)&&Number.isFinite(sz)) {
      const dx=this.x-sx,dz=this.z-sz,d=Math.hypot(dx,dz)||1;
      const push=guard.blocked?(guard.perfect?1.2:2.7):5.5;
      this.kbx=dx/d*push;this.kbz=dz/d*push;
      this.vy=Math.max(this.vy,guard.blocked?(guard.perfect?1.2:2.4):4.2);
      this.onGround=false;
    }
    this.game.sound.play('hurt'); this.exh += 0.1;
    if (this.health <= 0) { this.health = 0; this.die(); }
  }
  die() {
    this.dead = true;
    const g = this.game;
    // A sword is kept on death, like the progress items in
    // KEPT_ON_DEATH: the death screen's hotbar used to show the
    // shard in slot 1 because the sword had dropped as a ground
    // item (round-18 live), and the player respawned weaponless
    // until respawn() re-granted one. The sword stays in slot 1
    // through death now, so the death screen shows it there and
    // the player is armed the moment they respawn; respawn()'s
    // re-grant below stays as the safety net for saves that have
    // no sword at all. Other dropped items stay where they fell
    // and can still be recovered.
    const isSword = (s) => s && B.ITEMS[s.id]?.tool?.type === 'sword';
    // Round 39 — unlimited builder blocks are kit, not survival loot:
    // they stay with the player through death. Before this, dying
    // dropped Snow infinity as a ground item inside the trial, where it
    // could not be recovered after Respawn, and the autosave persisted
    // the loss — the round-38 live "Respawn wiped the hotbar" report.
    // (No shard is lost on death: no shard-on-death rule exists in
    // code, text or docs, and the round-37 claim that Respawn loses 1
    // shard by design was a misread of the death tip.)
    for (let i = 0; i < 36; i++) { const s = this.inv[i]; if (s && !KEPT_ON_DEATH.has(s.id) && !isSword(s) && !s.flurryUnlimited) { g.spawnItem(s.id, s.n, this.x, this.y + 1, this.z, s.d); this.inv[i] = null; } }
    for (let i = 0; i < 4; i++) { const s = this.armor[i]; if (s) { g.spawnItem(s.id, 1, this.x, this.y + 1, this.z, s.d); this.armor[i] = null; } }
    g.ui.dirtyInv = true; g.onPlayerDeath();
  }
  respawn() {
    this.resetGuard();
    this.dead = false; this.health = this.maxHealth; this.hunger = 20; this.sat = 5; this.air = 10; this.vx = this.vy = this.vz = 0; this.kbx = this.kbz = 0; this.fireT = 0; this.fallDist = 0; this.fallGrace = 3;
    this.x = this.spawn.x; this.y = this.spawn.y; this.z = this.spawn.z;
    // A death must never leave a Survival player weaponless. Dying drops
    // the whole inventory as ground items, and the dropped sword may be
    // out of reach (or in the pit that killed the player), so respawn
    // always restores a Wooden Sword when the player has no sword at all.
    // Other dropped items stay where they fell and can still be recovered.
    if (!this.inv.some(s => s && B.ITEMS[s.id]?.tool?.type === 'sword')) {
      const slot = this.inv.findIndex(s => !s);
      if (slot >= 0) {
        this.inv[slot] = {id: B.toolId(3, 0), n: 1};
        if (slot < 9) this.sel = slot;
      }
    }
  }
  // ------------------------------------------------------------ physics
  update(dt, input) {
    const g = this.game, w = g.world;
    if (this.dead) return;
    this.invuln = Math.max(0, this.invuln - dt); this.hurtFlash = Math.max(0, this.hurtFlash - dt);
    this.fallGrace = Math.max(0, (this.fallGrace || 0) - dt);
    this.flyGrace = Math.max(0, (this.flyGrace || 0) - dt);
    this.attackCd = Math.max(0, this.attackCd - dt); this.placeCd = Math.max(0, this.placeCd - dt); this.jumpCd = Math.max(0, this.jumpCd - dt);
    this.swing = Math.max(0, this.swing - dt * 4.5);
    this.guardCooldown=Math.max(0,this.guardCooldown-dt);
    const sword=isSwordEquipped(this.held(),B.ITEMS);
    const guardWanted=!!input.guard&&sword&&!this.creative&&!this.flying&&this.guardCooldown<=0&&this.guardStamina>0;
    this.guarding=guardWanted;
    if(guardWanted){
      this.guardElapsed+=dt;
      this.guardStamina=Math.max(0,this.guardStamina-GUARD_DRAIN_PER_SECOND*dt);
      if(this.guardStamina<=0){this.guarding=false;this.guardCooldown=GUARD_BREAK_COOLDOWN;}
    }else{
      this.guardElapsed=0;
      if(this.guardCooldown<=0)this.guardStamina=Math.min(GUARD_MAX_STAMINA,
        this.guardStamina+GUARD_REGEN_PER_SECOND*dt);
    }
    const bx = Math.floor(this.x), bz = Math.floor(this.z);
    this.inWater = w.getBlock(bx, Math.floor(this.y + 0.4), bz) === B.WATER;
    this.headWater = w.getBlock(bx, Math.floor(this.eyeY), bz) === B.WATER;
    const inLava = w.getBlock(bx, Math.floor(this.y + 0.3), bz) === B.LAVA || w.getBlock(bx, Math.floor(this.y + 1.2), bz) === B.LAVA;
    this.sneaking = input.sneak && !this.flying;
    this.sprinting = input.sprint && input.fwd > 0 && !this.sneaking && !this.guarding && (this.hunger > 6 || this.creative);
    // wish direction
    let f = input.fwd, s = input.strafe; const l = Math.hypot(f, s); if (l > 1) { f /= l; s /= l; }
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const wx = -sy * f + cy * s, wz = -cy * f - sy * s;
    let speed = 4.3;
    if (this.sprinting) speed = 5.7; if (this.sneaking) speed = 1.6;
    if (this.guarding) speed=Math.min(speed,2.5);
    if (this.flying) speed = this.sprinting ? 20 : 10.5;
    if (this.inWater && !this.flying) speed *= 0.55;
    if (this.eatT > 0) speed *= 0.5;
    const tx = wx * speed, tz = wz * speed;
    const accel = this.flying ? 8 : this.onGround ? 14 : (this.inWater ? 5 : 2.6);
    const k = Math.min(1, accel * dt);
    this.vx += (tx - this.vx) * k; this.vz += (tz - this.vz) * k;
    this.vx += this.kbx * dt * 6; this.vz += this.kbz * dt * 6; this.kbx *= Math.max(0, 1 - dt * 8); this.kbz *= Math.max(0, 1 - dt * 8);
    // vertical
    if (this.flying) {
      const t = (input.jump ? 1 : 0) - (input.sneak ? 1 : 0);
      this.vy += (t * (this.sprinting ? 14 : 8) - this.vy) * Math.min(1, dt * 9);
    } else if (this.inWater || inLava) {
      this.vy -= (inLava ? 12 : 9) * dt; this.vy *= Math.pow(inLava ? 0.05 : 0.02, dt);
      if (input.jump) this.vy = Math.min(this.vy + 34 * dt, inLava ? 2.5 : 3.8);
      if (this.onGround && input.jump && this.inWater && !this.headWater) this.vy = Math.max(this.vy, 6.5);
    } else {
      this.vy -= 32 * dt; if (this.vy < -60) this.vy = -60;
      if (input.jump && this.onGround && this.jumpCd <= 0) {
        this.vy = 9.0; this.jumpCd = 0.25; this.exh += this.sprinting ? 0.2 : 0.05;
        if (this.sprinting) { this.vx += wx * 2.2; this.vz += wz * 2.2; }
      }
    }
    // move
    const px0 = this.x, pz0 = this.z, wasGround = this.onGround, py0 = this.y;
    if (this.sneaking && wasGround) {
      const ground = (x, z) => w.collides(x, this.y - 0.6, z, this.hw, 0.5);
      let sx0 = this.x; w.moveEntity(this, this.vx * dt, this.vy * dt, 0);
      if (!ground(this.x, this.z)) { this.x = sx0; this.vx = 0; }
      const sz0 = this.z; w.moveEntity(this, 0, 0, this.vz * dt);
      if (!ground(this.x, this.z)) { this.z = sz0; this.vz = 0; }
      if (!this.onGround && this.vy <= 0) { /* recheck ground */ this.onGround = w.collides(this.x, this.y - 0.05, this.z, this.hw, 0.02); }
    } else w.moveEntity(this, this.vx * dt, this.vy * dt, this.vz * dt);
    // Landing ends flight — but not during the takeoff grace right after
    // a toggle, when the hop has not yet cleared the ground and the next
    // frame would otherwise cancel flight immediately.
    if (this.flying && this.onGround && this.flyGrace <= 0) this.flying = false;
    // fall damage
    if (!this.onGround && this.vy < 0 && !this.inWater && !this.flying) this.fallDist += py0 - this.y;
    if (this.onGround || this.inWater || this.flying) {
      // Landing while the post-flight / post-teleport grace is active is
      // free: the fall that built up while flying must not bill the player.
      if (this.fallGrace > 0) { this.fallDist = 0; }
      else if (this.fallDist > 3.2 && !this.creative && !this.inWater) { const dmg = Math.ceil(this.fallDist - 3); this.hurt(dmg); g.sound.play('hit'); }
      if (this.onGround && this.fallDist > 2.5) g.particles.burst(this.x, this.y + 0.1, this.z, [150, 140, 120], 6, 2.5);
      this.fallDist = 0;
    }
    if (this.y < -30) { this.hurt(4); this.x = this.spawn.x; this.y = this.spawn.y + 30; this.z = this.spawn.z; this.vy = 0; }
    // drowning + lava
    if (this.headWater && !this.creative) { this.air -= dt; if (this.air <= 0) { this.air = 0; this.drownT = (this.drownT || 0) + dt; if (this.drownT > 1) { this.drownT = 0; this.hurt(2); } } }
    else { this.air = Math.min(10, this.air + dt * 6); this.drownT = 0; }
    if (inLava) { this.lavaT = (this.lavaT || 0) + dt; this.fireT = 6; if (this.lavaT > 0.4) { this.lavaT = 0; this.hurt(4); } }
    if (this.fireT > 0) { this.fireT -= dt; if (this.inWater) this.fireT = 0; this.fireDmgT = (this.fireDmgT || 0) + dt; if (this.fireDmgT > 1) { this.fireDmgT = 0; this.hurt(1); } }
    // cactus
    for (const [ox, oz] of [[0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]]) if (w.getBlock(Math.floor(this.x + ox), Math.floor(this.y + 0.5), Math.floor(this.z + oz)) === B.CACTUS) { this.cactusT = (this.cactusT || 0) + dt; if (this.cactusT > 0.5) { this.cactusT = 0; this.hurt(1, this.x + ox, this.z + oz); } }
    // hunger
    const moved = Math.hypot(this.x - px0, this.z - pz0);
    if (!this.creative) {
      this.recentHurtT = Math.max(0, (this.recentHurtT || 0) - dt);
      this.exh += moved * (this.sprinting ? 0.1 : 0.0) ;
      if (this.exh > 4) { this.exh -= 4; if (this.sat > 0) this.sat = Math.max(0, this.sat - 1); else this.hunger = Math.max(0, this.hunger - 1); }
      // No passive regen while the 6 s post-entry trial grace is
      // active (grace.seconds > 0): the player just entered a trial
      // and is invulnerable; regen must not top them up before the
      // first hit lands. The ENTRANCE safe zone (60 s, gold pill)
      // does NOT freeze regen: the round-9 freeze was a misdiagnosis
      // — the real bug was the reload restoring the wrong HP (fixed
      // since), and the round-24 live test showed HP stuck at 11/24
      // for ~34 s at the gate while the pill counted down, even
      // though the same HP rose within seconds at spawn. The zone
      // still refreshes invulnerability while the player is at the
      // door (see adventure.update); only the regen freeze is gone.
      // The grace timer is zeroed too, so a pre-save accumulation
      // cannot fire a heal the first frame after the grace expires.
      const grace=this.game?.adventure?.graceInfo?.();
      if (grace && grace.seconds > 0) { this.regenT = 0; }
      // No passive regen while ANY interface is open either. Mobs are
      // already frozen while a menu or panel is open (combatActive in
      // main.js), but regen kept ticking: the round-10 live test opened
      // Menu -> Save World at 23 HP and watched it regenerate to 24
      // while the menu was open, before the save completed — so the
      // save captured a post-click heal, not the HP the player had
      // when they opened the menu. game.combatActive is set every
      // frame by the frame loop from the same gate that freezes the
      // mobs; a game object that never sets it (test doubles) keeps
      // the old behaviour, since undefined is not false.
      else if (this.game?.combatActive === false) { this.regenT = 0; }
      // No passive regen in the middle of a trial fight either. The
      // round-15 live test watched HP regenerate to full in under 15 s
      // while trial mobs hit at most once per 80 s, so HP never dropped
      // cumulatively and death was unreachable. Regen pauses for 20 s
      // after any damage while a trial is active — the shared 4.5 s hit
      // clock re-arms it on every hit — or while a trial mob is within
      // 6 blocks (a fight that has started but not yet landed). Out of
      // combat, or outside a trial, regen works as before: spawn safety
      // in the open world depends on it. A game object without an
      // adventure (test doubles) keeps the old behaviour.
      // The mob-proximity pause does NOT apply at a dungeon gate
      // (round 19): the gate is open world, and a player standing
      // there with trial mobs lurking at the door is out of combat —
      // the round-18 live test watched HP freeze at 15/24 for ~1 min
      // at the gate because the restarted trial's mobs were within
      // 6 blocks. Once the player steps inside the dungeon the pause
      // applies again; and the post-damage pause above still applies
      // at the gate too, so a fight that actually lands still
      // pauses regen. A game object without atDungeonGate (test
      // doubles) keeps the old behaviour.
      else if (this.game?.adventure?.isDungeonActive?.() &&
        ((this.recentHurtT || 0) > 0 ||
         (this.game?.adventure?.atDungeonGate?.() !== true &&
          (this.game.mobs || []).some(m => !m.dead && m.trialId &&
           Math.hypot(m.x - this.x, m.z - this.z) < 6)))) { this.regenT = 0; }
      else if (this.hunger >= 18 && this.health < this.maxHealth) { this.regenT += dt * (this.hunger >= 20 ? 2 : 1); if (this.regenT > 4) { this.regenT = 0; this.health = Math.min(this.maxHealth, this.health + 1); this.exh += 0.6; } }
      else if (this.hunger <= 0) { this.starveT += dt; if (this.starveT > 4) { this.starveT = 0; if (this.health > 1) this.hurt(1); } } else { this.regenT = 0; this.starveT = 0; }
    } else { this.health = this.maxHealth; this.hunger = 20; }
    // footsteps + bobbing
    const hs = Math.hypot(this.vx, this.vz);
    if (this.onGround && hs > 0.5) { this.stepT += hs * dt; this.bob += hs * dt * 1.7; if (this.stepT > (this.sprinting ? 2.3 : 2.0)) { this.stepT = 0; const b = w.getBlock(Math.floor(this.x), Math.floor(this.y - 0.2), Math.floor(this.z)); g.sound.play('step', { sound: B.BLOCKS[b] ? B.BLOCKS[b].sound : 'stone' }); } }
    else this.bob += (Math.round(this.bob / Math.PI) * Math.PI - this.bob) * Math.min(1, dt * 8);
    if (!this.wasWater && this.inWater) { g.sound.play('splash'); g.particles.burst(this.x, this.y + 0.8, this.z, [120, 170, 240], 12, 3.5); }
    this.wasWater = this.inWater; if (!wasGround && this.onGround) this.landed = true;
  }
  // ------------------------------------------------------------ interaction
  breakTime(b) {
    const d = B.BLOCKS[b]; if (d.hardness >= 1e8) return Infinity; if (this.creative) return 0;
    const s = this.held(), it = s && B.ITEMS[s.id]; const tool = it && it.tool;
    const right = tool && tool.type === d.tool;
    const can = !d.need || (right && tool.tier >= d.need);
    let t = d.hardness * (can ? 1.5 : 5) / (right ? tool.speed : 1);
    if (this.inWater) t *= 3;
    return t;
  }
  canHarvest(b) {
    const d = B.BLOCKS[b]; if (!d.need) return true;
    const s = this.held(), it = s && B.ITEMS[s.id]; const tool = it && it.tool;
    return !!(tool && tool.type === d.tool && tool.tier >= d.need);
  }
  aim() {
    const g = this.game, w = g.world;
    const ex = this.x, ey = this.eyeY, ez = this.z;
    const cp = Math.cos(this.pitch), dx = -Math.sin(this.yaw) * cp, dy = Math.sin(this.pitch), dz = -Math.cos(this.yaw) * cp;
    this.dir = [dx, dy, dz];
    const reach = this.creative ? 6 : REACH;
    let hit = w.raycast(ex, ey, ez, dx, dy, dz, reach);
    let best = null;
    for (const m of g.mobs) {
      if (m.dead || m.deadT > 0) continue;
      const t = rayAABB(ex, ey, ez, dx, dy, dz, m.x - m.hw, m.y, m.z - m.hw, m.x + m.hw, m.y + m.h, m.z + m.hw);
      if (t !== null && t <= reach && (!hit || t < hit.t) && (!best || t < best.t)) best = { m, t };
    }
    // Melee aim assist on desktop too, not just touch: a Frostling is only
    // 0.60 m wide × 1.30 m tall, the eye is at 1.62 m, so a level ray passes
    // over its head and can never hit it — the exact ray alone made close
    // sword swings whiff silently. The assist is wall-aware (block raycast
    // still blocks) and reaches the full 5.0 m sword reach on desktop too.
    const assist=!best?
      assistedMeleeTarget([ex,ey,ez],[dx,dy,dz],g.mobs,hit?.t??Infinity,5.0):null;
    this.mobTarget=best?.m||assist||null;
    this.target = this.mobTarget ? null : hit;
    // A click-picked mob wins over the crosshair ray while it is fresh:
    // the player clicked on that creature's sprite, and the crosshair
    // may have moved (or the creature wandered) between the click and
    // this frame. The pick was already wall-checked at click time, and
    // it expires in well under a second.
    if (this.clickTarget && !this.clickTarget.dead && this.clickTargetT > 0) {
      const cd = Math.hypot(this.clickTarget.x - this.x, this.clickTarget.z - this.z);
      if (cd <= REACH + 0.5) { this.mobTarget = this.clickTarget; this.target = null; }
    }
  }
  updateInteraction(dt, input) {
    const g = this.game, w = g.world;
    if (this.dead) return;
    // The click-pick target is a one-shot: it lives just long enough for
    // the queued swing to fire on it, then the crosshair ray takes over.
    if (this.clickTargetT > 0) this.clickTargetT -= dt;
    else this.clickTarget = null;
    this.aim();
    // Raising the sword is a defensive stance: no simultaneous mining,
    // attacks, eating, bow drawing or block placement.
    if (this.guarding){
      this.mineKey='';this.mineT=0;this.mineProgress=0;
      this.drawT=0;this.eatT=0;this.rightHandled=false;
      return;
    }
    // left — edge-triggered as well as held. A quick click is a discrete
    // attackPressed edge, not a level: mouseL is level-triggered and a fast
    // click+release between two frames was never observed by the frame loop,
    // so quick clicks did nothing at all. A press always swings immediately
    // (even on cooldown, so the player sees the swing); damage still obeys
    // the cooldown. A press with no target in range is a distinct whiff:
    // swing + click, no damage, and it never touches the attack cooldown.
    if (input.left || input.attackPressed) {
      if (this.mobTarget) {
        if (input.attackPressed) this.swing = 1;
        if (this.attackCd <= 0) this.attack(this.mobTarget);
        this.mineKey = '';
      } else if (this.target) {
        const t = this.target, key = t.x + ',' + t.y + ',' + t.z;
        if (key !== this.mineKey) { this.mineKey = key; this.mineT = 0; this.mineNeed = this.breakTime(t.block); this.digSnd = 0; }
        if (this.swing <= 0) this.swing = 1;
        this.mineT += dt; this.digSnd -= dt;
        if (this.digSnd <= 0 && this.mineNeed > 0) { this.digSnd = 0.22; g.sound.play('dig', { sound: B.BLOCKS[t.block].sound, pos: { x: t.x + 0.5, y: t.y + 0.5, z: t.z + 0.5 } }); const av = B.tileAvg(B.BLOCKS[t.block].tiles.side); g.particles.burst(t.x + 0.5 + t.nx * 0.5, t.y + 0.5 + t.ny * 0.5, t.z + 0.5 + t.nz * 0.5, av, 2, 2); }
        if (this.creative) { if (this.mineT >= 0.22 || this.mineNeed === 0 && this.mineT > 0.0) { if (!this.creativeCool || this.creativeCool <= 0) { this.breakBlock(t.x, t.y, t.z); this.creativeCool = 0.25; this.mineKey = ''; } } }
        else if (this.mineT >= this.mineNeed) { this.breakBlock(t.x, t.y, t.z); this.mineKey = ''; this.mineT = 0; }
      } else {
        this.mineKey = ''; this.mineT = 0;
        if (input.attackPressed) {
          // Whiff: visible swing + click, no damage, no cooldown cost, so
          // a missed click never delays the next real hit. The grey ✕
          // marker (adventure.whiffFeedback) is the visible twin of the
          // gold damage number: a live test can tell a miss from a hit.
          if (this.swing <= 0) this.swing = 1;
          g.sound.play('click', { vol: 0.25 });
          g.adventure?.whiffFeedback?.();
        } else if (this.swing <= 0 && this.attackCd <= 0) { this.swing = 1; this.attackCd = 0.3; g.sound.play('click', { vol: 0.25 }); }
      }
    } else { this.mineKey = ''; this.mineT = 0; }
    if (this.creativeCool > 0) this.creativeCool -= dt;
    this.mineProgress = this.mineKey && this.mineNeed > 0 ? Math.min(1, this.mineT / this.mineNeed) : 0;
    // right
    const held = this.held(), it = held && B.ITEMS[held.id];
    if (it && it.bow) {
      if (input.right && (this.creative || this.countItem(B.ARROW) > 0)) { if (this.drawT === 0) g.sound.play('click', { vol: 0.4 }); this.drawT = Math.min(1.2, this.drawT + dt); }
      else { if (this.drawT > 0.25) this.shootBow(); this.drawT = 0; }
      this.eatT = 0; return;
    } else this.drawT = 0;
    if (input.right) {
      if (input.rightPressed) this.rightHandled = false;
      const food = it && it.food && (this.hunger < 20 || this.creative);
      if (food && !(this.target && this.isUsable(this.target.block) && !this.sneaking)) {
        this.eatT += dt; this.eatSnd = (this.eatSnd || 0) - dt;
        if (this.eatSnd <= 0) { this.eatSnd = 0.25; g.sound.play('eat'); g.particles.burst(this.x - Math.sin(this.yaw) * 0.5, this.eyeY - 0.3, this.z - Math.cos(this.yaw) * 0.5, [200, 150, 90], 3, 2); }
        if (this.eatT >= 1.6) { this.eatT = 0; this.hunger = Math.min(20, this.hunger + it.food); this.sat = Math.min(this.hunger, this.sat + it.food * 0.6); this.consumeHeld(); g.sound.play('levelup', { vol: 0.2 }); }
      } else {
        this.eatT = 0;
        if (this.placeCd <= 0 && (!this.rightHandled || (held && held.id < 256 && !(this.target && this.isUsable(this.target.block))))) { if (this.rightAction()) { this.placeCd = 0.2; this.swing = 1; } this.rightHandled = true; }
      }
    } else { this.eatT = 0; this.rightHandled = false; }
  }
  shootBow() {
    const g = this.game, pw = Math.min(1, this.drawT / 1.0), d = this.dir || [0, 0, -1];
    const sp = 14 + 26 * pw;
    g.projectiles.push(new Arrow(g, this.x + d[0] * 0.6, this.eyeY - 0.1 + d[1] * 0.6, this.z + d[2] * 0.6, d[0] * sp, d[1] * sp, d[2] * sp, false, 2 + pw * 7));
    if (!this.creative) { this.takeItem(B.ARROW); this.useHeld(1); }
    g.sound.play('bow', { vol: 0.9 }); this.swing = 0.6; g.shake = Math.max(g.shake || 0, 0.05);
  }
  isUsable(b) { return b === B.CRAFTING || b === B.FURNACE || b === B.CHEST || b === B.DOOR_CLOSED || b === B.DOOR_OPEN; }
  rightAction() {
    const g = this.game, w = g.world, t = this.target; if (!t) return false;
    const held = this.held();
    if (!this.sneaking && (t.block===B.DOOR_CLOSED || t.block===B.DOOR_OPEN)) {
      const next=t.block===B.DOOR_CLOSED?B.DOOR_OPEN:B.DOOR_CLOSED;
      const above=w.getBlock(t.x,t.y+1,t.z),below=w.getBlock(t.x,t.y-1,t.z);
      w.setBlock(t.x,t.y,t.z,next);
      // Vertically matching door blocks form a passable, two-block doorway.
      if(above===t.block)w.setBlock(t.x,t.y+1,t.z,next);
      else if(below===t.block)w.setBlock(t.x,t.y-1,t.z,next);
      g.sound.play('place',{sound:'wood',pos:{x:t.x+.5,y:t.y+.5,z:t.z+.5}});
      return true;
    }
    if (!this.sneaking && this.isUsable(t.block)) { g.ui.openContainer(t.block, t.x, t.y, t.z); return true; }
    if (t.block === B.TNT && (!held || held.id >= 256)) { g.igniteTNT(t.x, t.y, t.z); if (held && held.id === B.FLINT_STEEL) this.useHeld(1); return true; }
    if (held && B.ITEMS[held.id] && B.ITEMS[held.id].hoe) {
      const b = t.block; if ((b === B.GRASS || b === B.DIRT || b === B.SNOWGRASS) && t.ny === 1 && w.getBlock(t.x, t.y + 1, t.z) === 0) { w.setBlock(t.x, t.y, t.z, B.FARMLAND); g.sound.play('dig', { sound: 'dirt', pos: { x: t.x + 0.5, y: t.y + 0.5, z: t.z + 0.5 } }); this.useHeld(1); return true; }
      return false;
    }
    if (held && held.id === B.SEEDS) {
      const below = t.block, above = w.getBlock(t.x, t.y + 1, t.z);
      if (below === B.FARMLAND && t.ny === 1 && above === 0) { w.setBlock(t.x, t.y + 1, t.z, B.WHEAT_1); g.sound.play('place', { sound: 'grass', pos: { x: t.x + 0.5, y: t.y + 1.5, z: t.z + 0.5 } }); this.consumeHeld(); return true; }
      return false;
    }
    if (!held || held.id >= 256 || !B.BLOCKS[held.id]) return false;
    const px = t.x + t.nx, py = t.y + t.ny, pz = t.z + t.nz;
    if (py < 0 || py >= 96) return false;
    const cur = w.getBlock(px, py, pz);
    if (!(cur === 0 || cur === B.WATER || cur === B.LAVA || B.SHAPE[cur] === 1)) return false;
    let id = held.id; const solid = B.SOLID[id];
    if (B.SHAPE[id] === 6) { const dxs = -Math.sin(this.yaw), dzs = -Math.cos(this.yaw); const f = Math.abs(dzs) > Math.abs(dxs) ? (dzs < 0 ? 1 : 0) : (dxs > 0 ? 2 : 3); id = B.STAIR_BASE + (((id - B.STAIR_BASE) >> 2) << 2) + f; }
    if (solid) {
      // not inside player
      if (px + 1 > this.x - this.hw && px < this.x + this.hw && pz + 1 > this.z - this.hw && pz < this.z + this.hw && py + 1 > this.y && py < this.y + this.h) return false;
      for (const m of g.mobs) if (!m.dead && px + 1 > m.x - m.hw && px < m.x + m.hw && pz + 1 > m.z - m.hw && pz < m.z + m.hw && py + 1 > m.y && py < m.y + m.h) return false;
    }
    if ((B.SHAPE[id] === 1 || id === B.TORCH) && !g.supported(px, py, pz, id)) return false;
    if (id === B.CACTUS && w.getBlock(px, py - 1, pz) !== B.SAND && w.getBlock(px, py - 1, pz) !== B.CACTUS) return false;
    w.setBlock(px, py, pz, id);
    // Genuine hand placement: the only caller of the Lofi quest counter.
    // (System placements — Smart Build, blueprints, dungeons — go through
    // World.setBlock directly and must not complete the quest.)
    g.flurry?.countPlayerPlacement(px, py, pz, cur, id);
    g.sound.play('place', { sound: B.BLOCKS[id].sound, pos: { x: px + 0.5, y: py + 0.5, z: pz + 0.5 } });
    this.consumeHeld();
    return true;
  }
  breakBlock(x, y, z) {
    const g = this.game, w = g.world, b = w.getBlock(x, y, z); if (!b) return;
    const d = B.BLOCKS[b];
    const harvest = this.canHarvest(b);
    const av = B.tileAvg(d.tiles.side, b === B.LEAVES ? B.TINTS.foliage : b === B.GRASS ? B.TINTS.grass : null);
    g.particles.burst(x + 0.5, y + 0.5, z + 0.5, av, 14, 3.5);
    g.sound.play('break', { sound: d.sound, pos: { x: x + 0.5, y: y + 0.5, z: z + 0.5 } });
    if (!this.creative) {
      if (harvest) {
        let did = d.drop, n = d.dropN;
        if (b >= B.WHEAT_1 && b <= B.WHEAT_4) { did = B.SEEDS; n = 1; if (b === B.WHEAT_4) { g.spawnItem(B.WHEAT, 1, x + 0.5, y + 0.5, z + 0.5); n = 1 + Math.floor(Math.random() * 3); } }
        if (b === B.TALLGRASS) { if (Math.random() < 0.14) { did = B.SEEDS; n = 1; } }
        if (b === B.LEAVES) { const r = Math.random(); did = 0; if (r < 0.06) did = B.APPLE; else if (r < 0.14) did = B.STICK; n = 1; }
        if (did) g.spawnItem(did, n, x + 0.5, y + 0.5, z + 0.5);
      }
      const s = this.held(); const it = s && B.ITEMS[s.id]; if (it && it.tool) this.useHeld(it.tool.type === 'sword' ? 2 : 1);
      this.exh += 0.025;
    }
    if (b === B.CHEST || b === B.FURNACE) g.ui.dropContainer(x, y, z, b);
    w.setBlock(x, y, z, 0);
    // flood: water fills removed cell
    if (b !== B.WATER) {
      const nb = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map(([a, bb, c]) => w.getBlock(x + a, y + bb, z + c));
      if (nb.includes(B.WATER)) w.setBlock(x, y, z, B.WATER); else if (nb.includes(B.LAVA)) w.setBlock(x, y, z, B.LAVA);
    }
    g.checkSupport(x, y + 1, z);
    for (const [a, c] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.checkSupport(x + a, y, z + c, true);
  }
  attack(m) {
    const g = this.game, s = this.held(), it = s && B.ITEMS[s.id];
    const baseDmg = it?.tool?.dmg ?? 1;
    // A critical hit is a deliberate drop attack: the player must have
    // actually fallen more than 1.5 blocks. The old test (airborne with
    // downward speed) fired on any ordinary click taken while stepping
    // off a snowbank or landing from a hop, so identical sword clicks
    // dealt 4 damage one moment and 6 the next. A sword click now does
    // exactly its stated weapon damage unless the player dropped for it.
    const crit = !this.onGround && (this.fallDist || 0) > 1.5 && !this.inWater;
    const dmg=playerAttackDamage(baseDmg,g.adventure?.level||1,crit);
    m.hurt(dmg, this.x, this.z, true);
    this.game.adventure?.hitFeedback?.(m,dmg);
    if (crit) g.particles.burst(m.x, m.y + m.h * 0.7, m.z, [255, 240, 180], 10, 4);
    this.attackCd = it && it.tool && it.tool.type === 'sword' ? 0.42 : 0.55; this.swing = 1; this.exh += 0.1;
    if (it && it.tool) this.useHeld(it.tool.type === 'sword' ? 1 : 2);
    g.particles.burst(m.x, m.y + m.h * 0.6, m.z, [200, 40, 40], 4, 2.5);
  }
}

export function rayAABB(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
  let tmin = 0, tmax = 1e9;
  for (const [o, d, lo, hi] of [[ox, dx, x0, x1], [oy, dy, y0, y1], [oz, dz, z0, z1]]) {
    if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; }
    else { let t1 = (lo - o) / d, t2 = (hi - o) / d; if (t1 > t2) { const t = t1; t1 = t2; t2 = t; } tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); if (tmin > tmax) return null; }
  }
  return tmin;
}
