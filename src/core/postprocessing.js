import { DepthTexture, HalfFloatType, Vector2, WebGLRenderTarget } from 'three';
import { CabinOcclusion } from './cabinOcclusion.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

function pairBlurTaps(material) {
  const paired = material.clone();
  const weights = material.uniforms.gaussianCoefficients.value;
  const sum = weights[0] + 2 * weights.slice(1).reduce((total, weight) => total + weight, 0);
  const offsets = [];
  const pairWeights = [];
  for (let i = 1; i < weights.length; i += 2) {
    const next = weights[i + 1] ?? 0;
    const combined = weights[i] + next;
    offsets.push(i + next / combined);
    pairWeights.push(combined / sum);
  }
  paired.defines = { TAP_PAIRS: offsets.length };
  paired.uniforms = {
    colorTexture: material.uniforms.colorTexture,
    invSize: material.uniforms.invSize,
    direction: material.uniforms.direction,
    centerWeight: { value: weights[0] / sum },
    offsets: { value: offsets },
    pairWeights: { value: pairWeights },
  };
  paired.fragmentShader = /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D colorTexture;
    uniform vec2 invSize, direction;
    uniform float centerWeight, offsets[TAP_PAIRS], pairWeights[TAP_PAIRS];

    void main() {
      vec3 color = texture2D(colorTexture, vUv).rgb * centerWeight;
      for (int i = 0; i < TAP_PAIRS; i++) {
        vec2 offset = direction * invSize * offsets[i];
        color += (texture2D(colorTexture, vUv - offset).rgb +
          texture2D(colorTexture, vUv + offset).rgb) * pairWeights[i];
      }
      gl_FragColor = vec4(color, 1.0);
    }
  `;
  return paired;
}

// Use the same bloom filters and mip chain as UnrealBloomPass, stopping at its
// bloom texture. The output pass blends that texture into the resolved scene.
class CabinBloomPass extends UnrealBloomPass {
  constructor() {
    super(new Vector2(1, 1), .38, .65, .90);
    // One bloom texel covers 4x4 source pixels. Filter each quadrant before
    // combining them so a small moving emitter can't skip the bright pass.
    this.highPassUniforms.sourcePixel = { value: new Vector2() };
    this.materialHighPassFilter.fragmentShader = /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float luminosityThreshold;
      uniform vec2 sourcePixel;
      varying vec2 vUv;
      vec4 bright(vec2 offset) {
        vec4 color = texture2D(tDiffuse, vUv + sourcePixel * offset);
        float amount = smoothstep(.48, 1.52, luminance(color.rgb) / luminosityThreshold);
        return color * amount;
      }
      void main() {
        gl_FragColor = .25 * (bright(vec2(-1., -1.)) + bright(vec2(1., -1.)) +
                              bright(vec2(-1.,  1.)) + bright(vec2(1.,  1.)));
      }
    `;
    this.pairedBlurMaterials = this.separableBlurMaterials.map(pairBlurTaps);
    for (const target of [this.renderTargetBright, ...this.renderTargetsHorizontal, ...this.renderTargetsVertical]) {
      target.depthBuffer = false;
    }
  }

  dispose() {
    for (const material of this.pairedBlurMaterials) material.dispose();
    super.dispose();
  }

  setSize(width, height) {
    this.highPassUniforms.sourcePixel.value.set(1 / width, 1 / height);
    super.setSize(Math.max(2, width * .50), Math.max(2, height * .50));
  }

  render(renderer, _writeBuffer, readBuffer) {
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      this.buildBloom(renderer, readBuffer.texture);
    } finally {
      renderer.autoClear = autoClear;
    }
  }

  buildBloom(renderer, sceneTexture) {
    this.highPassUniforms.tDiffuse.value = sceneTexture;
    this.highPassUniforms.luminosityThreshold.value = this.threshold;
    this.draw(renderer, this.renderTargetBright, this.materialHighPassFilter);

    let input = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) {
      const material = this.separableBlurMaterials[i];
      const paired = this.pairedBlurMaterials[i];
      const horizontal = this.renderTargetsHorizontal[i];
      const vertical = this.renderTargetsVertical[i];
      material.uniforms.colorTexture.value = input.texture;
      material.uniforms.direction.value = UnrealBloomPass.BlurDirectionX;
      // Pair adjacent taps only when source and destination texel centers align.
      this.draw(renderer, horizontal, i === 0 ? paired : material);
      material.uniforms.colorTexture.value = horizontal.texture;
      material.uniforms.direction.value = UnrealBloomPass.BlurDirectionY;
      this.draw(renderer, vertical, paired);
      input = vertical;
    }

    const uniforms = this.compositeMaterial.uniforms;
    uniforms.bloomStrength.value = this.strength;
    uniforms.bloomRadius.value = this.radius;
    uniforms.bloomTintColors.value = this.bloomTintColors;
    this.draw(renderer, this.renderTargetsHorizontal[0], this.compositeMaterial);
  }

  draw(renderer, target, material) {
    this._fsQuad.material = material;
    renderer.setRenderTarget(target);
    this._fsQuad.render(renderer);
  }
}

