import { memo, useRef, useState, type PointerEvent } from 'react';
import { ImagePlus, Pencil, Undo2, X } from 'lucide-react';
import { MESSAGE_REACTIONS } from '../services/messageActions';
import { encodeReactionImage, isCustomReaction, MAX_REACTION_EDGE, prepareReactionImage } from '../services/customReactions';

type Mode = 'emoji' | 'picture' | 'draw';
type Snapshot = { pixels: ImageData; hasInk: boolean };
const control = 'rounded-md px-2 py-2 text-xs font-medium min-h-9 hover:bg-[var(--ps-raised)] disabled:opacity-40';
const send = 'rounded-md px-3 py-2 min-h-9 bg-[var(--ps-primary)] text-[var(--ps-on-primary)] text-xs font-semibold disabled:opacity-40';
const colors = ['#17212b', '#e23255', '#f5a623', '#22a06b', '#3388ed', '#8d55d9', '#ffffff'];

export const MessageReaction = memo(function MessageReaction({ value }: { value: string }) {
  if (isCustomReaction(value)) return (
    <span className="inline-flex mt-1 p-1 rounded-lg bg-slate-300" aria-label="Custom image reaction">
      <img className="w-12 h-12 object-contain rounded" src={value} alt="Custom reaction" draggable={false}/>
    </span>
  );
  if ((MESSAGE_REACTIONS as readonly string[]).includes(value)) return (
    <span className="inline-flex px-2 py-1 rounded-full bg-[var(--ps-control)] text-base mt-1" aria-label={'Reaction '+value}>{value}</span>
  );
  return null;
});

export function ReactionPicker({ busy, onSelect }: { busy: boolean; onSelect: (value: string) => Promise<void> }) {
  const [mode, setMode] = useState<Mode>('emoji');
  const [preview, setPreview] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [color, setColor] = useState(colors[0]);
  const [width, setWidth] = useState(7);
  const [hasInk, setHasInk] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<{ pointer: number; x: number; y: number } | null>(null);
  const history = useRef<Snapshot[]>([]);
  const disabled = busy || loading;

  const changeMode = (next: Mode) => {
    if (next === mode) return;
    setError('');
    setPreview('');
    history.current = [];
    stroke.current = null;
    setHasInk(false);
    setCanUndo(false);
    setMode(next);
  };
  const coordinates = (event: PointerEvent<HTMLCanvasElement>) => {
    const { left, top, width: w, height: h } = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - left) * MAX_REACTION_EDGE / w, y: (event.clientY - top) * MAX_REACTION_EDGE / h };
  };
  const start = (event: PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    if (disabled || stroke.current || event.button !== 0) return;
    const canvas = event.currentTarget, ctx = canvas.getContext('2d');
    if (!ctx) return;
    const point = coordinates(event);
    history.current.push({ pixels: ctx.getImageData(0, 0, canvas.width, canvas.height), hasInk });
    if (history.current.length > 20) history.current.shift();
    setCanUndo(true);
    canvas.setPointerCapture(event.pointerId);
    stroke.current = { pointer: event.pointerId, ...point };
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, width / 2, 0, 2 * Math.PI);
    ctx.fill();
    setHasInk(true);
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const previous = stroke.current;
    if (!previous || previous.pointer !== event.pointerId) return;
    const ctx = event.currentTarget.getContext('2d');
    if (!ctx) return;
    const point = coordinates(event);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(previous.x, previous.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    stroke.current = { pointer: event.pointerId, ...point };
  };
  const finish = (event: PointerEvent<HTMLCanvasElement>) => {
    if (stroke.current?.pointer !== event.pointerId) return;
    stroke.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const undo = () => {
    const snapshot = history.current.pop(), ctx = canvasRef.current?.getContext('2d');
    if (snapshot && ctx) { ctx.putImageData(snapshot.pixels, 0, 0); setHasInk(snapshot.hasInk); }
    setCanUndo(history.current.length > 0);
  };
  const clear = () => {
    const canvas = canvasRef.current, ctx = canvas?.getContext('2d');
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    stroke.current = null;
    history.current = [];
    setHasInk(false);
    setCanUndo(false);
    setError('');
  };
  const sendDrawing = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasInk || disabled) return;
    setError('');
    try { await onSelect(encodeReactionImage(canvas, canvas.width, canvas.height)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not prepare the drawing.'); }
  };

  return (
    <div role="group" aria-label="Choose reaction" className="mt-2 w-64 max-w-full rounded-lg bg-[var(--ps-surface)] p-2 text-[var(--ps-text)] border border-[var(--ps-line)]"
      onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
      <div className="grid grid-cols-3 gap-1 mb-2">
        {([{ id:'emoji', label:'Emoji' }, { id:'picture', label:'Picture', Icon:ImagePlus }, { id:'draw', label:'Draw', Icon:Pencil }] as const).map(tab => (
          <button key={tab.id} type="button" aria-pressed={mode === tab.id} disabled={disabled} onClick={() => changeMode(tab.id)}
            className={control+' flex items-center justify-center gap-1 '+(mode===tab.id?'bg-[var(--ps-raised)] text-[var(--ps-accent)]':'text-[var(--ps-secondary)]')}>
            {'Icon' in tab && <tab.Icon size={14}/>} {tab.label}
          </button>
        ))}
      </div>
      {mode === 'emoji' && <div className="flex flex-wrap gap-1">
        {MESSAGE_REACTIONS.map(emoji => <button key={emoji} className="min-w-9 min-h-9 rounded hover:bg-[var(--ps-raised)] text-lg disabled:opacity-40" type="button" aria-label={'React '+emoji} disabled={disabled} onClick={() => void onSelect(emoji)}>{emoji}</button>)}
      </div>}
      {mode === 'picture' && <div className="flex flex-col items-start gap-2">
        <label className="w-full block text-xs">Choose a picture
          <input aria-label="Choose reaction picture" type="file" accept="image/*" disabled={disabled}
            className="block w-full text-xs mt-1 file:rounded file:border-0 file:bg-[var(--ps-raised)] file:text-[var(--ps-text)] file:px-2 file:py-2 file:mr-2 disabled:opacity-40"
            onChange={async e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (!file) return;
              setLoading(true); setError(''); setPreview('');
              try { setPreview(await prepareReactionImage(file)); }
              catch (err) { setError(err instanceof Error ? err.message : 'Could not open this picture.'); }
              finally { setLoading(false); }
            }}/>
        </label>
        {loading && <p role="status" className="text-xs text-[var(--ps-secondary)]">Preparing picture…</p>}
        {preview && <img src={preview} alt="Reaction picture preview" className="self-center h-28 w-28 object-contain rounded-md p-1 bg-slate-300"/>}
        <button type="button" className={send+' w-full'} disabled={!preview || disabled} onClick={() => void onSelect(preview)}>Send picture reaction</button>
      </div>}
      {mode === 'draw' && <div className="flex flex-col gap-2">
        <canvas ref={canvasRef} width={MAX_REACTION_EDGE} height={MAX_REACTION_EDGE} aria-label="Draw your custom emoji" role="img"
          className="block aspect-square w-full max-w-[240px] h-auto rounded-md bg-slate-300 touch-none cursor-crosshair border border-[var(--ps-line)] self-center"
          onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}/>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Brush color">
          {colors.map(c => <button key={c} type="button" aria-label={'Brush color '+c} aria-pressed={color===c} disabled={disabled} onClick={() => setColor(c)}
            style={{background:c}} className={'w-7 h-7 border border-[var(--ps-line)] rounded-full '+(color===c?'ring-2 ring-[var(--ps-accent)] ring-offset-2 ring-offset-[var(--ps-surface)]':'')}/>)}
          <input type="color" aria-label="Custom brush color" value={color} disabled={disabled} onChange={e => setColor(e.target.value)} className="w-7 h-7 rounded cursor-pointer"/>
        </div>
        <label className="flex gap-2 items-center text-xs">Brush size <input aria-label="Brush size" type="range" min={2} max={25} value={width} disabled={disabled} onChange={e=>setWidth(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--ps-primary)]"/></label>
        <div className="flex gap-1">
          <button type="button" className={control+' flex items-center gap-1'} disabled={disabled || !canUndo} onClick={undo}><Undo2 size={15}/> Undo</button>
          <button type="button" className={control} disabled={disabled || !hasInk} onClick={clear}>Clear</button>
        </div>
        <button type="button" className={send} disabled={disabled || !hasInk} onClick={() => void sendDrawing()}>Send drawing reaction</button>
      </div>}
      {error && <p role="alert" className="text-xs text-[var(--ps-danger)] mt-2">{error}</p>}
      <button type="button" disabled={disabled} className={control+' mt-1 flex items-center gap-1 text-[var(--ps-secondary)]'} onClick={() => void onSelect('')}><X size={14}/> Remove reaction</button>
    </div>
  );
}

