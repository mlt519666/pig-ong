import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('./reward-video.js', import.meta.url), 'utf8');
function fixture(show, load = async () => {}) {
  let close;
  let error;
  let destroyed = 0;
  const ad = {
    load,
    async show() { await show(close, error); },
    onClose(listener) { close = listener; },
    onError(listener) { error = listener; },
    offClose(listener) { assert.equal(listener, close); close = undefined; },
    offError(listener) { assert.equal(listener, error); error = undefined; },
    destroy() { destroyed++; }
  };
  const context = {
    setTimeout, clearTimeout,
    tap: { createRewardedVideoAd(options) {
      assert.equal(options.orientation, 'landscape');
      assert.equal('adUnitId' in options, false);
      return ad;
    } }
  };
  runInNewContext(script, context);
  return { video: context.OngRewardedVideo, destroyed: () => destroyed };
}

test('full completion wins once, including duplicate close events', async () => {
  const { video, destroyed } = fixture(close => {
    close({ isEnded: true });
    close({ isEnded: false });
  });
  assert.equal((await video.watch()).status, 'completed');
  assert.equal(destroyed(), 1);
});

test('early termination and missing completion do not reward', async () => {
  for (const result of [{ isEnded: false }, {}, undefined]) {
    const { video } = fixture(close => close(result));
    assert.equal((await video.watch()).status, 'skipped');
  }
});

test('loading, showing and asynchronous inventory errors can be retried', async () => {
  const failing = [
    fixture(() => { throw Error('not buffered'); }, async () => { throw { errno: '1004' }; }),
    fixture(() => { throw Error('show failed'); }),
    fixture((_close, error) => error({ errCode: '1004' }))
  ];
  for (const { video, destroyed } of failing) {
    assert.equal((await video.watch()).status, 'unavailable');
    assert.equal((await video.watch()).status, 'unavailable');
    assert.equal(destroyed(), 2);
  }
});

test('blocks overlapping playback and ignores callbacks from a finished attempt', async () => {
  let staleClose;
  let attempts = 0;
  const { video } = fixture((close, error) => {
    if (++attempts === 1) {
      staleClose = close;
      error();
    } else {
      staleClose({ isEnded: true });
      close({ isEnded: false });
    }
  });
  const first = video.watch();
  assert.equal((await video.watch()).status, 'unavailable');
  assert.equal((await first).status, 'unavailable');
  assert.equal((await video.watch()).status, 'skipped');
});

test('ordinary browsers do not get access to ads', async () => {
  const context = { setTimeout, clearTimeout };
  runInNewContext(script, context);
  assert.equal(context.OngRewardedVideo.available(), false);
  assert.equal((await context.OngRewardedVideo.watch()).status, 'unavailable');
});

test('plays a ready video without a redundant load, then uses a single load when needed', async () => {
  let loads = 0;
  const ready = fixture(close => close({ isEnded: true }), async () => { loads++; });
  assert.equal((await ready.video.watch()).status, 'completed');
  assert.equal(loads, 0);
  let shows = 0;
  const buffered = fixture(close => {
    if (++shows === 1) throw Error('not buffered');
    close({ isEnded: true });
  }, async () => { loads++; });
  assert.equal((await buffered.video.watch()).status, 'completed');
  assert.equal(shows, 2);
  assert.equal(loads, 1);
});

test('reports Android and iOS codes with the failing stage without retrying definitive errors', async () => {
  let loads = 0;
  const android = fixture((_close, error) => error({ errno: -1, errCode: 1005 }), async () => { loads++; });
  const ios = fixture(() => { throw { errno: '2004' }; }, async () => { loads++; });
  const loading = fixture(() => { throw Error('not buffered'); }, async () => { throw { errno: '1004' }; });
  for (const [testFixture, stage, code] of [[android, 'show', 1005], [ios, 'show', 2004], [loading, 'load', 1004]]) {
    const result = await testFixture.video.watch();
    assert.equal(result.status, 'unavailable');
    assert.equal(result.stage, stage);
    assert.equal(result.code, code);
  }
  assert.equal(loads, 0);
});
