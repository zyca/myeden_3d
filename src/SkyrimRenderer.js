import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Skyrim-Grade Three.js Cinematic Rendering Pipeline (Iteration 3):
 *  - Custom Skyrim Volumetric Atmospheric Sky + Procedural Drifting FBM Alpine Clouds + Night Aurora Borealis Dome!
 *    (Maintains rich cobalt-cerulean Nordic blue daylight skies under AgX — NEVER blows out milky white!)
 *  - Dynamic PMREMGenerator IBL Environment Map baked directly from the custom sky dome
 *  - Hardware WebGL2 MSAA RenderTarget + Half-Res Selective Filmic Bloom + Nordic ENB Split-Tone Grading + AgX Tone Mapping
 */

const SKYRIM_SKY_VERT = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKYRIM_SKY_FRAG = `
  uniform vec3 uSunDir;
  uniform float uDayFactor;
  uniform float uDuskFactor;
  uniform float uTime;
  varying vec3 vWorldDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.05 + vec2(13.4, 7.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float elev = clamp(dir.y, -0.1, 1.0);
    float hCurve = pow(max(0.0, elev), 0.52);

    // 1. Rich Skyrim Atmospheric Sky Gradient (Crisp Cobalt Day -> Fiery Amber-Violet Dusk -> Deep Indigo Night)
    vec3 dayZenith   = vec3(0.06, 0.22, 0.58);
    vec3 dayHorizon  = vec3(0.42, 0.64, 0.88);
    vec3 duskZenith  = vec3(0.09, 0.11, 0.28);
    vec3 duskHorizon = vec3(0.88, 0.40, 0.20);
    vec3 nightZenith = vec3(0.014, 0.026, 0.065);
    vec3 nightHoriz  = vec3(0.052, 0.085, 0.165);

    vec3 zenithCol  = mix(nightZenith, dayZenith, uDayFactor);
    vec3 horizonCol = mix(nightHoriz, dayHorizon, uDayFactor);
    zenithCol  = mix(zenithCol, duskZenith, uDuskFactor * 0.72);
    horizonCol = mix(horizonCol, duskHorizon, uDuskFactor * 0.85);

    vec3 sky = mix(horizonCol, zenithCol, hCurve);

    // 2. Physically-Tinted Sun Disc & Warm Mie Horizon Glow
    vec3 sDir = normalize(uSunDir);
    float sunCos = max(0.0, dot(dir, sDir));
    float mieGlow = pow(sunCos, 6.0) * (0.28 + uDuskFactor * 0.42) * uDayFactor;
    float sunCore = smoothstep(0.9985, 0.9996, sunCos) * uDayFactor;
    vec3 sunTint = mix(vec3(1.0, 0.92, 0.78), vec3(1.0, 0.56, 0.24), uDuskFactor);
    sky += sunTint * (mieGlow + sunCore * 1.45);

    // 3. Drifting Volumetric-Lit Skyrim Alpine Clouds rolling right behind the snowy peaks!
    if (elev > 0.018) {
      vec2 cloudUv = dir.xz / (elev + 0.22) * 0.82 + vec2(uTime * 0.0085, uTime * 0.0025);
      float c1 = fbm(cloudUv);
      float c2 = fbm(cloudUv * 2.25 - vec2(uTime * 0.004, 0.0));
      float density = smoothstep(0.38, 0.69, c1 * 0.72 + c2 * 0.28);
      float horizonFade = smoothstep(0.018, 0.11, elev);
      density *= horizonFade * 0.88;

      // Directional sunlit silver-cream tops vs cool alpine slate-blue undersides!
      float litShift = fbm(cloudUv + sDir.xz * 0.16);
      float rimLight = clamp((c1 - litShift) * 3.2 + 0.58, 0.0, 1.0);
      vec3 cloudBright = mix(vec3(0.24, 0.30, 0.46), vec3(0.98, 0.98, 0.99), uDayFactor);
      cloudBright = mix(cloudBright, vec3(1.0, 0.74, 0.46), uDuskFactor * 0.85);
      vec3 cloudDark = mix(vec3(0.08, 0.11, 0.20), vec3(0.46, 0.56, 0.72), uDayFactor);
      cloudDark = mix(cloudDark, vec3(0.34, 0.22, 0.32), uDuskFactor * 0.78);
      vec3 cloudCol = mix(cloudDark, cloudBright, clamp(rimLight + pow(sunCos, 4.0) * 0.35, 0.0, 1.0));
      sky = mix(sky, cloudCol, density);
    }

    // 4. Shimmering Skyrim Northern Lights (Aurora Borealis) at Night!
    float nightVis = clamp((0.35 - uDayFactor) / 0.35, 0.0, 1.0);
    if (nightVis > 0.01 && elev > 0.10) {
      vec2 aUv = vec2(dir.x * 2.4 + uTime * 0.03, dir.z * 1.4);
      float curtain = sin(aUv.x * 3.2 + fbm(aUv * 1.8) * 4.5) * 0.5 + 0.5;
      float band = smoothstep(0.14, 0.42, elev) * smoothstep(0.86, 0.44, elev);
      float aurora = pow(curtain, 3.0) * band * nightVis * 0.34;
      vec3 aCol = mix(vec3(0.12, 0.88, 0.55), vec3(0.45, 0.32, 0.92), smoothstep(0.28, 0.65, elev));
      sky += aCol * aurora;
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

const SkyrimGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSaturation: { value: 0.98 },
    uContrast: { value: 1.08 },
    uVignette: { value: 0.20 },
    uWarmth: { value: 0.035 },
    uDayFactor: { value: 1.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uVignette;
    uniform float uWarmth;
    uniform float uDayFactor;
    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      // Subtle Nordic ENB split-toning: crisp steel-blue shadows, warm sunlit/hearth highlights
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = mix(vec3(0.90, 0.95, 1.08), vec3(0.95, 0.98, 1.04), uDayFactor);
      vec3 highTint   = vec3(1.0 + uWarmth * 1.35, 1.0 + uWarmth * 0.42, 1.0 - uWarmth * 0.65);
      col *= mix(shadowTint, highTint, smoothstep(0.08, 0.78, luma));

      // Balanced Skyrim Nordic saturation & filmic contrast
      float l2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l2), col, uSaturation);
      col = max(vec3(0.0), (col - 0.5) * uContrast + 0.5);

      // Gentle optical lens vignette
      vec2 centered = vUv * 2.0 - 1.0;
      float vig = 1.0 - dot(centered, centered) * uVignette * 0.34;
      col *= clamp(vig, 0.76, 1.0);

      gl_FragColor = vec4(col, texel.a);
    }
  `,
};

