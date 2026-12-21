import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import WebSocket, { WebSocketServer } from 'ws';
import {
  createStaggeredSchedule, decodeSignal, rawSignalBytes,
  sendSerializedSignal, watchSignalHeartbeat,
} from '../src/server/signalingRuntime.ts';
import { LIVE_SOCKET_BUFFER_BYTES } from '../src/services/liveDelivery.ts';

test('wire byte accounting and decoding are correct for multibyte and fragmented signals', () => {
  const text = JSON.stringify({ message: 'سلام 🌍', body: 'a'.repeat(200_000) });
  const buffer = Buffer.from(text);
  const split = buffer.indexOf(Buffer.from('🌍')) + 1;
  const fragments = [buffer.subarray(0, split), buffer.subarray(split)];
  const arrayBuffer = Uint8Array.from(buffer).buffer;
  for (const raw of [buffer, fragments, arrayBuffer]) {
    assert.equal(rawSignalBytes(raw), Buffer.byteLength(text));
    assert.equal(decodeSignal(raw), text);
  }
});

test('shared schedules stagger work, unsubscribe closed sessions, and stop on shutdown', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const schedule = createStaggeredSchedule(30, 10);
  t.after(() => schedule.close());
  const calls: string[] = [];
  schedule.subscribe(() => calls.push('a'));
  const unsubscribe = schedule.subscribe(() => calls.push('b'));
  schedule.subscribe(() => calls.push('c'));
  schedule.subscribe(() => calls.push('d'));

  t.mock.timers.tick(10);
  assert.deepEqual(calls, ['a', 'd']);
  unsubscribe();
  t.mock.timers.tick(10);
  assert.deepEqual(calls, ['a', 'd']);
  t.mock.timers.tick(10);
  assert.deepEqual(calls, ['a', 'd', 'c']);
  t.mock.timers.tick(10);
  assert.deepEqual(calls, ['a', 'd', 'c', 'a', 'd']);
  schedule.close();
  t.mock.timers.tick(100);
  assert.deepEqual(calls, ['a', 'd', 'c', 'a', 'd']);
  assert.throws(() => schedule.subscribe(() => {}), /closed/);
});

test('shared WebSocket heartbeat removes a non-responsive peer, not a healthy peer', { timeout: 5000 }, async (t) => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  const schedule = createStaggeredSchedule(200, 50);
  wss.on('connection', (ws) => {
    const stop = watchSignalHeartbeat(ws, schedule);
    ws.once('close', stop);
  });
  t.after(async () => {
    schedule.close();
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  });
  await once(wss, 'listening');
  const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
  const healthy = new WebSocket(url);
  await once(healthy, 'open');
  const connection = once(wss, 'connection');
  const stalled = new WebSocket(url, { autoPong: false });
  const [serverPeer] = await connection as [WebSocket];
  const serverClosed = once(serverPeer, 'close');
  const clientClosed = once(stalled, 'close');
  const [code] = await clientClosed;
  await serverClosed;
  assert.equal(code, 1006);
  assert.equal(healthy.readyState, WebSocket.OPEN);
  assert.equal(wss.clients.size, 1);
});

function fakeSocket() {
  let writes = 0;
  let terminated = 0;
  const closes: number[] = [];
  const fake = {
    readyState: Number(WebSocket.OPEN),
    bufferedAmount: 0,
    send: (_: string, callback: (error?: Error) => void) => { writes++; callback(); },
    close: (code: number) => { closes.push(code); fake.readyState = WebSocket.CLOSING; },
    terminate: () => { terminated++; fake.readyState = WebSocket.CLOSED; },
  };
  return { fake, socket: fake as unknown as WebSocket, closes, writes: () => writes, terminated: () => terminated };
}

test('live fanout skips overloaded devices and control signaling causes one retryable reconnect', async () => {
  const { fake, socket, closes, writes } = fakeSocket();
  assert.equal(sendSerializedSignal(socket, '{}'), true);
  fake.bufferedAmount = LIVE_SOCKET_BUFFER_BYTES;
  assert.equal(sendSerializedSignal(socket, '{}'), false);
  assert.equal(sendSerializedSignal(socket, '{}', true), false);
  assert.equal(sendSerializedSignal(socket, '{}', true), false);
  assert.equal(writes(), 1);
  assert.deepEqual(closes, []);
  await Promise.resolve();
  assert.deepEqual(closes, [1013]);
});

test('backpressure never overrides an explicit session revocation close', async () => {
  const { fake, socket, closes } = fakeSocket();
  fake.bufferedAmount = LIVE_SOCKET_BUFFER_BYTES;
  assert.equal(sendSerializedSignal(socket, '{}', true), false);
  fake.close(4001);
  await Promise.resolve();
  assert.deepEqual(closes, [4001]);
});

test('write failures are isolated to the broken socket', () => {
  const immediate = fakeSocket();
  immediate.fake.send = () => { throw new Error('socket write failed'); };
  assert.equal(sendSerializedSignal(immediate.socket, '{}'), false);
  assert.equal(immediate.terminated(), 1);
  const delayed = fakeSocket();
  delayed.fake.send = (_, callback) => { callback(new Error('connection reset')); };
  // true means accepted for sending, not acknowledged by the remote peer.
  assert.equal(sendSerializedSignal(delayed.socket, '{}'), true);
  assert.equal(delayed.terminated(), 1);
  const healthy = fakeSocket();
  assert.equal(sendSerializedSignal(healthy.socket, '{}'), true);
  assert.equal(healthy.writes(), 1);
  assert.equal(healthy.terminated(), 0);
});
