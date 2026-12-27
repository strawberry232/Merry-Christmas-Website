import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { emit, on, registerMovableProp, state } from '../core/state.js';
import { freezeTransform } from '../core/staticTransform.js';
import { batchStaticMeshes } from '../core/staticMeshes.js';
import { loadGiftAsset } from '../splats/giftModels.js';
import { anchorBadge, compassRose, ghostCrest, hollowBadge, strawHatSkull } from '../world/maritimeArt.js';
import { bindCharacterFinish } from '../world/cabinModelLook.js';
import { createFloorContact, updateFloorContact } from '../world/floorContact.js';

function artwork(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function mount(parent, geometry, material, x, y, z, shadows = false) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function block(parent, material, x, y, z, w, h, d, radius = 0.025, shadows = false) {
  const geometry = radius ? new RoundedBoxGeometry(w, h, d, 2, radius) : new THREE.BoxGeometry(w, h, d);
  return mount(parent, geometry, material, x, y, z, shadows);
}

function walnutMap() {
  return artwork(256, 256, ctx => {
    ctx.fillStyle = '#603e2e';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 125; i++) {
      const y = i * 2.1;
      ctx.strokeStyle = i % 5 ? 'rgba(31,15,12,0.26)' : 'rgba(196,131,75,0.38)';
      ctx.lineWidth = i % 7 ? 0.8 : 1.7;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(51, y + 11 * Math.cos(i), 171, y - 8 * Math.sin(i), 256, y + 2);
      ctx.stroke();
    }
  });
}

// Use the same thread positions for tint and relief.
function linenMap(relief = false) {
  const size = 512;
  const map = artwork(size, size, ctx => {
    const image = ctx.createImageData(size, size);
    let seed = 7105;
    const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const yarn = Array.from({ length: size }, () => rand() - .5);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const thread = ((x + y) & 7) < 4 ? x : y;
        const h = ((thread & 3) % 3 ? .4 : -.4) + .42 * yarn[thread] +
          .22 * yarn[(x + y) % size] + .65 * (rand() - .5);
        const value = relief ? 128 + 104 * h : 233 + 23 * h + 13 * yarn[y >> 1] + 8 * yarn[x >> 2];
        const i = (y * size + x) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
  if (relief) map.colorSpace = THREE.NoColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(4, 4);
  return map;
}

function pillowGeometry(side) {
  const pillow = new THREE.BoxGeometry(.72, .205, .49, 40, 4, 30);
  const p = pillow.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), y = p.getY(i);
    const u = x / .36, v = z / .245;
    const fill = Math.max(0, (1 - u * u) * (1 - v * v)) ** .42;
    const pinch = Math.sin(18 * v + 6 * u + side) * u ** 6 + Math.cos(22 * u - 5 * v) * v ** 6;
    p.setXYZ(i, x * (1 - .044 * v * v), y * (.15 + fill + .07 * pinch) +
      .011 * Math.sin(4 * u - side * v) * v, z * (1 - .045 * u * u));
  }
  pillow.computeVertexNormals();
  return pillow;
}

function addRecessedStrip(parent, name, length, y, z, color) {
  const shade = new THREE.MeshStandardMaterial({
    color: 0x261b25, emissive: color, emissiveIntensity: .65, roughness: .84,
  });
  const strip = mount(parent, new THREE.PlaneGeometry(length, .024), shade, 0, y, z);
  strip.name = name;
  strip.rotation.x = Math.PI / 2;
}

const mattress = { width: 1.79, length: 2.23, centerZ: .014, centerY: .499, thickness: .171 };

function addFootContacts(parent, name, placements, width, depth) {
  const contacts = new THREE.Group();
  contacts.name = name;
  for (const [x, z] of placements) {
    const foot = createFloorContact(`${name} patch`, width, depth, .43);
    foot.position.set(x, .008, z);
    contacts.add(foot);
  }
  function sync(quality) { contacts.visible = quality === 'CINEMA'; }
  on('quality', sync);
  sync(state.quality);
  parent.add(contacts);
}

