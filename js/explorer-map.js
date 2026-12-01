// FlurryCraft Explorer Map. Offline procedural terrain, world-specific places.
// No geolocation or remote tiles. The tiny minimap renders on movement, not every frame.
import {
 MAP_CELLS,MAP_STEPS,MAX_PLACES,mapToWorld,worldToMap,directionTo,
 markerKey,cleanPlace,sanitizePlaces,winterMapColor,dungeonChapterProgress,
 clusterMapLabels,planMapLabels,navDirection,chooseNavSnapshot,navDisplayFromSnapshot
} from './explorer-map-core.js?v=31';
import {discoveredDungeons,nearbyMonsterMarkers,mapMarkerAt} from './map-discoveries.js?v=31';

export function initExplorerMap({game,panel,openDialog,closeDialog,notify,dialogOpen,isBlocked=()=>false}){
  let places={home:null,marks:[]},active=null,loadedWorld=null;
  // A guided monster is tracked LIVE (see resolveLiveMob below); the
  // last bearing the pill computed, so the minimap label — drawn on a
  // slower 0.22 s cadence — can never disagree with the pill by a
  // block while the player walks between its redraws. lastTarget is
  // the target that bearing was computed for: with two mobs at ~1-2
  // blocks the "nearest" flips between the pill's frame and the
  // minimap's redraw, so the pill said "Right" while the minimap said
  // "Ahead" for what looked like the same Frostling (round-25 live).
  // drawMini reuses this snapshot for its ring AND its label instead
  // of re-measuring (see chooseNavSnapshot). Round 27: the pill and
  // the minimap read ONE shared display object (navDisplay), computed
  // once per frame by updateNavigation from the pill's live bearing —
  // the minimap never recomputes a bearing for the label, so a mob
  // crossing the Ahead/Right boundary yields one agreed label in both
  // places instead of the pill reading one side of the boundary and
  // the minimap the other (round-26 live: pill "Ahead", minimap
  // "Right" in the same screenshot). navDisplay is only ever written
  // by updateNavigation and cleared by stopNavigation (or when there
  // is no target), so it cannot outlive the navigation it came from.
  let activeMob=null,lastBearing=null,lastTarget=null,navDisplay=null;
  let zoom=2,renderToken=0,mapOpened=false,renderClock=0;
  let mapRefreshTick=0,refreshOpenMap=null;
  const dungeonPins=()=>discoveredDungeons(game.adventure?.serialize?.());
  const journalPins=()=>game.journal?.mapPlaces?.()||[];
  const nearbyLandmarks=()=>game.landmarks?.nearby?.()||[];
  const visitedLandmarks=()=>game.landmarks?.visited?.()||[];
  const explorationPins=()=>game.exploration?.mapPlaces?.()||[];
  const expeditionSnapshot=()=>game.rewards?.current?.()||null;
  let mapFilter='all';
  const monsterPins=()=>nearbyMonsterMarkers(game.mobs,game.player);
  const MINI_SIZE=120, MINI_SAMPLES=48, MINI_STEP=2, MINI_RADIUS=MINI_SAMPLES*4;
  let miniTerrain=null,miniCenter=null,miniTimer=0,miniJob=0,miniDrawing=null;
  let miniJobStartedAt=0;
  let miniFirstDraw=true;
  const $=(tag,text,parent)=>{
    const e=document.createElement(tag);
    if(text!==undefined)e.textContent=text;
    if(parent)parent.appendChild(e);
    return e;
  };
  const button=(parent,text,fn,className='')=>{
    const b=$('button',text,parent);b.type='button';b.className=className;
    b.addEventListener('click',fn);return b;
  };
  const pos=()=>({x:Math.floor(game.player.x),z:Math.floor(game.player.z)});
  const worldKey=()=>markerKey(game.worldId||'seed_'+String(game.world?.seed||0));
  function load(){
    let value;
    try{value=JSON.parse(localStorage.getItem(worldKey())||'{}');}catch{value={};}
    places=sanitizePlaces(value);
    loadedWorld=game.world;
    active=null;
    miniCenter=null;miniTerrain=null;miniJob++;miniDrawing=false;miniFirstDraw=true;miniTimer=0;
    // A minimap with no terrain yet shows its base sea colour, never
    // black: the round-13 live test caught one black after a reload.
    if(miniCtx) { miniCtx.fillStyle='#254e61'; miniCtx.fillRect(0,0,MINI_SIZE,MINI_SIZE); }
  }
  function persist(next){
    const cleaned=sanitizePlaces(next);
    try{
      localStorage.setItem(worldKey(),JSON.stringify(cleaned));
      places=cleaned;return true;
    }catch{
      notify(game,'Cannot save places. Browser storage may be full.');
      return false;
    }
  }
  function ensureWorld(){
    if(game.world!==loadedWorld)load();
  }
  function startNavigation(place){
    const clean=cleanPlace(place);
    if(!clean)return;
    active=clean;
    activeMob=resolveLiveMob(place);
    closeDialog();mapOpened=false;refreshOpenMap=null;renderToken++;
    notify(game,'Following '+clean.name);
    updateNavigation();drawMini();
  }
  function stopNavigation(){
    active=null;activeMob=null;lastBearing=null;lastTarget=null;navDisplay=null;nav.hidden=true;
    if(mini)mini.setAttribute('aria-label','Expand world map');
    drawMini();
  }
  // A guided monster is a MOVING target: the map pin is a snapshot of
  // where it was when the list was built (floored ints). The round-11
  // live test watched the pill say 19–20 blocks while the Frostling
  // stood ~8–12 away — the creature had walked closer since the pin
  // was taken, and the pill kept pointing at the stale spot (47
  // blocks for one that had wandered off entirely). So a monster
  // target is tracked LIVE: the mob object is resolved at guide time
  // (nearest live mob of that kind near the pin) and its current
  // position is read every frame. Static places (Lofi, dungeons,
  // pins) do not move, so the snapshot is exact for them.
  function resolveLiveMob(place){
    const kind=place&&typeof place.mobKind==='string'?place.mobKind:null;
    if(!kind||!Array.isArray(game.mobs))return null;
    let best=null,bestD=6;
    for(const m of game.mobs){
      if(!m||m.dead||m.deadT>0||m.kind!==kind)continue;
      const d=Math.hypot(m.x-place.x,m.z-place.z);
      if(d<bestD){bestD=d;best=m;}
    }
    return best;
  }
  function mobDisplayName(m){
    return String(m.kind||'').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase())||'Creature';
  }
  function nearestTrialMob(){
    if(!Array.isArray(game.mobs))return null;
    let best=null,bestD=Infinity;
    for(const m of game.mobs){
      if(!m||m.dead||m.deadT>0||!m.trialId)continue;
      const d=Math.hypot(m.x-game.player.x,m.z-game.player.z);
      if(d<bestD){bestD=d;best=m;}
    }
    return best;
  }
  function liveTarget(){
    // During a trial the pill, minimap ring and label track the
    // nearest live trial mob, not the pre-trial guided target: the
    // round-14 live test watched the pill read "Frostling 20 blocks
    // · Left" (the pre-trial wild Frostling) while the map showed
    // both trial Frostlings at 1 block. The stored navigation is
    // untouched — when the trial ends the pill goes back to guiding
    // to it.
    if(game.adventure?.isDungeonActive?.()){
      const mob=nearestTrialMob();
      if(mob)return {x:mob.x,z:mob.z,name:mobDisplayName(mob)};
    }
    if(!active)return null;
    if(!activeMob)return {x:active.x,z:active.z,name:active.name};
    if(activeMob.dead||activeMob.deadT>0)return null;
    return {x:activeMob.x,z:activeMob.z,name:active.name};
  }
  function updateNavigation(){
    if(game.state!=='play'||game.paused||dialogOpen()||isBlocked()||game.ui?.isOpen){
      nav.hidden=true;navDisplay=null;return;
    }
    // A defeated target ends the guide instead of pointing at a corpse.
    const target=liveTarget();
    if(!target){ if(active)stopNavigation(); else {navDisplay=null;nav.hidden=true;if(mini)mini.setAttribute('aria-label','Expand world map');} return; }
    const bearing=directionTo(game.player.x,game.player.z,target.x,target.z,game.player.yaw);
    // The minimap label reuses this exact bearing AND this exact
    // target (see drawMini): the pill updates every frame while the
    // minimap redraws every 0.22 s, and the round-11 live test caught
    // them 1 block apart (17 vs 18) while the player walked between
    // redraws — and the round-25 live test caught them pointing at
    // DIFFERENT mobs (pill "Right", minimap "Ahead") when the nearest
    // of two trial Frostlings flipped between the two samples.
    // Round 27: the bearing is computed ONCE here, into the shared
    // navDisplay, and the pill renders FROM that object — the minimap
    // renders the same object, so the two can never disagree, even
    // for a mob exactly on the Ahead/Right sector boundary.
    lastBearing=bearing;lastTarget=target;
    navDisplay=navDisplayFromSnapshot({target,bearing});
    const dir=navDisplay.dir;
    // The pill glyph IS the shared arrow character (→ for Right), not
    // a rotated '↑': the round-10 live test read the pill as diagonal
    // (↗/↘) while the text said "Right" and the minimap said "→" —
    // the continuous rotation is more precise than the coarse turn
    // word, so the two disagreed. Glyph, text and minimap all render
    // the one navDirection() now.
    navArrow.textContent=dir.arrow;navArrow.style.transform='';
    navTitle.textContent=target.name||active?.name||'';
    navDistance.textContent=navDisplay.distance+' blocks · '+dir.turn;
    // The minimap label renders the same shared display, but drawMini
    // only runs every 0.22 s — a mob walking across a rounding
    // boundary leaves the label 1 block stale while the pill is
    // current (round-27 live: distances differed by 1 block while
    // direction agreed 12/12). Refresh the label here, every frame,
    // from the same object, so the two can never disagree on the
    // distance either; drawMini re-renders the same value, so the
    // two setters never fight.
    if(miniLabel){
      const miniText=(target.name||active?.name||'')+' · '+dir.arrow+' '+navDisplay.distance+'b';
      if(miniLabel.textContent!==miniText)miniLabel.textContent=miniText;
    }
    // The minimap BUTTON's accessible name refreshes from the same
    // shared display every frame too (round 29): drawMini only runs
    // every 0.22 s and falls back to a fresh nearest-mob measurement
    // when navDisplay is null, so its aria-label once said '1 blocks
    // away, Right' while the visible label and the pill said Left
    // 2 blocks. The visible label and the accessible name now always
    // agree, in the same frame — drawMini no longer writes the
    // aria-label at all, so the fallback snapshot can never overwrite
    // this per-frame value.
    if(mini){
      mini.setAttribute('aria-label','Open map. Guiding to '+(target.name||active?.name||'')+', '+navDisplay.distance+' blocks away, '+dir.turn);
    }
    nav.setAttribute('aria-label','Guiding to '+navTitle.textContent+', '+bearing.distance+' blocks, '+dir.turn);
    nav.hidden=false;
  }
  const style=$('style');
  style.textContent=[
    '#flurryModal .fPanel.fc-map-panel{width:min(760px,96vw);height:calc(100dvh - 24px);max-height:calc(100dvh - 24px);overflow:hidden;display:flex;flex-direction:column}',
    '#flurryModal .fc-map-layout{flex:1;min-height:0;overflow:hidden}',
    '#flurryModal .fc-map-layout>section{min-height:0;overflow-y:auto;overscroll-behavior:contain}',
    '#flurryModal .fc-map-layout .fc-map-side{position:relative;z-index:10;max-height:min(68dvh,560px);overflow:hidden;pointer-events:auto;display:flex;flex-direction:column}',
    '.fc-map-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(180px,.72fr);gap:14px;align-items:start}',
    '.fc-map-toolbar{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:0 0 7px}',
    '#flurryModal .fc-map-toolbar button{min-width:36px;min-height:36px;margin:0;padding:7px 12px;background:#254f65;border:1px solid #4d7d92;border-radius:10px}',
    '.fc-map-zoom{display:flex;align-items:center;gap:6px}',
    '.fc-map-frame{position:relative;overflow:hidden;border:1px solid #6098b1;border-radius:15px;background:#193e54;aspect-ratio:1/1;box-shadow:inset 0 0 0 1px #123549}',
    '.fc-map-frame canvas{display:block;width:100%;height:100%;image-rendering:pixelated;cursor:crosshair;touch-action:manipulation}',
    '.fc-map-wait{position:absolute;inset:auto 11px 11px auto;background:#0b2a3dcc;border:1px solid #5b8ea2;border-radius:7px;color:#b9e9f5;font:700 10px system-ui;padding:5px 7px;pointer-events:none}',
    '.fc-map-wait[hidden]{display:none!important}',
    '.fc-map-caption{display:flex;justify-content:space-between;color:#91bccc;font:600 10px system-ui;margin:6px 2px 0;gap:6px}',
    '.fc-map-side h3{font:800 13px system-ui;color:#f0faff;margin:0 0 9px;letter-spacing:0}',
    '.fc-map-pin-list{display:flex;flex:1;min-height:0;flex-direction:column;gap:7px;overflow-y:auto;overscroll-behavior:contain;padding:2px 3px 8px 0;scrollbar-width:thin}',
    // Keep sidebar actions inside the dialog hit area at desktop and mobile
    // sizes. Otherwise the modal backdrop catches taps on lower Pin buttons.
    '.fc-map-side{display:flex;flex-direction:column;min-height:0;max-height:min(68dvh,560px);overflow:hidden;overscroll-behavior:contain;padding-right:5px;scrollbar-width:thin}',
    '@media(max-height:520px){#flurryModal .fc-map-layout .fc-map-side{max-height:calc(100dvh - 94px)}.fc-map-frame{width:min(100%,min(280px,64dvh));margin:auto}.fc-map-toolbar{gap:4px}.fc-map-caption{font-size:9px}.fc-map-pin{padding:5px}.fc-map-filterbar{padding:4px 1px 6px}#fcNavBeacon{top:calc(env(safe-area-inset-top) + 100px);max-width:64vw}}',
    '.fc-map-pin{display:flex;align-items:center;gap:7px;background:#163e55;border:1px solid #416d83;border-radius:11px;padding:8px}',
    '.fc-map-pin-icon{width:30px;height:30px;flex:none;border-radius:8px;background:#274f64;display:grid;place-items:center;color:#d2f2fb;font:700 15px system-ui}',
    '.fc-map-pin-main{flex:1;min-width:0}',
    '.fc-map-pin-main strong{display:block;color:#eef9fc;font:750 12px system-ui;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.fc-map-pin-main small{color:#9dc4d5;font:600 10px system-ui}',
    '#flurryModal .fc-map-pin button{flex:none;margin:0;padding:7px 8px;border:0;background:#2b657c;border-radius:8px;color:#def9ff;font:750 11px system-ui}',
    '#flurryModal .fc-map-pin button.fc-delete{background:transparent;color:#a5c6d5;border:1px solid #476678;padding:5px 7px}',
    '.fc-map-side .fc-map-divider{margin:12px 0;border:0;border-top:1px solid #315971}',
    '#flurryModal button.fc-map-home{width:100%;margin:0 0 9px;background:#92e7f5;color:#092f42;border-color:#baf3fa;border-radius:10px;min-height:41px}',
    '.fc-map-chooser{display:none;margin-top:9px;padding:11px;background:#14384d;border:1px solid #416e87;border-radius:12px}',
    '.fc-map-chooser.is-visible{display:block}',
    '.fc-map-chooser strong{display:block;color:#eff9fc;font:750 12px system-ui;margin-bottom:7px}',
    '#flurryModal .fc-map-chooser input{width:100%;padding:9px;font-size:13px;margin:0}',
    '.fc-map-chooser-buttons{display:flex;gap:6px}',
    '#flurryModal .fc-map-chooser-buttons button{margin:8px 0 0;flex:1;padding:9px;border-radius:9px}',
    '.fc-map-empty{font:600 12px/1.5 system-ui;color:#99bfcd;padding:11px 0}',
    '.fc-map-legend{margin:8px 2px;font:700 10px/1.5 system-ui;color:#b9dce9}',
    '.fc-map-legend .fc-dungeon-dot{color:#ffd48a}.fc-map-legend .fc-monster-dot{color:#ff989d}.fc-map-legend .fc-pin-dot{color:#c5f6e5}',
    '.fc-map-group{font:850 10px system-ui;letter-spacing:.11em;color:#a5ddeb;margin:12px 0 6px}',
    '#flurryModal .fc-map-pin button.fc-map-pin-save{background:transparent;color:#bfeff8;border:1px solid #47768e}',
    '.fc-map-pin.is-monster{border-color:#a36770}.fc-map-pin.is-dungeon{border-color:#a98d5a}.fc-map-pin.is-discovery{border-color:#60a8c1}.fc-map-pin.is-landmark{border-color:#65b6c8}',
    '.fc-map-pin.is-cave{border-color:#82c9e2}.fc-map-pin.is-crypt{border-color:#a994d2}.fc-map-pin.is-treasure{border-color:#d8b56c}.fc-map-pin.is-territory{border-color:#c47782}',
    '.fc-map-filterbar{position:sticky;top:0;z-index:12;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));flex:none;gap:5px;overflow:visible;padding:6px 1px 8px;background:#102e43;border-bottom:1px solid #315d72;pointer-events:auto}',
    '#flurryModal .fc-map-filterbar button{position:relative;z-index:8;flex:none;min-height:31px;margin:0;padding:6px 9px;border:1px solid #46758b;border-radius:9px;background:#1a435a;color:#c7e8f1;font:750 10px system-ui;pointer-events:auto;touch-action:manipulation}',
    '#flurryModal .fc-map-filterbar button[aria-pressed="true"]{background:#8ce4f0;color:#0a3549;border-color:#baf4fc}',
    '.fc-map-filter-count{display:inline-grid;place-items:center;min-width:16px;height:16px;margin-left:3px;padding:0 3px;border-radius:8px;background:#0b3045;color:#d5f5fc;font:850 9px system-ui}',
    '#flurryModal .fc-map-filterbar button[aria-pressed="true"] .fc-map-filter-count{background:#d2faff;color:#0a3549}',
    '.fc-map-objective{flex:none;border:1px solid #6eb6ca;border-radius:12px;padding:10px;background:#123d53;margin:4px 0 8px}',
    '.fc-map-objective strong{display:block;color:#a9f0fb;font:850 10px/1.4 system-ui;letter-spacing:.08em}',
    '.fc-map-objective p{color:#e8f8fc;font:750 12px/1.4 system-ui;margin:5px 0}',
    '.fc-map-objective small{display:block;color:#b1d3e0;font:600 10px/1.4 system-ui}',
    '.fc-map-objective .fc-map-objective-meter{height:6px;background:#244b60;border-radius:5px;overflow:hidden;margin:8px 0}',
    '.fc-map-objective .fc-map-objective-meter i{display:block;height:100%;background:#8be5f2}',
    '.fc-map-objective .fc-map-objective-actions{display:flex;gap:6px;flex-wrap:wrap}',
    '#flurryModal .fc-map-objective .fc-map-objective-actions button{margin:0;min-height:34px;padding:6px 9px}',
    '.fc-map-chapter{border-style:dashed;background:#13384d}',
    '.fc-map-chapter.is-locked{opacity:.78;border-color:#526a78}',
    '.fc-map-discovery-summary{font:650 10px/1.45 system-ui;color:#9dc6d5;margin:0 0 7px;padding:7px 8px;border:1px solid #315c73;border-radius:9px;background:#10364b}',
    '#fcNavBeacon{position:fixed;top:calc(env(safe-area-inset-top) + 110px);left:50%;right:auto;transform:translateX(-50%);z-index:24;display:flex;align-items:center;gap:7px;width:max-content;max-width:min(300px,58vw);padding:7px 9px;border:1px solid #4e96b0;border-radius:13px;color:#e9fbff;background:#0b3044ed;box-shadow:0 5px 20px #001a2a80;backdrop-filter:blur(9px);font:700 11px system-ui;pointer-events:auto}',
    '#fcNavBeacon[hidden]{display:none!important}',
    '#fcNavBeacon .fc-nav-arrow{font:900 27px/1 system-ui;color:#8ae7ef;display:block;transform-origin:50% 50%;width:26px;text-align:center}',
    '#fcNavBeacon .fc-nav-text{min-width:0;max-width:120px}',
    '#fcNavBeacon .fc-nav-text strong{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font:750 11px system-ui}',
    '#fcNavBeacon .fc-nav-text small{color:#afd3df;font:600 10px system-ui}',
    '#fcNavBeacon .fc-nav-stop{border:0;background:#245069;color:#d4f4fa;min-width:30px;height:30px;border-radius:8px;font:800 13px system-ui}',
    '#fcMiniMap{position:fixed;top:10px;right:10px;z-index:33;width:110px;display:none;flex-direction:column;gap:0;overflow:hidden;padding:4px;background:rgba(8,32,46,.91);border:1px solid #6b9db1;border-radius:14px;box-shadow:0 5px 24px #001d2c8c;backdrop-filter:blur(6px);cursor:pointer;touch-action:manipulation;pointer-events:auto;transition:border-color .18s ease}',
    '#fcMiniMap:active{border-color:#a6edfc}',
    '#fcMiniMap:focus-visible{outline:2px solid #a5efff;outline-offset:2px}',
    '#fcMiniMap canvas{width:100%;height:auto;aspect-ratio:1;display:block;border-radius:10px;background:#254e61;image-rendering:pixelated;pointer-events:none}',
    '#fcMiniMap .fc-mini-label{display:block;color:#d4eff7;font:750 10px/1.4 system-ui;max-width:100%;text-overflow:ellipsis;white-space:nowrap;overflow:hidden;text-align:center;padding:4px 1px 1px;pointer-events:none}',
    '#fcMiniMap .fc-mini-label[data-guiding="true"]{color:#a2f6d2}',
    'body.touch #fcMiniMap{top:max(76px,calc(env(safe-area-inset-top) + 72px));right:112px;width:98px}',
    '@media(max-height:520px){body.touch #fcMiniMap{top:max(73px,calc(env(safe-area-inset-top) + 68px));width:90px;right:112px}#fcMiniMap{width:98px}}',
    '@media(max-width:570px){.fc-map-layout{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}.fc-map-frame{width:min(100%,min(270px,32dvh));margin:auto}#flurryModal .fc-map-layout .fc-map-side{max-height:40dvh;padding:4px 0}.fc-map-pin{padding:6px}.fc-map-filterbar{margin:0 -2px;grid-template-columns:repeat(3,minmax(0,1fr))}}',
    '@media(max-height:500px){#flurryModal .fPanel.fc-map-panel{padding:9px}.fc-map-layout{gap:8px}.fc-map-frame{max-height:62dvh;width:100%;max-width:300px;margin:auto}.fc-map-side .fc-map-pin-list{max-height:170px;overflow:auto}#fcNavBeacon{top:51px;right:5px;padding:5px 6px}}'
  ].join('\n');
  document.head.appendChild(style);

  const nav=$('div');nav.id='fcNavBeacon';nav.hidden=true;
  const navArrow=$('span','↑',nav);navArrow.className='fc-nav-arrow';
  const navText=$('div',undefined,nav);navText.className='fc-nav-text';
  const navTitle=$('strong','',navText),navDistance=$('small','',navText);
  const stop=button(nav,'✕',stopNavigation,'fc-nav-stop');stop.setAttribute('aria-label','Stop navigation');
  document.body.appendChild(nav);
  // Mini navigator is one tap-target above the game, just below touch
  // Inventory/Pause controls. No additional draggable widgets.
  const mini=$('button');mini.id='fcMiniMap';mini.type='button';
  mini.setAttribute('aria-label','Expand world map');
  mini.setAttribute('title','Open World Map');
  const miniCanvas=$('canvas',undefined,mini);miniCanvas.width=miniCanvas.height=MINI_SIZE;
  const miniLabel=$('span','Map',mini);miniLabel.className='fc-mini-label';
  mini.addEventListener('pointerdown',e=>e.stopPropagation());
  mini.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();openMap();});
  document.body.appendChild(mini);
  const miniCtx=miniCanvas.getContext('2d',{alpha:false});
  const miniCache=$('canvas');miniCache.width=miniCache.height=MINI_SIZE;
  const miniCacheCtx=miniCache.getContext('2d',{alpha:false});
  const miniWork=$('canvas');miniWork.width=miniWork.height=MINI_SIZE;
  const miniWorkCtx=miniWork.getContext('2d',{alpha:false});

  function drawMini(){
    if(!miniTerrain||!miniCenter||!miniCtx)return;
    miniCtx.drawImage(miniCache,0,0);
    const me=pos(),side=MINI_SIZE;
    const coord=(x,z)=>worldToMap(x,z,miniCenter.x,miniCenter.z,MINI_STEP,side);
    const player=coord(me.x,me.z);
    // ONE shared navigation display for the ring AND the label (round
    // 27): the pill's navDisplay when it exists, else the pill's
    // snapshot via chooseNavSnapshot — computed ONCE here and reused
    // below, never re-measured per use, so the ring, the label and the
    // pill always point at the same mob with the same bearing, even
    // for a mob exactly on the Ahead/Right boundary.
    const navD = navDisplay || navDisplayFromSnapshot(chooseNavSnapshot(game.player,lastTarget,lastBearing,liveTarget()));
    // Clamped destination point, shared by the dashed guide line above
    // and the distinct target ring drawn last below.
    let destRing=null;
    const liveDest=navD?.target||null;
    if(liveDest){
      const dest=coord(liveDest.x,liveDest.z);
      const dx=dest.x-player.x,dz=dest.y-player.y;
      const magnitude=Math.hypot(dx,dz)||1;
      const maxDist=(side*.5)-8;
      const factor=Math.min(1,maxDist/magnitude);
      const ax=player.x+dx*factor,ay=player.y+dz*factor;
      destRing={x:ax,y:ay};
      miniCtx.beginPath();miniCtx.moveTo(player.x,player.y);miniCtx.lineTo(ax,ay);
      miniCtx.lineWidth=2;miniCtx.strokeStyle='#f5ca7c';
      miniCtx.setLineDash([3,3]);miniCtx.stroke();miniCtx.setLineDash([]);
      // Destination marker remains on the map edge when it's far away.
      miniCtx.save();miniCtx.translate(ax,ay);
      if(factor<1){
        miniCtx.rotate(Math.atan2(dz,dx)+Math.PI/2);
        miniCtx.fillStyle='#ffda89';miniCtx.beginPath();
        miniCtx.moveTo(0,-5);miniCtx.lineTo(4,4);miniCtx.lineTo(-4,4);miniCtx.closePath();
        miniCtx.fill();
      }else{
        miniCtx.fillStyle='#ffda89';miniCtx.beginPath();miniCtx.arc(0,0,4,0,Math.PI*2);miniCtx.fill();
      }
      miniCtx.restore();
    }
    const home=places.home;
    if(home){
      const p=coord(home.x,home.z);
      if(p.x>5&&p.x<side-5&&p.y>5&&p.y<side-5){
        miniCtx.beginPath();miniCtx.arc(p.x,p.y,3,0,Math.PI*2);
        miniCtx.fillStyle='#9ef8ce';miniCtx.fill();
      }
    }
    // Dungeon sites exist only once Adventure has actually discovered them.
    for(const marker of dungeonPins()){
      const p=coord(marker.x,marker.z);
      if(p.x>4&&p.x<side-4&&p.y>4&&p.y<side-4){
        miniCtx.fillStyle='#ffdf8d';miniCtx.fillRect(p.x-3,p.y-3,6,6);
        miniCtx.fillStyle='#594020';miniCtx.fillRect(p.x-1,p.y-1,2,2);
      }
    }
    // Recorded discoveries stay world-specific and bounded to eighteen pins.
    for(const marker of journalPins()){
      const p=coord(marker.x,marker.z);
      if(p.x>4&&p.x<side-4&&p.y>4&&p.y<side-4){
        miniCtx.fillStyle=marker.kind==='dungeon'?'#f2ca91':'#acfcf3';
        miniCtx.beginPath();miniCtx.arc(p.x,p.y,2.4,0,Math.PI*2);miniCtx.fill();
      }
    }
    // Deterministic visible winter sites (not discovered/claimed until inspected).
    for(const marker of nearbyLandmarks()){
      const p=coord(marker.x,marker.z);
      if(p.x>4&&p.x<side-4&&p.y>4&&p.y<side-4){
        miniCtx.fillStyle='#8ceeff';miniCtx.fillRect(p.x-2.5,p.y-2.5,5,5);
      }
    }
    for(const marker of explorationPins()){
      const p=coord(marker.x,marker.z);
      if(p.x<=4||p.x>=side-4||p.y<=4||p.y>=side-4)continue;
      miniCtx.fillStyle=marker.kind==='cave'?'#9be8ff':
        marker.kind==='crypt'?'#c8b4f1':marker.kind==='treasure'?'#ffdc85':'#ff929c';
      if(marker.kind==='territory'&&marker.radius){
        miniCtx.beginPath();miniCtx.arc(p.x,p.y,Math.max(4,marker.radius/(MINI_STEP*MAP_CELLS)*side),0,Math.PI*2);
        miniCtx.strokeStyle='#ff9aa080';miniCtx.lineWidth=1;miniCtx.stroke();
      }
      miniCtx.beginPath();miniCtx.arc(p.x,p.y,2.8,0,Math.PI*2);miniCtx.fill();
    }
    // Only currently loaded nearby monsters, capped at twelve per draw.
    for(const marker of monsterPins()){
      const p=coord(marker.x,marker.z);
      if(p.x>4&&p.x<side-4&&p.y>4&&p.y<side-4){
        miniCtx.fillStyle='#fa888c';
        miniCtx.beginPath();miniCtx.arc(p.x,p.y,3,0,Math.PI*2);miniCtx.fill();
      }
    }
    for(const mark of places.marks){
      const p=coord(mark.x,mark.z);
      if(p.x>5&&p.x<side-5&&p.y>5&&p.y<side-5){
        miniCtx.beginPath();miniCtx.arc(p.x,p.y,2.5,0,Math.PI*2);
        miniCtx.fillStyle='#ffe3a4';miniCtx.fill();
      }
    }
    miniCtx.save();miniCtx.translate(player.x,player.y);miniCtx.rotate(-game.player.yaw);
    miniCtx.lineWidth=2;miniCtx.strokeStyle='#073348';miniCtx.fillStyle='#70e6ff';
    miniCtx.beginPath();miniCtx.moveTo(0,-10);miniCtx.lineTo(6.5,8);miniCtx.lineTo(0,4);
    miniCtx.lineTo(-6.5,8);miniCtx.closePath();miniCtx.fill();miniCtx.stroke();miniCtx.restore();
    // The player triangle shows where the player FACES (rotate(-yaw)
    // is the facing vector on this north-up map — verified against
    // the facing formula for every cardinal yaw). It does not point
    // at the target, so the target gets its own unmistakable marker,
    // drawn LAST so no pin paints over it: a gold ring + dot at the
    // (edge-clamped) destination. The round-10 live test could not
    // identify the target among the many same-sized coloured dots —
    // the old gold dot was drawn first and buried under later pins.
    if(destRing){
      miniCtx.beginPath();miniCtx.arc(destRing.x,destRing.y,7,0,Math.PI*2);
      miniCtx.strokeStyle='#ffd76a';miniCtx.lineWidth=2;miniCtx.stroke();
      miniCtx.beginPath();miniCtx.arc(destRing.x,destRing.y,3,0,Math.PI*2);
      miniCtx.fillStyle='#ffd76a';miniCtx.fill();
    }
    miniCtx.font='bold 10px system-ui';miniCtx.fillStyle='#effcff';miniCtx.fillText('N',6,12);
    if(active||liveTarget()){
      // The minimap label is measured from the PILL's snapshot, never
      // a fresh nearest-mob measurement and never a pin snapshot: the
      // pill reads liveTarget() every frame, so the two can never
      // disagree again. A monster pin is where the creature WAS
      // (round-13 live: the map said 39 blocks while the pill and the
      // minimap agreed on 19); the snapshot is at most one frame old
      // and is cleared by stopNavigation(), so it cannot outlive the
      // navigation it came from. When the pill has no snapshot (before
      // the first frame, or navigation stopped), the live target is
      // measured fresh — during a trial liveTarget() points at the
      // nearest trial mob while `active` is null (no guide was set),
      // which is what the round-16 fix needed (the old gate left the
      // minimap reading plain "Map" with no distance at all while the
      // pill showed the trial mob's distance).
      // The label renders the SAME shared display as the ring above
      // and the pill (navD — the pill's navDisplay when it exists):
      // never a fresh nearest-mob measurement and never a pin
      // snapshot. A monster pin is where the creature WAS (round-13
      // live: the map said 39 blocks while the pill and the minimap
      // agreed on 19); the shared display is at most one frame old
      // and is cleared by stopNavigation(), so it cannot outlive the
      // navigation it came from. When the pill has no display (before
      // the first frame, or navigation stopped), navD falls back to
      // the pill's snapshot via chooseNavSnapshot, exactly as before.
      const live=navD?.target||null;
      const b=navD?navD.bearing
        :directionTo(game.player.x,game.player.z,active.x,active.z,game.player.yaw);
      const dir=navD?navD.dir:navDirection(b.angle);
      const labelName=live?.name||active.name;
      miniLabel.textContent=labelName+' · '+dir.arrow+' '+b.distance+'b';
      miniLabel.title='Guiding to '+labelName+' · '+dir.turn;
      miniLabel.dataset.guiding='true';
      // The button's accessible name follows the SAME display the label
      // renders (round 31): updateNavigation owns it every frame while
      // the pill runs, but drawMini is the only writer while the pill
      // is stopped — stopNavigation() calls drawMini() right after
      // nulling navDisplay, and its fallback still renders a guiding
      // label — so without this the label guides to a mob while the
      // accessible name says 'Expand world map'. The write below only
      // fires while navDisplay is null, so it can never fight
      // updateNavigation's per-frame value: when the pill runs, navD
      // IS navDisplay and the values are identical anyway.
      if(!navDisplay&&mini)mini.setAttribute('aria-label','Open map. Guiding to '+labelName+', '+b.distance+' blocks away, '+dir.turn);
      // No aria-label write here (round 29): updateNavigation sets
      // the minimap button's accessible name every frame from the
      // shared navDisplay, and this 0.22 s draw falls back to a fresh
      // nearest-mob measurement when navDisplay is null — that
      // fallback once wrote '1 blocks away, Right' while the label
      // and the pill said Left 2 blocks.
    }else{
      miniLabel.textContent='Map';
      miniLabel.dataset.guiding='false';
      mini.setAttribute('aria-label','Expand world map');
    }
  }
  function scheduleMiniTerrain(){
    // A world without terrain generation cannot paint a minimap: the
    // synchronous first job would throw on the first column lookup
    // instead of waiting for a frame that never comes.
    if(!game.world||!game.world.gen||typeof game.world.gen.column!=='function'||!miniCacheCtx||!miniCtx||!miniWorkCtx||miniDrawing)return;
    miniDrawing=true;miniJobStartedAt=performance.now();
    const token=++miniJob;
    const c=pos(),world=game.world;
    let index=0;
    miniWorkCtx.fillStyle='#254e61';miniWorkCtx.fillRect(0,0,MINI_SIZE,MINI_SIZE);
    const columnHeights=new Int16Array(MINI_SAMPLES);
    // The first paint after a load must land fast: the round-14 live
    // test watched a resumed demo show a dark slate-blue minimap for
    // ~10 s while the terrain job trickled across animation frames on
    // a page still generating chunks. The first job runs synchronously
    // (2,304 column lookups — a few ms) and publishes immediately;
    // later re-centres keep a chunked budget so walking stays smooth.
    const firstDraw=miniFirstDraw;
    const budget=firstDraw?MINI_SAMPLES*MINI_SAMPLES:768;
    function frame(){
      // An aborted job must release the slot: the old code returned here
      // without resetting miniDrawing, so a job that died mid-render —
      // tab hidden, state leaving 'play', world swapped — left the
      // minimap with no terrain and no way to ever schedule another job
      // (round-13 live: minimap black once on a resumed demo after
      // reload). The canvas stays on its base fill until a job lands.
      if(token!==miniJob||game.world!==world||game.state!=='play'){miniDrawing=false;return;}
      const end=Math.min(MINI_SAMPLES*MINI_SAMPLES,index+budget);
      for(;index<end;index++){
        const row=Math.floor(index/MINI_SAMPLES),col=index%MINI_SAMPLES;
        const wx=c.x+(col-MINI_SAMPLES/2)*4;
        const wz=c.z+(row-MINI_SAMPLES/2)*4;
        const sampled=world.gen.column(wx,wz),height=sampled.h;
        const variation=row?Math.max(-1,Math.min(1,(columnHeights[col]-height)/5)):0;
        columnHeights[col]=height;
        miniWorkCtx.fillStyle=winterMapColor(height,sampled.biome,variation);
        const x=Math.floor(col*MINI_SIZE/MINI_SAMPLES),y=Math.floor(row*MINI_SIZE/MINI_SAMPLES);
        const x2=Math.ceil((col+1)*MINI_SIZE/MINI_SAMPLES);
        const y2=Math.ceil((row+1)*MINI_SIZE/MINI_SAMPLES);
        miniWorkCtx.fillRect(x,y,x2-x,y2-y);
      }
      if(index<MINI_SAMPLES*MINI_SAMPLES){requestAnimationFrame(frame);return;}
      // Publish the complete frame atomically, never show half-drawn terrain.
      miniCacheCtx.clearRect(0,0,MINI_SIZE,MINI_SIZE);
      miniCacheCtx.drawImage(miniWork,0,0);
      miniCenter=c;miniDrawing=false;
      miniTerrain=true;miniFirstDraw=false;drawMini();
    }
    if(firstDraw)frame();else requestAnimationFrame(frame);
  }

  function drawMarker(ctx,x,z,center,step,side,label,type,labels){
    const p=worldToMap(x,z,center.x,center.z,step,side);
    if(p.x<9||p.y<9||p.x>side-9||p.y>side-9)return;
    ctx.save();
    if(type==='player'){
      ctx.translate(p.x,p.y);ctx.rotate(-game.player.yaw);
      ctx.fillStyle='#073549';ctx.beginPath();
      ctx.moveTo(0,-12);ctx.lineTo(8,9);ctx.lineTo(0,5);ctx.lineTo(-8,9);ctx.closePath();ctx.fill();
      ctx.fillStyle='#6aebff';ctx.beginPath();
      ctx.moveTo(0,-9);ctx.lineTo(5,6);ctx.lineTo(0,3);ctx.lineTo(-5,6);ctx.closePath();ctx.fill();
    }else{
      ctx.fillStyle='#0d3247';ctx.beginPath();ctx.arc(p.x,p.y,8.6,0,Math.PI*2);ctx.fill();
      ctx.fillStyle=type==='landmark'?'#74ecff':type==='cave'?'#91e5ff':
        type==='crypt'?'#c8b1f0':type==='treasure'?'#ffd47d':
        type==='territory'?'#ff929c':type==='discovery'?'#9bf5f5':
        type==='monster'?'#f98890':type==='dungeon'?'#ffdf8d':
        type==='selected'?'#ffd68b':type==='home'?'#9ef8ce':
        type==='spawn'?'#c0deff':'#ffe4ab';
      ctx.beginPath();ctx.arc(p.x,p.y,5.5,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#0c3348';ctx.beginPath();ctx.arc(p.x,p.y,2,0,Math.PI*2);ctx.fill();
    }
    // Labels are NOT drawn here: every marker dot is drawn first, and
    // labels are planned and painted in one pass afterwards (see the end
    // of drawOverlay). Drawing a label right after its own dot let a
    // later marker's dot cover an earlier label's text ("Spawn" as
    // "...awn", "Frost Ruins" as "ost Ruins") even when the label boxes
    // themselves did not overlap. Collect the job instead.
    if(label && labels){
      if(!labels.seen)labels.seen=new Set();
      if(!labels.jobs)labels.jobs=[];
      const key=label+'@'+Math.round(x)+','+Math.round(z);
      if(!labels.seen.has(key)){labels.seen.add(key);labels.jobs.push({x:p.x,y:p.y,label});}
    }
    ctx.restore();
  }
  // Paint every planned label on top of all marker dots, so no dot can
  // ever cover label text. Shortening and overlap rules live in the pure
  // planMapLabels() helper (tested in Node); this only renders placements.
  function drawMapLabels(ctx, jobs, side) {
    if (!jobs || !jobs.length) return;
    const placements = planMapLabels(jobs, side, (t, px) => {
      ctx.font = '700 ' + px + 'px system-ui';
      return ctx.measureText(t).width;
    });
    ctx.save();
    for (const pl of placements) {
      ctx.font = '700 ' + pl.fontPx + 'px system-ui';
      ctx.fillStyle = '#0a2e43ed'; ctx.fillRect(pl.px, pl.py - 13, pl.width, 18);
      // No maxWidth here: it squeezes the text instead of shortening
      // it, which is how short names printed as "...awn".
      ctx.fillStyle = '#f3fbff'; ctx.fillText(pl.label, pl.px + 6, pl.py);
    }
    ctx.restore();
  }
  function openMap(){
    if(game.state!=='play'||!game.world){notify(game,'Enter your world first.');return;}
    ensureWorld();mapOpened=true;
    openDialog('World Map');
    // The shared dialog panel may retain scroll from a long journal/adventure
    // screen. Start the map at its title and first filter row every time.
    panel.scrollTop=0;panel.classList.add('fc-map-panel');
    const layout=$('div',undefined,panel);layout.className='fc-map-layout';
    const left=$('section',undefined,layout);
    const toolbar=$('div',undefined,left);toolbar.className='fc-map-toolbar';
    const zoomBox=$('div',undefined,toolbar);zoomBox.className='fc-map-zoom';
    const out=button(zoomBox,'−',()=>changeZoom(1));out.setAttribute('aria-label','Zoom out');
    const zoomLabel=$('span','',zoomBox);zoomLabel.style.cssText='font:750 11px system-ui;color:#b7d7e4;min-width:52px;text-align:center';
    const inc=button(zoomBox,'+',()=>changeZoom(-1));inc.setAttribute('aria-label','Zoom in');
    button(toolbar,'Center me',()=>{const me=pos();center={...me};renderTerrain();});
    button(toolbar,'Mark here',()=>{
      selected=pos();
      active=cleanPlace({id:'destination',name:'My Location',...selected});
      nameInput.value='My Location';
      pickTitle.textContent='Save your current position as a pin';
      composer.classList.add('is-visible');
      drawOverlay();drawMini();
    });
    const frame=$('div',undefined,left);frame.className='fc-map-frame';
    const canvas=$('canvas',undefined,frame);canvas.width=canvas.height=336;
    canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Interactive winter terrain map. Tap to mark a place.');
    const wait=$('div','Loading map',frame);wait.className='fc-map-wait';
    const legend=$('p',undefined,left);legend.className='fc-map-legend';
    legend.textContent='■ Dungeons  ▣ Caves  ✦ Landmarks  ✧ Treasure  ● Threats  ◆ Pins';
    const caption=$('div',undefined,left);caption.className='fc-map-caption';
    const coordinates=$('span','',caption);const scale=$('span','',caption);
    const side=$('section',undefined,layout);side.className='fc-map-side';
    const heading=$('h3','Exploration & Places',side);
    const summary=$('p','',side);summary.className='fc-map-discovery-summary';
    const filterBar=$('div',undefined,side);filterBar.className='fc-map-filterbar';
    const homeAction=button(side,'⌂ Set Home Here',()=>{
      const me=pos();
      if(!persist({...places,home:{id:'home',name:'Home',...me}}))return;
      notify(game,'Home saved');drawOverlay();refreshList();
    },'fc-map-home');
    const filterOptions=[
      ['all','🧭 All'],['cave','◒ Caves'],['dungeon','⌂ Dungeons'],
      ['treasure','✧ Treasure'],['threat','⚠ Threats'],['landmark','✦ Landmarks']
    ];
    const filterButtons=new Map(),filterCountNodes=new Map();
    const list=$('div',undefined,side);list.className='fc-map-pin-list';
    function filterMatches(kind){
      if(mapFilter==='all')return true;
      if(mapFilter==='cave')return kind==='cave';
      if(mapFilter==='dungeon')return kind==='dungeon'||kind==='crypt';
      if(mapFilter==='treasure')return kind==='treasure';
      if(mapFilter==='threat')return kind==='territory'||kind==='monster';
      if(mapFilter==='landmark')return kind==='landmark'||kind==='discovery';
      return false;
    }
    function filterCounts(){
      const discoveries=explorationPins();
      const caves=discoveries.filter(v=>v.kind==='cave').length;
      const crypts=discoveries.filter(v=>v.kind==='crypt').length;
      const treasures=discoveries.filter(v=>v.kind==='treasure').length;
      const territories=discoveries.filter(v=>v.kind==='territory').length;
      const dungeons=dungeonPins().length+crypts;
      const threats=territories+monsterPins().length;
      const landmarks=[...nearbyLandmarks(),...visitedLandmarks(),...journalPins()];
      const landmarkCount=new Set(landmarks.map(v=>v.id||v.name+'@'+v.x+','+v.z)).size;
      return {all:dungeons+caves+treasures+threats+landmarkCount+places.marks.length+1,
        cave:caves,dungeon:dungeons,treasure:treasures,threat:threats,landmark:landmarkCount};
    }
    function updateFilterButtons(){
      const counts=filterCounts();
      for(const [key,b] of filterButtons){
        b.setAttribute('aria-pressed',String(mapFilter===key));
        const count=filterCountNodes.get(key);if(count)count.textContent=String(counts[key]||0);
      }
    }
    for(const [key,label] of filterOptions){
      const b=button(filterBar,label,()=>{
        mapFilter=key;updateFilterButtons();refreshList();drawOverlay();
      });
      b.dataset.filter=key;b.setAttribute('aria-label',label.replace(/^\\S+\\s/,'')+' filter');
      b.setAttribute('aria-pressed',String(mapFilter===key));
      const count=$('span','0',b);count.className='fc-map-filter-count';
      filterCountNodes.set(key,count);filterButtons.set(key,b);
    }
    const composer=$('div',undefined,side);composer.className='fc-map-chooser';
    const pickTitle=$('strong','Destination selected',composer);
    const nameInput=$('input',undefined,composer);nameInput.type='text';
    nameInput.maxLength=24;nameInput.placeholder='Place name';nameInput.setAttribute('aria-label','Marker name');
    const compBtns=$('div',undefined,composer);compBtns.className='fc-map-chooser-buttons';
    button(compBtns,'Save Pin',()=>{
      if(!selected)return;
      if(places.marks.length>=MAX_PLACES){notify(game,'Maximum of '+MAX_PLACES+' places');return;}
      const marker=cleanPlace({id:'p'+Date.now().toString(36)+Math.floor(Math.random()*10000).toString(36),
        name:nameInput.value.trim()||'My Place',x:selected.x,z:selected.z});
      if(!marker)return;
      if(!persist({...places,marks:[...places.marks,marker]}))return;
      if(active?.id==='destination'&&active.x===marker.x&&active.z===marker.z)active=marker;
      selected=null;composer.classList.remove('is-visible');
      drawOverlay();drawMini();refreshList();notify(game,'Place saved');
    });
    button(compBtns,'Stop Guide',()=>{
      selected=null;stopNavigation();composer.classList.remove('is-visible');drawOverlay();
    },'muted');
    let center=pos(),selected=null,basePixels=null,token=0;
    const ctx=canvas.getContext('2d',{alpha:false});
    const step=()=>MAP_STEPS[zoom];
    function changeZoom(delta){
      zoom=Math.max(0,Math.min(MAP_STEPS.length-1,zoom+delta));
      renderTerrain();
    }
    function drawOverlay(){
      if(!basePixels||!canvas.isConnected)return;
      // The terrain is drawn: "Loading map" is no longer true, whatever
      // render pass produced these pixels. Never leave the badge up over
      // a finished map.
      wait.hidden=true;
      ctx.putImageData(basePixels,0,0);
      const n=step(),size=canvas.width;
      const labelBoxes=[];
      // Same-name sites are distinct places (Natural Cave Mouth ×11,
      // Abandoned Cabin Cache ×8, …), so deduping by name+coords cannot
      // fix the centre pile. Cluster them first: each source is read ONCE
      // here, so the cluster map keys the exact marker objects drawn
      // below; a cluster's first marker carries "Name ×N", the rest keep
      // their dots with no label. Spawn/Home/pins/You/monsters keep their
      // own labels (they are unique or labelless by design).
      const dungeonMs=filterMatches('dungeon')?dungeonPins():[];
      const landmarkMs=filterMatches('landmark')?nearbyLandmarks():[];
      const exploreMs=explorationPins().filter(m=>filterMatches(m.kind));
      const labelFor=clusterMapLabels([...dungeonMs,...landmarkMs,...exploreMs],
        m=>worldToMap(m.x,m.z,center.x,center.z,n,size));
      if(mapFilter==='all'){
        const sp=game.player.spawn;
        if(sp)drawMarker(ctx,sp.x,sp.z,center,n,size,'Spawn','spawn',labelBoxes);
        if(places.home)drawMarker(ctx,places.home.x,places.home.z,center,n,size,'Home','home',labelBoxes);
        for(const marker of places.marks)drawMarker(ctx,marker.x,marker.z,center,n,size,marker.name,'marker',labelBoxes);
      }
      if(filterMatches('dungeon'))for(const marker of dungeonMs)
        drawMarker(ctx,marker.x,marker.z,center,n,size,labelFor.get(marker)??marker.name,'dungeon',labelBoxes);
      if(filterMatches('landmark')){
        for(const marker of journalPins())drawMarker(ctx,marker.x,marker.z,center,n,size,'','discovery',labelBoxes);
        for(const marker of visitedLandmarks())drawMarker(ctx,marker.x,marker.z,center,n,size,'','discovery',labelBoxes);
        for(const marker of landmarkMs)drawMarker(ctx,marker.x,marker.z,center,n,size,labelFor.get(marker)??marker.name,'landmark',labelBoxes);
      }
      for(const marker of exploreMs){
        if(marker.kind==='territory'&&marker.radius){
          const p=worldToMap(marker.x,marker.z,center.x,center.z,n,size);
          const radius=marker.radius/(MAP_CELLS*n)*size;
          if(radius>1&&p.x>-radius&&p.y>-radius&&p.x<size+radius&&p.y<size+radius){
            ctx.save();ctx.beginPath();ctx.arc(p.x,p.y,radius,0,Math.PI*2);
            ctx.fillStyle='#f27e8d18';ctx.strokeStyle='#f39aa577';
            ctx.lineWidth=1.4;ctx.fill();ctx.stroke();ctx.restore();
          }
        }
        drawMarker(ctx,marker.x,marker.z,center,n,size,labelFor.get(marker)??marker.name,marker.kind,labelBoxes);
      }
      if(filterMatches('monster'))for(const marker of monsterPins())
        drawMarker(ctx,marker.x,marker.z,center,n,size,'','monster',labelBoxes);
      const me=pos();
      if(active){
        const from=worldToMap(me.x,me.z,center.x,center.z,n,size);
        const to=worldToMap(active.x,active.z,center.x,center.z,n,size);
        ctx.save();ctx.beginPath();ctx.rect(0,0,size,size);ctx.clip();
        ctx.beginPath();ctx.moveTo(from.x,from.y);ctx.lineTo(to.x,to.y);
        ctx.strokeStyle='#f9bf71';ctx.lineWidth=2.5;ctx.setLineDash([7,5]);ctx.stroke();
        ctx.restore();
        drawMarker(ctx,active.x,active.z,center,n,size,active.name,'selected',labelBoxes);
      }
      drawMarker(ctx,me.x,me.z,center,n,size,'You','player',labelBoxes);
      if(selected&&!active)drawMarker(ctx,selected.x,selected.z,center,n,size,'New','selected',labelBoxes);
      // Second pass: all labels on top of all dots, so no dot can cover
      // a label, and the default (7×) zoom spreads the centre cluster.
      drawMapLabels(ctx,labelBoxes.jobs,size);
      ctx.save();ctx.font='800 13px system-ui';ctx.fillStyle='#163d52';ctx.fillText('N',13,21);
      ctx.fillStyle='#f7feff';ctx.fillText('N',12,20);ctx.restore();
    }
    function renderTerrain(){
      if(!canvas.isConnected)return;
      token=++renderToken;
      const current=token,n=step(),size=canvas.width,cells=MAP_CELLS;
      const startedAt=typeof performance!=='undefined'?performance.now():0;
      let i=0;const lastHeights=new Int16Array(cells);
      basePixels=null;
      wait.hidden=false;zoomLabel.textContent=n+'×';
      const me=pos();coordinates.textContent='X '+me.x+'  ·  Z '+me.z;
      scale.textContent=(n*cells)+'-block view';
      ctx.fillStyle='#173f54';ctx.fillRect(0,0,size,size);
      // One cell of the 96×96 terrain grid. Factored out so the watchdog
      // below can finish the map synchronously with the same drawing code.
      function drawCell(idx){
        const row=Math.floor(idx/cells),col=idx%cells;
        const wx=Math.round(center.x+(col-cells/2+.5)*n);
        const wz=Math.round(center.z+(row-cells/2+.5)*n);
        const sample=game.world.gen.column(wx,wz);
        const h=sample.h,biome=sample.biome;
        const slope=row?lastHeights[col]-h:0;lastHeights[col]=h;
        const variation=Math.max(-1,Math.min(1,slope/5));
        const shade=winterMapColor(h,biome,variation);
        const x0=Math.floor(col*size/cells),y0=Math.floor(row*size/cells);
        const x1=Math.ceil((col+1)*size/cells),y1=Math.ceil((row+1)*size/cells);
        ctx.fillStyle=shade;ctx.fillRect(x0,y0,x1-x0,y1-y0);
      }
      function finish(){
        basePixels=ctx.getImageData(0,0,size,size);
        wait.hidden=true;drawOverlay();
      }
      function frame(){
        if(token!==renderToken||!canvas.isConnected||game.world!==loadedWorld)return;
        // 2048 cells per frame: the whole map lands in ~5 frames instead of
        // ~20, and the first chunk draws synchronously below, so the map is
        // never left showing only a top strip under "Loading map".
        const until=Math.min(cells*cells,i+2048);
        for(;i<until;i++)drawCell(i);
        if(i<cells*cells){
          // Watchdog: if animation frames stall (throttled tab, slow device),
          // finish the remaining cells synchronously rather than leaving a
          // half-drawn map and a permanent "Loading map" badge.
          if(typeof performance!=='undefined'&&performance.now()-startedAt>1500){
            for(;i<cells*cells;i++)drawCell(i);
            finish();return;
          }
          requestAnimationFrame(frame);return;
        }
        finish();
      }
      // Draw the first chunk right now, before yielding to animation frames.
      frame();
    }
    function refreshList(){
      const oldScroll=list.scrollTop||0;
      list.replaceChildren();
      updateFilterButtons();
      const addRow=(name,where,icon,kind)=>{
        if(!filterMatches(kind))return;
        const row=$('div',undefined,list);
        row.className='fc-map-pin'+
          (kind==='monster'?' is-monster':kind==='dungeon'?' is-dungeon':
          kind==='discovery'?' is-discovery':kind==='landmark'?' is-landmark':
          kind==='cave'?' is-cave':kind==='crypt'?' is-crypt':
          kind==='treasure'?' is-treasure':kind==='territory'?' is-territory':'');
        const symbol=$('span',icon,row);symbol.className='fc-map-pin-icon';
        const main=$('div',undefined,row);main.className='fc-map-pin-main';
        $('strong',name,main);
        $('small',(where.detail?where.detail+' · ':'')+'X '+where.x+' · Z '+where.z,main);
        // Monster rows are tagged so the map's 1 s tick can refresh
        // their distance in place (see refreshMonsterDistances): the
        // list is built once when the map opens, and a monster's
        // "Nearby · N blocks" line used to freeze at open time.
        if(kind==='monster'&&where.id)row.dataset.markerId=where.id;
        const go=button(row,'Guide',()=>startNavigation(where));
        go.setAttribute('aria-label','Navigate to '+name);
        if(['monster','dungeon','landmark','cave','crypt','treasure','territory'].includes(kind)){
          const pin=button(row,'Pin',()=>{
            if(places.marks.length>=MAX_PLACES){
              notify(game,'Maximum of '+MAX_PLACES+' saved pins');return;
            }
            const marker=cleanPlace({
              id:'p'+Date.now().toString(36)+Math.floor(Math.random()*10000).toString(36),
              name:kind==='monster'?name+' sighting':name,x:where.x,z:where.z});
            if(!marker)return;
            if(persist({...places,marks:[...places.marks,marker]})){
              notify(game,'Pinned '+marker.name+' at these coordinates');
              refreshList();drawOverlay();drawMini();
            }
          },'fc-map-pin-save');
          pin.setAttribute('aria-label','Save a pin at '+name);
        }
        if(kind==='mark'){
          const remove=button(row,'✕',()=>{
            const next=places.marks.filter(m=>m.id!==where.id);
            if(persist({...places,marks:next})){refreshList();drawOverlay();}
          },'fc-delete');
          remove.setAttribute('aria-label','Remove '+name);
        }
      };
      const discovery=explorationPins();
      const stats=game.exploration?.stats?.()||{caves:0,crypts:0,treasures:0,territories:0};
      summary.textContent='Discovered · '+stats.caves+' caves · '+stats.crypts+
        ' hidden dungeons · '+stats.treasures+' caches · '+stats.territories+' territories';
      const expedition=expeditionSnapshot()?.mission;
      if(mapFilter==='all'&&expedition?.active){
        const card=$('article',undefined,list);card.className='fc-map-objective';
        $('strong','ACTIVE EXPEDITION · '+expedition.title,card);
        $('p',expedition.detail,card);
        $('small','Progress '+expedition.progress+' / '+expedition.target+
          (expedition.ready?' · Reward ready':' · Tracked after acceptance'),card);
        const meter=$('div',undefined,card);meter.className='fc-map-objective-meter';
        const fill=$('i',undefined,meter);
        fill.style.width=Math.min(100,expedition.progress/expedition.target*100)+'%';
        const actions=$('div',undefined,card);actions.className='fc-map-objective-actions';
        if(expedition.ready){
          button(actions,'Claim reward',()=>game.rewards?.open?.());
        }else if(expedition.kind==='clears'){
          button(actions,'Guide to Frost Ruins',()=>{
            if(!game.rewards?.guideMission?.())notify(game,'Frost Ruins entrance is not available yet.');
          });
        }else if(expedition.kind==='kills'){
          button(actions,'Show nearby threats',()=>{
            mapFilter='threat';updateFilterButtons();refreshList();drawOverlay();
          });
        }else{
          button(actions,'Center on me',()=>{
            center=pos();renderTerrain();
          });
        }
        button(actions,'Open Board',()=>game.rewards?.open?.(),'muted');
      }
      const addStatusRow=(name,detail,icon,action,actionLabel='Open')=>{
        const row=$('div',undefined,list);row.className='fc-map-pin fc-map-chapter'+(action?'':' is-locked');
        const symbol=$('span',icon,row);symbol.className='fc-map-pin-icon';
        const main=$('div',undefined,row);main.className='fc-map-pin-main';
        $('strong',name,main);$('small',detail,main);
        if(action)button(row,actionLabel,action);
      };
      if(mapFilter==='all'||mapFilter==='dungeon'){
        const chapters=dungeonChapterProgress(game.adventure?.serialize?.());
        const pins=dungeonPins();
        const group=$('div','DUNGEON CHAPTER PROGRESSION',list);group.className='fc-map-group';
        const mapIds={frost:'map-frost-ruins',storm:'map-stormspire',aurora:'map-aurora',abyss:'map-abyss'};
        for(const chapter of chapters){
          const destination=pins.find(v=>v.id===mapIds[chapter.id]);
          const detail=!chapter.unlocked?'Locked · '+chapter.requirement:
            chapter.site?(chapter.built?'Built':'Site found · prepare in Winter Adventure')+' · '+chapter.clears+' clears':
            'Unlocked · open Winter Adventure to prepare its site';
          if(destination)addRow(chapter.name,{...destination,detail},'⌂','dungeon');
          else addStatusRow(chapter.name,detail,chapter.unlocked?'◇':'🔒',
            chapter.unlocked?()=>game.adventure?.open?.():null,'Adventure');
        }
        const crypts=discovery.filter(v=>v.kind==='crypt');
        if(crypts.length){
          const group=$('div','HIDDEN DUNGEONS · DISCOVERED',list);group.className='fc-map-group';
          for(const item of crypts)addRow(item.name,item,'▣','crypt');
        }
      }
      if(mapFilter==='all'){
        if(places.home)addRow('Home',places.home,'⌂','home');
        else{
          const label=$('p','Set Home to save your current location.',list);
          label.className='fc-map-empty';
        }
        if(game.player.spawn){
          const sp=game.player.spawn;
          addRow('Spawn',{id:'spawn',name:'Spawn',x:Math.round(sp.x),z:Math.round(sp.z)},'◇','spawn');
        }
      }
      const caves=discovery.filter(v=>v.kind==='cave');
      if(caves.length){
        const group=$('div','CAVES · FOUND',list);group.className='fc-map-group';
        for(const item of caves)addRow(item.name,item,'◒','cave');
      }else if(mapFilter==='cave'){
        const empty=$('p','No cave mouths discovered yet. Explore steep snowy ground and inspect natural openings.',list);
        empty.className='fc-map-empty';
      }
      const treasures=discovery.filter(v=>v.kind==='treasure');
      if(treasures.length){
        const group=$('div','TREASURE · REAL WORLD CHESTS',list);group.className='fc-map-group';
        for(const item of treasures)addRow(item.name,item,'✧','treasure');
      }else if(mapFilter==='treasure'){
        const empty=$('p','No treasure caches discovered yet. Search cabins and investigate marked crypt entrances.',list);
        empty.className='fc-map-empty';
      }
      const territories=discovery.filter(v=>v.kind==='territory');
      if(territories.length){
        const group=$('div','MONSTER TERRITORIES · CONFIRMED',list);group.className='fc-map-group';
        for(const item of territories)addRow(item.name,item,'⚠','territory');
      }
      if(mapFilter==='all'||mapFilter==='landmark'){
        const sites=nearbyLandmarks();
        if(sites.length){
          const group=$('div','WINTER LANDMARKS · NEARBY',list);group.className='fc-map-group';
          for(const item of sites)addRow(item.name,item,'✦','landmark');
        }
        const visitedSites=visitedLandmarks().filter(site=>!sites.some(v=>v.id===site.id));
        if(visitedSites.length){
          const group=$('div','WINTER LANDMARKS · VISITED',list);group.className='fc-map-group';
          for(const item of visitedSites)addRow(item.name,item,'✧','discovery');
        }
        const knownSites=[...dungeonPins(),...sites,...visitedSites];
        const visited=journalPins().filter(item=>!knownSites.some(site=>
          site.id===item.id||site.name===item.name||Math.hypot(site.x-item.x,site.z-item.z)<=8));
        if(visited.length){
          const group=$('div','FIELD JOURNAL · VISITED PLACES',list);group.className='fc-map-group';
          for(const item of visited)addRow(item.name,item,'◇','discovery');
        }
      }
      if(mapFilter==='all'||mapFilter==='threat'){
        const monsters=monsterPins();
        const group=$('div','NEARBY MONSTERS · LIVE',list);group.className='fc-map-group';
        if(!monsters.length){
          const note=$('p','No living hostile monsters detected in loaded nearby chunks.',list);
          note.className='fc-map-empty';
        }else for(const item of monsters)addRow(item.name,item,'!','monster');
      }
      if(mapFilter==='all'&&places.marks.length){
        const group=$('div','YOUR SAVED PINS',list);group.className='fc-map-group';
        for(const item of places.marks)addRow(item.name,item,'◆','mark');
      }
      if(!list.children.length){
        const empty=$('p','Nothing discovered in this category yet. Keep exploring the world to reveal real locations.',list);
        empty.className='fc-map-empty';
      }
      list.scrollTop=oldScroll;
    }
    canvas.addEventListener('click',e=>{
      if(!basePixels)return;
      const rect=canvas.getBoundingClientRect();
      const px=(e.clientX-rect.left)*canvas.width/rect.width;
      const py=(e.clientY-rect.top)*canvas.height/rect.height;
      if(px<0||py<0||px>canvas.width||py>canvas.height)return;
      const candidates=[
        ...(filterMatches('monster')?monsterPins():[]),
        ...(filterMatches('dungeon')?dungeonPins():[]),
        ...(filterMatches('landmark')?[...nearbyLandmarks(),...visitedLandmarks(),...journalPins()]:[]),
        ...explorationPins().filter(v=>filterMatches(v.kind)),
        ...(mapFilter==='all'?places.marks:[])
      ];
      const hit=mapMarkerAt(candidates,px,py,center,step(),canvas.width);
      selected=hit?{x:hit.x,z:hit.z}:mapToWorld(px,py,center.x,center.z,step(),canvas.width);
      // Tapping a known marker navigates to its current/last-seen coordinates.
      // A tapped monster is tracked live from here on (see resolveLiveMob),
      // not left pointing at the pin's snapshot position.
      active=cleanPlace({id:'destination',name:hit?.name||'Destination',...selected});
      activeMob=hit&&hit.kind==='monster'?resolveLiveMob(hit):null;
      lastBearing=null;
      nameInput.value=hit?(hit.kind==='monster'?hit.name+' sighting':hit.name):'My Place';
      pickTitle.textContent=(hit?hit.name+' · ':'')+'Guiding to X '+selected.x+' · Z '+selected.z;
      composer.classList.add('is-visible');
      drawOverlay();drawMini();
    });
    refreshList();renderTerrain();
    // Keep the action buttons stable on touch devices: gameplay is paused
    // behind the world-map dialog, so the marker list is never rebuilt
    // while open — its buttons are never replaced mid-tap. Only the
    // monster rows' distance text refreshes in place (see below), and
    // reopening the map refreshes the nearby monster roster.
    function refreshMonsterDistances(){
      // The pin list is built once when the map opens; a monster's
      // "Nearby · N blocks" line froze at open time while the pill and
      // the minimap kept tracking it live (round-13 live: the map row
      // said 39 blocks while the pill and minimap agreed on 19).
      // Refresh the monster rows' distances in place on the map's 1 s
      // tick, without rebuilding the list under the player's finger.
      if(!list||typeof list.querySelector!=='function')return;
      for(const marker of monsterPins()){
        const row=list.querySelector('[data-marker-id="'+marker.id+'"]');
        if(!row)continue;
        const small=row.querySelector('small');
        if(small)small.textContent=(marker.detail?marker.detail+' · ':'')+'X '+marker.x+' · Z '+marker.z;
      }
    }
    refreshOpenMap=()=>{drawOverlay();refreshMonsterDistances();};mapRefreshTick=1;
  }
  function reset(){
    renderToken++;mapOpened=false;refreshOpenMap=null;load();
    nav.hidden=true;mini.style.display='none';
    miniTimer=0;
  }
  function update(dt){
    const playing=game.state==='play'&&!game.paused&&!game.player.dead;
    // Keep the mini always present during regular gameplay but never over
    // inventory, fullscreen menus or blueprint placement controls.
    const visible=playing&&!game.ui?.isOpen&&!dialogOpen()&&!isBlocked();
    mini.style.display=visible?'flex':'none';
    updateNavigation();
    if(!playing)return;
    if(mapOpened&&dialogOpen()&&panel.classList.contains('fc-map-panel')){
      mapRefreshTick-=dt;
      if(mapRefreshTick<=0){
        mapRefreshTick=1;
        refreshOpenMap?.();
      }
    }
    miniTimer-=dt;
    const me=pos();
    const move=miniCenter?Math.hypot(me.x-miniCenter.x,me.z-miniCenter.z):Infinity;
    // Watchdog: a terrain job "drawing" for more than 3 s without
    // publishing is dead (aborted without releasing the slot, or starved
    // by a throttled tab) — release it and invalidate its token so its
    // late frames cannot publish over a fresh job.
    if(miniDrawing&&performance.now()-miniJobStartedAt>3000){miniDrawing=false;miniJob++;}
    if(visible&&miniTimer<=0){
      miniTimer=.22;
      if(!miniDrawing&&(!miniTerrain||!miniCenter||move>13)){
        // Rate-limit terrain generation as the player walks. Fine detail is
        // rendered only in the expanded map when requested.
        scheduleMiniTerrain();
      }
      if(miniTerrain)drawMini();
    }
    if(active){
      // "Reached" is measured against the GUIDED target, not the
      // trial override: during a trial liveTarget() points at the
      // nearest trial mob, and walking within 3 blocks of it must
      // not end the navigation to the Frost Ruins gate.
      if(activeMob&&(activeMob.dead||activeMob.deadT>0)){stopNavigation();return;}
      const guided=activeMob?{x:activeMob.x,z:activeMob.z}:{x:active.x,z:active.z};
      const b=directionTo(game.player.x,game.player.z,guided.x,guided.z,game.player.yaw);
      if(b.distance<3){
        notify(game,'Reached '+active.name);
        stopNavigation();
      }
    }
  }

  return {open:openMap,reset,update,stop:stopNavigation,guideTo:startNavigation};
}
