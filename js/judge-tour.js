// Short, dismissible judge-first walkthrough. It never grants items, XP,
// cryptocurrency, NFT ownership or simulated wins.
import {JUDGE_TOUR_STEPS,tourStep} from './judge-tour-core.js?v=38';
export function initJudgeTour({game,openAdventure,openBlocks,openRewards,openStudio,openMarketplace,isDialogOpen,onTourChange}){
  let active=false,index=0,lastVisible=false;
  // The step the player had reached when the tour was last left. Reopening
  // the tour — from the menu, after death, after Return to Spawn, or after
  // a reload — resumes here instead of restarting at step 1.
  let savedIndex=0;
  function emit(){onTourChange?.({index,savedIndex,active});}
  function getState(){return {index,savedIndex,active};}
  const root=document.createElement('aside');
  root.id='fcJudgeTour';root.setAttribute('aria-label','FlurryCraft guided demonstration');
  root.hidden=true;
  root.innerHTML='<div class="fc-tour-top"><span class="fc-tour-eyebrow">❄️ FLURRYCRAFT TOUR</span><button type="button" class="fc-tour-close" aria-label="Exit guided tour">✕</button></div><div class="fc-tour-progress"></div><strong class="fc-tour-heading"></strong><p class="fc-tour-body"></p><div class="fc-tour-tip"></div><div class="fc-tour-actions"><button type="button" class="fc-tour-back">Back</button><button type="button" class="fc-tour-open">Explore feature</button><button type="button" class="fc-tour-next">Next</button></div>';
  const style=document.createElement('style');
  style.textContent=`
    #fcJudgeTour{position:fixed;z-index:32;top:156px;right:12px;width:min(335px,42vw);
      max-height:calc(100dvh - 172px);overflow:auto;pointer-events:auto;
      padding:12px 14px;background:linear-gradient(145deg,#12374eeb,#081c30f5);
      border:1px solid #78d6e9;border-radius:17px;box-shadow:0 8px 34px #000a;
      color:#f3fbff;font:600 12px/1.43 system-ui;backdrop-filter:blur(12px)}
    #fcJudgeTour[hidden]{display:none!important}
    #fcJudgeTour .fc-tour-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
    #fcJudgeTour .fc-tour-eyebrow{color:#8fe5f7;font:900 10px/1.5 system-ui;letter-spacing:.13em}
    #fcJudgeTour .fc-tour-close{padding:4px 7px;color:#dff8ff;background:#173e55;border:1px solid #3c7189;border-radius:8px;min-width:27px}
    #fcJudgeTour .fc-tour-progress{margin-top:5px;color:#a8d7e7;font:700 10px/1.45 system-ui}
    #fcJudgeTour .fc-tour-heading{display:block;color:#fff;font:850 17px/1.3 system-ui;margin:6px 0}
    #fcJudgeTour .fc-tour-body{font:600 11px/1.5 system-ui;color:#cce5ed;margin:6px 0}
    #fcJudgeTour .fc-tour-tip{font:550 10px/1.45 system-ui;color:#b1d2dc;border-left:2px solid #54bbd0;padding:3px 8px;margin:8px 0}
    #fcJudgeTour .fc-tour-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    #fcJudgeTour .fc-tour-actions button{min-height:35px;padding:6px 9px;border:1px solid #4b8ea6;border-radius:9px;color:#e9faff;background:#1c4a63;font:800 11px system-ui;cursor:pointer}
    #fcJudgeTour .fc-tour-actions button:disabled{opacity:.45}
    #fcJudgeTour .fc-tour-actions .fc-tour-next{background:#83e0ee;color:#083142;border-color:#aff4fc}
    #fcJudgeTour .fc-tour-actions .fc-tour-open{background:#2e7894}
    #fcJudgeTour button:focus-visible{outline:2px solid white;outline-offset:2px}
    @media(max-height:520px){#fcJudgeTour{top:140px;right:8px;width:min(280px,42vw);
      max-height:calc(100dvh - 156px);padding:9px 10px}
      #fcJudgeTour .fc-tour-heading{font-size:14px;margin:3px 0}
      #fcJudgeTour .fc-tour-body{font-size:10px;margin:3px 0}
      #fcJudgeTour .fc-tour-tip{font-size:9px;margin:5px 0}
      #fcJudgeTour .fc-tour-actions button{min-height:31px;padding:5px 7px;font-size:10px}}
    @media(max-width:600px) and (orientation:portrait){#fcJudgeTour{width:min(300px,92vw);top:204px;right:50%;transform:translateX(50%)}}
    @media(prefers-reduced-motion:reduce){#fcJudgeTour *{transition:none!important}}
  `;
  document.head.appendChild(style);
  document.body.appendChild(root);
  const $=cls=>root.querySelector('.'+cls);
  const actions={
    adventure:openAdventure,
    blocks:openBlocks,
    rewards:openRewards,
    studio:openStudio,
    marketplace:openMarketplace,
  };
  function draw(){
    const step=tourStep(index);
    $('fc-tour-progress').textContent=step.tag+' · '+(index+1)+' of '+JUDGE_TOUR_STEPS.length;
    $('fc-tour-heading').textContent=step.title;
    $('fc-tour-body').textContent=step.description;
    $('fc-tour-tip').textContent=step.tip;
    $('fc-tour-back').disabled=index===0;
    $('fc-tour-open').hidden=!step.action;
    $('fc-tour-open').textContent=step.id==='sui'?'Open Testnet UI':step.id==='creator'?'Open My Builds':
      step.id==='battle'?'Open Adventure':step.id==='rewards'?'Open Rewards':'Choose blocks';
    $('fc-tour-next').textContent=index===JUDGE_TOUR_STEPS.length-1?'Finish':'Next →';
  }
  function close(fromFinish=false){
    const wasActive=active;
    if(wasActive||fromFinish){savedIndex=fromFinish?0:index;}
    active=false;game.tourActive=false;root.hidden=true;lastVisible=false;
    // Re-enter mouse capture only after the player clicks the game again.
    // The guide must never trap camera movement or force a hidden pointer.
    // A no-op close (e.g. world load while the tour was already shut)
    // changes nothing, so it does not trigger a world save.
    if(wasActive||fromFinish)emit();
  }
  function update(){
    const show=active&&game.state==='play'&&!game.paused&&!game.player?.dead&&
      !game.ui?.isOpen&&!isDialogOpen();
    if(show!==lastVisible){root.hidden=!show;lastVisible=show;}
  }
  function start(atStep){
    if(game.state!=='play')return false;
    // Desktop gameplay captures the pointer. Release it before showing
    // clickable tour buttons, otherwise clicks are intercepted by canvas.
    // Set this BEFORE releasing mouse capture so the main game
    // does not interpret a deliberate tour open as lost focus.
    game.tourActive=true;
    game.releasePointer?.();
    // Resume where the player left off unless a step was explicitly asked
    // for (a fresh guided demo starts at step 0).
    index=Number.isFinite(atStep)?Math.max(0,Math.min(JUDGE_TOUR_STEPS.length-1,Math.trunc(atStep))):savedIndex;
    savedIndex=index;
    active=true;draw();update();emit();return true;}
  $('fc-tour-close').addEventListener('click',()=>close());
  $('fc-tour-back').addEventListener('click',()=>{index=Math.max(0,index-1);savedIndex=index;draw();emit();});
  $('fc-tour-next').addEventListener('click',()=>{
    if(index>=JUDGE_TOUR_STEPS.length-1){close(true);return;}
    index++;savedIndex=index;draw();emit();
  });
  $('fc-tour-open').addEventListener('click',()=>{
    const action=actions[tourStep(index).action];if(action)action();
    update();
  });
  // Avoid clicks leaking into the 3D world while using guided controls.
  root.addEventListener('pointerdown',e=>e.stopPropagation());
  root.addEventListener('mousedown',e=>e.stopPropagation());
  root.addEventListener('touchstart',e=>e.stopPropagation(),{passive:true});
  function reset(){
    // A fresh world starts its tour at step 1. Without this, a tour left
    // at step 3 in one world would resume at step 3 in the next new world
    // in the same page session, because start() with no step resumes the
    // saved step. No save is emitted here: the next tour step saves it.
    index=0;savedIndex=0;active=false;game.tourActive=false;
    root.hidden=true;lastVisible=false;
  }
  return {start,close,update,getState,reset,
    restore(state){
      // Called with the saved tour record when a world loads, so the menu
      // can resume it later. A finished tour (index 0, inactive) restarts.
      const i=state&&Number.isFinite(state.index)?Math.trunc(state.index):0;
      const s=state&&Number.isFinite(state.savedIndex)?Math.trunc(state.savedIndex):i;
      savedIndex=Math.max(0,Math.min(JUDGE_TOUR_STEPS.length-1,s));
      index=savedIndex;
    },
    get active(){return active;},get step(){return index;}};
}