function createQuiltSurface() {
  const width = 2.08;
  const head = -.68;
  const tail = 1.23;
  const length = tail - head;
  const center = (head + tail) / 2;
  const thickness = .072;
  const radius = .054;
  const openCrease = .996;
  const turnLength = Math.PI * radius;
  const directionX = .62;
  const directionZ = Math.sqrt(1 - directionX ** 2);
  let outerCorner = 0;
  const bounds = new THREE.Box3(
    new THREE.Vector3(-width / 2 - .032, -.33, head - .04),
    new THREE.Vector3(width / 2 + .032, .39, tail + .045),
  );

  // Fold profile adapted from artemis-original/src/living-cabin.js (MIT).
  function surfaceHeight(x, z) {
    const u = THREE.MathUtils.clamp(x / width + .5, 0, 1);
    const v = THREE.MathUtils.clamp((z - head) / length, 0, 1);
    // Each crease softens and spreads as it travels away from the pull.
    const folds =
      .040 * pull(x + .57 - .28 * z + .065 * Math.sin(5 * z), z - .49, .57, .055) +
      .043 * pull(x + .27 + .76 * z + .05 * Math.sin(6 * z), z, .36, .042) +
      .032 * pull(x - .08 - .34 * z + .07 * Math.cos(5 * z), z - .86, .52, .043) +
      .039 * pull(z + .03 - .46 * x + .06 * Math.sin(5 * x), x - .74, .43, .052) +
      .023 * pull(x + .44 - .7 * z, z - 1.07, .28, .023) +
      .021 * pull(x - .64 + .28 * z, z + .31, .33, .021) +
      .018 * pull(z + .57 * x - 1.26, x - .96, .36, .025) +
      .029 * pull(z - .67 - .2 * x, x - .82, .28, .029) +
      .022 * pull(z + .33 - .16 * x, x + .12, .57, .032);
    const loft = Math.sin(Math.PI * u) ** .36 * Math.sin(Math.PI * v) ** .35;
    const billow = .016 * Math.sin(8 * x - 2 * z + Math.sin(6 * z)) + .011 * Math.sin(10 * z + 4 * x);
    const wrinkle = .0035 * Math.sin(36 * x + 9 * z + 2 * Math.sin(z * 9 - x * 4)) *
      Math.cos(6 * x + 11 * z) + .0009 * Math.sin(52 * z - 25 * x + Math.sin(x * 7));
    const side = THREE.MathUtils.smoothstep(Math.abs(x) + .012 * Math.cos(7 * z), mattress.width / 2 - .068, width / 2 + .03);
    const foot = THREE.MathUtils.smoothstep(z + .009 * Math.sin(8 * x), mattress.centerZ + mattress.length / 2 - .055, tail + .02);
    const overhang = .245 * Math.hypot(side, foot) - .038 * side * foot +
      side * (.024 * Math.sin(12 * z + x * 4) + .015 * Math.cos(26 * z)) +
      foot * (.026 * Math.cos(9 * x + Math.sin(7 * x)) + .012 * Math.sin(23 * x));
    return .029 + loft * (.077 + folds + billow + wrinkle) - overhang;
  }

  function pull(across, along, reach, spread) {
    const t = across / (spread + .055 * Math.abs(along));
    return Math.exp(-((along / reach) ** 2)) *
      (.70 * Math.exp(-((t + 1.3) ** 2)) - Math.exp(-t * t));
  }

  // The turn-down stays behind the moving diagonal crease when opening.
  function createTurnDown() {
    const band = new THREE.PlaneGeometry(1, 1, 104, 18);
    const { position, uv } = band.attributes;
    for (let i = 0; i < position.count; i++) {
      const t = 1 - uv.getY(i);
      const x = (uv.getX(i) - .5) * (width - .034 + .012 * Math.sin(t * Math.PI));
      const z = head + .018 + t * (.264 + .056 * Math.sin(4 * x) - .028 * Math.cos(7 * x)) +
        .024 * Math.sin(t * Math.PI);
      const roll = .042 * Math.sin(Math.PI * t) ** .48 + .008 * Math.sin(x * 16 + t * 2) * t;
      position.setXYZ(i, x, surfaceHeight(x, z) + thicknessAt(x, z) * thickness / 2 + .006 + roll, z);
      uv.setY(i, (1 - t) * .15);
    }
    band.computeVertexNormals();
    return band;
  }

  function thicknessAt(x, z) {
    const side = THREE.MathUtils.smoothstep(Math.abs(x), .79, width / 2);
    const end = 1 - THREE.MathUtils.smoothstep(z, head, head + .14) + THREE.MathUtils.smoothstep(z, 1.04, tail);
    return 1 - .26 * Math.max(side, end);
  }

  function makeSurface(segments) {
    const geometry = new THREE.BoxGeometry(width, thickness, length, segments, 2, segments);
    const positions = geometry.attributes.position;
    positions.setUsage(THREE.DynamicDrawUsage);
    geometry.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    const color = new Float32Array(positions.count * 3);
    const foldVertices = [];
    const seam = new Map();
    for (let i = 0; i < positions.count; i++) {
      const baseX = positions.getX(i);
      const baseZ = positions.getZ(i) + center;
      const taper = THREE.MathUtils.smoothstep(baseZ, head, tail);
      const layerY = positions.getY(i);
      const piping = Math.abs(layerY) < 1e-5 ? .008 : 0;
      const side = THREE.MathUtils.smoothstep(Math.abs(baseX), .83, width / 2);
      const foot = THREE.MathUtils.smoothstep(baseZ, 1, tail);
      const x = baseX + .011 * Math.sin(baseZ * 4.1 + baseX) * taper + piping * baseX / (width / 2);
      const z = baseZ + .013 * Math.sin(baseX * 6.2 - baseZ * 3.2) * taper + piping * (baseZ - center) / (length / 2);
      const layer = positions.getY(i) * thicknessAt(x, z);
      const y = surfaceHeight(x, z);
      if (Math.abs(baseX) >= width / 2 - 1e-5 || baseZ <= head + 1e-5 || baseZ >= tail - 1e-5) {
        const key = [baseX, layerY, baseZ].map(value => Math.round(value * 1e5)).join('/');
        if (!seam.has(key)) seam.set(key, []);
        seam.get(key).push(i);
      }
      const drapedX = x + side * (.019 * Math.sin(21 * z + x) + .009 * Math.sin(39 * z));
      const drapedZ = z + foot * (.022 * Math.sin(17 * x + z) + .011 * Math.sin(33 * x));
      const projection = drapedX * directionX + drapedZ * directionZ;
      outerCorner = Math.max(outerCorner, projection);
      positions.setXYZ(i, drapedX, y + layer, drapedZ);
      if (projection > openCrease) foldVertices.push({ i, x: drapedX, y, z: drapedZ, layer, projection });

      const step = .047;
      const neighbors = (surfaceHeight(x + step, z) + surfaceHeight(x - step, z) +
        surfaceHeight(x, z + step) + surfaceHeight(x, z - step)) / 4;
      const trough = THREE.MathUtils.clamp((neighbors - y) * 24, 0, .32);
      const hem = .13 * Math.max(side, foot);
      const cuff = .32 * (1 - THREE.MathUtils.smoothstep(z - .056 * Math.sin(4 * x) + .028 * Math.cos(7 * x), -.413, -.34));
      const shade = (1 - trough - hem) * (1 - cuff) * (layer < 0 ? .85 : 1);
      color.fill(shade, i * 3, i * 3 + 3);
    }
    geometry.boundingBox = bounds;
    geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    const joins = [...seam.values()].filter(indices => indices.length > 1);
    const average = new THREE.Vector3();
    const corner = new THREE.Vector3();
    function updateNormals() {
      geometry.computeVertexNormals();
      if (state.quality !== 'CINEMA') return;
      const normals = geometry.attributes.normal;
      // Smooth the stitched edges while retaining the separate UV faces.
      for (const indices of joins) {
        average.set(0, 0, 0);
        for (const i of indices) average.add(corner.fromBufferAttribute(normals, i));
        average.normalize();
        for (const i of indices) {
          corner.fromBufferAttribute(normals, i).lerp(average, .72).normalize();
          normals.setXYZ(i, corner.x, corner.y, corner.z);
        }
      }
    }

    return {
      geometry,
      updateNormals,
      fold(crease) {
        for (const { i, x, y, z, layer, projection } of foldVertices) {
          const distance = projection - crease;
          if (distance <= 0) {
            positions.setXYZ(i, x, y + layer, z);
            continue;
          }
          const angle = Math.min(Math.PI, distance / radius);
          const slide = (radius + layer) * Math.sin(angle) - Math.max(0, distance - turnLength) - distance;
          const foldedX = x + directionX * slide;
          const foldedZ = z + directionZ * slide;
          const fraction = .5 - .5 * Math.cos(angle);
          const level = THREE.MathUtils.lerp(y, surfaceHeight(foldedX, foldedZ), fraction);
          positions.setXYZ(i, foldedX, level + 2 * radius * fraction + layer * Math.cos(angle), foldedZ);
        }
        positions.needsUpdate = true;
        updateNormals();
      },
    };
  }

  const duvet = makeSurface(104);
  on('quality', duvet.updateNormals);
  duvet.updateNormals();
  const size = bounds.getSize(new THREE.Vector3());
  const offset = bounds.getCenter(new THREE.Vector3());
  const picker = new THREE.BoxGeometry(size.x, size.y, size.z).translate(offset.x, offset.y, offset.z);
  return {
    geometry: duvet.geometry,
    turnDown: createTurnDown(),
    picker,
    deform(t) {
      duvet.fold(THREE.MathUtils.lerp(outerCorner, openCrease, t));
    },
  };
}

