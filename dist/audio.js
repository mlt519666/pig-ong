// Arena cues and short musical stingers share the mute control.
(() => {
  let audio, master, enabled = true;
  let crowd = null, crowdRevision = 0;
  const buffers = new Map();
  const file = id => 'sounds/' + id + '.mp3';
  try { enabled = localStorage.getItem('pig-ong-audio') !== 'off'; } catch { /* Audio still works. */ }

  function loadClip(id) {
    if (!audio || location.protocol === 'file:') return Promise.resolve(null);
    if (!buffers.has(id)) buffers.set(id, fetch(file(id)).then(res => {
      if (!res.ok) throw new Error('Clip unavailable');
      return res.arrayBuffer();
    }).then(bytes => audio.decodeAudioData(bytes)).catch(() => {
      buffers.delete(id);
      return null;
    }));
    return buffers.get(id);
  }

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!enabled || !Audio) return;
    if (!audio) {
      audio = new Audio();
      master = audio.createGain();
      master.gain.value = .72;
      const limiter = audio.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.ratio.value = 5;
      limiter.attack.value = .004;
      limiter.release.value = .13;
      master.connect(limiter).connect(audio.destination);
      for (const id of ['fight', 'victory']) loadClip(id);
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }

  function setEnabled(value) {
    enabled = value;
    if (!enabled) stopCheer();
    if (master) master.gain.setTargetAtTime(enabled ? .72 : 0, audio.currentTime, .012);
    try { localStorage.setItem('pig-ong-audio', enabled ? 'on' : 'off'); } catch { /* Session preference is enough. */ }
    unlock();
  }

  function note(start, end, duration, volume, type = 'triangle', delay = 0) {
    const time = audio.currentTime + delay;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .012);
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    oscillator.connect(gain).connect(master);
    oscillator.start(time);
    oscillator.stop(time + duration + .01);
  }

  const cues = {
    start() {
      [262, 392, 523].forEach((hz, i) => note(hz, hz, .19, .11, 'triangle', i * .09));
      note(135, 58, .22, .16, 'sine');
    },
    hit() {
      note(156, 53, .18, .20, 'sine');
      note(530, 222, .13, .08);
      note(238, 112, .15, .10, 'sine', .042);
      note(318, 176, .10, .038, 'triangle', .116);
    },
    fart() {
      note(147, 47, .32, .10, 'sawtooth');
      note(315, 161, .16, .045, 'triangle', .07);
    },
    pulse() {
      note(112, 58, .16, .07, 'sine');
      note(760, 580, .075, .019);
    },
    hurry() {
      note(119, 57, .17, .10, 'sine');
      note(895, 524, .095, .036);
    },
    player() {
      [330, 440, 587, 784].forEach((hz, i) => note(hz, hz, .24, .10, 'triangle', i * .10));
    },
    bot() {
      [370, 278, 174].forEach((hz, i) => note(hz, hz * .88, .22, .095, 'triangle', i * .095));
    },
    draw() {
      note(270, 240, .18, .09);
      note(340, 310, .22, .09, 'triangle', .12);
    },
    banner() {
      [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => note(hz, hz * 1.02, .16, .095, 'triangle', i * .055));
      note(261.63, 523.25, .22, .06, 'sine', .02);
    }
  };

  function play(cue) {
    if (enabled && audio) cues[cue]?.();
  }

  function stopCheer() {
    crowdRevision++;
    if (!crowd) return;
    crowd.stop();
    crowd = null;
  }

  function cheer(kind) {
    stopCheer();
    if (!enabled) return;
    const revision = crowdRevision;
    loadClip(kind).then(buffer => {
      if (!enabled || revision !== crowdRevision) return;
      const delay = kind === 'victory' ? .36 : 0;
      const volume = kind === 'victory' ? .64 : .38;
      if (buffer && audio.state === 'running') {
        const source = audio.createBufferSource(), level = audio.createGain();
        source.buffer = buffer;
        level.gain.value = volume;
        source.connect(level).connect(master);
        source.start(audio.currentTime + delay);
        const playing = { stop: () => source.stop() };
        crowd = playing;
        source.onended = () => { if (crowd === playing) crowd = null; };
      } else {
        const player = new Audio(file(kind));
        player.volume = volume;
        const deferred = setTimeout(() => player.play().catch(() => {}), delay * 1000);
        const playing = { stop: () => { clearTimeout(deferred); player.pause(); } };
        crowd = playing;
        player.onended = () => { if (crowd === playing) crowd = null; };
      }
    });
  }

  globalThis.OngAudio = { unlock, play, cheer, stopCheer, setEnabled, get enabled() { return enabled; } };
})();
