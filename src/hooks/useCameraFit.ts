import {useLayoutEffect, useState, type RefObject} from 'react';

export type CameraFit = 'contain' | 'cover';
export type Framing = 'auto' | CameraFit;

// A centered cover loses the same fraction on each side of one dimension.
// Keep at least 90% of that dimension. A small dead band prevents flicker
// as the browser toolbar moves or a decoder changes resolution by a pixel.
export function cameraFit(width: number, height: number, tileWidth: number, tileHeight: number, previous?: CameraFit): CameraFit {
  if (![width, height, tileWidth, tileHeight].every(v => Number.isFinite(v) && v > 0)) return 'contain';
  const x = width * tileHeight, y = height * tileWidth;
  const visible = Math.min(x, y) / Math.max(x, y);
  return visible >= (previous === 'contain' ? 0.92 : 0.90) ? 'cover' : 'contain';
}

// Observe the tile independently of the decoded frame. Neither changing fit
// nor rotating a device should touch srcObject, track constraints or playback.
export function useCameraFit(ref: RefObject<HTMLVideoElement | null>, framing: Framing): CameraFit {
  const [automatic, setAutomatic] = useState<CameraFit>('contain');
  useLayoutEffect(() => {
    const video = ref.current;
    const tile = video?.parentElement;
    if (framing !== 'auto' || !video || !tile) return;
    let previous: CameraFit | undefined;
    const measure = () => {
      const {videoWidth, videoHeight} = video;
      const {clientWidth, clientHeight} = tile;
      const next = cameraFit(videoWidth, videoHeight, clientWidth, clientHeight, previous);
      previous = videoWidth && videoHeight && clientWidth && clientHeight ? next : undefined;
      setAutomatic(next);
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer) observer.observe(tile);
    else window.addEventListener('resize', measure);
    video.addEventListener('resize', measure);
    video.addEventListener('loadedmetadata', measure);
    video.addEventListener('emptied', measure);
    measure();
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      video.removeEventListener('resize', measure);
      video.removeEventListener('loadedmetadata', measure);
      video.removeEventListener('emptied', measure);
    };
  }, [ref, framing]);
  return framing === 'auto' ? automatic : framing;
}
