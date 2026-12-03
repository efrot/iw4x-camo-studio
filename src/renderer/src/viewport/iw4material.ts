/**
 * Shader reproducing IW4's weapon camo shading (techset mc_l_sm_r0c0d0n0s0 family), as
 * established from the game's compiled shaders:
 *
 *   albedo  = colorMap.rgb + (detailMap(uv * detailScale).rgb - 0.5) * colorMap.a
 *   albedo *= vertexColor;  albedo = albedo²            (gamma → linear)
 *   normal  : x = n.a * 4.08 - 2.08,  y = n.g * 4.0645 - 2.0645,  N = normalize(N + x*T + y*B)
 *   spec    : rgb² = specular colour, a = gloss
 *   fresnel = lerp(envMapParms.y, envMapParms.x, pow(1 - |N·V|, envMapParms.z))
 *   reflection LOD = 6 - 8 * gloss
 *
 * Lighting itself (light grid, probes, sun) is level dependent in game, so the preview uses a
 * neutral light rig + environment cube; "Authentic" keeps IW4's material maths, "Studio" uses a
 * brighter rig. Inspection modes show the individual inputs.
 */
import * as THREE from 'three';

export const MODE_IDS = { authentic: 0, studio: 1, albedo: 2, mask: 3, uv: 4, normals: 5, wire: 0 } as const;

const vert = /* glsl */ `
  attribute vec4 tangent;
  attribute vec4 color;
  attribute float hl;
  uniform float hasColor;
  varying float vHl;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vTangent;
  varying vec3 vBitangent;
  varying vec3 vWorldPos;
  varying vec4 vColor;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec3 t = normalize(mat3(modelMatrix) * tangent.xyz);
    vTangent = t;
    vBitangent = normalize(cross(vNormal, t) * (tangent.w == 0.0 ? 1.0 : tangent.w));
    vColor = hasColor > 0.5 ? color : vec4(1.0);
    vHl = hl;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const frag = /* glsl */ `
  uniform sampler2D colorMap;
  uniform sampler2D detailMap;
  uniform sampler2D normalMap;
  uniform sampler2D specMap;
  uniform samplerCube envMap;
  uniform float hasDetail;
  uniform float hasNormal;
  uniform float hasSpec;
  uniform vec2 detailScale;
  uniform vec4 envMapParms;
  uniform int mode;
  uniform vec3 lightDir[3];
  uniform vec3 lightColor[3];
  uniform vec3 ambient;
  uniform float envStrength;
  uniform float exposure;
  uniform vec4 highlight;
  uniform float maskOverlay;
  varying float vHl;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vTangent;
  varying vec3 vBitangent;
  varying vec3 vWorldPos;
  varying vec4 vColor;

  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  void main() {
    vec4 col = texture2D(colorMap, vUv);
    vec3 detail = hasDetail > 0.5 ? texture2D(detailMap, vUv * detailScale).rgb : vec3(0.5);
    vec3 albedoG = col.rgb + (detail - 0.5) * col.a;
    albedoG *= vColor.rgb;
    vec3 albedo = albedoG * albedoG;

    vec3 N = normalize(vNormal);
    if (!gl_FrontFacing) N = -N;
    if (hasNormal > 0.5) {
      vec4 nm = texture2D(normalMap, vUv);
      float nx = nm.a * 4.08 - 2.08;
      float ny = nm.g * 4.0645 - 2.0645;
      N = normalize(N + nx * normalize(vTangent) + ny * normalize(vBitangent));
    }
    vec3 V = normalize(cameraPosition - vWorldPos);

    if (mode == 2) { gl_FragColor = vec4(sqrt(clamp(albedo, 0.0, 1.0)), 1.0); return; }
    if (mode == 3) {
      vec3 base = vec3(col.a);
      gl_FragColor = vec4(mix(base, vec3(1.0, 0.48, 0.1) * col.a + 0.08, 0.35), 1.0);
      return;
    }
    if (mode == 4) {
      vec2 c = floor(vUv * 16.0);
      float k = mod(c.x + c.y, 2.0);
      gl_FragColor = vec4(mix(vec3(0.18), vec3(0.85), k) * vec3(fract(vUv), 1.0) + 0.05, 1.0);
      return;
    }
    if (mode == 5) { gl_FragColor = vec4(N * 0.5 + 0.5, 1.0); return; }

    vec4 sp = hasSpec > 0.5 ? texture2D(specMap, vUv) : vec4(0.35, 0.35, 0.35, 0.5);
    vec3 specCol = sp.rgb * sp.rgb;
    float gloss = sp.a;

    vec3 diffuse = ambient;
    vec3 specular = vec3(0.0);
    float shininess = exp2(gloss * 11.0 + 1.0);
    for (int i = 0; i < 3; i++) {
      vec3 L = normalize(lightDir[i]);
      float ndl = max(dot(N, L), 0.0);
      diffuse += lightColor[i] * ndl;
      vec3 H = normalize(L + V);
      specular += lightColor[i] * pow(max(dot(N, H), 0.0), shininess) * ndl * (shininess + 8.0) / 25.0;
    }
    float fres = mix(envMapParms.y, envMapParms.x, pow(1.0 - abs(dot(N, V)), envMapParms.z));
    vec3 R = reflect(-V, N);
    vec3 env = textureLod(envMap, R, clamp(6.0 - 8.0 * gloss, 0.0, 8.0)).rgb;
    env *= env;
    vec3 lit = albedo * diffuse + specCol * (specular + env * envStrength * fres);
    lit *= exposure;
    vec3 outc = mode == 1 ? aces(lit) : clamp(lit, 0.0, 1.0);
    outc = sqrt(outc);
    outc = mix(outc, vec3(1.0, 0.48, 0.1), max(highlight.a, vHl) * (0.35 + 0.65 * pow(1.0 - abs(dot(N, V)), 2.0)));
    if (maskOverlay > 0.0) outc = mix(outc, vec3(1.0, 0.48, 0.1), maskOverlay * col.a * 0.5);
    gl_FragColor = vec4(outc, 1.0);
  }