export function createComposer(renderer, scene, camera) {
  const gl = renderer.getContext();
  const availableSamples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) ?? [];
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 2, resolveDepthBuffer: false });
  const composer = new EffectComposer(renderer, target);
  composer.writeBuffer.samples = 0;
  composer.writeBuffer.depthBuffer = false;
  const bloom = new CabinBloomPass();
  const depth = new DepthTexture(1, 1);
  const occlusion = new CabinOcclusion(camera);
  const output = new OutputPass();
  output.needsSwap = false;
  output.uniforms.cabinBloom = { value: bloom.renderTargetsHorizontal[0].texture };
  const cinemaGrade = { value: 0 };
  output.uniforms.cinemaGrade = cinemaGrade;
  const grainSeed = { value: 0 };
  output.uniforms.grainSeed = grainSeed;
  const focus = { value: 0 };
  const cabinView = { value: false };
  output.uniforms.focus = focus;
  output.uniforms.cabinView = cabinView;
  output.uniforms.cabinHalf = { value: occlusion.target.texture };
  output.uniforms.sceneDepth = { value: null };
  output.uniforms.pixel = occlusion.uniforms.pixel;
  output.uniforms.clips = occlusion.uniforms.clips;
  output.material.fragmentShader = output.material.fragmentShader
    .replace('uniform sampler2D tDiffuse;', /* glsl */ `
      uniform sampler2D tDiffuse, cabinBloom, cabinHalf;
      uniform highp sampler2D sceneDepth;
      uniform float cinemaGrade, focus, grainSeed;
      uniform bool cabinView;
      uniform vec2 pixel, clips;
      float depthAt(vec2 uv) {
        return clips.x * clips.y / mix(clips.y, clips.x, texture2D(sceneDepth, uv).r);
      }
      // Only the tour has an authored focus target. Leave a band of sharp
      // detail around it, then progressively soften the background.
      vec3 aperture(vec2 uv, float z, vec3 center) {
        float radius = min(.0045, .011 * max(0., 1. / focus - 1. / z - .075));
        radius *= 1. - smoothstep(2.35, 3.9, focus);
        if (radius < pixel.y * .38) return center;
        radius = min(radius, 4. * pixel.y);
        vec2 dir = vec2(1., 0.);
        vec2 scale = vec2(pixel.x / pixel.y, 1.) * radius;
        vec4 sum = vec4(center, 1.);
        for (int i = 0; i < 12; i++) {
          vec2 p = uv + dir * scale * sqrt((float(i) + .5) / 12.);
          float w = smoothstep(focus, min(focus + .5, z), depthAt(p));
          sum += vec4(texture2D(cabinHalf, p).rgb, 1.) * w;
          dir = mat2(-.73737, .67549, -.67549, -.73737) * dir;
        }
        return mix(center, sum.rgb / sum.a, smoothstep(.38, 1.65, radius / pixel.y));
      }
      float contactShade(vec2 uv, float z) {
        vec2 accum = vec2(.12);
        for (int i = 0; i < 4; i++) {
          vec2 delta = vec2(i < 2 ? -1. : 1., i == 0 || i == 2 ? -1. : 1.);
          vec2 p = uv + delta * pixel * 1.24;
          float w = 1. - smoothstep(.012, .09, abs(depthAt(p) - z));
          accum += vec2(texture2D(cabinHalf, p).a, 1.) * w;
        }
        return accum.x / accum.y;
      }
    `)
    .replace('gl_FragColor = texture2D( tDiffuse, vUv );', /* glsl */ `
      vec4 glow = texture2D(cabinBloom, vUv);
      gl_FragColor = texture2D(tDiffuse, vUv);
      if (cabinView) {
        float z = depthAt(vUv);
        if (focus > .0) gl_FragColor.rgb = aperture(vUv, z, gl_FragColor.rgb);
        if (z > 10.) glow.rgb *= .31;
        if (z < 10.) {
          float lum = dot(gl_FragColor.rgb, vec3(.2126, .7152, .0722));
          float indirect = 1. - smoothstep(.28, 1.1, lum);
          gl_FragColor.rgb *= mix(1., contactShade(vUv, z), indirect);
          float shadow = (1. - smoothstep(.02, .24, lum)) * smoothstep(0., .018, lum);
          gl_FragColor.rgb *= 1. + shadow * vec3(-.12, .018, .19);
          gl_FragColor.rgb += vec3(.001, .002, .0035) * indirect;
        }
      }
      gl_FragColor += vec4(glow.rgb * mix(glow.a, .35 + .65 * glow.a, float(cabinView)), glow.a);
      float luminance = dot(max(gl_FragColor.rgb, vec3(0.0)), vec3(.2126, .7152, .0722));
      gl_FragColor.rgb *= 1. + cinemaGrade * smoothstep(.18, 1., luminance) * vec3(.065, .012, -.052);
    `)
    .replace('// color space', /* glsl */ `
      // Shape display-linear midtones after ACES. Leave black and white fixed.
      vec3 c = gl_FragColor.rgb;
      gl_FragColor.rgb += cinemaGrade * .12 * c * (1. - c) * (2. * c - 1.);
    `)
    .replace(/\}\s*$/, /* glsl */ `
      float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)) + grainSeed));
      float grain = smoothstep(.012, .11, gl_FragColor.g) * (1. - smoothstep(.65, 1., gl_FragColor.g));
      gl_FragColor.rgb += (noise - .5) * mix(1./255., .0175, grain * cinemaGrade);
    }
    `);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(occlusion);
  composer.addPass(bloom);
  composer.addPass(output);
  return {
    composer,
    setView(interior, preview) {
      cabinView.value = interior && cinemaGrade.value === 1;
      grainSeed.value = cinemaGrade.value ? Math.random() : 0;
      occlusion.enabled = cabinView.value;
      focus.value = preview && cabinView.value ? camera.focus : 0;
    },
    configure(profile, cinema) {
      const samples = availableSamples.find(value => value <= profile.samples) ?? 0;
      const buffer = composer.readBuffer;
      if (buffer.samples !== samples || buffer.resolveDepthBuffer !== cinema) {
        buffer.dispose();
        buffer.samples = samples;
        buffer.resolveDepthBuffer = cinema;
        buffer.depthTexture = cinema ? depth : null;
      }
      output.uniforms.sceneDepth.value = buffer.depthTexture;
      Object.assign(bloom, profile.bloom);
      cinemaGrade.value = Number(cinema);
    },
  };
}