function cardMap() {
  return artwork(384, 256, ctx => {
    ctx.fillStyle = '#d5bd97';
    ctx.fillRect(0, 0, 384, 256);
    ctx.strokeStyle = '#887257';
    ctx.lineWidth = 2;
    ctx.strokeRect(13, 13, 358, 230);
    ctx.strokeStyle = '#ab9070';
    ctx.strokeRect(21, 21, 342, 214);
    ctx.fillStyle = '#725444';
    ctx.textAlign = 'center';
    ctx.font = '38px Georgia, serif';
    ctx.fillText('Winter Log', 178, 102);
    ctx.font = '19px "Microsoft YaHei", sans-serif';
    ctx.fillText('万里阳光号 · 圣诞航海日志', 178, 137);
    ctx.font = '14px Georgia, serif';
    ctx.fillText('GRAND LINE / 25 DEC', 178, 173);
    ctx.fillStyle = '#81374e';
    ctx.beginPath();
    ctx.arc(313, 196, 27, 0, Math.PI * 2);
    ctx.fill();
    ghostCrest(ctx, 313, 198, 26, { paper: '#d6a08f', ink: '#81374e', rose: '#d6a08f' });
    ctx.fillStyle = '#725444';
    for (const [x,z] of [[49,56],[332,55],[53,195],[330,199]]) {
      ctx.fillRect(x-1,z-5,2,10);
      ctx.fillRect(x-5,z-1,10,2);
    }
  });
}

function createBed(parent, wood) {
  const bed = new THREE.Group();
  bed.name = 'Bunk';
  bed.position.set(-2.83, 0, -1.69);
  parent.add(bed);
  const cream = new THREE.MeshStandardMaterial({ color: 0xaaa092, roughness: 0.94 });
  const map = linenMap(), bumpMap = linenMap(true);
  const cushion = new THREE.MeshStandardMaterial({
    color: 0xe3dad0, map, bumpMap, bumpScale: .00065, roughness: .91, side: THREE.DoubleSide,
  });
  const quiltMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x34545b, map, bumpMap, bumpScale: .0018,
    side: THREE.DoubleSide, roughness: .91, vertexColors: true, sheenColor: 0xa0bfca, sheenRoughness: .76,
  });
  const setFabric = quality => { quiltMaterial.sheen = quality === 'CINEMA' ? .33 : 0; };
  on('quality', setFabric);
  setFabric(state.quality);
  const darkWalnut = wood.clone();
  darkWalnut.color.setHex(0x896c5c);
  darkWalnut.roughness = 0.71;
  const leatherRelief = artwork(256, 256, ctx => {
    ctx.fillStyle = '#929292';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 12100; i++) {
      ctx.fillStyle = i % 3 ? 'rgba(28,28,28,.20)' : 'rgba(218,218,218,.16)';
      ctx.fillRect(i * 91.183 % 256, i * 57.349 % 256, 1.25, 1);
    }
  });
  leatherRelief.colorSpace = THREE.NoColorSpace;
  const leather = new THREE.MeshStandardMaterial({
    color: 0x58372a, roughness: 0.84, bumpMap: leatherRelief, bumpScale: 0.015,
  });
  const inset = leather.clone();
  inset.color.setHex(0x674535);

  for (const x of [-0.69, 0.69]) {
    for (const z of [-0.93, 0.93]) block(bed, darkWalnut, x, 0.102, z, 0.17, 0.204, 0.17, 0.045, true);
  }
  block(bed, darkWalnut, 0, 0.294, 0, 1.86, 0.26, 2.34, 0.095, true).name = 'Walnut bed base';
  block(bed, darkWalnut, 0, 0.421, 0, 1.80, 0.059, 2.29, 0.025);
  block(bed, leather, 0, 0.637, -1.13, 1.82, 0.842, 0.199, 0.090, true).name = 'Padded leather headboard';
  for (const x of [-0.55, 0, 0.55]) block(bed, inset, x, 0.717, -1.037, 0.529, 0.571, 0.079, 0.039);
  block(bed, cream, 0, mattress.centerY, mattress.centerZ,
    mattress.width, mattress.thickness, mattress.length, 0.078, true);
  const pillows = [];
  for (const [x, z, rotation] of [[-0.42, -0.83, 0.12], [0.40, -0.80, -0.10]]) {
    const pillow = mount(bed, pillowGeometry(Math.sign(x)), cushion, x, .686, z, true);
    pillow.name = 'Sand-colored pillow';
    pillow.rotation.set(0.10, rotation, x < 0 ? 0.06 : -0.07);
    pillows.push(pillow);
    registerMovableProp(pillow, { kind: 'pillow', radius: .448, halfExtents: [.36, .103, .245], fixedParent: true });
  }

  const keepsakes = new THREE.Group();
  keepsakes.name = 'Christmas card keepsake';
  const paperWidth = .24;
  const paperDepth = .16;
  const paperThickness = .002;
  const mattressTop = mattress.centerY + mattress.thickness / 2;
  // Set the card inside the mattress edge, where the fold can clear the entire cover.
  keepsakes.position.set(.72, mattressTop + .0007, .98);
  keepsakes.rotation.y = Math.PI / 12;
  bed.add(keepsakes);
  const paper = new THREE.MeshStandardMaterial({ color: 0xe6d0a7, roughness: .92 });
  block(keepsakes, paper, 0, paperThickness / 2, 0, paperWidth, paperThickness, paperDepth);
  const card = mount(keepsakes, new THREE.PlaneGeometry(paperWidth, paperDepth),
    new THREE.MeshStandardMaterial({ map: cardMap(), roughness: .88 }), 0, paperThickness + .0002, 0);
  card.name = 'Christmas card';
  card.rotation.x = -Math.PI / 2;

  const quilt = createQuiltSurface();
  mount(bed, quilt.turnDown, cushion, 0, .6, 0).name = 'Folded linen edge';
  const blanket = mount(bed, quilt.geometry, quiltMaterial, 0, 0.6, 0);
  blanket.name = 'Blanket';
  const pick = mount(blanket, quilt.picker, new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }), 0, 0, 0);
  let blanketOpen = false;
  let progress = 0;
  function toggleBlanket() { blanketOpen = !blanketOpen; }
  blanket.userData.interactable = {
    get label() { return blanketOpen ? '点击盖回被子' : '点击掀开被子'; },
    sound: 'blanket',
    onClick: toggleBlanket,
  };

  const collider = new THREE.Box3().setFromObject(bed);
  const bedContact = createFloorContact('Bunk contact shadow', 3.1, 3.6, .76, 'box');
  bedContact.position.y = .011;
  bed.add(bedContact);
  addFootContacts(bed, 'Bed feet contact shadows', [[-.69, -.93], [-.69, .93], [.69, -.93], [.69, .93]], .36, .36);
  addRecessedStrip(bed, 'Recessed rose bed light', 1.57, .161, 1.08, 0x9b5d74);
  batchStaticMeshes(bed, () => 'Bunk static trim', mesh => mesh.children.length === 0 && !pillows.includes(mesh));
  bed.traverse(object => { if (!pillows.includes(object)) freezeTransform(object); });
  return {
    collider, toggleBlanket, interactableTargets: [pick],
    revealCard() {
      if (blanketOpen) return;
      toggleBlanket();
      emit('audio:sfx', 'blanket');
    },
    update(delta) {
      const next = THREE.MathUtils.clamp(progress + (blanketOpen ? 1 : -1) * delta * 1.15, 0, 1);
      if (next === progress) return;
      progress = next;
      quilt.deform(THREE.MathUtils.smoothstep(progress, 0, 1));
    },
  };
}

