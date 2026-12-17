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

function createWardrobeBackdrop() {
  const box = document.createElement('canvas');
  box.width = 320;
  box.height = 196;
  const c = box.getContext('2d');
  const wall = c.createLinearGradient(0, 0, 320, 196);
  wall.addColorStop(0, '#dfc9f2');
  wall.addColorStop(.5, '#f4e5fa');
  wall.addColorStop(1, '#e2cbf4');
  c.fillStyle = wall;
  c.fillRect(0, 0, 320, 196);

  const floor = c.createLinearGradient(0, 132, 0, 196);
  floor.addColorStop(0, 'rgba(246, 224, 250, 0)');
  floor.addColorStop(.45, 'rgba(255, 228, 244, 0.55)');
  floor.addColorStop(1, 'rgba(225, 192, 242, 0.85)');
  c.fillStyle = floor;
  c.fillRect(0, 132, 320, 64);

  c.save();
  c.beginPath();
  c.moveTo(106, 0);
  c.lineTo(214, 0);
  c.lineTo(288, 184);
  c.lineTo(32, 184);
  c.closePath();
  c.clip();
  const beam = c.createLinearGradient(160, 0, 160, 184);
  beam.addColorStop(0, 'rgba(255, 254, 245, 0.86)');
  beam.addColorStop(.52, 'rgba(255, 247, 252, 0.44)');
  beam.addColorStop(1, 'rgba(255, 232, 246, 0)');
  c.fillStyle = beam;
  c.fillRect(0, 0, 320, 196);
  c.restore();

  const halo = c.createRadialGradient(160, 92, 8, 160, 92, 118);
  halo.addColorStop(0, 'rgba(255, 253, 244, 0.54)');
  halo.addColorStop(.6, 'rgba(255, 236, 248, 0.20)');
  halo.addColorStop(1, 'rgba(242, 224, 244, 0)');
  c.fillStyle = halo;
  c.fillRect(0, 0, 320, 196);

  function drawSpark(x, y, r, color) {
    c.save();
    c.translate(x, y);
    c.fillStyle = color;
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const rad = i % 2 ? r * .28 : r;
      c[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rad, Math.sin(a) * rad);
    }
    c.closePath();
    c.fill();
    c.restore();
  }
  drawSpark(64, 54, 6.5, 'rgba(255, 234, 146, 0.92)');
  drawSpark(256, 48, 7.2, 'rgba(255, 234, 146, 0.92)');
  drawSpark(82, 108, 4.8, 'rgba(255, 245, 190, 0.85)');
  drawSpark(242, 102, 5.4, 'rgba(255, 245, 190, 0.88)');
  drawSpark(52, 134, 3.8, 'rgba(255, 196, 226, 0.80)');
  drawSpark(268, 128, 4.2, 'rgba(255, 196, 226, 0.80)');

  const texture = new T.CanvasTexture(box);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

function createWardrobeTurntable() {
  const turntable = new T.Group();
  const ambientDisc = new T.Mesh(new T.CircleGeometry(70, 48), new T.MeshBasicMaterial({
    color: '#a376c2', transparent: true, opacity: .22, depthWrite: false
  }));
  ambientDisc.rotation.x = -Math.PI / 2;
  ambientDisc.position.y = -13.2;

  const lowerPlinth = new T.Mesh(new T.CylinderGeometry(57, 62.5, 7.4, 48),
    new T.MeshStandardMaterial({ color: '#f38cb5', roughness: .30, metalness: .04 }));
  lowerPlinth.position.y = -9.4;

  const midRim = new T.Mesh(new T.TorusGeometry(57.2, 1.2, 10, 56),
    new T.MeshStandardMaterial({ color: '#ffdbe9', emissive: '#ffc4dc', emissiveIntensity: .22, roughness: .28 }));
  midRim.rotation.x = Math.PI / 2;
  midRim.position.y = -5.7;

  const upperDeck = new T.Mesh(new T.CylinderGeometry(50.5, 55.5, 6.2, 48),
    new T.MeshStandardMaterial({ color: '#ffb4d1', roughness: .26, metalness: .05 }));
  upperDeck.position.y = -2.7;

  const creamRim = new T.Mesh(new T.TorusGeometry(50.6, 1.75, 12, 56),
    new T.MeshStandardMaterial({ color: '#fff8e2', emissive: '#ffe49c', emissiveIntensity: .44, roughness: .22 }));
  creamRim.rotation.x = Math.PI / 2;
  creamRim.position.y = .36;

  const topSpot = new T.Mesh(new T.CircleGeometry(49.4, 48),
    new T.MeshStandardMaterial({ color: '#ffe6f1', emissive: '#fff4f9', emissiveIntensity: .24, roughness: .32 }));
  topSpot.rotation.x = -Math.PI / 2;
  topSpot.position.y = .46;

  turntable.add(ambientDisc, lowerPlinth, midRim, upperDeck, creamRim, topSpot);
  return turntable;
}

