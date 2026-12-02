// Synthetic arena cues and prerecorded Cantonese crowd clips share the mute control.
(() => {
  let audio, master, enabled = true;
  let voice = null, voiceRevision = 0;
  const buffers = new Map();
  const lines = {
    fight: [
      ['fight-1', '頂～～佢呀！頂～～佢呀！'],
      ['fight-2', '出力呀！擰個屁股，頂佢呀！'],
      ['fight-3', '企定啲……抖一抖。再嚟過！']
    ],
    victory: [
      ['win-1', '嘩！你隻豬仔，真係好犀利呀！'],
      ['win-2', '掂呀！一嘢頂佢出界！'],
      ['win-3', '靚呀！呢鋪打得好正呀！']
    ]
  };
  const lineIndex = { fight: 0, victory: 0 };
  const file = id => 'voices/' + id + '.mp3';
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
      master.connect(audio.destination);
      for (const [id] of [...lines.fight, ...lines.victory]) loadClip(id);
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

  function stopCheer() {
    voiceRevision++;
    if (!voice) return;
    voice.stop();
    voice = null;
  }

  function cheer(kind) {
    const choices = lines[kind];
    const [id, caption] = choices[lineIndex[kind]++ % choices.length];
    stopCheer();
    const revision = voiceRevision;
    if (enabled) loadClip(id).then(buffer => {
      if (!enabled || revision !== voiceRevision) return;
      const delay = kind === 'victory' ? .36 : 0;
      if (buffer && audio.state === 'running') {
        const source = audio.createBufferSource(), level = audio.createGain();
        source.buffer = buffer;
        level.gain.value = .87;
        source.connect(level).connect(master);
        source.start(audio.currentTime + delay);
        voice = { stop: () => source.stop() };
      } else {
        const player = new Audio(file(id));
        player.volume = .68;
        const deferred = setTimeout(() => player.play().catch(() => {}), delay * 1000);
        voice = { stop: () => { clearTimeout(deferred); player.pause(); } };
      }
    });
    return caption;
  }

  globalThis.OngAudio = { unlock, play, cheer, stopCheer, setEnabled, get enabled() { return enabled; } };
})();