function createDeckKumashi(parent, environment, applyGiftLighting) {
  const collider = new THREE.Box3();
  const restingBounds = new THREE.Box3();
  let prop;

  loadGiftAsset({
    mode: 'glb', assetUrl: '/gifts/kumashi.glb', targetHeight: 1.15, rotationY: -Math.PI / 3,
  }, { environment, fillLight: false, environmentIntensity: .30, emissiveIntensity: 0 }).then(({ node, bounds }) => {
    node.name = 'Kumashi';
    node.position.set(-1.42, -bounds.min.y, -1.31);
    bindCharacterFinish(node, true, applyGiftLighting);
    node.traverse(mesh => {
      if (mesh !== node) freezeTransform(mesh);
      if (!mesh.isMesh) return;
      mesh.receiveShadow = true;
    });
    const size = bounds.getSize(new THREE.Vector3());
    const halfSize = size.clone().multiplyScalar(.5);
    restingBounds.copy(bounds).translate(node.position);
    const contact = createFloorContact('Kumashi contact shadow', size.x * 1.52, size.z * 1.56, .84);
    contact.position.y = .011;
    const feet = [-1, 1].map(sign => {
      const patch = createFloorContact('Kumashi foot', .33, .24, .82);
      patch.position.y = .012;
      parent.add(patch);
      return { patch, local: new THREE.Vector3(sign * size.x * .19, 0, 0).applyQuaternion(node.quaternion.clone().invert()) };
    });
    parent.add(node, contact);
    const body = registerMovableProp(node, {
      kind: 'kumashi', radius: halfSize.length(), halfExtents: halfSize.toArray(), centerY: halfSize.y,
    });
    prop = { node, body, contact, feet };
    update();
  }).catch(error => console.warn('库玛西模型加载失败', error));

  function update() {
    if (!prop) return;
    const { node, body, contact } = prop;
    if (state.zeroGravity || body.gravityManaged) collider.makeEmpty();
    else collider.copy(restingBounds);
    const lift = node.position.y - body.initialPosition.y;
    updateFloorContact(contact, node.position, lift);
    for (const { patch, local } of prop.feet) {
      patch.position.copy(local).applyQuaternion(node.quaternion).add(node.position);
      patch.position.y = .012;
      updateFloorContact(patch, patch.position, lift, state.quality === 'CINEMA' ? 1 : 0);
    }
  }

  return { collider, update };
}

function knitMap(badge) {
  return artwork(256, 256, ctx => {
    const red = Boolean(badge);
    ctx.fillStyle = red ? '#853640' : '#dfd5c3';
    ctx.fillRect(0, 0, 256, 256);
    ctx.lineWidth = 1;
    for (let y = -4; y < 259; y += 5) {
      for (let x = y % 2 ? 1 : -2; x < 259; x += 5) {
        ctx.strokeStyle = red ? 'rgba(232,139,133,0.26)' : 'rgba(255,251,232,0.48)';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 2.4, y + 4);
        ctx.lineTo(x + 4.7, y);
        ctx.stroke();
      }
    }
    badge?.(ctx, 89, 109, 88);
  });
}

function createStocking(parent) {
  const garland = new THREE.Group();
  garland.name = 'Stocking garland';
  garland.position.set(-3.65, 1.77, -1.91);
  garland.rotation.y = Math.PI / 2;
  parent.add(garland);
  const badges = [strawHatSkull, hollowBadge, anchorBadge];
  const fur = new THREE.MeshStandardMaterial({ map: knitMap(), roughness: 0.98 });
  const ropeMaterial = new THREE.MeshStandardMaterial({ color: 0x9a7b5d, roughness: 0.92 });
  const rope = new THREE.CatmullRomCurve3([
    [-0.80, 0.095, 0.014], [-0.52, 0.026, 0.035], [0, -0.017, 0.047],
    [0.52, 0.023, 0.036], [0.80, 0.095, 0.014],
  ].map(point => new THREE.Vector3(...point)));
  mount(garland, new THREE.TubeGeometry(rope, 29, 0.009, 6), ropeMaterial, 0, 0, 0);
  for (const x of [-0.80, 0.80]) {
    mount(garland, new THREE.TorusGeometry(0.021, 0.006, 6, 10), ropeMaterial, x, 0.095, 0.014);
  }
  const shape = new THREE.Shape();
  shape.moveTo(-0.106, 0);
  shape.lineTo(0.104, 0);
  shape.quadraticCurveTo(0.08, -0.18, 0.093, -0.28);
  shape.quadraticCurveTo(0.115, -0.31, 0.186, -0.33);
  shape.quadraticCurveTo(0.258, -0.37, 0.235, -0.45);
  shape.quadraticCurveTo(0.203, -0.53, 0.051, -0.50);
  shape.quadraticCurveTo(-0.139, -0.478, -0.121, -0.32);
  shape.closePath();
  const sock = new THREE.ExtrudeGeometry(shape,
    { depth: 0.054, bevelEnabled: true, bevelSegments: 2, bevelSize: 0.020, bevelThickness: 0.016 });
  const { position, uv } = sock.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (position.getX(i) + 0.153) / 0.44, (position.getY(i) + 0.55) / 0.58);
  const cuff = new RoundedBoxGeometry(0.263, 0.113, 0.104, 2, 0.044);
  const loop = new THREE.TorusGeometry(0.026, 0.006, 6, 12);

  const particles = [];
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const colors = [0xee5370, 0x72d4a1, 0xfac662, 0x95cdff, 0xf8e5d4].map(color =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.38 }));
  for (let i = 0; i < 12; i++) {
    const particle = mount(parent, geometry, colors[i % colors.length], 0, 0, 0);
    particle.userData.ignorePicking = true;
    particle.visible = false;
    particles.push({ particle, velocity: new THREE.Vector3(), life: 0 });
  }
  function shakeStocking(record) {
    record.strength = 1;
    record.phase = 0;
    const origin = record.group.localToWorld(new THREE.Vector3(0, -0.07, 0.14));
    particles.forEach(({ particle, velocity }, index) => {
      particle.visible = true;
      particle.position.copy(origin);
      particle.scale.setScalar(0.027);
      velocity.set(0.48 + Math.random() * 0.85, 0.90 + Math.random() * 0.84, (Math.random() - 0.5) * 1.5);
      particles[index].life = 0.50 + Math.random() * 0.32;
    });
  }
  function playStocking(record) {
    shakeStocking(record);
    emit('audio:sfx', 'stocking');
  }
  const stockings = [-0.52, 0, 0.52].map((x, i) => {
    const group = new THREE.Group();
    group.name = 'Christmas stocking';
    group.position.set(x, i === 1 ? -0.053 : -0.013, 0.030 + (i === 1 ? 0.012 : 0));
    const tilt = (i - 1) * 0.11;
    group.rotation.z = tilt;
    garland.add(group);
    const knit = new THREE.MeshStandardMaterial({ map: knitMap(badges[i]), roughness: 0.95 });
    mount(group, sock, knit, 0, 0, 0);
    mount(group, cuff, fur, 0, -0.02, 0.031);
    mount(group, loop, ropeMaterial, 0, 0.041, 0.023);
    const record = { group, tilt, strength: 0, phase: 0 };
    group.userData.interactable = { label: '点击摇一摇圣诞袜', onClick: () => playStocking(record) };
    return record;
  });
  function update(delta) {
    for (const record of stockings) {
      record.phase += delta * 13.3;
      record.strength *= Math.exp(-3 * delta);
      record.group.rotation.z = record.tilt + Math.sin(record.phase) * record.strength * 0.41;
    }
    for (const candy of particles) {
      if (!candy.particle.visible) continue;
      candy.life -= delta;
      candy.velocity.y -= 4.2 * delta;
      candy.particle.position.addScaledVector(candy.velocity, delta);
      candy.particle.rotation.x += delta * 5;
      candy.particle.scale.setScalar(0.027 * Math.min(1, Math.max(0, candy.life * 5)));
      candy.particle.visible = candy.life > 0;
    }
  }
  return {
    interactableTargets: stockings.flatMap(({ group }) => group.children),
    shakeCenter: () => playStocking(stockings[1]),
    update,
  };
}

