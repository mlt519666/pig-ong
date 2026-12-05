import * as T from './vendor/three.module.min.js';

const E = globalThis.OngEngine;
const sphere = new T.SphereGeometry(1, 18, 12);
const up = new T.Vector3(0, 1, 0);
const red = new T.Color('#ff5724');
const marker = new T.Vector3();
const pigScale = E.PIG_SCALE;

function release(group) {
  group.removeFromParent();
  const materials = new Set();
  group.traverse(node => {
    if (node.isInstancedMesh) node.dispose();
    if (node.geometry && node.geometry !== sphere) node.geometry.dispose();
    for (const material of [node.material].flat()) if (material) materials.add(material);
  });
  for (const material of materials) material.dispose();
}

function sculptedRump(outline) {
  const bands = 16, vertices = [], indices = [];
  for (let band = 0; band <= bands; band++) {
    const angle = Math.PI * band / bands;
    const radius = Math.max(.001, Math.sin(angle));
    const height = Math.cos(angle);
    for (const p of outline) {
      const rear = Math.max(0, -Math.cos(p.a));
      const center = Math.max(0, 1 - Math.abs(Math.sin(p.a)) * 4.8);
      // A shallow groove between the two cheeks, with the sculpted outline underneath.
      const notch = E.cheekNotch(p.a) * radius;
      const lift = rear * (1 - center) * 8 * radius;
      vertices.push(p.x * radius + notch,
        height * (height > 0 ? 38 : 25) + lift, p.y * radius);
    }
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
  const batches = new Map([[coat, []], [lightPink, []], [dark, []]]);
  function ball(material, x, y, z, rx, ry, rz) {
    const pose = new T.Object3D();
    pose.position.set(x, y, z);
    pose.scale.set(rx, ry, rz);
    batches.get(material).push(pose);
    return pose;
  }
  ball(coat, 0, 27, 0, 30, 23, 24);
  const outline = E.rearContour(p.shape);
  const hip = new T.Group();
  const hipX = E.rearOffset(p.shape) + 10;
  hip.position.set(hipX, 30, 0);
  hip.matrixAutoUpdate = false;
  hip.updateMatrix();
  const rump = new T.Mesh(sculptedRump(outline), coat);
  rump.position.x = -10;
  hip.add(rump);
  body.add(hip);
  ball(coat, 25, 32, 0, 21, 18, 19);
  ball(lightPink, 42, 30, 0, 9, 10, 12);
  for (const side of [-1, 1]) {
    const ear = ball(coat, 17, 48, side * 13, 8, 13, 5);
    ear.rotation.x = side * .55;
    ball(lightPink, 21, 49, side * 14, 4, 8, 3).rotation.x = side * .55;
    ball(dark, 35, 39, side * 14, 2.9, 3.8, 2.8);
    ball(dark, 49, 32, side * 4, 1.8, 2.5, 1.6);
  }
  const outfit = E.OUTFITS[p.shape.outfit];
  if (outfit) {
    const cloth = new T.MeshStandardMaterial({ color: outfit.color, roughness: .82 });
    const trim = new T.MeshStandardMaterial({ color: outfit.accent, roughness: .73 });
    batches.set(cloth, []);
    batches.set(trim, []);
    ball(cloth, 4, 29, 0, p.shape.outfit === 'ribbon' ? 10 : 20, 24.1, 24.7);
    for (const side of [-1, 1]) {
      ball(trim, 10, 34, side * 22.3, 3.5, 11, 3).rotation.z = -.36;
      if (p.shape.outfit === 'garden' || p.shape.outfit === 'star')
        ball(trim, -3, 35, side * 24, 3, 3, 1.8);
      if (p.shape.outfit === 'astronaut') {
        ball(cloth, -5, 35, side * 21, 12, 13, 6);
        ball(trim, 28, 36, side * 17, 11, 9, 4);
      }
      if (p.shape.outfit === 'racer') {
        ball(trim, -4, 31, side * 23, 11, 4, 3);
        ball(cloth, 16, 19, side * 19, 7, 6, 7);
      }
      if (p.shape.outfit === 'explorer') {
        ball(trim, 2, 27, side * 23, 8, 8, 5);
        ball(cloth, -3, 41, side * 17, 11, 7, 7);
      }
    }
    if (p.shape.outfit === 'dragon') {
      const spikes = new T.InstancedMesh(new T.ConeGeometry(5, 12, 4), trim, 3);
      const pose = new T.Object3D();
      for (let index = 0; index < 3; index++) {
        pose.position.set(7 - 10 * index, 52 - index * 2, 0);
        pose.updateMatrix();
        spikes.setMatrixAt(index, pose.matrix);
      }
      body.add(spikes);
    }
    if (p.shape.outfit === 'star') {
      const cape = new T.Mesh(new T.ConeGeometry(15, 35, 16, 1, true, 0, Math.PI * 1.55), cloth);
      cape.rotation.set(Math.PI * .34, 0, -Math.PI * .43);
      cape.position.set(-12, 44, 0);
      cloth.side = T.DoubleSide;
      body.add(cape);
    }
  }
  const crown = E.CROWNS[p.shape.crown === true ? 'gold' : p.shape.crown];
  if (crown) {
    const band = new T.MeshStandardMaterial({ color: crown.color, metalness: .38, roughness: .35 });
    const gem = new T.MeshStandardMaterial({ color: crown.gem, roughness: .28 });
    const base = new T.Mesh(new T.CylinderGeometry(10, 8, 5, 14), band);
    base.position.set(26, 52, 0);
    body.add(base);
    const flower = p.shape.crown === 'blossom', crystal = p.shape.crown === 'crystal';
    const points = new T.InstancedMesh(flower ? sphere : crystal ? new T.OctahedronGeometry(1) :
      new T.ConeGeometry(3.6, 8, 4), band, crown.points);
    const jewels = new T.InstancedMesh(new T.OctahedronGeometry(2.6), gem, crown.points);
    const pose = new T.Object3D();
    for (let index = 0; index < crown.points; index++) {
      const angle = index * Math.PI * 2 / crown.points;
      const x = Math.cos(angle), z = Math.sin(angle);
      pose.position.set(26 + 8 * x, 56, 8 * z);
      pose.rotation.y = -angle;
      pose.scale.set(flower ? 4 : crystal ? 3 : 1, flower ? 3.2 : crystal ? 7 : 1, flower ? 4 : crystal ? 3 : 1);
      pose.updateMatrix();
      points.setMatrixAt(index, pose.matrix);
      pose.position.set(26 + 10 * x, flower ? 57 : 54, 10 * z);
      pose.scale.setScalar(1);
      pose.updateMatrix();
      jewels.setMatrixAt(index, pose.matrix);
    }
    body.add(points, jewels);
  }
  for (const [material, poses] of batches) {
    const batch = new T.InstancedMesh(sphere, material, poses.length);
    poses.forEach((pose, index) => {
      pose.updateMatrix();
      batch.setMatrixAt(index, pose.matrix);
    });
    body.add(batch);
  }
  const feet = new T.InstancedMesh(sphere, dark, 4);
  feet.instanceMatrix.setUsage(T.DynamicDrawUsage);
  feet.frustumCulled = false;
  poseFeet(feet, 0, new T.Object3D());
  body.add(feet);
  const tail = [];
  const tailAnchor = p.shape.outline
    ? outline.reduce((back, point) => point.x < back.x ? point : back) : outline[Math.floor(outline.length / 2)];
  for (let i = 0; i <= 32; i++) {
    const point = E.tailPosition(p.shape, tailAnchor, i / 32);
    tail.push(new T.Vector3(point.x, point.height, point.y));
  }
  const tailMesh = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(tail), 32, 2.3, 6, false), lightPink);
  hip.add(tailMesh);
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
  group.userData = { body, hip, rump, tailMesh, tailTuck: 1, feet, coat, color: coat.color.clone() };
  group.scale.setScalar(pigScale);
  return group;
}

