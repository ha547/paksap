import {useCallback,useEffect,useRef,useState,type PointerEvent,type KeyboardEvent} from 'react';
import {clampPreview,isPreviewDrag,type PreviewPoint} from '../services/floatingPreview';

/** Pointer capture prevents losing a drag outside the card. Paint at most once
 * per frame and commit the final position; never restart media from a drag. */
export function useFloatingPreview(active:boolean){
  const ref=useRef<HTMLDivElement>(null);
  const [position,setPosition]=useState<PreviewPoint|null>(null);
  const drag=useRef<{id:number;x:number;y:number;origin:PreviewPoint;moving:boolean}|null>(null);
  const pending=useRef<PreviewPoint|null>(null),frame=useRef(0);
  const clamp=useCallback((point:PreviewPoint)=>{
    const view=window.visualViewport,node=ref.current;
    return clampPreview(point,{left:view?.offsetLeft??0,top:view?.offsetTop??0,width:view?.width??window.innerWidth,height:view?.height??window.innerHeight},{width:node?.offsetWidth??120,height:node?.offsetHeight??160});
  },[]);
  const reset=useCallback(()=>{drag.current=null;pending.current=null;cancelAnimationFrame(frame.current);frame.current=0;const node=ref.current;if(node){for(const prop of ['left','top','right','bottom'])node.style.removeProperty(prop);}setPosition(null);},[]);
  useEffect(()=>{
    if(!active)return;
    const resize=()=>setPosition(p=>p?clamp(p):null);
    window.addEventListener('resize',resize);window.visualViewport?.addEventListener('resize',resize);window.visualViewport?.addEventListener('scroll',resize);
    resize();
    return()=>{window.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('resize',resize);window.visualViewport?.removeEventListener('scroll',resize);cancelAnimationFrame(frame.current);frame.current=0;drag.current=null;pending.current=null;};
  },[active,clamp]);
  const finish=(e:PointerEvent<HTMLDivElement>)=>{
    if(drag.current?.id!==e.pointerId)return;
    drag.current=null;
    if(frame.current){cancelAnimationFrame(frame.current);frame.current=0;}
    if(pending.current)setPosition(pending.current);
    pending.current=null;
  };
  return {ref,position,reset,handlers:{
    onPointerDown:(e:PointerEvent<HTMLDivElement>)=>{
      if(!e.isPrimary||e.button!==0)return;
      const r=ref.current?.getBoundingClientRect();if(!r)return;
      try{e.currentTarget.setPointerCapture(e.pointerId);}catch{/* Older engines can still drag while inside the card. */}
      drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,origin:{left:r.left,top:r.top},moving:false};
    },
    onPointerMove:(e:PointerEvent<HTMLDivElement>)=>{
      const d=drag.current;if(!d||d.id!==e.pointerId)return;
      const dx=e.clientX-d.x,dy=e.clientY-d.y;if(!d.moving&&!isPreviewDrag(dx,dy))return;
      d.moving=true;pending.current=clamp({left:d.origin.left+dx,top:d.origin.top+dy});
      if(!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=0;const p=pending.current,node=ref.current;if(p&&node){node.style.left=p.left+'px';node.style.top=p.top+'px';node.style.right='auto';node.style.bottom='auto';}});
    },
    onPointerUp:finish,onPointerCancel:finish,onLostPointerCapture:finish,
    onKeyDown:(e:KeyboardEvent<HTMLDivElement>)=>{
      const delta:Record<string,[number,number]>={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]};
      const d=delta[e.key],r=ref.current?.getBoundingClientRect();if(!d||!r)return;e.preventDefault();setPosition(clamp({left:r.left+d[0],top:r.top+d[1]}));
    },
  }};
}
