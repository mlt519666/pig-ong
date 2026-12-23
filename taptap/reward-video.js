(() => {
  const getHost = () => globalThis.tap;
  let inFlight = false;

  const available = () => typeof getHost()?.createRewardedVideoAd === 'function';
  async function watch() {
    if (inFlight || !available()) return 'unavailable';
    inFlight = true;
    let ad;
    let timer;
    let onClose;
    let onError;
    try {
      ad = getHost().createRewardedVideoAd({ orientation: 'landscape' });
      return await new Promise(resolve => {
        let finished = false;
        let showing = false;
        const finish = result => {
          if (finished) return;
          finished = true;
          resolve(result);
        };
        onClose = result => {
          if (showing) finish(result?.isEnded === true ? 'completed' : 'skipped');
        };
        onError = () => finish('unavailable');
        ad.onClose(onClose);
        ad.onError(onError);
        timer = setTimeout(onError, 15000);
        void Promise.resolve().then(() => finished ? undefined : ad.load()).then(async () => {
          if (finished) return;
          clearTimeout(timer);
          timer = setTimeout(onError, 180000);
          showing = true;
          await ad.show();
        }).catch(onError);
      });
    } catch {
      return 'unavailable';
    } finally {
      clearTimeout(timer);
      try { if (onClose) ad?.offClose?.(onClose); } catch { /* Older host. */ }
      try { if (onError) ad?.offError?.(onError); } catch { /* Older host. */ }
      try { ad?.destroy?.(); } catch { /* Older host. */ }
      inFlight = false;
    }
  }
  globalThis.OngRewardedVideo = { available, watch };
})();
