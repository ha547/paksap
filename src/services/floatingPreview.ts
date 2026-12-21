/** Keep a movable video preview inside the usable viewport, even after rotation. */
export type PreviewPoint={left:number;top:number};
export type PreviewBounds={left:number;top:number;width:number;height:number};
export function clampPreview(point:PreviewPoint,viewport:PreviewBounds,size:{width:number;height:number},padding=8):PreviewPoint{
  const left=viewport.left+padding,top=viewport.top+padding;
  return {
    left:Math.max(left,Math.min(point.left,Math.max(left,viewport.left+viewport.width-size.width-padding))),
    top:Math.max(top,Math.min(point.top,Math.max(top,viewport.top+viewport.height-size.height-padding))),
  };
}
export function isPreviewDrag(dx:number,dy:number){return Math.hypot(dx,dy)>=7;}
