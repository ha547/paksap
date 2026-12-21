import { WebSocket, type RawData } from 'ws';
import { LIVE_SOCKET_BUFFER_BYTES } from '../services/liveDelivery.ts';

/**
 * Use the wire length for queue/rate accounting, without first decoding
 * potentially hundreds of KiB of UTF-8 into a temporary JavaScript string.
 */
export function rawSignalBytes(raw: RawData): number {
  if (Array.isArray(raw)) return raw.reduce((size, part) => size + part.byteLength, 0);
  return raw.byteLength;
}

export function decodeSignal(raw: RawData): string {
  if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf8');
  return Buffer.isBuffer(raw) ? raw.toString('utf8') : Buffer.from(raw).toString('utf8');
}

/**
 * Preserve the existing live-delivery backpressure threshold. Fanout callers
 * can retry busy sockets; control messages instead reconnect a slow client
 * because silently losing control state can leave it stuck indefinitely.
 */
const overloaded = new WeakSet<WebSocket>();
export function sendSerializedSignal(ws: WebSocket, serialized: string, reconnectOnBackpressure = false): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount >= LIVE_SOCKET_BUFFER_BYTES) {
    if (reconnectOnBackpressure && !overloaded.has(ws)) {
      overloaded.add(ws);
      queueMicrotask(() => {
        overloaded.delete(ws);
        // Let callers that explicitly revoke a session close with their own
        // code first; don't replace 4001/4003 with a retryable overload close.
        if (ws.readyState === WebSocket.OPEN) {
          try { ws.close(1013, 'Slow signaling connection'); }
          catch { ws.terminate(); }
        }
      });
    }
    return false;
  }
  try {
    ws.send(serialized, (error) => {
      if (error) ws.terminate();
    });
    return true;
  } catch {
    ws.terminate();
    return false;
  }
}

/**
 * One timer per cadence, rather than one timer per connection. Divide work
 * across slots so simultaneously connected sockets don't all ping or
 * revalidate in the same event-loop turn.
 *
 * Each subscriber is visited once per period, with its first check occurring
 * within (not after) that period. Unsubscribe synchronously during close.
 */
export function createStaggeredSchedule(periodMs: number, tickMs = 1000) {
  if (!Number.isSafeInteger(periodMs) || !Number.isSafeInteger(tickMs) ||
      tickMs <= 0 || periodMs < tickMs || periodMs % tickMs !== 0) {
    throw new RangeError('Schedule period must be a positive multiple of its tick');
  }
  const slots = Array.from({ length: periodMs / tickMs }, () => new Set<() => void>());
  let current = 0;
  let next = 0;
  let stopped = false;
  const timer = setInterval(() => {
    const callbacks = slots[current];
    current = (current + 1) % slots.length;
    for (const callback of callbacks) callback();
  }, tickMs);
  timer.unref();
  return {
    subscribe(callback: () => void): () => void {
      if (stopped) throw new Error('Schedule is closed');
      const slot = slots[next];
      next = (next + 1) % slots.length;
      slot.add(callback);
      return () => { slot.delete(callback); };
    },
    close() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      for (const slot of slots) slot.clear();
    },
  };
}

export function watchSignalHeartbeat(ws: WebSocket, schedule: ReturnType<typeof createStaggeredSchedule>): () => void {
  let alive = true;
  const onPong = () => { alive = true; };
  ws.on('pong', onPong);
  const unsubscribe = schedule.subscribe(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!alive) { ws.terminate(); return; }
    alive = false;
    try {
      ws.ping(undefined, undefined, (error) => { if (error) ws.terminate(); });
    } catch {
      ws.terminate();
    }
  });
  return () => {
    unsubscribe();
    ws.off('pong', onPong);
  };
}
