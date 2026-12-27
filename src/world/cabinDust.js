import * as THREE from 'three';
import { state } from '../core/state.js';
import { freezeTransform } from '../core/staticTransform.js';

export function createCabinDust() {
  const count = 124;
  const positions = new Float32Array(count * 3);
  const variation = new Float32Array(count * 2);
  let seed = 928341;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    positions.set([-3.68 + random() * 7.36, .48 + random() * 2.64, -3.12 + random() * 6.27], i * 3);
    variation.set([random() * Math.PI * 2, random()], i * 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('variation', new THREE.BufferAttribute(variation, 2));
  const time = { value: 0 };
  const pixelRatio = { value: 1 };
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { time, pixelRatio },
    vertexShader: /* glsl */ `
      attribute vec2 variation;
      uniform float time, pixelRatio;
      varying float glow;
      void main() {
        float phase = variation.x;
        vec3 drift = vec3(sin(.21*time + phase), sin(.17*time + 1.7*phase), cos(.14*time + phase));
        vec4 p = modelViewMatrix * vec4(position + drift * vec3(.14,.10,.14), 1.0);
        gl_Position = projectionMatrix * p;
        gl_PointSize = pixelRatio * clamp((3.2 + 3.1*variation.y) / max(-p.z,.55), 1.15, 4.8);
        glow = (.28 + .72*variation.y) * (.60 + .40*sin(.61*time + phase));
        glow *= smoothstep(.18, .95, -p.z);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float glow;
      void main() {
        float radius = length(gl_PointCoord * 2.0 - 1.0);
        float alpha = (1.0 - smoothstep(.04, 1.0, radius)) * glow * .27;
        gl_FragColor = vec4(.95,.67,.36,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Points(geometry, material);
  mesh.name = 'Cabin golden dust';
  mesh.onBeforeRender = renderer => { pixelRatio.value = renderer.getPixelRatio(); };
  freezeTransform(mesh);
  return {
    mesh,
    update(delta) {
      mesh.visible = state.quality === 'CINEMA' && state.mode === 'IN_CABIN' && !state.wireframe;
      if (mesh.visible) time.value += delta;
    },
  };
}
