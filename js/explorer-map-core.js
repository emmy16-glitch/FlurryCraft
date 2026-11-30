// FlurryCraft Explorer Map — pure coordinate, marker and color helpers.
// Deliberately does not need browser permissions, geolocation or network access.
export const MAP_CELLS=96;
export const MAP_STEPS=Object.freeze([2,4,7,12]);
export const MAX_PLACES=8;
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const finiteSite=value=>value&&[value.x,value.y,value.z].every(Number.isFinite)&&
  Math.abs(value.x)<1000000&&Math.abs(value.z)<1000000&&value.y>=2&&value.y<=96?
  {x:Math.floor(value.x),y:Math.floor(value.y),z:Math.floor(value.z)}:null;

// The chapter map mirrors the same level + previous-chapter-clear gates used
// by Adventure. It never invents a destination for a chapter without a site.
export function dungeonChapterProgress(raw){
  const a=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  const level=clamp(Number.isFinite(a.level)?Math.floor(a.level):1,1,100);
  const frostClears=clamp(Number.isFinite(a.clears)?Math.floor(a.clears):0,0,10000);
  const storm=a.storm&&typeof a.storm==='object'?a.storm:{};
  const aurora=a.aurora&&typeof a.aurora==='object'?a.aurora:{};
  const abyss=a.abyss&&typeof a.abyss==='object'?a.abyss:{};
  return [
    {id:'frost',name:'Frost Ruins',level:1,unlocked:true,clears:frostClears,
      site:finiteSite(a.den),built:!!a.denBuilt&&!!finiteSite(a.den),
      requirement:'Starter chapter'},
    {id:'storm',name:'Stormspire Keep',level:10,
      unlocked:level>=10&&frostClears>=1,
      clears:clamp(Number.isFinite(storm.clears)?Math.floor(storm.clears):0,0,10000),
      site:finiteSite(storm.site),built:!!storm.built&&!!finiteSite(storm.site),
      requirement:'Reach Level 10 and clear Frost Ruins'},
    {id:'aurora',name:'Aurora Citadel',level:20,
      unlocked:level>=20&&clamp(Number.isFinite(storm.clears)?Math.floor(storm.clears):0,0,10000)>=1,
      clears:clamp(Number.isFinite(aurora.clears)?Math.floor(aurora.clears):0,0,10000),
      site:finiteSite(aurora.site),built:!!aurora.built&&!!finiteSite(aurora.site),
      requirement:'Reach Level 20 and clear Stormspire Keep'},
    {id:'abyss',name:'Frostbound Abyss',level:30,
      unlocked:level>=30&&clamp(Number.isFinite(aurora.clears)?Math.floor(aurora.clears):0,0,10000)>=1,
      clears:clamp(Number.isFinite(abyss.clears)?Math.floor(abyss.clears):0,0,10000),
      site:finiteSite(abyss.site),built:!!abyss.built&&!!finiteSite(abyss.site),
      requirement:'Reach Level 30 and clear Aurora Citadel'}
  ];
}

