import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { giftConfigs } from '../config/gifts.js';
import { emit, on, registerMovableProp, state } from '../core/state.js';
import { createFloorContact, updateFloorContact } from '../world/floorContact.js';
import { deckReflectionLayer } from '../world/deckReflection.js';

const wrappings = [
  { background: '#8c2545', broad: '#491c34', accent: '#bf5161', thread: '#e2b67a', ribbon: 0xf2bf79 },
  { background: '#1e5049', broad: '#102e31', accent: '#417165', thread: '#d6ad70', ribbon: 0xda955c },
  { background: '#b3364b', stars: '#ffdc94', ribbon: 0xf6d9ab },
  { background: '#e2c59c', stars: '#945b36', ribbon: 0xbd3455 },
];

function paperMap(palette, relief = false) {
  const size = 384;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = relief ? '#969696' : palette.background;
  ctx.fillRect(0, 0, size, size);
  if (!relief && palette.stars) {
    ctx.fillStyle = palette.stars;
    for (let y = 24; y < size; y += 48) {
      for (let x = y % 96 === 24 ? 12 : 36; x < size; x += 48) {
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          const r = i % 2 ? 2.7 : 8;
          ctx.lineTo(x + r * Math.cos(angle), y + r * Math.sin(angle));
        }
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x + 24, y, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (!relief) {
    for (let i = 12; i < size; i += 96) {
      for (const [offset, width, color] of [[0, 36, palette.broad], [42, 16, palette.accent], [14, 2, palette.thread], [66, 2, palette.thread]]) {
        ctx.globalAlpha = width > 3 ? 0.51 : 0.76;
        ctx.fillStyle = color;
        ctx.fillRect(i + offset, 0, width, size);
        ctx.fillRect(0, i + offset, size, width);
      }
    }
    ctx.globalAlpha = 1;
  }
  for (let i = 0; i < 13600; i++) {
    const x = i * 137.317 % size;
    const y = i * 91.419 % size;
    ctx.fillStyle = relief
      ? (i % 3 ? 'rgba(43,43,43,.13)' : 'rgba(239,239,239,.23)')
      : (i % 3 ? 'rgba(22,15,12,.08)' : 'rgba(224,212,186,.09)');
    ctx.fillRect(x, y, i % 7 ? 1 : 2.5, 1);
  }
  if (!relief) {
    const shade = ctx.createLinearGradient(0, 0, 0, size);
    shade.addColorStop(0, 'rgba(23,8,11,.64)');
    shade.addColorStop(.08, 'rgba(23,8,11,.12)');
    shade.addColorStop(.24, 'rgba(23,8,11,0)');
    shade.addColorStop(.78, 'rgba(23,8,11,0)');
    shade.addColorStop(1, 'rgba(23,8,11,.35)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, size, size);
  }
  const map = new THREE.CanvasTexture(canvas);
  if (!relief) map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function satinMap(color) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = new THREE.Color(color).getStyle();
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 2) {
    ctx.fillStyle = 'rgba(36,12,7,.10)';
    ctx.fillRect(0, y, 128, 1);
  }
  for (const y of [0, 117]) {
    ctx.fillStyle = 'rgba(58,17,15,.36)';
    ctx.fillRect(0, y, 128, 11);
    ctx.fillStyle = '#ffe0a0';
    ctx.fillRect(0, y + 3, 128, 5);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

// The second UV coordinate always runs across the ribbon, including the
// turns over the lid, so the woven border follows the full length of the silk.
function ribbonStrip(segments, sample) {
  const positions = [];
  const uv = [];
  const indices = [];
  const lanes = 8;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    for (let j = 0; j <= lanes; j++) {
      const u = j / lanes * 2 - 1;
      positions.push(...sample(t, u, i));
      uv.push(t, j / lanes);
      if (i && j) {
        const corner = i * (lanes + 1) + j;
        const prev = corner - lanes - 1;
        indices.push(prev - 1, prev, corner, prev - 1, corner, corner - 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function bowLoop(sign) {
  const curve = new THREE.CatmullRomCurve3([
    [0, .355, 0], [sign * .069, .434, -.029], [sign * .162, .441, -.013],
    [sign * .168, .402, .022], [sign * .089, .361, .028], [0, .355, .004],
  ].map(point => new THREE.Vector3(...point)));
  const across = new THREE.Vector3();
  const normal = new THREE.Vector3();
  return ribbonStrip(36, (t, u) => {
    const tangent = curve.getTangent(t);
    const loft = Math.sin(Math.PI * t);
    across.set(0, 0, 1).applyAxisAngle(tangent, sign * .64 * Math.sin(t * Math.PI * 2));
    normal.crossVectors(tangent, across).normalize();
    return curve.getPoint(t).addScaledVector(across, u * (.014 + loft * .016))
      .addScaledVector(normal, .008 * (1 - u * u) * loft).toArray();
  });
}

function wrappingBand(width, halfDepth, lift) {
  const d = halfDepth;
  const half = [
    [d - .022, .333 + lift], [d - .009, .332 + lift], [d - .003, .329 + lift],
    [d, .322], [d, .312], [d, .264], [d - .002, .256], [d - .009, .247],
    [d - .013, .236], [d - .013, .22], [d - .013, .012], [d - .017, .003],
  ];
  const path = [...half.map(([z, y]) => [-z, y]).reverse(), ...half];
  return ribbonStrip(path.length - 1, (t, u, i) => {
    const [z, y] = path[i];
    const bulge = .002 * (1 - u * u);
    return [width * u / 2, y + (y > .32 ? bulge : 0), z + (y < .33 ? Math.sign(z) * bulge : 0)];
  });
}

function createGift(anchor, size, yaw, materials, config, effects) {
  const gift = new THREE.Group();
  gift.name = 'Deck gift ' + config.id.slice(-1);
  gift.userData.giftId = config.id;
  gift.position.copy(anchor);
  gift.scale.setScalar(size);
  gift.rotation.y = yaw;
  const crate = registerMovableProp(gift, {
    kind: 'gift-box', radius: .395 * size, centerY: .234 * size,
    halfExtents: [.235 * size, .235 * size, .213 * size],
  });
  const body = [];
  const satin = [];

  function piece(pieces, geometry, x, y, z, angle = 0) {
    geometry.rotateY(angle);
    geometry.translate(x, y, z);
    if (geometry.index) {
      pieces.push(geometry.toNonIndexed());
      geometry.dispose();
    } else pieces.push(geometry);
  }

  piece(body, new RoundedBoxGeometry(.43, .258, .38, 3, .009), 0, .129, 0);
  const lid = new RoundedBoxGeometry(.455, .079, .404, 3, .010);
  const { normal, uv } = lid.attributes;
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(normal.getY(i)) < .7) uv.setY(i, .34 + uv.getY(i) * .31);
  }
  piece(body, lid, 0, .291, 0);
  piece(satin, wrappingBand(.067, .205, .004), 0, 0, 0);
  piece(satin, wrappingBand(.057, .2305, 0), 0, 0, 0, Math.PI / 2);
  for (const sign of [-1, 1]) {
    piece(satin, bowLoop(sign), 0, 0, 0);
    const tail = ribbonStrip(12, (t, u) => [
      u * (.016 + .011 * t), .352 - t * .016 + .005 * Math.sin(t * 8) + u * u * .003,
      t * (.128 + .027 * Math.abs(u)),
    ]);
    piece(satin, tail, sign * .008, 0, 0, sign * .62);
  }
  piece(satin, new RoundedBoxGeometry(.055, .036, .042, 3, .012), 0, 0.355, 0.008);
  const targets = [];

  for (const [parts, material] of [[body, materials.paper], [satin, materials.ribbon]]) {
    const geometry = mergeGeometries(parts);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.layers.enable(deckReflectionLayer);
    gift.add(mesh);
    targets.push(mesh);
    for (const part of parts) part.dispose();
  }

  const halfSize = new THREE.Vector3(.228 * size, .20 * size, .203 * size);
  const reveal = effects.createGiftReveal(config, anchor.clone().add(new THREE.Vector3(0, .05, 0)), {
    halfSize, paper: materials.paperTint, ribbon: materials.ribbonTint,
    seed: 7861 + Number(config.id.at(-1)) * 127,
  });
  const spawn = new THREE.Vector3();
  const orientation = new THREE.Quaternion();
  const collider = new THREE.Box3().setFromObject(gift);
  const restingCollider = collider.clone();
  const contact = createFloorContact('Closed gift contact ' + config.id, .82 * size, .74 * size, .92, 'box');
  contact.position.y = .011;
  contact.position.x = anchor.x;
  contact.position.z = anchor.z;
  contact.rotation.z = yaw;
  function open() {
    if (reveal.active) return;
    gift.localToWorld(spawn.set(0, .20, 0));
    gift.getWorldQuaternion(orientation);
    reveal.open(spawn, orientation);
    gift.visible = false;
    collider.makeEmpty();
    emit('props:gift-open', gift);
    emit('audio:sfx', 'gift');
  }

  const action = {
    get label() {
      if (!reveal.active) return '点击拆开礼盒';
      if (!reveal.ready) return '礼物显形中';
      return '点击跳动 · 连点两次重包';
    },
    onClick() {
      if (reveal.active) {
        reveal.tap();
        emit('audio:sfx', reveal.active ? 'gift-tap' : 'gift-wrap');
        return;
      }
      open();
    },
  };
  gift.userData.interactable = action;
  reveal.root.userData.interactable = action;
  targets.push(reveal.target);

  return {
    gift, contact, targets, collider, open,
    reset() {
      reveal.close();
      gift.position.copy(crate.initialPosition);
      gift.quaternion.copy(crate.initialQuaternion);
      gift.visible = true;
    },
    update() {
      gift.visible = !reveal.active;
      if (!gift.visible || state.zeroGravity || crate.gravityManaged) collider.makeEmpty();
      else collider.copy(restingCollider);
    },
    syncContact() {
      updateFloorContact(contact, gift.position, gift.position.y, gift.visible ? (state.quality === 'CINEMA' ? 1.08 : 1) : 0);
      contact.rotation.z = gift.rotation.y;
    },
  };
}

const ballsOnDeck = [
  [-1.02, -.13, .094, 0x873b53], [-.55, -.51, .085, 0xb97d89],
  [.34, -.14, .103, 0xbe8d53], [1.67, -.02, .096, 0x544457],
  [-1.41, -1.91, .084, 0xc29c63], [.35, -2.47, .092, 0x735366],
  [.82, -.93, .098, 0x96485a], [-.46, -1.41, .087, 0xa26d7e],
];

export function createToys({ walker, bounds, obstacles, effects }) {
  const group = new THREE.Group();
  group.name = 'Gifts and rolling toys';
  const relief = paperMap(null, true);
  const materials = wrappings.map(palette => ({
    paperTint: palette.background,
    ribbonTint: palette.ribbon,
    paper: new THREE.MeshStandardMaterial({ map: paperMap(palette), bumpMap: relief, bumpScale: .004, roughness: .74 }),
    ribbon: new THREE.MeshPhysicalMaterial({ map: satinMap(palette.ribbon), roughness: .39, metalness: .24,
      sheen: .64, sheenColor: palette.ribbon, sheenRoughness: .42, side: THREE.DoubleSide }),
  }));
  function setWrapping(quality) {
    const film = quality === 'CINEMA';
    for (const { paper, ribbon } of materials) {
      paper.roughness = film ? .55 : .74;
      paper.envMapIntensity = film ? .55 : 1;
      ribbon.metalness = film ? .40 : .24;
      ribbon.roughness = film ? .25 : .39;
    }
  }
  on('quality', setWrapping);
  setWrapping(state.quality);
  const gifts = [
    ['gift-2', -.88, -2.35, 1.50, -.24, 2],
    ['gift-3', .32, -.98, 1.72, .14, 0], ['gift-4', 1.48, -1.61, 1.66, -.19, 1],
    ['gift-5', 1.17, -.53, 1.39, .24, 3],
  ].map(([id, x, z, size, yaw, pattern]) => createGift(
    new THREE.Vector3(x, 0, z), size, yaw, materials[pattern], giftConfigs[id], effects,
  ));
  for (const { gift, contact } of gifts) group.add(gift, contact);
  const colliders = gifts.map(({ collider }) => collider);
  const ballGeometry = new THREE.SphereGeometry(1, 24, 16);
  const bodies = ballsOnDeck.map(([x, z, radius, color], index) => {
    const material = new THREE.MeshPhysicalMaterial({
      color, roughness: 0.17, metalness: 0.08, clearcoat: 0.95, clearcoatRoughness: 0.15,
    });
    const ball = new THREE.Mesh(ballGeometry, material);
    ball.name = `Deck ball ${index + 1}`;
    ball.position.set(x, radius, z);
    ball.scale.setScalar(radius);
    ball.receiveShadow = true;
    ball.layers.enable(deckReflectionLayer);
    const contact = createFloorContact(`${ball.name} contact shadow`, radius * 4.3, radius * 3.9, .87);
    contact.position.y = .012;
    group.add(ball, contact);
    const body = registerMovableProp(ball, { kind: 'ball', radius });
    let elapsed = Infinity;
    const burstPoint = new THREE.Vector3();
    ball.userData.interactable = {
      label: '点击炸出爱心',
      sound: 'ball-burst',
      onClick() {
        if (elapsed < 6) return;
        elapsed = 0;
        ball.getWorldPosition(burstPoint);
        ball.visible = false;
        body.velocity.set(0, 0, 0);
        body.angularVelocity.set(0, 0, 0);
        effects.burstBall(burstPoint, material.color);
        emit('props:ball-activate', body);
      },
    };
    return {
      body,
      syncContact() {
        updateFloorContact(contact, ball.position, ball.position.y - ball.scale.x,
          ball.visible ? ball.scale.x / radius : 0);
      },
      update(delta) {
        if (elapsed >= 6.5) return;
        elapsed += delta;
        if (elapsed < 6) return;
        ball.visible = true;
        const appearance = THREE.MathUtils.smoothstep(elapsed, 6, 6.5);
        ball.scale.setScalar(radius * (.16 + .84 * appearance));
      },
    };
  });
  const spin = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const candidate = new THREE.Vector3();

  function canRoll(position, radius) {
    return !obstacles.some(box => box.min.y < radius * 2 &&
      position.x > box.min.x - radius && position.x < box.max.x + radius &&
      position.z > box.min.z - radius && position.z < box.max.z + radius);
  }

  function roll({ object, velocity, angularVelocity, radius }, delta) {
    const position = object.position;
    direction.set(position.x - walker.position.x, 0, position.z - walker.position.z);
    const touching = direction.lengthSq() < (walker.radius + radius + 0.12) ** 2;
    if (touching && direction.lengthSq() > 0.00001) {
      direction.normalize();
      const shove = Math.max(0, walker.velocity.dot(direction));
      velocity.addScaledVector(direction, shove * delta * 8.1).clampLength(0, 1.43);
    }

    if (velocity.lengthSq() < 0.00002) {
      velocity.set(0, 0, 0);
      angularVelocity.set(0, 0, 0);
      return;
    }
    velocity.multiplyScalar(Math.exp(-2.25 * delta));
    for (const [axis, limit] of [['x', bounds.width / 2 - radius], ['z', bounds.depth / 2 - radius]]) {
      candidate.copy(position);
      candidate[axis] += velocity[axis] * delta;
      const clamped = THREE.MathUtils.clamp(candidate[axis], -limit, limit);
      if (candidate[axis] !== clamped) velocity[axis] *= -0.55;
      candidate[axis] = clamped;
      if (canRoll(candidate, radius)) position[axis] = clamped;
      else velocity[axis] *= -0.48;
    }
    angularVelocity.set(velocity.z / radius, 0, -velocity.x / radius);
    const speed = angularVelocity.length();
    if (speed > 0) object.rotateOnWorldAxis(spin.copy(angularVelocity).normalize(), speed * delta);
  }

  return {
    group,
    colliders,
    interactableTargets: [...gifts.flatMap(({ targets }) => targets), ...bodies.map(({ body }) => body.object)],
    openGift(id) {
      gifts.find(({ gift }) => gift.userData.giftId === id)?.open();
    },
    resetGifts() {
      for (const gift of gifts) gift.reset();
    },
    syncFloorContacts() {
      for (const gift of gifts) gift.syncContact();
      for (const ball of bodies) ball.syncContact();
    },
    update(delta, elapsed) {
      for (const gift of gifts) gift.update();
      for (const ball of bodies) {
        ball.update(elapsed);
        if (ball.body.object.visible && !state.zeroGravity && !ball.body.gravityManaged) roll(ball.body, delta);
      }
    },
  };
}