function chartMap() {
  return artwork(256, 192, ctx => {
    ctx.fillStyle = '#183125';
    ctx.fillRect(0, 0, 256, 192);
    ctx.strokeStyle = '#80c8ac';
    ctx.lineWidth = 1;
    ctx.strokeRect(9, 9, 238, 174);
    for (const radius of [36, 61, 93]) {
      ctx.beginPath();
      ctx.ellipse(125, 96, radius, radius * 0.60, -0.36, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#d4f2dc';
    for (let i = 0; i < 61; i++) ctx.fillRect(15 + (i * 61) % 224, 15 + (i * 43) % 164, 1.8, 1.8);
    ctx.fillRect(123, 65, 5, 61);
    ctx.fillRect(93, 94, 64, 4);
  });
}

function logMap() {
  return artwork(192, 128, ctx => {
    ctx.fillStyle = '#d0b18c';
    ctx.fillRect(0, 0, 192, 128);
    ctx.fillStyle = '#3b3436';
    ctx.font = '26px sans-serif';
    ctx.fillText('航行日志', 19, 36);
    for (const [i, width] of [108, 131, 99, 123, 86].entries()) ctx.fillRect(20, 51 + i * 11, width, 2);
  });
}

function createDeskDetails(desk, drawer, wood, alloy, trim) {
  const clock = new THREE.Group();
  clock.name = 'Flip clock';
  clock.position.set(0.86, 1.001, -0.15);
  clock.rotation.y = -0.22;
  desk.add(clock);
  block(clock, wood, 0, 0.091, 0, 0.411, 0.170, 0.158, 0.027);
  block(clock, alloy, 0, 0.092, 0.078, 0.369, 0.133, 0.014, 0.012);
  block(clock, trim, 0, 0.027, 0.046, 0.289, 0.012, 0.066, 0.003);
  const numbers = artwork(384, 128, () => {});
  const face = mount(clock, new THREE.PlaneGeometry(0.341, 0.107),
    new THREE.MeshBasicMaterial({ map: numbers }), 0, 0.091, 0.086);
  face.name = 'Live clock display';
  registerMovableProp(clock, {
    kind: 'desk-prop', radius: .259, centerY: .091, halfExtents: [.206, .091, .086], fixedParent: true,
  });
  const ctx = numbers.image.getContext('2d');
  let shown = '';
  let previous = '';
  let flip = 1;

  function updateClock(delta) {
    const time = new Date();
    const hours = String(time.getHours()).padStart(2, '0');
    const minutes = String(time.getMinutes()).padStart(2, '0');
    const value = hours + minutes;
    if (value !== shown) {
      previous = shown || value;
      shown = value;
      flip = previous === shown ? 1 : 0;
    } else if (flip === 1) return;
    flip = Math.min(1, flip + delta * 3.8);
    const digit = (text, x, color) => {
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 86px Georgia, serif';
      ctx.fillText(text, x, 65);
    };
    ctx.fillStyle = '#131016';
    ctx.fillRect(0, 0, 384, 128);
    for (let i = 0; i < 4; i++) {
      const x = 56 + i * 90 + (i > 1 ? 6 : -4);
      ctx.fillStyle = '#27232a';
      ctx.fillRect(x - 37, 8, 74, 112);
      digit(shown[i], x, '#cbbb9c');
      if (flip < 1 && shown[i] !== previous[i]) {
        const top = Math.round(56 * Math.max(0, 1-flip*2));
        if (top > 1) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x - 37, 64 - top, 74, top);
          ctx.clip();
          ctx.fillStyle = '#373039';
          ctx.fillRect(x - 37, 64 - top, 74, top);
          digit(previous[i], x, '#d7c9ac');
          ctx.restore();
        }
      }
      ctx.fillStyle = '#141116';
      ctx.fillRect(x - 37, 63, 74, 2);
    }
    ctx.fillStyle = '#8c7d68';
    ctx.fillRect(191, 44, 3, 4);
    ctx.fillRect(191, 80, 3, 4);
    numbers.needsUpdate = true;
  }
  updateClock(0);

  const tray = new THREE.MeshStandardMaterial({ color:0xb0a28c, roughness:0.82 });
  const cookie = new THREE.MeshStandardMaterial({ color:0xb18150, roughness:0.93 });
  const chocolate = new THREE.MeshStandardMaterial({ color:0x573629, roughness:0.97 });
  const crumbs = new THREE.DodecahedronGeometry(0.008,0);
  const biscuit = new THREE.CylinderGeometry(0.043,0.039,0.018,17);
  const plate = new THREE.Group();
  plate.name = 'Christmas cookie plate';
  plate.position.set(.24, 1.009, .237);
  desk.add(plate);
  const targets = [mount(plate, new THREE.CylinderGeometry(.117, .09, .017, 28), tray, 0, 0, 0)];
  const cookies = [[-.036, -.036], [.033, -.014], [-.01, .045]].map(([x, z], index) => {
    const pastry = new THREE.Group();
    pastry.position.set(x, .016, z);
    pastry.rotation.y = index * .78;
    plate.add(pastry);
    targets.push(mount(pastry, biscuit, cookie, 0, 0, 0));
    for (let i = 0; i < 4; i++) {
      const angle = i * 1.91 + index;
      mount(pastry, crumbs, chocolate, Math.cos(angle) * .024, .012, Math.sin(angle) * .025);
    }
    return pastry;
  });
  let hop = 1;
  plate.userData.interactable = {
    label: '点击尝一块圣诞曲奇',
    sound: 'cookie',
    onClick() {
      if (hop === 1) hop = 0;
      emit('props:notice', '咔嚓！圣诞曲奇补充航海能量 +100%');
    },
  };
  registerMovableProp(plate, {
    kind: 'desk-prop', radius: .128, centerY: .038, halfExtents: [.117, .048, .117], fixedParent: true,
  });

  const photo = artwork(256, 294, photoCtx => {
    photoCtx.fillStyle = '#cfbc9c';
    photoCtx.fillRect(0,0,256,294);
    photoCtx.fillStyle = '#242831';
    photoCtx.fillRect(15,16,226,220);
    photoCtx.fillStyle = '#487889';
    photoCtx.beginPath();photoCtx.arc(128,124,76,0,Math.PI*2);photoCtx.fill();
    photoCtx.fillStyle = '#5b4238';
    photoCtx.font = '16px Georgia, serif';
    photoCtx.fillText('Earthrise',24,268);
  });
  const planet = new Image();
  planet.addEventListener('load',()=>{
    const ink=photo.image.getContext('2d');
    ink.save();
    ink.beginPath();ink.arc(128,124,76,0,Math.PI*2);ink.clip();
    ink.drawImage(planet,779,196,565,559,52,48,152,152);
    const shadow=ink.createRadialGradient(100,95,29,123,124,81);
    shadow.addColorStop(0,'rgba(0,0,0,0)');
    shadow.addColorStop(1,'rgba(12,20,33,.78)');
    ink.fillStyle=shadow;ink.fillRect(52,48,152,152);
    ink.restore();
    photo.needsUpdate=true;
  });
  planet.src=import.meta.env.BASE_URL+'textures/earth_atmos_2048.jpg';
  const polaroid=mount(drawer,new THREE.PlaneGeometry(.174,.201),
    new THREE.MeshStandardMaterial({map:photo,roughness:.91}),-.365,-.039,-.149);
  polaroid.name='Earth Polaroid';
  polaroid.rotation.set(-Math.PI/2,.18,0,'YXZ');
  const caneCurve=new THREE.CatmullRomCurve3([
    [0,0,-.087],[0,0,-.026],[0,0,.041],[.023,0,.068],[.046,0,.07],[.069,0,.052],
  ].map(point=>new THREE.Vector3(...point)));
  const candy=artwork(128,32,candyCtx=>{
    candyCtx.fillStyle='#ddd1b8';candyCtx.fillRect(0,0,128,32);
    candyCtx.fillStyle='#973e43';
    for(let x=0;x<128;x+=18)candyCtx.fillRect(x,0,8,32);
  });
  const cane=mount(drawer,new THREE.TubeGeometry(caneCurve,26,.011,8),
    new THREE.MeshStandardMaterial({map:candy,roughness:.48}),.301,-.016,-.193);
  cane.name='Drawer candy cane';
  cane.rotation.y=-.20;
  return {
    clock, plate,
    targets,
    update(delta) {
      updateClock(delta);
      if (hop === 1) return;
      hop = Math.min(1, hop + delta / .50);
      cookies.forEach((pastry, index) => {
        const t = THREE.MathUtils.clamp((hop - index * .11) / .76, 0, 1);
        pastry.position.y = .016 + Math.sin(Math.PI * t) * (.054 - index * .007);
        pastry.rotation.z = Math.sin(2 * Math.PI * t) * .17;
      });
    },
  };
}