export function mapToWorld(px,py,centerX,centerZ,step=4,side=320){
  if(![px,py,centerX,centerZ,step,side].every(Number.isFinite)||step<=0||side<=0)
    throw new Error('Invalid map position');
  return {
    x:Math.round(centerX+(px/side-.5)*MAP_CELLS*step)||0,
    z:Math.round(centerZ+(py/side-.5)*MAP_CELLS*step)||0,
  };
}
// Stack map labels so markers near the centre never print on top of each
// other. Pure: given the boxes already placed this draw, return a position
// that clears them (each label is 18px tall, stepped in 20px rows), or
// null when no free row exists — the caller then draws the marker dot
// with no label, instead of painting one label over another (which is
// how the centre cluster turned into unreadable, truncated text: the
// old code always returned a position after 8 tries, even on top of a
// label already drawn).
export function placeMapLabel(placed, x, y, width, side) {
  const clashes = (px, py) => placed.some(b => px < b.x1 && px + width > b.x0 &&
    py - 13 < b.y1 && py + 5 > b.y0);
  const place = (px, py) => {
    placed.push({x0: px, x1: px + width, y0: py - 13, y1: py + 5});
    return {px, py};
  };
  const base = Math.max(15, Math.min(side - 5, y));
  const rightPx = Math.max(4, Math.min(side - width - 4, x));
  // The left anchor ends 11 px left of the dot, mirroring the right
  // anchor (11 px right of the dot).
  const leftPx = Math.max(4, Math.min(side - width - 4, x - width - 22));
  // Fan a central pile both ways from the dot: the first label takes
  // the right of its dot, the next the left, and so on, stepping rows
  // only when both sides of a row are taken — so a pile like Spawn /
  // Frost Ruins / Wayfarer Refuge at the default 7x zoom (round-16
  // live: one tall overlapping column at the centre) spreads sideways
  // into a short, wide cluster instead of stacking three high on one
  // side. A label that cannot fit anywhere returns null (dot only),
  // never painted over another label.
  for (let step = 0; step <= 10; step++) {
    for (const py of step === 0 ? [base] : [base + step * 20, base - step * 20]) {
      const clamped = Math.max(15, Math.min(side - 5, py));
      for (const px of [rightPx, leftPx]) {
        if (!clashes(px, clamped)) return place(px, clamped);
      }
    }
  }
  return null;
}