function poseFeet(feet, lift, pose) {
  if (feet.userData.lift !== undefined && Math.abs(feet.userData.lift - lift) <= .04) return;
  feet.userData.lift = lift;
  pose.scale.set(6, 8, 6);
  for (let i = 0; i < 4; i++) {
    pose.position.set(i % 2 ? 17 : -19, 8 + Math.max(0, i % 2 ? -lift : lift), i < 2 ? -14 : 14);
    pose.updateMatrix();
    feet.setMatrixAt(i, pose.matrix);
  }
  feet.instanceMatrix.needsUpdate = true;
}

function wardrobePreview(container) {
  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(320, 160, false);
  renderer.setClearColor('#f2e0f4');
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', '猪猪衣装与皇冠的三维预览');
  container.prepend(renderer.domElement);
  const scene = new T.Scene();
  const light = new T.DirectionalLight('#fff4e0', 2.6);
  light.position.set(90, 140, 110);
  scene.add(light, new T.HemisphereLight('#fff4fb', '#685279', 2.3));
  const camera = new T.OrthographicCamera(-160, 160, 80, -80, 1, 1000);
  let model, signature;
  return (shape, angle) => {
    const next = JSON.stringify(shape);
    if (next !== signature) {
      if (model) release(model);
      model = pigMesh({ shape });
      scene.add(model);
      model.updateMatrixWorld();
      const bounds = new T.Box3().setFromObject(model).getBoundingSphere(new T.Sphere());
      camera.zoom = 74 / bounds.radius;
      camera.position.copy(bounds.center).add(new T.Vector3(235, 175, 390));
      camera.lookAt(bounds.center);
      camera.updateProjectionMatrix();
      signature = next;
    }
    model.rotation.y = angle * Math.PI / 180;
    renderer.render(scene, camera);
  };
}

