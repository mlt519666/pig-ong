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
  assert.equal(await video.watch(), 'completed');
  assert.equal(destroyed(), 1);
});

test('early termination and missing completion do not reward', async () => {
  for (const result of [{ isEnded: false }, {}, undefined]) {
    const { video } = fixture(close => close(result));
    assert.equal(await video.watch(), 'skipped');
  }
});

test('loading, showing and asynchronous inventory errors can be retried', async () => {
  const failing = [
    fixture(() => {}, async () => { throw Error('load failed'); }),
    fixture(() => { throw Error('show failed'); }),
    fixture((_close, error) => error({ errCode: '1004' }))
  ];
  for (const { video, destroyed } of failing) {
    assert.equal(await video.watch(), 'unavailable');
    assert.equal(await video.watch(), 'unavailable');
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
  assert.equal(await video.watch(), 'unavailable');
  assert.equal(await first, 'unavailable');
  assert.equal(await video.watch(), 'skipped');
});

test('ordinary browsers do not get access to ads', async () => {
  const context = { setTimeout, clearTimeout };
  runInNewContext(script, context);
  assert.equal(context.OngRewardedVideo.available(), false);
  assert.equal(await context.OngRewardedVideo.watch(), 'unavailable');
});