// Cluster same-name map labels: the centre pile is NOT duplicate pins.
// Distinct sites share names (Natural Cave Mouth ×11, Abandoned Cabin
// Cache ×8, Crypt Treasure Chest ×6, Buried Crypt ×3, Frostling Territory
// ×3, Wayfarer Refuge ×2), so deduping by name+coords cannot help —
// every one of them legitimately wants its own label in the same small
// area, and placeMapLabel's 21 rows run out. Group same-name markers
// whose projected points fall within radiusPx of the group's first marker
// into one label with a count ("Natural Cave Mouth ×11"); every other
// member keeps its dot but no label. Returns a Map from marker object to
// its label ('' = dot only). Sites with the same name far apart stay
// separate groups, so zooming in splits the cluster honestly.
export function clusterMapLabels(items, project, radiusPx = 28) {
  const labelFor = new Map();
  const groups = [];
  for (const item of items || []) {
    const name = item && typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) { labelFor.set(item, ''); continue; }
    const p = project(item);
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) { labelFor.set(item, name); continue; }
    let g = null;
    for (const cand of groups) {
      if (cand.name === name && Math.hypot(p.x - cand.px, p.y - cand.py) <= radiusPx) { g = cand; break; }
    }
    if (!g) { g = { name, rep: item, count: 0, px: p.x, py: p.y }; groups.push(g); }
    g.count++;
    labelFor.set(item, '');
  }
  for (const g of groups) labelFor.set(g.rep, g.count > 1 ? g.name + ' ×' + g.count : g.name);
  return labelFor;
}
// Shorten a map label without ever cutting mid-word: drop the count
// suffix first, then whole words from the end with a trailing ellipsis.
// measureText(text) must return the pixel width at the current font.
export function shortenMapLabel(label, maxWidth, measureText) {
  const text = String(label || '').trim();
  if (!text) return '';
  if (measureText(text) <= maxWidth) return text;
  const noCount = text.replace(/\s*×\d+\s*$/, '');
  if (noCount && noCount !== text && measureText(noCount) <= maxWidth) return noCount;
  const words = (noCount || text).split(/\s+/);
  while (words.length > 1) {
    words.pop();
    const cut = words.join(' ') + '…';
    if (measureText(cut) <= maxWidth) return cut;
  }
  // A single word that still does not fit is dropped, not cut mid-word:
  // the marker dot stays, and the full name lives in the side panel list.
  return measureText(words[0]) <= maxWidth ? words[0] : '';
}
// Plan every map label for one draw, then draw them all AFTER every
// marker dot: the old code drew each label right after its own dot, so a
// later marker's dark dot (r 8.6) could be painted over an earlier
// label's text — "Spawn" printed as "...awn", "Frost Ruins" as
// "ost Ruins" — even though placeMapLabel had kept the label BOXES
// apart. Jobs are already-projected {x, y, label} points; measure(text,
// fontPx) returns the pixel width at that font size. Returns placements
// {label, px, py, fontPx} with no two boxes overlapping and no label
// starting off-canvas; a label that cannot fit anywhere is dropped (dot
// only), never cut mid-word.
export function planMapLabels(jobs, side, measure) {
  const placed = [];
  const out = [];
  for (const job of jobs || []) {
    const label = typeof job?.label === 'string' ? job.label : '';
    if (!label || !Number.isFinite(job?.x) || !Number.isFinite(job?.y)) continue;
    let fontPx = 11;
    let shown = label;
    const maxLabelWidth = side - 10;
    if (measure(shown, fontPx) + 12 > maxLabelWidth) {
      fontPx = 10;
      shown = shortenMapLabel(shown, maxLabelWidth - 12, (t) => measure(t, fontPx));
      if (!shown) continue;
    }
    const width = Math.min(side - 10, Math.ceil(measure(shown, fontPx)) + 12);
    const at = placeMapLabel(placed, job.x + 11, job.y - 18, width, side);
    if (!at) continue;
    out.push({ label: shown, px: at.px, py: at.py, fontPx, width });
  }
  return out;
}
export function worldToMap(x,z,centerX,centerZ,step=4,side=320){
  if(![x,z,centerX,centerZ,step,side].every(Number.isFinite)||step<=0||side<=0)
    throw new Error('Invalid map position');
  return {x:(.5+(x-centerX)/(MAP_CELLS*step))*side,
    y:(.5+(z-centerZ)/(MAP_CELLS*step))*side};
}
export function directionTo(x,z,targetX,targetZ,yaw=0){
  if(![x,z,targetX,targetZ,yaw].every(Number.isFinite))
    return {distance:0,angle:0};
  const dx=targetX-x,dz=targetZ-z;
  const absolute=Math.atan2(-dx,-dz);
  // Player yaw 0 faces north (-Z); positive yaw faces west (-X).
  const angle=Math.atan2(Math.sin(absolute-yaw),Math.cos(absolute-yaw));
  return {distance:Math.round(Math.hypot(dx,dz)),angle:angle||0};
}
// ONE shared rendering of a bearing, used by the guiding pill, its text
// and the minimap label — they must never disagree again. Round 9 live:
// the pill arrow (↖/↑/←), the text ("Right") and the minimap ("→") all
// pointed different ways for the same target. The word and the minimap
// arrow agreed with each other; the pill's rotated arrow was mirrored:
// the pill glyph is an '↑' rotated by CSS, where positive rotation is
// clockwise, while a bearing angle is positive counter-clockwise — so a
// target on the player's right (angle -π/2) rotated the arrow to point
// LEFT. The pill rotation is therefore -angle.
export function navDirection(angle){
  const a=Number.isFinite(angle)?angle:0;
  const turn=Math.abs(a)>2.5?'Behind':a<-.22?'Right':a>.22?'Left':'Ahead';
  const arrow=turn==='Right'?'→':turn==='Left'?'←':turn==='Behind'?'↓':'↑';
  return {turn,arrow,pillRotation:-a||0};
}
// ONE shared navigation snapshot for the guiding pill and the minimap
// (round 26): the pill computes its bearing every frame from
// liveTarget() (the nearest trial mob) and the minimap redraws every
// 0.22 s from the same function — but with two mobs at ~1-2 blocks
// the "nearest" flips between the two samples, so the pill said
// "1-2 blocks Right" while the minimap said "↑ 1b Ahead" at the same
// moments (round-25 live, trial runs 3/5/6). The minimap must reuse
// the pill's snapshot — its target AND its bearing — instead of
// re-measuring: the snapshot is at most one frame old, and the pill
// and the minimap then agree by construction. When the pill has no
// snapshot (navigation stopped, or before the first frame), the live
// target is measured fresh, exactly as before. A snapshot is only
// ever set by updateNavigation() and cleared by stopNavigation(), so
// a stale one cannot outlive the navigation it came from.
export function chooseNavSnapshot(player, lastTarget, lastBearing, liveTarget){
  if(lastTarget && lastBearing && Number.isFinite(lastBearing.distance) && Number.isFinite(lastBearing.angle))
    return {target:lastTarget, bearing:lastBearing};
  if(!liveTarget) return null;
  return {target:liveTarget, bearing:directionTo(player.x, player.z, liveTarget.x, liveTarget.z, player.yaw)};
}
// ONE computation of the navigation display (round 27): the pill and
// the minimap must render the same value, so the bearing, sector and
// label are computed ONCE, from ONE snapshot, and both renderers read
// the result — the bearing is never recomputed at a different moment
// from a moving mob. A mob exactly on the Ahead/Right boundary still
// flips the label over time, but the pill and the minimap always flip
// TOGETHER, because they read the same object. The pill sets the
// shared display every frame (see explorer-map.js updateNavigation);
// the minimap renders it and never measures a mob for the label.
export function navDisplayFromSnapshot(snapshot){
  if(!snapshot || !snapshot.target || !snapshot.bearing) return null;
  if(!Number.isFinite(snapshot.bearing.angle) || !Number.isFinite(snapshot.bearing.distance)) return null;
  const dir = navDirection(snapshot.bearing.angle);
  return {target: snapshot.target, name: snapshot.target.name || '', bearing: snapshot.bearing,
    distance: snapshot.bearing.distance, dir};
}
export function markerKey(worldId){
  return 'flurrycraft_places_v1_'+String(worldId||'unknown').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,48);
}
export function cleanPlace(value){
  if(!value||typeof value!=='object'||!Number.isFinite(value.x)||!Number.isFinite(value.z))
    return null;
  const x=Math.round(value.x),z=Math.round(value.z);
  if(Math.abs(x)>10000000||Math.abs(z)>10000000)return null;
  const name=String(value.name||'Place').trim().replace(/\s+/g,' ').slice(0,24)||'Place';
  const id=String(value.id||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,48);
  if(!id)return null;
  return {id,name,x,z};
}
export function sanitizePlaces(value){
  const input=value&&typeof value==='object'?value:{};
  const home=input.home?cleanPlace({...input.home,id:'home',name:'Home'}):null;
  const seen=new Set(),marks=[];
  for(const entry of Array.isArray(input.marks)?input.marks:[]){
    const m=cleanPlace(entry);
    if(!m||m.id==='home'||m.id==='spawn'||seen.has(m.id))continue;
    seen.add(m.id);marks.push(m);
    if(marks.length===MAX_PLACES)break;
  }
  return {home,marks};
}
// Fixed colors based on winter biome and altitude, shaded by elevation.
// No random texture or WebGL work in the map render loop.
export function winterMapColor(height,biome,variation=0){
  const h=Number.isFinite(height)?height:36;
  const n=clamp(Number.isFinite(variation)?variation:0,-1,1);
  let rgb;
  if(h<30||biome===5)rgb=[119,184,204];             // frozen ocean
  else if(biome===6)rgb=[229,244,246];               // snowy shoreline
  else if(h>=69||biome===4)rgb=[205,222,231];        // glacier ridge
  else if(h>=55)rgb=[228,239,243];                    // high snowfield
  else rgb=[211,232,234];                            // lowland frost
  const lift=clamp((h-36)*.26+n*6,-12,13);
  return '#'+rgb.map(v=>clamp(Math.round(v+lift),0,255).toString(16).padStart(2,'0')).join('');
}