function addNauticalDeskProps(desk, trim) {
  const straw = new THREE.MeshStandardMaterial({
    color: 0xd5a064, roughness: .86,
    map: artwork(256, 128, ctx => {
      ctx.fillStyle = '#d7b27e';
      ctx.fillRect(0, 0, 256, 128);
      for (let y = 0; y < 128; y += 4) {
        for (let x = -6; x < 260; x += 9) {
          ctx.strokeStyle = (x + y) % 3 ? 'rgba(102,63,40,.36)' : 'rgba(250,224,160,.49)';
          ctx.beginPath();
          ctx.moveTo(x + y % 9, y);
          ctx.lineTo(x + 7 + y % 9, y + 2);
          ctx.stroke();
        }
      }
    }),
  });
  const band = new THREE.MeshStandardMaterial({ color: 0x97364a, roughness: .62 });
  const hat = new THREE.Group();
  hat.position.set(-.44, 1.012, .16);
  hat.name = 'Miniature straw hat';
  desk.add(hat);
  registerMovableProp(hat, {
    kind: 'straw-hat', centerY: .048, radius: .181, halfExtents: [.172, .048, .172], fixedParent: true,
  });
  const topper = new THREE.Group();
  hat.add(topper);
  mount(topper, new THREE.LatheGeometry([
    [0, .095], [.061, .096], [.081, .084], [.090, .052], [.090, .021],
    [.116, .015], [.151, .006], [.169, .012], [.172, .003], [.161, 0], [0, 0],
  ].reverse().map(([r, y]) => new THREE.Vector2(r, y)), 40), straw, 0, 0, 0);
  mount(topper, new THREE.CylinderGeometry(.091, .092, .017, 36, 1, true), band, 0, .034, 0);
  let hatHop = 1;
  hat.userData.interactable = {
    label: '点击草帽',
    sound: 'straw-hat',
    onClick() {
      if (hatHop === 1) hatHop = 0;
      emit('props:notice', '这顶草帽就先寄存在圣诞舱啦，准备出海！');
    },
  };

  const pose = new THREE.Group();
  pose.position.set(.58, 1.003, .145);
  pose.rotation.y = -.26;
  pose.name = 'Glass Log Pose';
  desk.add(pose);
  mount(pose, new THREE.CylinderGeometry(.102, .118, .037, 36), trim, 0, .020, 0);
  mount(pose, new THREE.TorusGeometry(.089, .006, 8, 28), trim, 0, .042, 0).rotation.x = Math.PI / 2;
  mount(pose, new THREE.CircleGeometry(.085, 32),
    new THREE.MeshStandardMaterial({ map: artwork(192, 192, ctx => {
      ctx.fillStyle = '#9e7968';
      ctx.fillRect(0, 0, 192, 192);
      compassRose(ctx, 96, 96, 72, '#774457', '#c4a580');
    }), roughness: .79 }), 0, .043, 0).rotation.x = -Math.PI / 2;
  const dial = new THREE.Group();
  dial.name = 'Log Pose needle';
  dial.rotation.y = .58;
  dial.rotation.z = -.14;
  dial.position.set(0, .083, 0);
  pose.add(dial);
  for (const [sign, color] of [[-1, 0xa74461], [1, 0xc3ac7f]]) {
    const needle = new THREE.Shape();
    needle.moveTo(-.016, 0);
    needle.lineTo(.016, 0);
    needle.lineTo(0, sign * .073);
    needle.closePath();
    mount(dial, new THREE.ShapeGeometry(needle),
      new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: .48, metalness: .39 }),
      0, 0, 0).rotation.x = -Math.PI / 2;
  }
  const dome = mount(pose, new THREE.SphereGeometry(.102, 32, 22), new THREE.MeshPhysicalMaterial({
    color: 0x91a7bc, transparent: true, opacity: .24, depthWrite: false, clearcoat: 1,
    metalness: .13, roughness: .14, envMapIntensity: .5,
  }), 0, .128, 0);
  dome.scale.y = .91;
  registerMovableProp(pose, {
    kind: 'desk-prop', radius: .201, centerY: .112, halfExtents: [.118, .112, .118], fixedParent: true,
  });
  let lock = 1;
  let turnFrom = dial.rotation.y;
  let turnTo = turnFrom;
  pose.userData.interactable = {
    label: '点击纪录指针',
    sound: 'log-pose',
    onClick() {
      if (lock === 1) {
        turnFrom = dial.rotation.y;
        turnTo = turnFrom + 4 * Math.PI;
        lock = 0;
      }
      emit('props:notice', '纪录指针已锁定：圣诞星海！');
    },
  };
  return {
    hat, topper, pose,
    targets: [...topper.children, dome],
    update(delta) {
      if (hatHop < 1) {
        hatHop = Math.min(1, hatHop + delta / .78);
        topper.position.y = .147 * Math.sin(Math.PI * hatHop);
        topper.rotation.y = 2 * Math.PI * THREE.MathUtils.smoothstep(hatHop, 0, 1);
      }
      if (lock < 1) {
        lock = Math.min(1, lock + delta / .77);
        dial.rotation.y = lock === 1 ? .58 : THREE.MathUtils.lerp(turnFrom, turnTo, 1 - (1 - lock) ** 3);
      }
    },
  };
}

