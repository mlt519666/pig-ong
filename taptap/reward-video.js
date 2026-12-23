(() => {
  const getHost = () => globalThis.tap;
  let inFlight = false;

  const available = () => typeof getHost()?.createRewardedVideoAd === 'function';
  const errorCode = error => {
    const code = Number(error?.errCode ?? error?.errno ?? error?.code);
    return Number.isInteger(code) && code > 0 ? code : undefined;
  };
  const noRetry = new Set([1001, 1002, 1004, 1005, 1006, 1007, 1008, 1009, 2004, 2005]);
  const unavailable = (stage, error) => ({ status: 'unavailable', stage, code: errorCode(error) });
  async function watch() {
    if (inFlight || !available()) return unavailable('create');
    inFlight = true;
    let ad;
    let timer;
    let onClose;
    let onError;
    try {
      ad = getHost().createRewardedVideoAd({ orientation: 'landscape' });
      return await new Promise(resolve => {
        let finished = false;
        let stage = 'show';
        const finish = result => {
          if (finished) return;
          finished = true;
          resolve(result);
        };
        onClose = result => {
          if (stage === 'show' || stage === 'close') {
            finish({ status: result?.isEnded === true ? 'completed' : 'skipped' });
          }
        };
        onError = error => finish(unavailable(stage, error));
        const deadline = ms => {
          clearTimeout(timer);
          timer = setTimeout(() => onError(), ms);
        };
        const show = async () => {
          stage = 'show';
          deadline(15000);
          await ad.show();
          if (finished) return;
          stage = 'close';
          deadline(180000);
        };
        ad.onClose(onClose);
        ad.onError(onError);
        // The host starts loading on creation. Use its ready video before requesting a reload.
        if (finished) return;
        void show().catch(async error => {
          if (finished || noRetry.has(errorCode(error))) {
            onError(error);
            return;
          }
          stage = 'load';
          deadline(15000);
          await ad.load();
          if (!finished) await show();
        }).catch(onError);
      });
    } catch (error) {
      return unavailable('create', error);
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