function wardrobePreview(container) {
  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(320, 192, false);
  renderer.setClearColor('#f2e0f4');
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label', '猪猪衣装与皇冠的三维预览');
  container.prepend(renderer.domElement);
  const scene = new T.Scene();
  scene.background = createWardrobeBackdrop();
  const light = new T.DirectionalLight('#fff7e8', 2.65);
  light.position.set(95, 165, 125);
  const rim = new T.DirectionalLight('#cdeaff', .95);
  rim.position.set(-120, 95, -90);
  const bounce = new T.DirectionalLight('#ffcce2', .55);
  bounce.position.set(0, -90, 140);
  const turntable = createWardrobeTurntable();
  scene.add(light, rim, bounce, new T.HemisphereLight('#fff8fd', '#8c70aa', 2.35), turntable);
  const camera = new T.OrthographicCamera(-160, 160, 96, -96, 1, 1000);
  const focus = new T.Vector3();
  let model, signature;
  return (shape, angle) => {
    const next = JSON.stringify(shape);
    if (next !== signature) {
      if (model) release(model);
      model = pigMesh({ shape });
      scene.add(model);
      model.updateMatrixWorld();
      const bounds = new T.Box3().setFromObject(model).getBoundingSphere(new T.Sphere());
      focus.set(bounds.center.x * .32, bounds.center.y - 6.5, 0);
      camera.zoom = 72 / Math.max(57, bounds.radius);
      camera.position.copy(focus).add(new T.Vector3(212, 146, 395));
      camera.lookAt(focus);
      camera.updateProjectionMatrix();
      signature = next;
    }
    const rad = angle * Math.PI / 180;
    model.rotation.y = rad;
    turntable.rotation.y = rad;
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

function createSkyTexture() {
  const sky = document.createElement('canvas');
  sky.width = 256;
  sky.height = 512;
  const c = sky.getContext('2d');
  const grad = c.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#6bc1ff');
  grad.addColorStop(.28, '#9ae0ff');
  grad.addColorStop(.55, '#ffd8ef');
  grad.addColorStop(.80, '#ffe9d3');
  grad.addColorStop(1, '#fff4cc');
  c.fillStyle = grad;
  c.fillRect(0, 0, 256, 512);
  const sun = c.createRadialGradient(186, 104, 6, 186, 104, 162);
  sun.addColorStop(0, 'rgba(255, 253, 232, 0.80)');
  sun.addColorStop(.46, 'rgba(255, 236, 246, 0.32)');
  sun.addColorStop(1, 'rgba(255, 214, 239, 0)');
  c.fillStyle = sun;
  c.fillRect(0, 0, 256, 512);
  const mist = c.createRadialGradient(56, 206, 10, 56, 206, 136);
  mist.addColorStop(0, 'rgba(255, 246, 253, 0.46)');
  mist.addColorStop(1, 'rgba(255, 214, 239, 0)');
  c.fillStyle = mist;
  c.fillRect(0, 0, 256, 512);
  const texture = new T.CanvasTexture(sky);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

function createArenaFloorTexture() {
  const tile = document.createElement('canvas');
  tile.width = 256;
  tile.height = 256;
  const c = tile.getContext('2d');
  const cell = 128;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const x = col * cell, y = row * cell;
      const light = (row + col) % 2 === 0;
      const grad = c.createLinearGradient(x, y, x + cell, y + cell);
      if (light) {
        grad.addColorStop(0, '#fcf9f3');
        grad.addColorStop(.5, '#f9f4ec');
        grad.addColorStop(1, '#f3ece0');
      } else {
        grad.addColorStop(0, '#f2eae0');
        grad.addColorStop(.5, '#ece2d4');
        grad.addColorStop(1, '#e4d8c7');
      }
      c.fillStyle = grad;
      c.fillRect(x, y, cell, cell);

      // Delicate low-glare inner highlight & soft almond seam
      c.strokeStyle = light ? 'rgba(255, 255, 252, 0.55)' : 'rgba(250, 245, 237, 0.42)';
      c.lineWidth = 3.5;
      c.strokeRect(x + 3.5, y + 3.5, cell - 7, cell - 7);

      c.strokeStyle = 'rgba(196, 180, 160, 0.38)';
      c.lineWidth = 2;
      c.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
    }
  }
  const texture = new T.CanvasTexture(tile);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(1 / 176, 1 / 176);
  texture.rotation = Math.PI / 4;
  texture.anisotropy = 4;
  return texture;
}

function createLobbyCarouselTexture() {
  const size = 1024, half = size / 2, R = 502;
  const pad = document.createElement('canvas');
  pad.width = pad.height = size;
  const c = pad.getContext('2d');
  c.clearRect(0, 0, size, size);

  const ringFill = (rOuter, style) => {
    c.beginPath();
    c.arc(half, half, rOuter, 0, Math.PI * 2);
    c.fillStyle = style;
    c.fill();
  };

  // 1. Outer champagne-cream rim (0.965..1.00)
  const outerRim = c.createRadialGradient(half, half, R * .95, half, half, R);
  outerRim.addColorStop(0, '#cbb79c');
  outerRim.addColorStop(.35, '#efe4d0');
  outerRim.addColorStop(.75, '#fbf7ee');
  outerRim.addColorStop(1, '#dfd0b8');
  ringFill(R, outerRim);

  // 2. Outer soft pastel blossom-pink pearl track (0.878..0.966)
  const outerRose = c.createRadialGradient(half, half, R * .875, half, half, R * .966);
  outerRose.addColorStop(0, '#c985a7');
  outerRose.addColorStop(.18, '#ebB3cf');
  outerRose.addColorStop(.55, '#e5a7c5');
  outerRose.addColorStop(.90, '#d28eb0');
  outerRose.addColorStop(1, '#bc7a9b');
  ringFill(R * .966, outerRose);

  // 3. Outer-inner champagne trim moulding (0.850..0.878)
  const trim3 = c.createRadialGradient(half, half, R * .848, half, half, R * .878);
  trim3.addColorStop(0, '#c8b397');
  trim3.addColorStop(.45, '#efe4cf');
  trim3.addColorStop(.8, '#faf6ed');
  trim3.addColorStop(1, '#ccb79b');
  ringFill(R * .878, trim3);

  // 4. Soft pastel cream-vanilla carousel main deck (0.672..0.850)
  const goldDeck = c.createRadialGradient(half, half, R * .67, half, half, R * .85);
  goldDeck.addColorStop(0, '#e8dcc4');
  goldDeck.addColorStop(.18, '#f5ecda');
  goldDeck.addColorStop(.58, '#f9f3e5');
  goldDeck.addColorStop(.92, '#f1e6d1');
  goldDeck.addColorStop(1, '#dacab0');
  ringFill(R * .850, goldDeck);

  // 5. Mid champagne-cream bevel moulding (0.638..0.672)
  const trim2 = c.createRadialGradient(half, half, R * .636, half, half, R * .672);
  trim2.addColorStop(0, '#c7b195');
  trim2.addColorStop(.4, '#efe4cf');
  trim2.addColorStop(.75, '#fbf7ef');
  trim2.addColorStop(1, '#cdb89c');
  ringFill(R * .672, trim2);

  // 6. Soft rose-blush & pastel lilac scalloped star-patterned ring (0.456..0.638)
  const innerRose = c.createRadialGradient(half, half, R * .454, half, half, R * .638);
  innerRose.addColorStop(0, '#c988ab');
  innerRose.addColorStop(.2, '#ecb4d0');
  innerRose.addColorStop(.52, '#e2b3de');
  innerRose.addColorStop(.85, '#e9aecb');
  innerRose.addColorStop(1, '#c685a7');
  ringFill(R * .638, innerRose);

  // Scalloped pastel garland arches inside the rose-lilac band
  c.save();
  c.strokeStyle = 'rgba(255, 250, 253, 0.56)';
  c.lineWidth = 3.2;
  c.beginPath();
  const scallops = 24;
  for (let i = 0; i <= scallops * 8; i++) {
    const a = (i / (scallops * 8)) * Math.PI * 2;
    const wave = Math.abs(Math.sin(a * scallops * .5));
    const rad = R * (.495 + wave * .095);
    const px = half + Math.cos(a) * rad, py = half + Math.sin(a) * rad;
    c[i ? 'lineTo' : 'moveTo'](px, py);
  }
  c.closePath();
  c.stroke();

  const drawStar = (x, y, r, fill) => {
    c.fillStyle = fill;
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const rad = i % 2 ? r * .34 : r;
      c[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rad, y + Math.sin(a) * rad);
    }
    c.closePath();
    c.fill();
  };

  // 12 soft cream-champagne 4-point stars interleaved between the 12 inner 3D pearls + pearl sockets
  for (let i = 0; i < 12; i++) {
    const pearlAngle = (i / 12) * Math.PI * 2;
    const sx = half + Math.cos(pearlAngle) * R * .548;
    const sy = half + Math.sin(pearlAngle) * R * .548;
    c.beginPath();
    c.arc(sx, sy, 15, 0, Math.PI * 2);
    c.fillStyle = 'rgba(158, 86, 124, 0.24)';
    c.fill();
    c.lineWidth = 2.4;
    c.strokeStyle = 'rgba(255, 248, 236, 0.72)';
    c.stroke();

    const starAngle = ((i + .5) / 12) * Math.PI * 2;
    drawStar(half + Math.cos(starAngle) * R * .548, half + Math.sin(starAngle) * R * .548, 12.5, '#fbf0d4');
  }

  // 18 pearl sockets + dainty star dots along the outer rose-pink pearl track
  for (let i = 0; i < 18; i++) {
    const pearlAngle = (i / 18) * Math.PI * 2;
    const sx = half + Math.cos(pearlAngle) * R * .922;
    const sy = half + Math.sin(pearlAngle) * R * .922;
    c.beginPath();
    c.arc(sx, sy, 14, 0, Math.PI * 2);
    c.fillStyle = 'rgba(154, 80, 118, 0.24)';
    c.fill();
    c.lineWidth = 2.2;
    c.strokeStyle = 'rgba(255, 248, 236, 0.68)';
    c.stroke();

    const dotAngle = ((i + .5) / 18) * Math.PI * 2;
    drawStar(half + Math.cos(dotAngle) * R * .922, half + Math.sin(dotAngle) * R * .922, 7.5, '#fbf0d4');
  }
  c.restore();

  // 7. Inner champagne-rose spotlight trim (0.424..0.456)
  const trim1 = c.createRadialGradient(half, half, R * .422, half, half, R * .456);
  trim1.addColorStop(0, '#d2bea2');
  trim1.addColorStop(.35, '#fbf6eb');
  trim1.addColorStop(.72, '#efe3cd');
  trim1.addColorStop(1, '#cf99b4');
  ringFill(R * .456, trim1);

  // 8. Soft low-glare milk-ivory center spotlight disc (0.00..0.424)
  const centerSpot = c.createRadialGradient(half - 18, half - 18, 10, half, half, R * .424);
  centerSpot.addColorStop(0, '#fcfaf5');
  centerSpot.addColorStop(.58, '#f7f2e7');
  centerSpot.addColorStop(.88, '#efe7d8');
  centerSpot.addColorStop(1, '#e3d7c3');
  ringFill(R * .424, centerSpot);

  const texture = new T.CanvasTexture(pad);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createRainbowRimTexture() {
  const rim = document.createElement('canvas');
  rim.width = 512;
  rim.height = 64;
  const c = rim.getContext('2d');
  const hGrad = c.createLinearGradient(0, 0, 512, 0);
  hGrad.addColorStop(0, '#6ff7e8');
  hGrad.addColorStop(.18, '#7ec8ff');
  hGrad.addColorStop(.36, '#d99bff');
  hGrad.addColorStop(.54, '#ff8ec6');
  hGrad.addColorStop(.72, '#ffe375');
  hGrad.addColorStop(.88, '#8bf5b9');
  hGrad.addColorStop(1, '#6ff7e8');
  c.fillStyle = hGrad;
  c.fillRect(0, 12, 512, 40);

  // Bright white-pastel LED core line with soft feathered vertical alpha mask
  const core = c.createLinearGradient(0, 10, 0, 54);
  core.addColorStop(0, 'rgba(255, 255, 255, 0)');
  core.addColorStop(.35, 'rgba(255, 255, 255, 0.36)');
  core.addColorStop(.5, 'rgba(255, 255, 255, 0.72)');
  core.addColorStop(.65, 'rgba(255, 255, 255, 0.36)');
  core.addColorStop(1, 'rgba(255, 255, 255, 0)');
  c.fillStyle = core;
  c.fillRect(0, 10, 512, 44);

  c.globalCompositeOperation = 'destination-in';
  const mask = c.createLinearGradient(0, 0, 0, 64);
  mask.addColorStop(0, 'rgba(0, 0, 0, 0)');
  mask.addColorStop(.22, 'rgba(0, 0, 0, 0.88)');
  mask.addColorStop(.5, 'rgba(0, 0, 0, 1)');
  mask.addColorStop(.78, 'rgba(0, 0, 0, 0.88)');
  mask.addColorStop(1, 'rgba(0, 0, 0, 0)');
  c.fillStyle = mask;
  c.fillRect(0, 0, 512, 64);

  const texture = new T.CanvasTexture(rim);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = T.RepeatWrapping;
  texture.repeat.set(2, 1);
  return texture;
}

function createCloudPark() {
  const group = new T.Group();
  const pose = new T.Object3D();
  const palette = new T.Color();

  // 1. Puffy 3D marshmallow cloud clusters (2 InstancedMesh draw calls).
  const puffRecipe = [
    [0, 0, 0, 1.38, .82, 1.14, false],
    [-.96, -.12, .16, .98, .68, .92, false],
    [.98, -.10, -.14, 1.02, .70, .94, false],
    [-.40, .38, -.10, .86, .74, .84, false],
    [.44, .32, .14, .82, .68, .80, false],
    [.04, -.30, .20, 1.20, .54, .98, true]
  ];
  const cloudAnchors = [
    // Cozy under-island & back-rim cloud wreath (0..10)
    { kind: 'ring', angle: -2.62, pad: 34, yLobby: -24, yMatch: -46, size: 23, speed: 1.05, phase: .2 },
    { kind: 'ring', angle: -2.14, pad: 44, yLobby: -20, yMatch: -42, size: 26, speed: .92, phase: 1.1 },
    { kind: 'ring', angle: -1.62, pad: 38, yLobby: -18, yMatch: -42, size: 25, speed: 1.12, phase: 2.0 },
    { kind: 'ring', angle: -1.08, pad: 46, yLobby: -20, yMatch: -42, size: 27, speed: .88, phase: 2.9 },
    { kind: 'ring', angle: -.54, pad: 36, yLobby: -24, yMatch: -46, size: 23, speed: 1.04, phase: 3.7 },
    { kind: 'ring', angle: -.04, pad: 42, yLobby: -42, yMatch: -68, size: 22, speed: .96, phase: 4.5 },
    { kind: 'ring', angle: 3.16, pad: 42, yLobby: -42, yMatch: -68, size: 22, speed: 1.02, phase: 5.2 },
    { kind: 'under', xRatio: -.62, zRatio: .76, yLobby: -58, yMatch: -88, size: 24, speed: .95, phase: .8 },
    { kind: 'under', xRatio: -.20, zRatio: .84, yLobby: -60, yMatch: -92, size: 26, speed: 1.08, phase: 1.9 },
    { kind: 'under', xRatio: .24, zRatio: .83, yLobby: -59, yMatch: -92, size: 25, speed: .90, phase: 3.1 },
    { kind: 'under', xRatio: .64, zRatio: .75, yLobby: -57, yMatch: -88, size: 23, speed: 1.06, phase: 4.2 },
    // Scenic sky & Ferris-wheel cushion cloud banks (11..16)
    { kind: 'ferrisBase', yLobby: 2, yMatch: -24, size: 27, speed: .78, phase: .4 },
    { kind: 'sky', lx: -268, ly: 44, lz: -146, mx: -.92, my: 8, mz: -1.18, size: 22, speed: .74, phase: 1.5 },
    { kind: 'sky', lx: -34, ly: 64, lz: -190, mx: -.16, my: 18, mz: -1.36, size: 23, speed: .68, phase: 2.6 },
    { kind: 'sky', lx: 236, ly: 34, lz: -138, mx: .92, my: 6, mz: -1.16, size: 24, speed: .76, phase: 3.8 },
    { kind: 'sky', lx: -258, ly: -38, lz: 28, mx: -1.14, my: -64, mz: .18, size: 21, speed: .84, phase: 4.9 },
    { kind: 'sky', lx: 256, ly: -34, lz: 24, mx: 1.14, my: -62, mz: .16, size: 21, speed: .82, phase: 5.7 }
  ];
  const whiteCount = cloudAnchors.length * 5;
  const blushCount = cloudAnchors.length;
  const whiteMat = new T.MeshStandardMaterial({
    color: '#ffffff', emissive: '#ffe3f3', emissiveIntensity: .22, roughness: .90
  });
  const blushMat = new T.MeshStandardMaterial({
    color: '#ffe2f2', emissive: '#e3d0ff', emissiveIntensity: .18, roughness: .94
  });
  const whiteClouds = new T.InstancedMesh(sphere, whiteMat, whiteCount);
  const blushClouds = new T.InstancedMesh(sphere, blushMat, blushCount);
  whiteClouds.instanceMatrix.setUsage(T.DynamicDrawUsage);
  blushClouds.instanceMatrix.setUsage(T.DynamicDrawUsage);
  whiteClouds.frustumCulled = false;
  blushClouds.frustumCulled = false;
  group.add(whiteClouds, blushClouds);

  // 2. Pastel Candy Ferris Wheel at back-left horizon (5 draw calls).
  const ferris = new T.Group();
  ferris.rotation.set(-.08, .38, 0);
  const wheelRadius = 45, hubY = 47;
  const frameMat = new T.MeshStandardMaterial({ color: '#ffffff', roughness: .48 });
  const cylGeo = new T.CylinderGeometry(1, 1, 1, 10);
  const legs = new T.InstancedMesh(cylGeo, frameMat, 6);
  const legSpecs = [
    [-19, 21, 9, 2.1, 56, 2.1, 0, 0, -.36, '#fff6ea'],
    [19, 21, 9, 2.1, 56, 2.1, 0, 0, .36, '#fff6ea'],
    [-19, 21, -9, 2.1, 56, 2.1, 0, 0, -.36, '#ffe6f2'],
    [19, 21, -9, 2.1, 56, 2.1, 0, 0, .36, '#ffe6f2'],
    [0, hubY, 0, 6.2, 22, 6.2, Math.PI / 2, 0, 0, '#ffd86b'],
    [0, hubY, 10.5, 4.2, 3, 4.2, Math.PI / 2, 0, 0, '#ff8ebc']
  ];
  legSpecs.forEach(([x, y, z, sx, sy, sz, rx, ry, rz, hex], i) => {
    pose.position.set(x, y, z);
    pose.rotation.set(rx, ry, rz);
    pose.scale.set(sx, sy, sz);
    pose.updateMatrix();
    legs.setMatrixAt(i, pose.matrix);
    legs.setColorAt(i, palette.set(hex));
  });
  legs.instanceColor.needsUpdate = true;
  ferris.add(legs);

  const spinner = new T.Group();
  spinner.position.set(0, hubY, 0);
  const outerRim = new T.Mesh(new T.TorusGeometry(wheelRadius, 2.4, 10, 40),
    new T.MeshStandardMaterial({ color: '#ff8ebc', roughness: .38 }));
  const innerRim = new T.Mesh(new T.TorusGeometry(wheelRadius * .62, 1.6, 8, 32),
    new T.MeshStandardMaterial({ color: '#ffe074', roughness: .42 }));
  spinner.add(outerRim, innerRim);

  const cabinCount = 10;
  const spokes = new T.InstancedMesh(cylGeo,
    new T.MeshStandardMaterial({ color: '#ffe89c', roughness: .48 }), cabinCount);
  for (let i = 0; i < cabinCount; i++) {
    const a = i * Math.PI * 2 / cabinCount;
    pose.position.set(Math.cos(a) * wheelRadius * .5, Math.sin(a) * wheelRadius * .5, 0);
    pose.rotation.set(0, 0, a - Math.PI / 2);
    pose.scale.set(1, wheelRadius, 1);
    pose.updateMatrix();
    spokes.setMatrixAt(i, pose.matrix);
  }
  spinner.add(spokes);
  ferris.add(spinner);

  const cabinColors = ['#ff8fb8', '#7fd4ff', '#ffe066', '#8fefc4', '#c7a6ff'];
  const cabins = new T.InstancedMesh(sphere,
    new T.MeshStandardMaterial({ color: '#ffffff', roughness: .34 }), cabinCount);
  cabins.instanceMatrix.setUsage(T.DynamicDrawUsage);
  cabins.frustumCulled = false;
  for (let i = 0; i < cabinCount; i++) {
    cabins.setColorAt(i, palette.set(cabinColors[i % cabinColors.length]));
  }
  cabins.instanceColor.needsUpdate = true;
  ferris.add(cabins);
  group.add(ferris);

  // 3. Pastel Hot-Air Balloons matching Lobby A reference (4 InstancedMesh draw calls).
  const balloonSpecs = [
    { lx: 176, ly: 44, lz: -118, mx: .78, my: 10, mz: -92, scale: 1.0, top: '#ff8aa8', band: '#6fd4ff', skirt: '#fff5e6', speed: 1.05, phase: .3 },
    { lx: 84, ly: 80, lz: -162, mx: .42, my: 30, mz: -132, scale: .72, top: '#ffd658', band: '#7fe6c4', skirt: '#fff6ea', speed: .88, phase: 2.1 },
    { lx: -246, ly: 18, lz: -68, mx: -.88, my: -14, mz: -82, scale: .66, top: '#bd96ff', band: '#8ad8ff', skirt: '#ffd4ec', speed: .94, phase: 4.0 }
  ];
  const balloonMat = new T.MeshStandardMaterial({ color: '#ffffff', roughness: .40 });
  const balloonTops = new T.InstancedMesh(sphere, balloonMat, balloonSpecs.length);
  const balloonSkirts = new T.InstancedMesh(new T.ConeGeometry(15, 11, 18), balloonMat, balloonSpecs.length);
  const balloonBands = new T.InstancedMesh(new T.TorusGeometry(17.4, 2.2, 8, 28), balloonMat, balloonSpecs.length);
  const balloonBaskets = new T.InstancedMesh(new T.CylinderGeometry(4.6, 3.7, 5.8, 10),
    new T.MeshStandardMaterial({ color: '#d8955c', roughness: .72 }), balloonSpecs.length);
  for (const mesh of [balloonTops, balloonSkirts, balloonBands, balloonBaskets]) {
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.frustumCulled = false;
  }
  balloonSpecs.forEach((b, i) => {
    balloonTops.setColorAt(i, palette.set(b.top));
    balloonSkirts.setColorAt(i, palette.set(b.skirt));
    balloonBands.setColorAt(i, palette.set(b.band));
  });
  balloonTops.instanceColor.needsUpdate = true;
  balloonSkirts.instanceColor.needsUpdate = true;
  balloonBands.instanceColor.needsUpdate = true;
  group.add(balloonTops, balloonSkirts, balloonBands, balloonBaskets);

  // 4. Floating Pastel Sky Confetti Flecks (1 InstancedMesh draw call).
  const confettiSpecs = [
    [-218, 92, -148, '#ffd95e', .9, .4], [-118, 104, -172, '#74d6ff', 1.1, 1.3],
    [-64, 96, -155, '#ff88b8', .85, 2.2], [54, 106, -168, '#85edb8', 1.0, 3.1],
    [136, 94, -146, '#ff94be', .95, 4.0], [218, 86, -132, '#ffd95e', .88, 5.1],
    [-232, -8, -18, '#c59eff', .92, .9], [228, -4, -14, '#74d6ff', 1.04, 2.7],
    [-164, -52, 92, '#ff8eb8', .96, 1.8], [168, -48, 88, '#74d6ff', .90, 3.6],
    [-198, 36, -86, '#85edb8', .86, 4.5], [198, 28, -74, '#ffd95e', .94, 5.6],
    [-96, -68, 134, '#ffd95e', .82, 2.4], [104, -66, 132, '#ff8eb8', .88, 4.8]
  ];
  const confetti = new T.InstancedMesh(new T.PlaneGeometry(6.8, 3.6),
    new T.MeshBasicMaterial({ color: '#ffffff', side: T.DoubleSide }), confettiSpecs.length);
  confetti.instanceMatrix.setUsage(T.DynamicDrawUsage);
  confetti.frustumCulled = false;
  confettiSpecs.forEach((spec, i) => confetti.setColorAt(i, palette.set(spec[3])));
  confetti.instanceColor.needsUpdate = true;
  group.add(confetti);

  // 5. Lobby A Rainbow-Pearl Multi-Ring Starlight Stage (4 draw calls, visible only in Main Lobby).
  const lobbyPad = new T.Group();
  const stageRadius = 148.5;
  const carouselDisc = new T.Mesh(new T.CircleGeometry(stageRadius, 72),
    new T.MeshStandardMaterial({ color: '#dad4cb', map: createLobbyCarouselTexture(), roughness: .82 }));
  carouselDisc.rotation.x = -Math.PI / 2;
  carouselDisc.position.y = 1.70;

  const goldMoulding = new T.Mesh(new T.TorusGeometry(stageRadius * .656, 1.45, 8, 64),
    new T.MeshStandardMaterial({ color: '#dfd3c0', roughness: .62 }));
  goldMoulding.rotation.x = Math.PI / 2;
  goldMoulding.position.y = 2.05;

  const innerPearlCount = 12, outerPearlCount = 18;
  const totalPearls = innerPearlCount + outerPearlCount;
  const pearls = new T.InstancedMesh(sphere,
    new T.MeshStandardMaterial({
      color: '#ffffff', emissive: '#fff0f8', emissiveIntensity: .16, roughness: .24, metalness: .06
    }), totalPearls);
  pearls.instanceMatrix.setUsage(T.DynamicDrawUsage);
  pearls.frustumCulled = false;
  const pearlPalette = ['#7ff0d4', '#ff94c4', '#ffe372', '#7fd6ff', '#cda4ff'];
  for (let i = 0; i < totalPearls; i++) {
    pearls.setColorAt(i, palette.set(pearlPalette[i % pearlPalette.length]));
  }
  pearls.instanceColor.needsUpdate = true;

  const rainbowTex = createRainbowRimTexture();
  const rainbowSkirt = new T.Mesh(new T.CylinderGeometry(150.3, 150.3, 9.6, 72, 1, true),
    new T.MeshBasicMaterial({ map: rainbowTex, transparent: true, opacity: .95, depthWrite: false }));
  rainbowSkirt.position.y = -24.5;

  lobbyPad.add(carouselDisc, goldMoulding, pearls, rainbowSkirt);
  group.add(lobbyPad);

  function update(time, isLobbyHero, edgeRx, edgeRz, pokeBoost) {
    const rx = isLobbyHero ? 148 : edgeRx;
    const rz = isLobbyHero ? 148 : edgeRz;
    const fx = isLobbyHero ? -168 : -rx * .76;
    const fy = isLobbyHero ? 8 : -16;
    const fz = isLobbyHero ? -134 : -rz - 112;
    ferris.position.set(fx, fy, fz);
    ferris.scale.setScalar(isLobbyHero ? .92 : .84);

    const wheelAngle = time * .32;
    spinner.rotation.z = wheelAngle;
    pose.rotation.set(0, 0, 0);
    pose.scale.set(5.8, 5.2, 5.4);
    for (let i = 0; i < cabinCount; i++) {
      const a = wheelAngle + i * Math.PI * 2 / cabinCount;
      pose.position.set(Math.cos(a) * wheelRadius, hubY + Math.sin(a) * wheelRadius - 4.4, 0);
      pose.updateMatrix();
      cabins.setMatrixAt(i, pose.matrix);
    }
    cabins.instanceMatrix.needsUpdate = true;

    let whiteIdx = 0, blushIdx = 0;
    pose.rotation.set(0, 0, 0);
    for (const c of cloudAnchors) {
      const bob = Math.sin(time * c.speed + c.phase) * 3.8;
      let cx, cy, cz;
      if (c.kind === 'ring') {
        const pad = c.pad + (isLobbyHero ? 0 : 26);
        cx = Math.cos(c.angle) * (rx + pad);
        cz = Math.sin(c.angle) * (rz + pad * .88);
        cy = (isLobbyHero ? c.yLobby : c.yMatch) + bob;
      } else if (c.kind === 'under') {
        cx = rx * c.xRatio;
        cz = rz * c.zRatio;
        cy = (isLobbyHero ? c.yLobby : c.yMatch) + bob * .8;
      } else if (c.kind === 'ferrisBase') {
        cx = fx - 2;
        cz = fz + 8;
        cy = (isLobbyHero ? c.yLobby : c.yMatch) + bob * .6;
      } else {
        cx = isLobbyHero ? c.lx : (Math.abs(c.mx) >= 1 ? Math.sign(c.mx) * (rx + 78) : rx * c.mx);
        cz = isLobbyHero ? c.lz : (c.mz < 0 ? -rz + c.mz * 86 : rz * c.mz);
        cy = (isLobbyHero ? c.ly : c.my) + bob;
      }
      const s = c.size * (isLobbyHero ? 1 : 1.08);
      for (const [ox, oy, oz, sx, sy, sz, isBlush] of puffRecipe) {
        pose.position.set(cx + ox * s, cy + oy * s, cz + oz * s);
        pose.scale.set(sx * s, sy * s, sz * s);
        pose.updateMatrix();
        if (isBlush) blushClouds.setMatrixAt(blushIdx++, pose.matrix);
        else whiteClouds.setMatrixAt(whiteIdx++, pose.matrix);
      }
    }
    whiteClouds.instanceMatrix.needsUpdate = true;
    blushClouds.instanceMatrix.needsUpdate = true;

    balloonSpecs.forEach((b, i) => {
      const bx = isLobbyHero ? b.lx : rx * b.mx;
      const bz = isLobbyHero ? b.lz : -rz + b.mz;
      const by = (isLobbyHero ? b.ly : b.my) + Math.sin(time * b.speed + b.phase) * 7.5;
      const sway = Math.sin(time * .72 + b.phase) * .06;
      const s = b.scale * (isLobbyHero ? 1 : .9);

      pose.position.set(bx + sway * 18 * s, by + 25 * s, bz);
      pose.rotation.set(0, 0, sway);
      pose.scale.set(17.5 * s, 20.5 * s, 17.5 * s);
      pose.updateMatrix();
      balloonTops.setMatrixAt(i, pose.matrix);

      pose.position.set(bx + sway * 10 * s, by + 11.2 * s, bz);
      pose.rotation.set(Math.PI, 0, -sway);
      pose.scale.setScalar(s);
      pose.updateMatrix();
      balloonSkirts.setMatrixAt(i, pose.matrix);

      pose.position.set(bx + sway * 18 * s, by + 24.5 * s, bz);
      pose.rotation.set(Math.PI / 2, sway, 0);
      pose.scale.setScalar(s);
      pose.updateMatrix();
      balloonBands.setMatrixAt(i, pose.matrix);

      pose.position.set(bx, by, bz);
      pose.rotation.set(0, time * .25 + b.phase, sway * .6);
      pose.scale.setScalar(s);
      pose.updateMatrix();
      balloonBaskets.setMatrixAt(i, pose.matrix);
    });
    balloonTops.instanceMatrix.needsUpdate = true;
    balloonSkirts.instanceMatrix.needsUpdate = true;
    balloonBands.instanceMatrix.needsUpdate = true;
    balloonBaskets.instanceMatrix.needsUpdate = true;

    const confettiScale = isLobbyHero ? 1 : 1.15;
    confettiSpecs.forEach(([lx, ly, lz, , speed, phase], i) => {
      const cx = isLobbyHero ? lx : Math.sign(lx) * (rx * .55 + Math.abs(lx) * .72);
      const cz = isLobbyHero ? lz : (lz < 0 ? -rz - 42 + lz * .45 : rz + 48 + lz * .35);
      const cy = (isLobbyHero ? ly : ly - 18) + Math.sin(time * speed * 1.4 + phase) * 8;
      pose.position.set(cx + Math.cos(time * speed + phase) * 6, cy, cz);
      pose.rotation.set(time * 1.5 * speed + phase, time * 1.1 * speed, phase + Math.sin(time * speed) * .6);
      pose.scale.setScalar(confettiScale);
      pose.updateMatrix();
      confetti.setMatrixAt(i, pose.matrix);
    });
    confetti.instanceMatrix.needsUpdate = true;

    lobbyPad.visible = isLobbyHero;
    if (isLobbyHero) {
      rainbowTex.offset.x = (time * .055) % 1;
      pose.rotation.set(0, 0, 0);
      const innerR = stageRadius * .548;
      for (let i = 0; i < innerPearlCount; i++) {
        const a = (i / innerPearlCount) * Math.PI * 2;
        const pulse = pokeBoost * (3.5 + Math.sin(i * 1.3 + time * 12) * 1.5);
        pose.position.set(Math.cos(a) * innerR, 2.8 + pulse, Math.sin(a) * innerR);
        const ps = 3.9 + pokeBoost * .6;
        pose.scale.set(ps, ps * .76, ps);
        pose.updateMatrix();
        pearls.setMatrixAt(i, pose.matrix);
      }
      const outerR = stageRadius * .922;
      for (let i = 0; i < outerPearlCount; i++) {
        const a = (i / outerPearlCount) * Math.PI * 2;
        const pulse = pokeBoost * (4.2 + Math.cos(i * 1.1 + time * 12) * 1.5);
        pose.position.set(Math.cos(a) * outerR, 2.9 + pulse, Math.sin(a) * outerR);
        const ps = 4.1 + pokeBoost * .65;
        pose.scale.set(ps, ps * .76, ps);
        pose.updateMatrix();
        pearls.setMatrixAt(innerPearlCount + i, pose.matrix);
      }
      pearls.instanceMatrix.needsUpdate = true;
    }
  }

  return { group, update };
}

function layer(canvas) {
  const element = document.createElement('canvas');
  element.className = 'arena-mesh';
  element.setAttribute('aria-hidden', 'true');
  const touchScreen = matchMedia('(pointer: coarse)').matches;
  const qualityLimit = touchScreen ? .86 : 1;
  const renderer = new T.WebGLRenderer({ canvas: element, antialias: !touchScreen, powerPreference: 'high-performance' });
  canvas.before(element);
  canvas.classList.add('arena-labels');
  renderer.setClearColor('#ffd8ef');
  renderer.outputColorSpace = T.SRGBColorSpace;
  const scene = new T.Scene();
  scene.background = createSkyTexture();
  const floorTexture = createArenaFloorTexture();
  const light = new T.DirectionalLight('#fff6e5', 2.55);
  light.position.set(-360, 680, 280);
  const fill = new T.DirectionalLight('#bce6ff', 1.05);
  fill.position.set(420, 310, -330);
  const bounce = new T.DirectionalLight('#ffd8ec', .52);
  bounce.position.set(60, -160, 420);
  scene.add(new T.HemisphereLight('#fff8fd', '#9575b5', 2.22), light, fill, bounce);
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 4800);
  camera.position.set(0, 690, 690);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const park = canvas.id === 'arena' ? createCloudPark() : null;
  if (park) scene.add(park.group);
  const pigs = new Map();
  const trailMaterial = new T.MeshBasicMaterial({ color: '#9d61c6', transparent: true, opacity: .38, depthWrite: false });
  const trailGeometry = new T.CircleGeometry(1, 18);
  const trail = new T.InstancedMesh(trailGeometry, trailMaterial, 130);
  const trailPose = new T.Object3D();
  trailPose.rotation.x = -Math.PI / 2;
  trail.frustumCulled = false;
  scene.add(trail);
  let ring, width, height, ratio, sceneRatio;
  let arenaName, arenaSize, arenaStretch, edgeRx = 264, edgeRz = 264, wasLobbyHero = null;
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
    const stretch = arena.widthScale || 1;
    const scaled = arena.points.map(p => ({ x: p.x * size * stretch, y: -p.y * size }));
    for (const [i, p] of scaled.entries()) {
      shape[i ? 'lineTo' : 'moveTo'](p.x, p.y);
    }
    shape.closePath();
    const group = new T.Group();
    const solid = new T.ExtrudeGeometry(shape, { depth: 44, bevelEnabled: true,
      bevelThickness: 3, bevelSize: 3, bevelSegments: 2, curveSegments: 1 });
    const position = solid.getAttribute('position');
    const colors = [];
    const shade = new T.Color();
    for (let i = 0; i < position.count; i++) {
      const value = E.clamp(.91 + position.getY(i) / 2400 + position.getZ(i) / 360, .78, 1);
      shade.setRGB(value, value, value);
      colors.push(shade.r, shade.g, shade.b);
    }
    solid.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    const slab = new T.Mesh(solid, [
      new T.MeshStandardMaterial({ color: '#dad4cb', map: floorTexture, roughness: .86, vertexColors: true }),
      new T.MeshStandardMaterial({ color: '#bf82a7', roughness: .48, vertexColors: true })
    ]);
    slab.rotation.x = -Math.PI / 2;
    slab.position.y = -46;
    group.add(slab);

    // Calm champagne-sand stadium border rail + soft inner bevel around the milk-ivory checkerboard
    const combatTrim = new T.Group();
    const frameShape = new T.Shape();
    for (const [i, p] of scaled.entries()) frameShape[i ? 'lineTo' : 'moveTo'](p.x, p.y);
    frameShape.closePath();
    const innerHole = new T.Path();
    const innerRatio = .928;
    for (let i = scaled.length - 1; i >= 0; i--) {
      const p = scaled[i];
      innerHole[i === scaled.length - 1 ? 'moveTo' : 'lineTo'](p.x * innerRatio, p.y * innerRatio);
    }
    innerHole.closePath();
    frameShape.holes.push(innerHole);
    const borderFrame = new T.Mesh(new T.ShapeGeometry(frameShape),
      new T.MeshStandardMaterial({
        color: '#cfc1ad', roughness: .82,
        polygonOffset: true, polygonOffsetFactor: -1
      }));
    borderFrame.rotation.x = -Math.PI / 2;
    borderFrame.position.y = 1.16;
    combatTrim.add(borderFrame);

    const glowShape = new T.Shape();
    for (const [i, p] of scaled.entries()) glowShape[i ? 'lineTo' : 'moveTo'](p.x * innerRatio, p.y * innerRatio);
    glowShape.closePath();
    const glowHole = new T.Path();
    const glowRatio = .892;
    for (let i = scaled.length - 1; i >= 0; i--) {
      const p = scaled[i];
      glowHole[i === scaled.length - 1 ? 'moveTo' : 'lineTo'](p.x * glowRatio, p.y * glowRatio);
    }
    glowHole.closePath();
    glowShape.holes.push(glowHole);
    const innerGlow = new T.Mesh(new T.ShapeGeometry(glowShape),
      new T.MeshBasicMaterial({ color: '#f7f1e6', transparent: true, opacity: .28, depthWrite: false }));
    innerGlow.rotation.x = -Math.PI / 2;
    innerGlow.position.y = 1.14;
    combatTrim.add(innerGlow);

    const edge = arena.points.map(p => new T.Vector3(p.x * size * stretch, 2, p.y * size));
    const innerEdge = arena.points.map(p => new T.Vector3(p.x * size * stretch * innerRatio, 1.30, p.y * size * innerRatio));
    combatTrim.add(new T.LineLoop(new T.BufferGeometry().setFromPoints(innerEdge),
      new T.LineBasicMaterial({ color: '#cbb9a1' })));
    const center = new T.Mesh(new T.RingGeometry(72, 74.5, 64),
      new T.MeshBasicMaterial({ color: '#b7a38c', transparent: true, opacity: .34, side: T.DoubleSide }));
    center.rotation.x = -Math.PI / 2;
    center.position.y = 1.28;
    combatTrim.add(center);
    group.add(combatTrim);

    const accents = new T.LineLoop(new T.BufferGeometry().setFromPoints(edge),
      new T.LineBasicMaterial({ color: '#f6efe4' }));
    group.add(accents);
    const band = new T.LineLoop(new T.BufferGeometry().setFromPoints(edge.map(p =>
      new T.Vector3(p.x * 1.006, -18, p.z * 1.006))),
    new T.LineBasicMaterial({ color: '#e5bdd5' }));
    group.add(band);
    group.userData.edge = edge;
    group.userData.combatTrim = combatTrim;
    return group;
  }

  function project(x, y, z) {
    marker.set(x, y, z).project(camera);
    return [(marker.x + 1) * width / 2, (1 - marker.y) * height / 2];
  }

  function paintLabel(ctx, value, x, z, height, color, fontSize) {
    const [sx, sy] = project(x, height, z);
    ctx.font = `800 ${fontSize}px "YouYuan", "STCaiyun", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = fontSize > 18 ? 4.5 : 3;
    ctx.strokeStyle = '#fff8e8';
    ctx.strokeText(value, sx, sy);
    ctx.fillStyle = color;
    ctx.fillText(value, sx, sy);
  }

  return function draw(game, time, idle, resultAge, active) {
    if (viewWidth < 2 || viewHeight < 2) return;
    const isLobbyHero = Boolean(idle && !active && !resultAge && canvas.id === 'arena');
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
      edgeRx = 1;
      edgeRz = 1;
      for (const point of ring.userData.edge) {
        edgeRx = Math.max(edgeRx, Math.abs(point.x));
        edgeRz = Math.max(edgeRz, Math.abs(point.z));
      }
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
    if (ring?.userData.combatTrim) ring.userData.combatTrim.visible = !isLobbyHero;
    if (resized || changed || isLobbyHero !== wasLobbyHero) {
      wasLobbyHero = isLobbyHero;
      if (isLobbyHero) {
        const stretch = arenaStretch || 1;
        ring.scale.set(.56 / stretch, .92, .56);
        const aspect = width / Math.max(1, height);
        const halfHeight = Math.max(194, 196 / Math.min(1, aspect * 1.05));
        const halfWidth = halfHeight * aspect;
        const centerY = aspect < 1 ? 18 : 32;
        camera.left = -halfWidth;
        camera.right = halfWidth;
        camera.top = centerY + halfHeight;
        camera.bottom = centerY - halfHeight;
        camera.updateProjectionMatrix();
      } else {
        ring.scale.set(1, 1, 1);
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
    }
    const pokeAge = isLobbyHero && game.lobbyPokeAt ? (performance.now() - game.lobbyPokeAt) / 1000 : -1;
    const poking = pokeAge >= 0 && pokeAge < .65;
    const pokeProgress = poking ? pokeAge / .65 : 0;
    const pokeBoost = poking ? Math.sin(pokeProgress * Math.PI) : 0;
    if (park) park.update(time, isLobbyHero, edgeRx, edgeRz, pokeBoost);

    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    light.intensity = 2.48 + Math.sin(time * 1.4) * .14;
    visible.clear();
    const heroId = game.self || game.player?.id || game.fighters[0]?.id || 'player';
    const tucked = isLobbyHero ? new Set() : E.tailsToTuck(game.fighters.filter(p => !p.demoHidden && !p.demoScale));
    let trailCount = 0;
    for (const p of game.fighters) {
      if (p.demoHidden) continue;
      if (isLobbyHero && p.id !== heroId) continue;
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
      if (isLobbyHero) {
        const heroScale = pigScale * 1.34;
        const breathe = Math.sin(time * 2.6);
        const idleBob = Math.abs(breathe) * 4.2;
        const spinEase = poking ? 1 - Math.pow(1 - pokeProgress, 2.4) : 0;
        const pokeJump = poking ? Math.sin(pokeProgress * Math.PI) * 46 * (1 - pokeProgress * .16) : 0;
        const jelly = poking ? Math.sin(pokeProgress * Math.PI * 3) * Math.exp(-pokeProgress * 2.5) * .18 : 0;
        const yaw = -.98 + Math.sin(time * 1.35) * .12 - spinEase * Math.PI * 2;
        model.position.set(0, pokeJump, 0);
        model.quaternion.setFromAxisAngle(up, yaw);
        model.scale.set(
          heroScale * (1 - jelly * .52 - breathe * .014),
          heroScale * (1 + jelly + breathe * .024),
          heroScale * (1 - jelly * .52 - breathe * .014)
        );
        model.userData.demoScale = 'lobby';
        body.position.y = idleBob;
        body.rotation.z = Math.sin(time * 1.35) * .045 + (poking ? Math.sin(pokeProgress * Math.PI * 2) * .14 : 0);
        body.scale.set(1, 1, 1);
        rump.scale.set(1, 1, 1);
        hip.position.y = 30 + breathe * 1.4;
        hip.scale.y = 1 + breathe * .03;
        hip.updateMatrix();
        model.userData.tailTuck = 1;
        tailMesh.position.x = 0;
        tailMesh.scale.set(1, 1, 1);
        poseFeet(feet, Math.sin(time * 2.6) * 2.2 + (poking ? 4.5 : 0), footPose);
        coat.color.copy(color);
        if (poking) {
          ctx.save();
          ctx.globalAlpha = E.clamp(1 - Math.pow(pokeProgress, 1.85), 0, 1);
          paintLabel(ctx, 'ONG~ ✨', 0, 0, (74 + pokeJump * .65 + pokeProgress * 26) * heroScale, '#ff529b', 22);
          ctx.restore();
        }
        continue;
      }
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