function addBarrelMug(mug) {
  const staves = artwork(256, 128, ctx => {
    const shades = ['#693f28', '#805131', '#75492d', '#91603b'];
    for (let i = 0; i < 12; i++) {
      const x = i * 256 / 12;
      ctx.fillStyle = shades[i % shades.length];
      ctx.fillRect(x, 0, 256 / 12 + 1, 128);
      ctx.fillStyle = '#492a20';
      ctx.fillRect(x, 0, 1.4, 128);
      ctx.strokeStyle = 'rgba(53,29,22,.32)';
      for (let grain = 1; grain <= 4; grain++) {
        const line = x + grain * 4;
        ctx.beginPath();
        ctx.moveTo(line, 0);
        ctx.bezierCurveTo(line + Math.sin(i) * 2, 36, line - grain * .8, 64, line + 1, 128);
        ctx.stroke();
      }
    }
  });
  const timber = new THREE.MeshStandardMaterial({ map: staves, roughness: .80 });
  const polish = quality => { timber.roughness = quality === 'CINEMA' ? .48 : .80; };
  on('quality', polish);
  polish(state.quality);
  const profile = [
    [0, -.090], [.071, -.090], [.077, -.081], [.087, -.048], [.091, 0],
    [.089, .051], [.084, .086], [.078, .089], [.074, .077], [.073, .056], [0, .056],
  ].map(([radius, height]) => new THREE.Vector2(radius, height));
  mount(mug, new THREE.LatheGeometry(profile, 24), timber, 0, 0, 0).name = 'Barrel mug staves';

  const bands = [
    new THREE.CylinderGeometry(.093, .093, .020, 24, 1, true).translate(0, .046, 0),
    new THREE.CylinderGeometry(.090, .087, .022, 24, 1, true).translate(0, -.062, 0),
    new THREE.TorusGeometry(.081, .005, 6, 24).rotateX(Math.PI / 2).translate(0, .086, 0),
    new THREE.TorusGeometry(.048, .010, 7, 18).scale(1, 1.17, 1).translate(.105, .002, 0),
  ];
  const copper = new THREE.MeshStandardMaterial({ color: 0xa96e46, metalness: .52, roughness: .45 });
  mount(mug, mergeGeometries(bands), copper, 0, 0, 0).name = 'Barrel mug copper hoops';
  for (const band of bands) band.dispose();
  const cocoa = new THREE.MeshStandardMaterial({ color: 0x563428, roughness: .39 });
  mount(mug, new THREE.CircleGeometry(.074, 24), cocoa, 0, .070, 0).rotation.x = -Math.PI / 2;
}