export class SkyrimRenderer {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    let isSoftwareGl = false;
    try {
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      isSoftwareGl = /swiftshader|llvmpipe|software/i.test(rName);
    } catch { /* ignore */ }
    this.isSoftwareGl = isSoftwareGl;
    if (isSoftwareGl) renderer.setPixelRatio(1.0);

    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 1. Custom Skyrim Atmospheric Sky + Procedural FBM Clouds + Night Aurora Dome!
    this.skyUniforms = {
      uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.4).normalize() },
      uDayFactor: { value: 1.0 },
      uDuskFactor: { value: 0.0 },
      uTime: { value: 0.0 },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: SKYRIM_SKY_VERT,
      fragmentShader: SKYRIM_SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(430, 32, 20), skyMat);
    scene.add(this.sky);

    // Dynamic PMREMGenerator IBL Environment Scene mirroring our custom Skyrim sky dome!
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();
    this._envScene = new THREE.Scene();
    this._envSky = new THREE.Mesh(new THREE.SphereGeometry(95, 24, 14), skyMat);
    this._envScene.add(this._envSky);
    const groundBounce = new THREE.Mesh(
      new THREE.SphereGeometry(90, 16, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0x564835, side: THREE.BackSide })
    );
    this._envScene.add(groundBounce);
    this._envGroundMat = groundBounce.material;
    this._envRT = null;
    this._lastIblHour = -999;

    // 2. Crisp Nordic Night Starfield & Masser Moon
    this._buildNightSky();

    // 3. High-FPS Post-Processing Composer (2x MSAA Render -> Quarter-Res Bloom -> Skyrim ENB Grade -> AgX Output)
    const w = window.innerWidth;
    const h = window.innerHeight;
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: isSoftwareGl ? 0 : 2,
    });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(1.0);
    this.composer.setSize(w, h);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // Quarter-resolution selective bloom (4x faster fill rate + silkier firelight glow!)
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(128, Math.floor(w * 0.25)), Math.max(128, Math.floor(h * 0.25))),
      0.18,
      0.46,
      1.06
    );
    this.composer.addPass(this.bloomPass);

    this.gradePass = new ShaderPass(SkyrimGradeShader);
    this.composer.addPass(this.gradePass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.enabled = true;
  }

  _buildNightSky() {
    const count = 900;
    const pos = new Float32Array(count * 3);
    const cols = new Float32Array(count * 3);
    const cWarm = new THREE.Color(0xffe9c2);
    const cCool = new THREE.Color(0xb8d4ff);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.08 + Math.random() * 0.92);
      const r = 360;
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const c = Math.random() < 0.35 ? cWarm : cCool;
      const b = 0.55 + Math.random() * 0.45;
      cols[i * 3] = c.r * b;
      cols[i * 3 + 1] = c.g * b;
      cols[i * 3 + 2] = c.b * b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.starMat = new THREE.PointsMaterial({
      size: 1.6,
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      fog: false,
    });
    this.stars = new THREE.Points(geo, this.starMat);
    this.scene.add(this.stars);

    this.moonMat = new THREE.MeshBasicMaterial({
      color: 0xe8d5b8,
      transparent: true,
      opacity: 0.0,
      fog: false,
      depthWrite: false,
    });
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(13, 24, 18), this.moonMat);
    // Position Masser proudly in the northern sky between Whiterun's snow-capped peaks!
    this.moon.position.set(42, 118, -265);
    this.scene.add(this.moon);
  }

  updateAtmosphere(hour, sunDir, dayFactor, duskFactor, elapsed = 0) {
    this.skyUniforms.uSunDir.value.copy(sunDir).normalize();
    this.skyUniforms.uDayFactor.value = dayFactor;
    this.skyUniforms.uDuskFactor.value = duskFactor;
    this.skyUniforms.uTime.value = elapsed;

    const nightVis = THREE.MathUtils.clamp((0.35 - dayFactor) / 0.35, 0, 1);
    this.starMat.opacity = nightVis * 0.90;
    this.moonMat.opacity = nightVis * 0.78;
    this.stars.visible = nightVis > 0.01;
    this.moon.visible = nightVis > 0.01;

    this.scene.environmentIntensity = 0.42 + dayFactor * 0.56 + duskFactor * 0.22;
    this.bloomPass.strength = 0.18 + (1 - dayFactor) * 0.18 + duskFactor * 0.10;
    this.bloomPass.threshold = 1.08 - (1 - dayFactor) * 0.18;
    this.gradePass.uniforms.uDayFactor.value = dayFactor;
    this.gradePass.uniforms.uWarmth.value = 0.025 + duskFactor * 0.085 + (1 - dayFactor) * 0.015;

    if (Math.abs(hour - this._lastIblHour) >= 0.75) {
      this._lastIblHour = hour;
      this._envGroundMat.color.setHex(0x283248).lerp(new THREE.Color(0x62533e), dayFactor).lerp(new THREE.Color(0x6b452e), duskFactor * 0.55);
      const nextEnv = this.pmrem.fromScene(this._envScene, 0.04);
      if (this._envRT) this._envRT.dispose();
      this._envRT = nextEnv;
      this.scene.environment = nextEnv.texture;
    }
  }

  updateShadowFrustum(sunLight, sunDir, focusPos) {
    const frustumHalf = 46;
    const mapSize = sunLight.shadow.mapSize.x || 2048;
    const texelSize = (frustumHalf * 2) / mapSize;
    const cx = Math.round(focusPos.x / texelSize) * texelSize;
    const cz = Math.round(focusPos.z / texelSize) * texelSize;
    const cy = Math.round(focusPos.y / texelSize) * texelSize;
    sunLight.target.position.set(cx, cy, cz);
    sunLight.position.set(cx + sunDir.x * 110, cy + Math.max(24, sunDir.y * 110), cz + sunDir.z * 110);
    sunLight.target.updateMatrixWorld();
  }

  render(activeCamera) {
    if (!this.enabled) {
      this.renderer.render(this.scene, activeCamera);
      return;
    }
    if (this.renderPass.camera !== activeCamera) {
      this.renderPass.camera = activeCamera;
    }
    this.composer.render();
  }

  setSize(w, h) {
    this.composer.setSize(w, h);
    this.bloomPass.setSize(Math.max(128, Math.floor(w * 0.25)), Math.max(128, Math.floor(h * 0.25)));
  }
}
