// Short synthesized cues keep the game playable offline without audio assets.
(() => {
  let audio, master, enabled = true;
  try { enabled = localStorage.getItem('pig-ong-audio') !== 'off'; } catch { /* Audio still works. */ }

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!enabled || !Audio) return;
    if (!audio) {
      audio = new Audio();
      master = audio.createGain();
      master.gain.value = .72;
      master.connect(audio.destination);
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }

  function setEnabled(value) {
    enabled = value;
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
    }
  };

  function play(cue) {
    if (enabled && audio) cues[cue]?.();
  }

  globalThis.OngAudio = { unlock, play, setEnabled, get enabled() { return enabled; } };
})();