`;

const flat = (rgba: [number, number, number, number]) => {
  const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
};
export const FLAT = {
  grey: flat([128, 128, 128, 255]),
  greyNoMask: flat([150, 150, 150, 0]),
  normal: flat([128, 128, 128, 128]),
  spec: flat([90, 90, 90, 128]),
};

export interface Iw4Uniforms {
  [k: string]: THREE.IUniform;
  colorMap: THREE.IUniform<THREE.Texture>;
  detailMap: THREE.IUniform<THREE.Texture>;
  normalMap: THREE.IUniform<THREE.Texture>;
  specMap: THREE.IUniform<THREE.Texture>;
  envMap: THREE.IUniform<THREE.Texture | null>;
  hasDetail: THREE.IUniform<number>;
  hasNormal: THREE.IUniform<number>;
  hasSpec: THREE.IUniform<number>;
  hasColor: THREE.IUniform<number>;
  detailScale: THREE.IUniform<THREE.Vector2>;
  envMapParms: THREE.IUniform<THREE.Vector4>;
  mode: THREE.IUniform<number>;
  lightDir: THREE.IUniform<THREE.Vector3[]>;
  lightColor: THREE.IUniform<THREE.Color[]>;
  ambient: THREE.IUniform<THREE.Color>;
  envStrength: THREE.IUniform<number>;
  exposure: THREE.IUniform<number>;
  highlight: THREE.IUniform<THREE.Vector4>;
  maskOverlay: THREE.IUniform<number>;
}

export function createIw4Material(): THREE.ShaderMaterial & { uniforms: Iw4Uniforms } {
  const uniforms: Iw4Uniforms = {
    colorMap: { value: FLAT.grey },
    detailMap: { value: FLAT.grey },
    normalMap: { value: FLAT.normal },
    specMap: { value: FLAT.spec },
    envMap: { value: null },
    hasDetail: { value: 0 },
    hasNormal: { value: 0 },
    hasSpec: { value: 0 },
    hasColor: { value: 0 },
    detailScale: { value: new THREE.Vector2(1, 1) },
    envMapParms: { value: new THREE.Vector4(0.8, 0.2, 3.5, 0) },
    mode: { value: 0 },
    lightDir: { value: [new THREE.Vector3(0.4, 0.8, 0.5), new THREE.Vector3(-0.7, 0.3, -0.4), new THREE.Vector3(0, -0.6, 0.8)] },
    lightColor: { value: [new THREE.Color(1.15, 1.1, 1.0), new THREE.Color(0.25, 0.28, 0.33), new THREE.Color(0.1, 0.1, 0.1)] },
    ambient: { value: new THREE.Color(0.22, 0.23, 0.25) },
    envStrength: { value: 1 },
    exposure: { value: 1 },
    highlight: { value: new THREE.Vector4(1, 0.48, 0.1, 0) },
    maskOverlay: { value: 0 },
  };
  const m = new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: frag, side: THREE.DoubleSide });
  return m as THREE.ShaderMaterial & { uniforms: Iw4Uniforms };
}

export interface LightRig {
  dirs: [number, number, number][];
  colors: [number, number, number][];
  ambient: [number, number, number];
  env: number;
}

export const RIGS: Record<'authentic' | 'studio', LightRig> = {
  authentic: { dirs: [[0.35, 0.75, 0.55], [-0.8, 0.25, -0.4], [0.1, -0.7, 0.6]], colors: [[1.05, 1.0, 0.92], [0.22, 0.25, 0.3], [0.08, 0.08, 0.08]], ambient: [0.2, 0.21, 0.23], env: 0.9 },
  studio: { dirs: [[0.5, 0.8, 0.6], [-0.9, 0.4, -0.2], [0.2, 0.2, -1.0]], colors: [[1.6, 1.55, 1.45], [0.55, 0.62, 0.75], [0.9, 0.8, 0.7]], ambient: [0.3, 0.31, 0.34], env: 1.4 },
};

export function applyRig(u: Iw4Uniforms, rig: LightRig): void {
  rig.dirs.forEach((d, i) => u.lightDir.value[i].set(d[0], d[1], d[2]).normalize());
  rig.colors.forEach((c, i) => u.lightColor.value[i].setRGB(c[0], c[1], c[2]));
  u.ambient.value.setRGB(rig.ambient[0], rig.ambient[1], rig.ambient[2]);
  u.envStrength.value = rig.env;
}

/** Gradient sky/ground environment cube with soft boxes, rendered once with mipmaps. */
export function createEnvironment(renderer: THREE.WebGLRenderer, studio: boolean): THREE.CubeTexture {
  const scene = new THREE.Scene();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(50, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { studio: { value: studio ? 1 : 0 } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform float studio; varying vec3 vDir;
        void main(){
          float y = vDir.y;
          vec3 top = studio > 0.5 ? vec3(0.62,0.64,0.68) : vec3(0.42,0.5,0.6);
          vec3 hor = studio > 0.5 ? vec3(0.35,0.35,0.36) : vec3(0.55,0.52,0.47);
          vec3 gnd = studio > 0.5 ? vec3(0.08,0.08,0.09) : vec3(0.16,0.14,0.12);
          vec3 c = y > 0.0 ? mix(hor, top, pow(y, 0.6)) : mix(hor, gnd, pow(-y, 0.4));
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  scene.add(sky);
  const box = (x: number, y: number, z: number, w: number, h: number, intensity: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(intensity, intensity, intensity), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  box(20, 30, 15, 22, 10, studio ? 1.0 : 0.9);
  box(-30, 12, -10, 14, 18, studio ? 0.75 : 0.45);
  if (studio) box(0, 5, -35, 30, 8, 0.6);
  const rt = new THREE.WebGLCubeRenderTarget(256, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const cam = new THREE.CubeCamera(0.1, 100, rt);
  cam.update(renderer, scene);
  sky.geometry.dispose();
  return rt.texture;
}