import {createPortal} from 'react-dom';
import {useLayoutEffect} from 'react';

export function QuickReactions({point,busy,current,onSelect,more,actions,dismiss}:{
  point:{x:number;y:number};busy:boolean;current?:string;onSelect:(value:string)=>void;
  more:()=>void;actions:()=>void;dismiss:()=>void;
}){
  const ref=useRef<HTMLDivElement>(null);
  const close=useRef(dismiss);
  close.current=dismiss;
  useLayoutEffect(()=>{
    const bar=ref.current!;
    const fit=()=>{
      const v=window.visualViewport,w=v?.width??innerWidth,h=v?.height??innerHeight;
      const left=v?.offsetLeft??0,top=v?.offsetTop??0;
      bar.style.maxWidth=Math.max(1,w-16)+'px';
      const {width,height}=bar.getBoundingClientRect();
      const y=point.y-height-20<top+6?point.y+20:point.y-height-20;
      bar.style.left=Math.max(left+8,Math.min(left+w-width-8,point.x-width/2))+'px';
      bar.style.top=Math.max(top+6,Math.min(top+h-height-6,y))+'px';
    };
    const away=(e:Event)=>{if(!bar.contains(e.target as Node))close.current();};
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();close.current();}};
    fit();
    document.addEventListener('pointerdown',away,true);
    document.addEventListener('scroll',away,true);
    document.addEventListener('keydown',escape,true);
    window.addEventListener('resize',fit);
    window.visualViewport?.addEventListener('resize',fit);
    return ()=>{
      document.removeEventListener('pointerdown',away,true);
      document.removeEventListener('scroll',away,true);
      document.removeEventListener('keydown',escape,true);
      window.removeEventListener('resize',fit);window.visualViewport?.removeEventListener('resize',fit);
    };
  },[point]);
  return createPortal(<div className="ps-reaction-strip" ref={ref} role="group" aria-label="Quick reactions">
    {MESSAGE_REACTIONS.slice(0,6).map(emoji=><button key={emoji} type="button" disabled={busy}
      aria-pressed={current===emoji} aria-label={current===emoji?'Remove reaction '+emoji:'React '+emoji}
      onClick={()=>onSelect(current===emoji?'':emoji)}>{emoji}</button>)}
    <button type="button" aria-label="More reactions" onClick={more}>+</button>
    <button type="button" aria-label="More message actions" onClick={actions}>•••</button>
  </div>,document.body);
}
