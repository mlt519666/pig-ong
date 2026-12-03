import * as T from './vendor/three.module.min.js';

const E = globalThis.OngEngine;
const sphere = new T.SphereGeometry(1, 24, 16);
const up = new T.Vector3(0, 1, 0);
const red = new T.Color('#ff5724');
const marker = new T.Vector3();
const pigScale = 1.3;

function layer(canvas) {
  const element = document.createElement('canvas');
  element.className = 'arena-mesh';
  element.setAttribute('aria-hidden', 'true');
  const renderer = new T.WebGLRenderer({ canvas: element, antialias: true });
  canvas.before(element);
  canvas.classList.add('arena-labels');
  renderer.setClearColor('#e5d5f1');
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene();
  const light = new T.DirectionalLight('#fff4e0', 2.5);
  light.position.set(-380, 650, 250);
  const fill = new T.DirectionalLight('#e4d5ff', .8);
  fill.position.set(400, 270, -300);
  scene.add(new T.HemisphereLight('#fff4fb', '#685279', 2), light, fill);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
  camera.position.set(0, 690, 690);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const pigs = new Map();
  const trailMaterial = new T.MeshBasicMaterial({ color: '#9d61c6', transparent: true, opacity: .38, depthWrite: false });
  const trailGeometry = new T.CircleGeometry(1, 18);
  const trail = new T.InstancedMesh(trailGeometry, trailMaterial, 130);
  const trailPose = new T.Object3D();
  trailPose.rotation.x = -Math.PI / 2;
  trail.frustumCulled = false;
  scene.add(trail);
  let ring, arenaKey, width, height, ratio;

  function arenaMesh(arena) {
    const shape = new T.Shape();
    const size = arena.size || 1;
    for (const [i, p] of arena.points.entries()) {
      shape[i ? 'lineTo' : 'moveTo'](p.x * size * (arena.widthScale || 1), -p.y * size);
    }
    shape.closePath();
    const group = new T.Group();
    const solid = new T.ExtrudeGeometry(shape, { depth: 44, bevelEnabled: true,
      bevelThickness: 3, bevelSize: 3, bevelSegments: 2, curveSegments: 1 });
    const position = solid.getAttribute('position');
    const colors = [];
    const shade = new T.Color();
    for (let i = 0; i < position.count; i++) {
      const value = E.clamp(.86 + position.getY(i) / 2200 + position.getZ(i) / 320, .72, 1);
      shade.setRGB(value, value, value);
      colors.push(shade.r, shade.g, shade.b);
    }
    solid.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    const slab = new T.Mesh(solid, [
      new T.MeshStandardMaterial({ color: '#edb368', roughness: .82, vertexColors: true }),
      new T.MeshStandardMaterial({ color: '#b25282', roughness: .42, vertexColors: true })
    ]);
    slab.rotation.x = -Math.PI / 2;
    slab.position.y = -46;
    group.add(slab);
    const edge = arena.points.map(p => new T.Vector3(p.x * size * (arena.widthScale || 1), 2, p.y * size));
    const accents = new T.LineLoop(new T.BufferGeometry().setFromPoints(edge),
      new T.LineBasicMaterial({ color: '#fff0c5' }));
    group.add(accents);
    const band = new T.LineLoop(new T.BufferGeometry().setFromPoints(edge.map(p =>
      new T.Vector3(p.x * 1.006, -18, p.z * 1.006))),
    new T.LineBasicMaterial({ color: '#f1a9c8' }));
    group.add(band);
    const center = new T.Mesh(new T.RingGeometry(73, 75, 64),
      new T.MeshBasicMaterial({ color: '#9c523d', transparent: true, opacity: .42, side: T.DoubleSide }));
    center.rotation.x = -Math.PI / 2;
    center.position.y = 1.5;
    group.add(center);
    group.userData.edge = edge;
    return group;
  }

  function release(group) {
    group.removeFromParent();
    group.traverse(node => {
      if (node.geometry && node.geometry !== sphere) node.geometry.dispose();
      for (const material of new Set([node.material].flat())) material?.dispose();
    });
  }

  function sculptedRump(shape) {
    const outline = E.rearContour(shape);
    const bands = 16, vertices = [], indices = [];
    for (let band = 0; band <= bands; band++) {
      const angle = Math.PI * band / bands;
      const radius = Math.max(.001, Math.sin(angle));
      for (const p of outline) vertices.push(p.x * radius, Math.cos(angle) * 25, p.y * radius);
    }
    const count = outline.length;
    for (let band = 0; band < bands; band++) {
      for (let i = 0; i < count; i++) {
        const a = band * count + i, b = band * count + (i + 1) % count;
        indices.push(a, b, a + count, b, b + count, a + count);
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }

  function pigMesh(p) {
    const group = new T.Group(), body = new T.Group();
    group.add(body);
    const coat = new T.MeshStandardMaterial({ color: p.coat || p.shape.color, roughness: .39, side: T.DoubleSide });
    const lightPink = new T.MeshStandardMaterial({ color: '#ffbace', roughness: .42 });
    const dark = new T.MeshStandardMaterial({ color: '#512c4b', roughness: .48 });
    function ball(material, x, y, z, rx, ry, rz) {
      const mesh = new T.Mesh(sphere, material);
      mesh.position.set(x, y, z);
      mesh.scale.set(rx, ry, rz);
      body.add(mesh);
      return mesh;
    }
    ball(coat, 0, 27, 0, 30, 23, 24);
    const rump = new T.Mesh(sculptedRump(p.shape), coat);
    rump.position.set(E.rearOffset(p.shape), 25, 0);
    body.add(rump);
    ball(coat, 25, 32, 0, 21, 18, 19);
    ball(lightPink, 42, 30, 0, 9, 10, 12);
    const feet = [];
    for (const side of [-1, 1]) {
      const ear = ball(coat, 17, 48, side * 13, 8, 13, 5);
      ear.rotation.x = side * .55;
      ball(lightPink, 21, 49, side * 14, 4, 8, 3).rotation.x = side * .55;
      ball(dark, 35, 39, side * 14, 2.9, 3.8, 2.8);
      ball(dark, 49, 32, side * 4, 1.8, 2.5, 1.6);
      for (const x of [-19, 17]) feet.push(ball(dark, x, 8, side * 14, 6, 8, 6));
    }
    const tail = [];
    for (let i = 0; i <= 32; i++) {
      const t = i / 32, a = t * 2 * Math.PI * (.75 + p.shape.curl * .52), r = 8 - t * 4.5;
      tail.push(new T.Vector3(E.rearOffset(p.shape) - 25 * p.shape.length - t * 12,
        32 + Math.sin(a) * r, Math.cos(a) * r));
    }
    body.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(tail), 32, 2.3, 6, false), lightPink));
    const shadow = new T.Mesh(new T.CircleGeometry(1, 36), new T.MeshBasicMaterial({
      color: '#603a63', opacity: .2, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1
    }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(43, 23, 1);
    shadow.position.y = 2;
    group.add(shadow);
    if (p.color) {
      const team = new T.Mesh(new T.RingGeometry(32, 35, 36),
        new T.MeshBasicMaterial({ color: p.color, side: T.DoubleSide }));
      team.rotation.x = -Math.PI / 2;
      team.scale.y = .78;
      team.position.y = 2.2;
      group.add(team);
    }
    group.userData = { body, feet, coat, color: coat.color.clone() };
    return group;
  }

  function project(x, y, z) {
    marker.set(x, y, z).project(camera);
    return [(marker.x + 1) * width / 2, (1 - marker.y) * height / 2];
  }

  function paintLabel(ctx, value, x, z, height, color, fontSize) {
    const [sx, sy] = project(x, height, z);
    ctx.font = `800 ${fontSize}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff8e8';
    ctx.strokeText(value, sx, sy);
    ctx.fillStyle = color;
    ctx.fillText(value, sx, sy);
  }

  return function draw(game, time, idle, resultAge) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const key = [game.arena.name, game.arena.size, game.arena.widthScale].join('|');
    const changed = key !== arenaKey;
    if (changed) {
      if (ring) release(ring);
      ring = arenaMesh(game.arena);
      scene.add(ring);
      arenaKey = key;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 1.65);
    if (changed || rect.width !== width || rect.height !== height || ratio !== dpr) {
      width = rect.width;
      height = rect.height;
      ratio = dpr;
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const edge = ring.userData.edge;
      let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
      for (const point of edge) {
        for (const elevation of [-49, 3]) {
          marker.set(point.x, elevation, point.z).applyMatrix4(camera.matrixWorldInverse);
          left = Math.min(left, marker.x);
          right = Math.max(right, marker.x);
          bottom = Math.min(bottom, marker.y);
          top = Math.max(top, marker.y);
        }
      }
      const padding = Math.min(18, Math.max(10, height * .035));
      const scale = Math.min((width - padding * 2) / (right - left + 8),
        (height - padding * 2) / (top - bottom + 8));
      const centerX = (left + right) / 2, centerY = (bottom + top) / 2;
      const halfWidth = width / (2 * scale);
      const halfHeight = Math.max((top - bottom + 8) * height / (2 * (height - padding * 2)),
        height / (2 * scale) * .9);
      camera.left = centerX - halfWidth;
      camera.right = centerX + halfWidth;
      camera.top = centerY + halfHeight;
      camera.bottom = centerY - halfHeight;
      camera.updateProjectionMatrix();
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    light.intensity = 2.45 + Math.sin(time * 1.4) * .16;
    const visible = new Set();
    let trailCount = 0;
    for (const p of game.fighters) {
      const age = p.out ? game.time - p.outAt + resultAge : 0;
      if (age > .5) continue;
      visible.add(p.id);
      const signature = JSON.stringify([p.shape, p.coat, p.color]);
      let model = pigs.get(p.id);
      if (model?.userData.signature !== signature) {
        if (model) release(model);
        model = pigMesh(p);
        model.userData.signature = signature;
        pigs.set(p.id, model);
        scene.add(model);
      }
      const { body, feet, coat, color } = model.userData;
      const speed = Math.min(1, Math.hypot(p.vx || 0, p.vy || 0) / 120);
      const stride = p.gait || 0;
      const hop = (p.boost ? 15 : 1.5) * Math.abs(Math.sin(time * 9)) + speed * 12 * Math.abs(Math.sin(stride));
      const impact = E.clamp(p.impact || 0, 0, 1);
      if (!idle) for (const [i, point] of p.trail.entries()) {
        trailPose.position.set(point.x, 2.3, point.y);
        trailPose.scale.setScalar(6 + i * .65);
        trailPose.updateMatrix();
        trail.setMatrixAt(trailCount++, trailPose.matrix);
      }
      model.position.set(p.x + p.vx * age * .8, 0, idle ? p.y - 65 : p.y + p.vy * age * .8);
      model.scale.setScalar(pigScale);
      model.quaternion.setFromAxisAngle(up, -p.a);
      body.position.y = hop + Math.sin(age * Math.PI * 2) * 22;
      body.rotation.z = Math.sin(stride) * speed * .12 - impact * .13 + age * 6;
      body.rotation.x = Math.sin(time * 3 + p.x * .02) * .035;
      body.scale.set(1 - .17 * impact, 1 + .14 * impact, 1 + .07 * impact);
      feet.forEach((foot, i) => { foot.position.y = 8 + Math.max(0, Math.sin(stride + (i % 2) * Math.PI)) * speed * 6; });
      coat.color.copy(color);
      if (E.frenzyActive(game, p)) coat.color.lerp(red, .22 + .13 * Math.sin(time * 21));
      if (!idle && !p.out && p.name) paintLabel(ctx, p.id === (game.self || 'player') ? '你' : p.name,
        model.position.x, model.position.z, (64 + hop) * pigScale, '#533661', 12);
      if (p.stun) paintLabel(ctx, '✦', p.x, p.y, (83 + hop) * pigScale + Math.sin(time * 9) * 4, '#c28712', 17);
      else if (p.exhausted && !p.out) paintLabel(ctx, '💧', p.x, p.y, (77 + hop) * pigScale, '#368baa', 13);
    }
    for (const [id, model] of pigs) {
      if (!visible.has(id)) { release(model); pigs.delete(id); }
    }
    trail.count = trailCount;
    if (trailCount) trail.instanceMatrix.needsUpdate = true;
    for (const effect of game.effects) {
      const age = 1 - effect.life / effect.max;
      ctx.globalAlpha = 1 - age * .8;
      if (effect.kind === 'fart') {
        for (const offset of [-.48, -.22, 0, .22, .48]) {
          const radius = 25 + 107 * age;
          const [x, y] = project(effect.x + Math.cos(effect.a + offset) * radius, 12 + age * 22,
            effect.y + Math.sin(effect.a + offset) * radius);
          ctx.fillStyle = '#a7c45d';
          ctx.beginPath();
          ctx.ellipse(x, y, 7 + age * 10, 3 + age * 7, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      paintLabel(ctx, effect.kind === 'fart' ? '噗～' : 'ONG!', effect.x, effect.y, 50 + age * 45, '#784465', 19);
    }
    ctx.globalAlpha = 1;
    renderer.render(scene, camera);
  };
}

const renderers = new WeakMap();
globalThis.OngArena3D = (canvas, game, time, idle, resultAge) => {
  if (!renderers.has(canvas)) {
    try { renderers.set(canvas, layer(canvas)); }
    catch { renderers.set(canvas, null); }
  }
  const draw = renderers.get(canvas);
  if (!draw) return false;
  draw(game, time, idle, resultAge);
  return true;
};
