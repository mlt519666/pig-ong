(() => {
  const { rearContour, rearOffset } = OngEngine;
  const ink = '#342440';
  const TAU = Math.PI * 2;

  function oval(c, x, y, rx, ry, fill, stroke = null, width = 2.6, rotation = 0) {
    c.beginPath();
    c.ellipse(x, y, rx, ry, rotation, 0, TAU);
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = width;
      c.stroke();
    }
  }

  function volume(c, x, y, radius, color, heading = 0) {
    const dx = Math.cos(heading + 2.3) * radius * .34;
    const dy = -Math.sin(heading + 2.3) * radius * .34;
    const shade = c.createRadialGradient(x + dx, y + dy, radius * .06, x, y, radius);
    shade.addColorStop(0, '#fff5df');
    shade.addColorStop(.32, color);
    shade.addColorStop(.75, color);
    shade.addColorStop(1, '#69435f');
    return shade;
  }

  function line(c, points, color, width) {
    c.beginPath();
    c.moveTo(...points[0]);
    points.slice(1).forEach(p => c.lineTo(...p));
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = c.lineJoin = 'round';
    c.stroke();
  }

  function label(c, value, x, y, size, fill, stroke = null) {
    c.font = '900 ' + size + 'px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 4;
      c.lineJoin = 'round';
      c.strokeText(value, x, y);
    }
    c.fillStyle = fill;
    c.fillText(value, x, y);
  }

  function rearPath(c, contour, offset, scale) {
    const points = contour.map(({ x, y }) => ({
      x: offset + x * scale, y: y * scale
    }));
    const last = points[points.length - 1];
    c.beginPath();
    c.moveTo((last.x + points[0].x) / 2, (last.y + points[0].y) / 2);
    points.forEach((p, i) => {
      const next = points[(i + 1) % points.length];
      c.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
    });
    c.closePath();
  }

  function drawPig(c, p, time, editing = false, matchTime = 0) {
    const offset = rearOffset(p.shape);
    const color = p.coat || (p.color && OngEngine.COATS[p.team]) || p.shape.color;
    const mark = p.mark || (p.color && OngEngine.MARKS[p.team]);
    const j = Math.sin(time * 35) * p.wobble;
    const speed = Math.hypot(p.vx || 0, p.vy || 0);
    const motion = Math.min(1, speed / 115);
    const stride = Math.sin(p.gait || 0) * motion;
    const impact = p.impact || 0;
    const squish = 1 - .075 * impact;
    const spring = OngEngine.rumpSpring(p, matchTime);
    c.save();
    c.translate(p.x + 3, p.y + 7);
    c.rotate(p.a);
    const shadow = c.createRadialGradient(-1, 0, 0, -1, 0, 49);
    shadow.addColorStop(0, '#35214368');
    shadow.addColorStop(1, '#35214300');
    c.scale(1, .58);
    oval(c, -1, 0, 53, 49, shadow);
    c.restore();
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.a);
    c.scale(squish, 1 - .035 * impact);
    oval(c, 2, 0, 28, 27, volume(c, 2, 0, 29, color, p.a), ink);
    for (const side of [-1, 1]) {
      oval(c, 8 + side * stride * 8, side * (23 - Math.max(0, side * stride) * 2.6),
        8, 5, '#865469', ink, 2, side * (.35 + stride * .24));
    }
    const outfit = OngEngine.OUTFITS[p.shape.outfit];
    if (outfit) {
      const waist = p.shape.outfit === 'ribbon' ? 8 : 17;
      oval(c, 4, 0, waist, 27, volume(c, 4, 0, 23, outfit.color, p.a), ink, 1.8);
      line(c, [[7, -24], [12, -13], [12, 13], [7, 24]], outfit.accent, 2.5);
      if (p.shape.outfit === 'garden') {
        oval(c, 9, 0, 5, 6, outfit.accent, ink, 1);
      } else if (p.shape.outfit === 'star') {
        label(c, '✦', 3, 0, 15, outfit.accent);
      } else if (p.shape.outfit === 'sailor') {
        line(c, [[12, -9], [5, 0], [12, 9]], outfit.accent, 2.2);
      }
    }
    const rump = 25 * p.shape.width;
    rearPath(c, rearContour(p.shape), offset, spring?.scale ?? 1);
    c.fillStyle = volume(c, offset, 0, Math.max(rump * 1.16, 30 * p.shape.length), color, p.a);
    c.fill();
    c.strokeStyle = editing ? '#7442ab' : ink;
    c.lineWidth = 2.6;
    c.stroke();
    c.save();
    c.clip();
    oval(c, offset - 4, -rump * .35, rump * .57, rump * .50, '#fffbec44');
    c.beginPath();
    c.moveTo(offset - rump * .77, -1);
    c.quadraticCurveTo(offset - rump * .44, 0, offset - rump * .77, 5);
    c.strokeStyle = '#842e565e';
    c.lineWidth = 2;
    c.stroke();
    const curl = p.shape.curl;
    const spiral = Array.from({ length: 40 }, (_, n) => {
      const t = n / 39;
      const a = t * TAU * (.65 + curl * .63);
      const r = (1 - t * .74) * (6 + curl * 2);
      return [offset - rump * .49 + Math.cos(a) * r, Math.sin(a) * r + j * 2];
    });
    line(c, spiral, '#882953', 2.4);
    c.restore();
    oval(c, 24, 0, 20, 20, volume(c, 24, 0, 21, color, p.a), ink);
    for (const side of [-1, 1]) {
      const earAngle = side * (.55 + stride * .22 + impact * .3);
      oval(c, 18, side * 13, 8, 6, volume(c, 18, side * 13, 9, color, p.a), ink, 2.1, earAngle);
      oval(c, 18, side * 13, 4, 2, '#7a355d55', null, 0, earAngle);
      const blink = !editing && (time + p.x * .018) % 4.6 > 4.47;
      oval(c, 29, side * 9, 2.2, blink || impact > .72 ? .9 : 2.9, ink);
      oval(c, 26, side * 13, 3.5, 2.4, '#f26c945e');
    }
    oval(c, 38, 0, 8, 9, volume(c, 38, 0, 10, '#ffc5cf', p.a), ink, 2);
    for (const side of [-1, 1]) oval(c, 40, side * 3, 1.3, 1.6, '#76394d');
    const crown = OngEngine.CROWNS[p.shape.crown === true ? "gold" : p.shape.crown];
    if (crown) {
      ring(c, [{ x: 15, y: 6 }, { x: 13, y: -10 }, { x: 21, y: -6 },
        { x: 26, y: -14 }, { x: 31, y: -6 }, { x: 38, y: -10 }, { x: 35, y: 6 }],
      1, 1, crown.color, '#7e472d', 2);
      oval(c, 26, 0, 2.7, 3.1, crown.gem, '#7e472d', .8);
    }
    if (mark) {
      oval(c, offset + 6, 0, 8, 8, '#fff8f1', ink, 1.1);
      label(c, mark, offset + 6, .5, 11, p.color);
    }
    c.restore();
    if (p.stun > 0) {
      for (let i = 0; i < 3; i++) {
        const a = time * 6 + i * TAU / 3;
        label(c, '✦', p.x + Math.cos(a) * 25, p.y - 37 + Math.sin(a) * 7, 21, '#ffdd57', ink);
      }
    } else if (p.exhausted && !p.out) {
      oval(c, p.x + 24, p.y - 28 - Math.sin(time * 4) * 3, 3, 5, '#a9e0ff', '#4488a5', 1.15, .38);
    }
  }

  function ring(c, points, scale, stretch, fill, stroke, width = 2, yOffset = 0) {
    c.beginPath();
    points.forEach(({ x, y }, i) => {
      if (i === 0) c.moveTo(x * scale * stretch, y * scale + yOffset);
      else c.lineTo(x * scale * stretch, y * scale + yOffset);
    });
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = width;
      c.lineJoin = 'round';
      c.stroke();
    }
  }

  const dotPatterns = new WeakMap();
  function arena(canvas, game, time, idle = true, resultAge = 0) {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const c = canvas.getContext('2d');
    const w = width / ratio, h = height / ratio;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (!dotPatterns.has(c)) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 22;
      const dots = tile.getContext('2d');
      dots.fillStyle = '#d9c4f3';
      dots.fillRect(0, 0, 22, 22);
      oval(dots, 12, 12, 1.2, 1.2, '#6e43a23a');
      dotPatterns.set(c, c.createPattern(tile, 'repeat'));
    }
    c.fillStyle = dotPatterns.get(c) || '#d9c4f3';
    c.fillRect(0, 0, w, h);
    const points = game.arena.points;
    const arenaSize = game.arena.size || 1;
    const stretch = game.arena.widthScale || 1;
    const edgeX = Math.max(...points.map(p => Math.abs(p.x))) * 1.035 * arenaSize * stretch + 4;
    const edgeY = Math.max(...points.map(p => Math.abs(p.y))) * 1.035 * arenaSize + 25;
    const gutter = Math.min(12, w * .12, h * .12);
    const scaleX = (w / 2 - gutter) / edgeX;
    const scaleY = (h / 2 - gutter) / edgeY;
    const scale = Math.min(scaleX, scaleY);
    c.translate(w / 2, h / 2 - 4);
    const wide = w > h && game.arena.widthScale !== undefined;
    c.scale(wide ? scaleX : scale, wide ? scaleY : scale);
    ring(c, points, 1.045 * arenaSize, stretch, '#50316954', null, 0, 23);
    const rim = c.createLinearGradient(0, -edgeY, 0, edgeY);
    rim.addColorStop(0, '#fff0f6');
    rim.addColorStop(.52, '#f6a6c8');
    rim.addColorStop(1, '#9b547d');
    ring(c, points, 1.035 * arenaSize, stretch, '#884668', ink, 4, 17);
    ring(c, points, 1.035 * arenaSize, stretch, rim, ink, 4, 10);
    ring(c, points, 1.035 * arenaSize, stretch, rim, ink, 4);
    const floor = c.createLinearGradient(-edgeX * .4, -edgeY, edgeX * .35, edgeY);
    floor.addColorStop(0, '#fff2c5');
    floor.addColorStop(.5 + Math.sin(time * 1.25) * .1, '#f7daad');
    floor.addColorStop(1, '#dfaa76');
    ring(c, points, arenaSize, stretch, floor, '#fff1cf', 5);
    c.save();
    c.setLineDash([9, 9]);
    ring(c, points, .94 * arenaSize, stretch, '#ffffff00', '#a36a5868');
    c.restore();
    oval(c, 0, 0, 174 * arenaSize * stretch, 174 * arenaSize, '#f7d79b', '#ad6c4a39', 2);
    oval(c, 0, 0, 58, 58, '#f5cd8e', '#ad6c4a39', 2);
    oval(c, 0, 0, 34, 23, '#eead7a8f');
    for (const x of [-11, 11]) oval(c, x, 0, 4, 7, '#b77d5780');
    points.filter((_, i) => i % Math.max(1, Math.floor(points.length / 12)) === 0)
      .forEach(({ x, y }, i) => label(c, i % 3 === 0 ? '✸' : '·', x * .84 * arenaSize * stretch, y * .84 * arenaSize,
        i % 3 === 0 ? 25 : 20, '#ae735a77'));
    for (const p of [...game.fighters].sort((a, b) => a.y - b.y)) {
      if (p.demoHidden) continue;
      const outAge = p.out ? p.fallAge ?? game.time - p.outAt + resultAge : 0;
      if (p.out && outAge > .9) continue;
      p.trail.forEach((point, i) => {
        c.globalAlpha = (i + 1) / p.trail.length * .3;
        oval(c, point.x, point.y, 22, 22, '#965cdf');
      });
      c.globalAlpha = p.out ? Math.min(1, Math.max(0, (.9 - outAge) / .2)) : 1;
      if (idle) drawPig(c, { ...p, x: p.x * (1 + stretch * .22), y: -120, wobble: .28 }, time);
      else {
        if (p.color) oval(c, p.x, p.y + 9, 43, 28, '#fff7e370', p.color, p.id === game.self ? 7 : 4);
        const pose = p.out ? { ...p, x: p.x + p.vx * outAge * .86,
          y: p.y + p.vy * outAge * .86 - Math.sin(outAge * Math.PI * 2) * 22,
          a: p.a + outAge * 7 } : p;
        drawPig(c, p.demoLift || p.demoRoll
          ? { ...pose, y: pose.y - (p.demoLift || 0), a: pose.a + (p.demoRoll || 0) }
          : pose, time, false, (game.visualTime ?? game.time) + resultAge);
        if (!p.out && Number.isFinite(p.demoScore)) {
          label(c, String(p.demoScore), p.x, p.y - 40 - (p.demoLift || 0), Math.max(18, 14 / scale), '#623292', '#fff4e0');
        } else if (p.color && !p.out && OngEngine.teamLabel(game, p) !== '你') {
          const size = Math.max(15, 9 / scale);
          label(c, p.id === game.self ? '你' : Array.from(p.name).slice(0, 12).join(''),
            p.x, p.y + 41, size, p.color, '#fff4e0');
        }
      }
      const teamLabel = !idle && !p.out && OngEngine.teamLabel(game, p);
      if (teamLabel) label(c, teamLabel, p.x, p.y - 57, Math.max(17, 11 / scale), '#22745d', '#fff4e0');
      c.globalAlpha = 1;
    }
    for (const e of game.effects) {
      const progress = 1 - e.life / e.max;
      c.save();
      c.globalAlpha = 1 - progress * .9;
      if (e.kind === 'fart') {
        c.translate(e.x, e.y);
        c.rotate(e.a);
        c.beginPath();
        c.moveTo(0, 0);
        c.arc(0, 0, 145, -.75, .75);
        c.closePath();
        c.fillStyle = '#a6c74b50';
        c.fill();
        for (let i = 0; i < 5; i++) {
          const x = 15 + progress * 107 + (i % 3) * 8;
          const y = (i - 2) * x * .24;
          oval(c, x, y, 13 + i * 2, 11 + progress * 7, '#c4de6c', '#617427', 2);
        }
        label(c, '噗～', 56, 0, 23, '#effaba', '#49601b');
      } else label(c, 'ONG!', e.x, e.y - 17 - progress * 30, 22 + progress * 7, '#fef0af', ink);
      c.restore();
    }
  }

  function portrait(canvas, shape, editing = false) {
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, canvas.width, canvas.height);
    const left = Math.min(...rearContour(shape).map(point => point.x + rearOffset(shape)));
    const scale = editing ? 3.05 : Math.min(shape.outline ? 1.15 : 1.63,
      (canvas.width - 12) / (2 * Math.max(55, Math.abs(left) + 9)), (canvas.height - 10) / 67);
    const x = editing ? canvas.width * .55 : canvas.width / 2, y = canvas.height / 2;
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    drawPig(c, { x: 0, y: 0, a: 0, shape, wobble: 0, stun: 0 }, 0, editing);
    c.restore();
    return { x, y, scale };
  }

  globalThis.OngView = { arena, portrait };
})();
