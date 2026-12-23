import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraFit} from '../src/hooks/useCameraFit';

test('phones, tablets, desktops and group tiles use the decoded frame and actual tile', () => {
  assert.equal(cameraFit(1920, 1080, 390, 844), 'contain');
  assert.equal(cameraFit(720, 1280, 1366, 768), 'contain');
  assert.equal(cameraFit(720, 1280, 390, 844), 'contain');
  assert.equal(cameraFit(1920, 1080, 3440, 1440), 'contain');
  assert.equal(cameraFit(1280, 720, 640, 720), 'contain');
  assert.equal(cameraFit(720, 1280, 360, 640), 'cover');
  assert.equal(cameraFit(1280, 720, 1366, 768), 'cover');
  assert.equal(cameraFit(640, 480, 1024, 768), 'cover');
  assert.equal(cameraFit(480, 640, 768, 1024), 'cover');
  assert.equal(cameraFit(320, 180, 1280, 720), 'cover');
});

test('at most 5% is cropped per edge, with a dead band to avoid flickering', () => {
  assert.equal(cameraFit(1000, 1000, 900, 1000), 'cover');
  assert.equal(cameraFit(1000, 1000, 899, 1000, 'cover'), 'contain');
  assert.equal(cameraFit(1000, 1000, 901, 1000, 'contain'), 'contain');
  assert.equal(cameraFit(1000, 1000, 920, 1000, 'contain'), 'cover');
  for (const width of [320, 360, 390, 430, 600, 768, 1024, 1366, 1920, 3440]) {
    for (const height of [320, 640, 720, 800, 844, 1024, 1080, 1440]) {
      for (const [w,h] of [[1280,720],[720,1280],[640,480],[480,640],[360,360]]) {
        if (cameraFit(w, h, width, height, 'cover') !== 'cover') continue;
        const scale = Math.max(width/w, height/h);
        assert.ok(width/(scale*w) >= .90 - 1e-10 && height/(scale*h) >= .90 - 1e-10);
      }
    }
  }
});

test('a hidden tile or a camera waiting for its first frame defaults to full frame', () => {
  for (const invalid of [0, -1, NaN, Infinity]) {
    assert.equal(cameraFit(invalid, 720, 1280, 720), 'contain');
    assert.equal(cameraFit(1280, 720, 1280, invalid), 'contain');
  }
});
