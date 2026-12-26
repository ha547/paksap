// Only a bounded visual page is mounted, independent of membership or audio.
export const GROUP_VIDEO_PAGE_SIZE=4;
export function groupVideoPage<T>(peers:readonly T[],requested:number,size=GROUP_VIDEO_PAGE_SIZE){
  const pages=Math.max(1,Math.ceil(peers.length/size));
  const page=Math.max(0,Math.min(pages-1,Number.isSafeInteger(requested)?requested:0));
  return {page,pages,visible:peers.slice(page*size,(page+1)*size)};
}
