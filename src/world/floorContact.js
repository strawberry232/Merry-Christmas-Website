import * as THREE from 'three';

const geometry = new THREE.PlaneGeometry(1, 1);
const contacts = new WeakMap();
const masks = new Map();

function contactMask(shape) {
  if (masks.has(shape)) return masks.get(shape);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (shape === 'binding') {
    ctx.filter = 'blur(1.25px)';
    ctx.fillStyle = '#fff';
    ctx.fillRect(4, 4, 120, 120);
  } else if (shape === 'box') {
    // Keep the occlusion tight at all four corners, then soften the penumbra.
    ctx.filter = 'blur(7px)';
    ctx.fillStyle = '#fff';
    ctx.fillRect(26, 26, 76, 76);
  } else {
    const fade = ctx.createRadialGradient(64, 64, 5, 64, 64, 64);
    fade.addColorStop(0, 'rgba(255,255,255,1)');
    fade.addColorStop(.44, 'rgba(255,255,255,.77)');
    fade.addColorStop(.80, 'rgba(255,255,255,.17)');
    fade.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 128, 128);
  }
  const mask = new THREE.CanvasTexture(canvas);
  masks.set(shape, mask);
  return mask;
}

export function createFloorContact(name, width, depth, opacity, shape = 'round') {
  const shadow = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: 0x050208, map: contactMask(shape), transparent: true, depthWrite: false, opacity,
  }));
  shadow.name = name;
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = .005;
  shadow.scale.set(width, depth, 1);
  contacts.set(shadow, { width, depth, opacity });
  return shadow;
}

export function setContactFootprint(shadow, width, depth) {
  const contact = contacts.get(shadow);
  contact.width = width;
  contact.depth = depth;
}

export function updateFloorContact(shadow, position, height = 0, strength = 1) {
  const contact = contacts.get(shadow);
  const lift = Math.max(0, height);
  const opacity = contact.opacity * strength * Math.exp(-3.2 * lift);
  shadow.visible = opacity > .008;
  if (!shadow.visible) return;
  shadow.position.x = position.x;
  shadow.position.z = position.z;
  shadow.scale.set(contact.width + lift * .42, contact.depth + lift * .38, 1);
  shadow.material.opacity = opacity;
}
