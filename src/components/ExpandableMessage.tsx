import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {ChevronsDown,ChevronsUp} from 'lucide-react';

/** Render the full original message in one action, never successive pages. */
export function ExpandableMessage({text,render}:{text:string;render:(value:string)=>ReactNode}){
  const [expanded,setExpanded]=useState(false);
  const [overflow,setOverflow]=useState(false);
  const body=useRef<HTMLParagraphElement>(null),toggle=useRef<HTMLButtonElement>(null);
  const id=useId();
  const preview=text.length>512?text.slice(0,512).replace(/[\uD800-\uDBFF]$/,'')+'…':text;
  useEffect(()=>setExpanded(false),[text]);
  useLayoutEffect(()=>{
    if(expanded)return;
    const el=body.current;if(!el)return;
    const measure=()=>setOverflow(preview!==text||el.scrollHeight>el.clientHeight+1);
    measure();
    const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(measure):null;
    observer?.observe(el);
    return()=>observer?.disconnect();
  },[expanded,preview,text]);
  const collapse=()=>{setExpanded(false);requestAnimationFrame(()=>{toggle.current?.focus({preventScroll:true});toggle.current?.scrollIntoView({block:'nearest'});});};
  return <div className="min-w-0">
    {(overflow||expanded)&&<button ref={toggle} type="button" aria-controls={id} aria-expanded={expanded} aria-label={expanded?'Collapse message':'Expand full message'} onClick={()=>expanded?collapse():setExpanded(true)} className="mb-1 inline-flex min-h-9 items-center gap-1 rounded px-1 text-xs font-semibold text-[var(--ps-accent)] hover:bg-black/15 focus-visible:ring-2 focus-visible:ring-[var(--ps-accent)]">{expanded?<ChevronsUp size={18}/>:<ChevronsDown size={18}/>} {expanded?'Collapse':'Expand full message'}</button>}
    <p id={id} ref={body} className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" style={expanded?undefined:{display:'-webkit-box',WebkitBoxOrient:'vertical',WebkitLineClamp:2,overflow:'hidden'}}>{render(expanded?text:preview)}</p>
    {expanded&&<button type="button" onClick={collapse} aria-label="Collapse full message" className="mt-2 inline-flex min-h-9 items-center gap-1 rounded px-1 text-xs font-semibold text-[var(--ps-accent)]"><ChevronsUp size={18}/> Collapse</button>}
  </div>;
}