function createDesk(parent, wood, alloy, trim) {
  const desk = new THREE.Group();
  desk.name = 'Writing desk';
  // The back edge clears the nearest low wall light by about 15 mm.
  desk.position.set(3.377, 0, 0.31);
  desk.rotation.y = -Math.PI / 2;
  parent.add(desk);

  for (const side of [-1, 1]) {
    block(desk, alloy, side * 1.20, 0.467, -0.02, 0.088, 0.91, 0.69, 0.017, true);
    block(desk, wood, side * 1.215, 0.51, -0.015, 0.060, 0.73, 0.56, 0.014);
    block(desk, trim, side * 1.20, 0.072, 0.30, 0.106, 0.023, 0.084, 0.006);
  }
  block(desk, alloy, 0, 0.86, -0.036, 2.52, 0.12, 0.83, 0.027, true);
  block(desk, wood, 0, 0.956, 0, 2.66, 0.091, 0.91, 0.039, true);
  block(desk, trim, 0, 0.945, 0.452, 2.42, 0.018, 0.016, 0.004);
  const collider = new THREE.Box3().setFromObject(desk);
  desk.add(createFloorContact('Writing desk contact shadow', 3.22, 1.31, .59));
  addFootContacts(desk, 'Desk feet contact shadows', [[-1.20, .05], [1.20, .05]], .36, .91);
  addRecessedStrip(desk, 'Recessed rose desk light', 1.86, .796, .343, 0x85536e);

  const drawer = new THREE.Group();
  drawer.name = 'Desk drawer';
  drawer.position.set(0.22, 0.747, 0.034);
  desk.add(drawer);
  block(drawer, alloy, 0, -0.066, 0, 1.06, 0.034, 0.665, 0.009);
  for (const x of [-0.52, 0.52]) block(drawer, alloy, x, -0.004, -0.011, 0.028, 0.143, 0.637, 0.006);
  block(drawer, alloy, 0, -0.004, -0.315, 1.05, 0.141, 0.029, 0.006);
  block(drawer, wood, 0, -0.004, 0.322, 1.12, 0.18, 0.063, 0.021);
  block(drawer, trim, 0, 0.013, 0.373, 0.31, 0.032, 0.047, 0.012);
  const chart = chartMap();
  const glowing = new THREE.MeshStandardMaterial({ color: 0xe8fff4, map: chart, emissiveMap: chart,
    emissive: 0xb1f9df, emissiveIntensity: 1.0, roughness: 0.84 });
  const map = mount(drawer, new THREE.PlaneGeometry(0.46, 0.34), glowing, -0.24, -0.046, 0.037);
  map.rotation.x = -Math.PI / 2;
  const log = mount(drawer, new THREE.BoxGeometry(0.34, 0.029, 0.23),
    new THREE.MeshStandardMaterial({ map: logMap(), roughness: 0.88 }), 0.26, -0.034, 0.118);
  log.rotation.y = 0.13;
  const details = createDeskDetails(desk, drawer, wood, alloy, trim);
  const nautical = addNauticalDeskProps(desk, trim);
  const drawerCollider = new THREE.Box3().setFromObject(drawer);
  let drawerOpen = false;
  function toggleDrawer() { drawerOpen = !drawerOpen; }
  drawer.userData.interactable = {
    get label() { return drawerOpen ? '点击推回抽屉' : '点击拉开抽屉'; },
    sound: 'drawer',
    onClick: toggleDrawer,
  };

  const mug = new THREE.Group();
  mug.name = 'Steaming mug';
  mug.position.set(-0.97, 1.093, 0.12);
  mug.rotation.y = 2.10 + Math.PI / 2;
  desk.add(mug);
  addBarrelMug(mug);
  registerMovableProp(mug, { kind: 'mug', radius: 0.17, halfExtents: [0.164, 0.10, 0.096], fixedParent: true });

  const steamMap = artwork(64, 64, ctx => {
    const mist = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
    mist.addColorStop(0, 'rgba(255,255,255,0.85)');
    mist.addColorStop(0.5, 'rgba(255,255,255,0.29)');
    mist.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 0, 64, 64);
  });
  const vapor = new THREE.Group();
  vapor.userData.ignorePicking = true;
  mug.add(vapor);
  const puffs = Array.from({ length: 4 }, (_, i) => {
    const material = new THREE.SpriteMaterial({
      map: steamMap, color: 0xe1edf2, transparent: true, opacity: 0, depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    vapor.add(sprite);
    return { sprite, age: i / 4, seed: i * 1.78 };
  });
  let steamBoost = 0;
  mug.userData.interactable = { label: '点击查看马克杯', sound: 'mug', onClick: () => { steamBoost = 1; } };

  function update(delta) {
    const next = THREE.MathUtils.damp(drawer.position.z, drawerOpen ? 0.54 : 0.034, 8, delta);
    if (Math.abs(next - drawer.position.z) > 0.00005) {
      drawer.position.z = next;
      drawerCollider.setFromObject(drawer);
    }
    details.update(delta);
    nautical.update(delta);
    steamBoost *= Math.exp(-1.25 * delta);
    for (const puff of puffs) {
      puff.age = (puff.age + delta * (.27 + .56 * steamBoost)) % 1;
      const t = puff.age, curl = t * 7.8 + puff.seed;
      puff.sprite.position.set(-.145 * t + Math.sin(curl) * (.008 + .044 * t),
        .093 + t * (.27 + .06 * steamBoost), .038 * Math.cos(curl) * t);
      const size = .057 + .138 * t;
      puff.sprite.scale.set(size, size * 1.81, 1);
      puff.sprite.material.rotation = .36 * Math.sin(curl + .9);
      puff.sprite.material.opacity = Math.sin(t * Math.PI) * (.14 + .15 * steamBoost);
    }
  }
  batchStaticMeshes(desk, () => 'Writing desk static trim', mesh => mesh.children.length === 0);
  freezeTransform(desk);
  for (const child of desk.children) if (child.isMesh || child.isLight) freezeTransform(child);
  batchStaticMeshes(drawer, () => 'Drawer fittings', mesh => mesh.children.length === 0);
  for (const child of drawer.children) if (child.isMesh) freezeTransform(child);
  // These anchors are in desk space. Keep the patches on the writing surface
  // while the props rise, including the hat's independent bounce.
  const contacts = [
    [mug, .38, .34], [details.plate, .43, .43], [details.clock, .72, .31, 'box'],
    [nautical.hat, .60, .58], [nautical.pose, .49, .46],
  ].map(([object, width, depth, shape]) => {
    const patch = createFloorContact(object.name + ' contact', width, depth, .74, shape);
    patch.position.y = 1.003;
    desk.add(patch);
    return { object, patch, rest: object.position.y };
  });
  function syncContacts() {
    for (const { object, patch, rest } of contacts) {
      const hop = object === nautical.hat ? nautical.topper.position.y : 0;
      updateFloorContact(patch, object.position, object.position.y + hop - rest);
      patch.rotation.z = object.rotation.y;
    }
  }
  return { collider, drawerCollider, toggleDrawer, update, syncContacts,
    interactableTargets: [
      ...drawer.children, ...details.targets, ...nautical.targets, ...mug.children.filter(child => child.isMesh),
    ] };
}

export function createFurniture(environment, applyGiftLighting) {
  const group = new THREE.Group();
  group.name = 'Cabin furnishings';
  const wood = new THREE.MeshStandardMaterial({ map: walnutMap(), roughness: 0.53 });
  const alloy = new THREE.MeshStandardMaterial({ color: 0x303b41, metalness: 0.5, roughness: 0.49 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xbc8750, metalness: 0.54, roughness: 0.40 });
  const bed = createBed(group, wood);
  const kumashi = createDeckKumashi(group, environment, applyGiftLighting);
  const stocking = createStocking(group);
  const desk = createDesk(group, wood, alloy, trim);
  return {
    group, colliders: [bed.collider, desk.collider, desk.drawerCollider, kumashi.collider],
    interactableTargets: [...bed.interactableTargets, ...stocking.interactableTargets, ...desk.interactableTargets],
    toggleBlanket: bed.toggleBlanket, toggleDrawer: desk.toggleDrawer,
    revealBedCard: bed.revealCard, shakeStocking: stocking.shakeCenter,
    syncContacts() {
      kumashi.update();
      desk.syncContacts();
    },
    update(delta) {
      bed.update(delta);
      stocking.update(delta);
      desk.update(delta);
    },
  };
}
