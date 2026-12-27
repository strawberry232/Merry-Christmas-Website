import * as THREE from 'three';
import { on, state } from '../core/state.js';

export function bindCabinModelLook(root, { reflection = 1, warmth = [1, 1, 1] }) {
  const materials = new Map();
  root.traverse(({ material }) => {
    for (const entry of [].concat(material ?? [])) {
      if (entry.isMeshStandardMaterial && !materials.has(entry)) {
        materials.set(entry, { color: entry.color.clone(), intensity: entry.envMapIntensity });
      }
    }
  });
  function apply(quality) {
    const cinema = quality === 'CINEMA';
    for (const [material, { color, intensity }] of materials) {
      material.color.copy(color);
      if (cinema) {
        material.color.r *= warmth[0];
        material.color.g *= warmth[1];
        material.color.b *= warmth[2];
      }
      material.envMapIntensity = intensity * (cinema ? reflection : 1);
    }
  }
  apply(state.quality);
  return on('quality', apply);
}

// Keep the original packed metallic/roughness maps for FLOW. Explicit GLB
// environment maps bypass scene.environmentIntensity, so trim them locally.
export function bindCharacterFinish(root, plush, applyLighting) {
  const finishes = new Map();
  const parts = [];
  root.traverse(mesh => {
    const source = mesh.material;
    if (!source?.isMeshStandardMaterial) return;
    if (!finishes.has(source)) {
      const film = plush ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
      THREE.MeshStandardMaterial.prototype.copy.call(film, source);
      film.roughnessMap = film.metalnessMap = null;
      film.metalness = 0;
      film.roughness = plush ? .90 : .63;
      film.envMapIntensity = plush ? .098 : .153;
      film.emissiveIntensity = 0;
      film.color.multiply(new THREE.Color().setRGB(...(plush ? [.72, .70, .69] : [.88, .82, .74])));
      if (plush) {
        // StandardMaterial.copy resets the physical shader flags.
        film.defines.PHYSICAL = '';
        film.sheen = .32;
        film.sheenColor.setHex(0xb5a897);
        film.sheenRoughness = .84;
        film.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
            #include <map_fragment>
            float blue = smoothstep(.01, .09, diffuseColor.b - max(diffuseColor.r, diffuseColor.g));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(.213,.715,.072))), blue * .14);
          `);
        };
      }
      finishes.set(source, film);
    }
    parts.push({ mesh, source, film: finishes.get(source) });
  });
  function sync(quality) {
    for (const { mesh, source, film } of parts) mesh.material = quality === 'CINEMA' ? film : source;
    applyLighting(root);
  }
  sync(state.quality);
  on('quality', sync);
}