const previews = new WeakMap();
globalThis.OngWardrobe3D = (container, shape, angle) => {
  if (!previews.has(container)) {
    try { previews.set(container, wardrobePreview(container)); }
    catch { previews.set(container, null); }
  }
  const draw = previews.get(container);
  if (!draw) return false;
  draw(shape, angle);
  return true;
};

function layer(canvas) {
  const element = document.createElement('canvas');
  element.className = 'arena-mesh';
  element.setAttribute('aria-hidden', 'true');
  const touchScreen = matchMedia('(pointer: coarse)').matches;
  const qualityLimit = touchScreen ? .86 : 1;
  const renderer = new T.WebGLRenderer({ canvas: element, antialias: !touchScreen, powerPreference: 'high-performance' });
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
  let ring, width, height, ratio, sceneRatio;
  let arenaName, arenaSize, arenaStretch;
  let viewWidth = 0, viewHeight = 0;
  const measure = () => {
    viewWidth = canvas.clientWidth;
    viewHeight = canvas.clientHeight;
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(canvas);
  let quality = qualityLimit, lastDraw = 0, samples = 0, slowFrames = 0, stableWindows = 0;
  const visible = new Set();
  const footPose = new T.Object3D();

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

  return function draw(game, time, idle, resultAge, active) {
    if (viewWidth < 2 || viewHeight < 2) return;
    const elapsed = time - lastDraw;
    lastDraw = active ? time : 0;
    if (active && elapsed > 0 && elapsed < .15) {
      samples++;
      if (elapsed > .023) slowFrames++;
      if (samples === 24) {
        stableWindows = slowFrames <= 2 ? stableWindows + 1 : 0;
        if (slowFrames >= 9) quality = Math.max(touchScreen ? .60 : .70, quality - .13);
        if (stableWindows >= 5) {
          quality = Math.min(qualityLimit, quality + .06);
          stableWindows = 0;
        }
        samples = slowFrames = 0;
      }
    } else if (!active) {
      samples = slowFrames = stableWindows = 0;
    }
    const changed = game.arena.name !== arenaName || game.arena.size !== arenaSize ||
      game.arena.widthScale !== arenaStretch;
    if (changed) {
      if (ring) release(ring);
      ring = arenaMesh(game.arena);
      scene.add(ring);
      ({ name: arenaName, size: arenaSize, widthScale: arenaStretch } = game.arena);
    }
    const dpr = Math.min(window.devicePixelRatio || 1, touchScreen ? 1.25 : 1.5);
    const gpuRatio = Math.min(dpr, Math.sqrt(1500000 / (viewWidth * viewHeight))) * quality;
    const resized = width !== viewWidth || height !== viewHeight;
    if (resized || sceneRatio !== gpuRatio) {
      sceneRatio = gpuRatio;
      renderer.setDrawingBufferSize(viewWidth, viewHeight, sceneRatio);
    }
    if (resized || ratio !== dpr) {
      width = viewWidth;
      height = viewHeight;
      ratio = dpr;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    if (resized || changed) {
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
      const padding = Math.min(18, Math.max(10, height * .035), width / 4, height / 4);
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
    visible.clear();
    const tucked = E.tailsToTuck(game.fighters.filter(p => !p.demoHidden && !p.demoScale));
    let trailCount = 0;
    for (const p of game.fighters) {
      if (p.demoHidden) continue;
      const age = p.out ? p.fallAge ?? game.time - p.outAt + resultAge : 0;
      if (age > .9) continue;
      visible.add(p.id);
      let model = pigs.get(p.id);
      if (!model || model.userData.shape !== p.shape || model.userData.coatValue !== p.coat ||
        model.userData.teamColor !== p.color) {
        const signature = JSON.stringify([p.shape, p.coat, p.color]);
        if (model?.userData.signature !== signature) {
          if (model) release(model);
          model = pigMesh(p);
          model.userData.signature = signature;
          pigs.set(p.id, model);
          scene.add(model);
        }
        model.userData.shape = p.shape;
        model.userData.coatValue = p.coat;
        model.userData.teamColor = p.color;
      }
      const { body, hip, rump, tailMesh, feet, coat, color } = model.userData;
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
      const flight = age;
      const radial = Math.max(1, Math.hypot(p.x, p.y));
      model.position.set(p.x + p.vx * flight * .8 + p.x / radial * flight * 45,
        p.out ? 14 * Math.sin(Math.min(1, age / .3) * Math.PI) - 210 * age * age : 0,
        idle ? p.y - 65 : p.y + p.vy * flight * .8 + p.y / radial * flight * 45);
      model.quaternion.setFromAxisAngle(up, -p.a);
      if (p.demoScale !== model.userData.demoScale) {
        model.scale.setScalar(pigScale * (p.demoScale || 1));
        model.userData.demoScale = p.demoScale;
      }
      const spring = E.rumpSpring(p, (game.visualTime ?? game.time) + resultAge);
      const wave = spring?.wave ?? 0;
      const rebound = spring?.rebound ?? 0;
      body.position.y = hop + rebound * 9 + (p.demoLift || 0);
      body.rotation.z = age * 7.5 + (p.demoRoll || 0);
      body.rotation.x = p.out ? age * 2.5 : 0;
      body.scale.set(1, 1 + .18 * impact, 1);
      const rumpScale = spring?.scale ?? 1;
      rump.scale.set(rumpScale, 1, rumpScale);
      hip.position.y = 30 + wave * 15 + rebound * 10;
      hip.scale.y = 1 + wave * .56;
      hip.updateMatrix();
      // Give the near and far cheeks different lift without spreading the solid footprint.
      hip.matrix.elements[1] = (spring?.along || 0) * wave * .50;
      hip.matrix.elements[9] = (spring?.side || 0) * wave * .65;
      const tuck = tucked.has(p.id) ? .1 : Math.min(1, model.userData.tailTuck + .16);
      model.userData.tailTuck = tuck;
      tailMesh.position.x = (rumpScale - 1) * 10;
      tailMesh.scale.set(tuck * rumpScale, 1, tuck * rumpScale);
      poseFeet(feet, Math.sin(stride) * speed * 6, footPose);
      coat.color.copy(color);
      if (!game.keepCoat && E.frenzyActive(game, p)) coat.color.lerp(red, .22 + .13 * Math.sin(time * 21));
      const teamLabel = !idle && !p.out && E.teamLabel(game, p);
      if (!p.out && Number.isFinite(p.demoScore)) paintLabel(ctx, String(p.demoScore),
        model.position.x, model.position.z, (73 + hop + (p.demoLift || 0)) * pigScale * p.demoScale, '#623292', 18);
      else if (!idle && !p.out && p.name && teamLabel !== '你') paintLabel(ctx, !teamLabel && p.id === (game.self || 'player') ? '你' : p.name,
        model.position.x, model.position.z, (64 + hop) * pigScale, '#533661', 12);
      if (teamLabel) paintLabel(ctx, teamLabel, model.position.x, model.position.z,
        (teamLabel === '你' ? 64 + hop : 87 + hop) * pigScale, '#22745d', 15);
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
      } else if (effect.kind === 'hit' && age < .76) {
        const [x, y] = project(effect.x, 20 + age * 18, effect.y);
        ctx.strokeStyle = '#fff1c9';
        ctx.lineWidth = 1 + (1 - age) * 3;
        ctx.beginPath();
        ctx.ellipse(x, y, 6 + age * 25, 4 + age * 15, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      paintLabel(ctx, effect.kind === 'fart' ? '噗～' : 'ONG!', effect.x, effect.y, 50 + age * 45, '#784465', 19);
    }
    ctx.globalAlpha = 1;
    renderer.render(scene, camera);
  };
}

const renderers = new WeakMap();
globalThis.OngArena3D = (canvas, game, time, idle, resultAge, active) => {
  if (!renderers.has(canvas)) {
    try { renderers.set(canvas, layer(canvas)); }
    catch { renderers.set(canvas, null); }
  }
  const draw = renderers.get(canvas);
  if (!draw) return false;
  draw(game, time, idle, resultAge, active);
  return true;
};
