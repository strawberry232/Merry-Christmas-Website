import { HalfFloatType, ShaderMaterial, Vector2, WebGLRenderTarget } from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

// Half-resolution view-space obscurance in alpha. The same pass prefilters
// radiance for the lens so pin lights don't split into separate highlights.
export class CabinOcclusion extends Pass {
  constructor(camera) {
    super();
    this.needsSwap = false;
    this.camera = camera;
    this.target = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType, depthBuffer: false,
    });
    this.uniforms = {
      radiance: { value: null },
      depth: { value: null },
      pixel: { value: new Vector2() },
      frustum: { value: new Vector2() },
      clips: { value: new Vector2(camera.near, camera.far) },
    };
    this.quad = new FullScreenQuad(new ShaderMaterial({
      name: 'Cabin contact occlusion', depthTest: false, depthWrite: false,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0., 1.);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform highp sampler2D depth;
        uniform sampler2D radiance;
        uniform vec2 pixel, frustum, clips;
        vec3 pointAt(vec2 uv) {
          float z = clips.x * clips.y / mix(clips.y, clips.x, texture2D(depth, uv).r);
          return vec3((uv - .5) * frustum, -1.) * z;
        }
        vec3 tangentAt(vec2 uv, vec3 p, vec2 offset) {
          vec3 a = pointAt(uv + offset) - p, b = p - pointAt(uv - offset);
          return abs(a.z) < abs(b.z) ? a : b;
        }
        void main() {
          // Half-resolution UVs otherwise fall on full-resolution texel
          // boundaries, creating stripes in the reconstructed normals.
          vec2 uv = (floor(vUv / pixel) + .5) * pixel;
          vec3 p = pointAt(uv);
          gl_FragColor = vec4(texture2D(radiance, vUv).rgb, 1.);
          if (-p.z > 10.) return;
          vec3 normal = normalize(cross(tangentAt(uv, p, vec2(pixel.x, 0.)), tangentAt(uv, p, vec2(0., pixel.y))));
          float spin = 6.28318 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
          vec2 dir = vec2(cos(spin), sin(spin));
          float sum = 0.;
          for (int i = 0; i < 16; ++i) {
            float t = (float(i) + .5) / 16.;
            vec2 stepUV = (.008 + .155 * t * t) * dir / (-p.z * frustum);
            vec3 d = pointAt(uv + round(stepUV / pixel) * pixel) - p;
            float r2 = max(dot(d, d), .000001);
            sum += max(0., (dot(normal, d) - .0015) * inversesqrt(r2) - .065)
              * max(0., 1. - r2 / .0625);
            dir = mat2(-.73737, .67549, -.67549, -.73737) * dir;
          }
          gl_FragColor.a = max(.39, 1. - sum * .22);
        }
      `,
    }));
  }

  setSize(width, height) {
    this.target.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    this.uniforms.pixel.value.set(1 / width, 1 / height);
  }

  render(renderer, _write, read) {
    const m = this.camera.projectionMatrix.elements;
    this.uniforms.frustum.value.set(2 / m[0], 2 / m[5]);
    this.uniforms.depth.value = read.depthTexture;
    this.uniforms.radiance.value = read.texture;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
  }

  dispose() {
    this.target.dispose();
    this.quad.material.dispose();
    this.quad.dispose();
  }
}
