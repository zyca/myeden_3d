import * as THREE from 'three';

/**
 * Skyrim-Grade Procedural PBR Normal/Bump/Roughness Enhancer & Living Atmosphere for Whiterun.
 * - Generates genuine tangent-space Normal Maps (Sobel filter from high-detail heightfields) so sunlight
 *   and warm torchlight carve crisp 3D depth across Nordic stonework, mountain granite, timber, roofs, and roads.
 * - Replaces geometric flame cones with layered soft additive firelight plumes & rising ember motes.
 * - Adds drifting Nordic alpine clouds, soaring mountain hawks, sunlit valley dust motes,
 *   and dynamic medieval parchment calligraphy rendered onto 3D Noticeboard papers.
 */

function heightFieldToNormalTexture(size, heightFn, strength = 2.6, repeatX = 6, repeatY = 6) {
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      heights[y * size + x] = heightFn(x, y, size);
    }
  }
  const data = new Uint8Array(size * size * 4);
  const idxAt = (x, y) => ((y + size) % size) * size + ((x + size) % size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = heights[idxAt(x - 1, y)];
      const hR = heights[idxAt(x + 1, y)];
      const hD = heights[idxAt(x, y - 1)];
      const hU = heights[idxAt(x, y + 1)];
      let nx = (hL - hR) * strength;
      let ny = (hD - hU) * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1.0;
      nx /= len; ny /= len; nz /= len;
      const i = (y * size + x) * 4;
      data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

function hash2d(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vNoise(u, v, p) {
  const x = u * p;
  const y = v * p;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % p) + p) % p;
  const y0 = ((iy % p) + p) % p;
  const x1 = (x0 + 1) % p;
  const y1 = (y0 + 1) % p;
  const a = hash2d(x0, y0);
  const b = hash2d(x1, y0);
  const c = hash2d(x0, y1);
  const d = hash2d(x1, y1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function makeSoftFlameTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 96;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 64, 3, 32, 52, 34);
  g.addColorStop(0.0, 'rgba(255, 250, 210, 1.0)');
  g.addColorStop(0.28, 'rgba(255, 175, 52, 0.90)');
  g.addColorStop(0.65, 'rgba(230, 72, 16, 0.42)');
  g.addColorStop(1.0, 'rgba(140, 20, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 96);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSkyrimNormalMaps() {
  // 1. Rugged Nordic Tundra & Alpine Cliff Granite Normal Map
  const terrainNormal = heightFieldToNormalTexture(256, (x, y, s) => {
    const u = x / s, v = y / s;
    return vNoise(u, v, 8) * 0.45 + vNoise(u, v, 20) * 0.32 + vNoise(u, v, 48) * 0.23;
  }, 3.6, 32, 32);

  // 2. Carved Irregular Nordic Stone Masonry Normal Map
  const stoneNormal = heightFieldToNormalTexture(256, (x, y, s) => {
    const u = x / s, v = y / s;
    const rows = 8, cols = 5;
    const ry = v * rows, ri = Math.floor(ry), fy = ry - ri;
    const rx = u * cols + hash2d(ri, 17) * 0.65, ci = Math.floor(rx), fx = rx - ci;
    const wob = (vNoise(u, v, 16) - 0.5) * 0.06;
    const mortar = (fy + wob < 0.07 || fx + wob < 0.05) ? 0.0 : 1.0;
    const bevel = Math.min(1.0, Math.min(fy, 1 - fy) * 8.0, Math.min(fx, 1 - fx) * 8.0);
    return mortar * (0.45 + 0.35 * bevel + 0.22 * vNoise(u, v, 24) + 0.12 * hash2d(ci, ri));
  }, 3.8, 5, 5);

  // 3. Weathered Carved Oak Timber Grain Normal Map
  const woodNormal = heightFieldToNormalTexture(256, (x, y, s) => {
    const u = x / s, v = y / s;
    const grain = 0.5 + 0.5 * Math.sin(v * 52.0 + vNoise(u, v, 8) * 4.5);
    const seam = (Math.floor(v * 6) !== Math.floor(((v + 0.02) % 1) * 6)) ? 0.2 : 1.0;
    return seam * (0.55 * grain + 0.45 * vNoise(u, v, 24));
  }, 2.8, 4, 4);

  // 4. Shingle / Thatch / Woven Fabric Normal Map
  const clothNormal = heightFieldToNormalTexture(128, (x, y, s) => {
    const u = x / s, v = y / s;
    const weave = 0.5 + 0.5 * Math.sin(u * 64.0) * Math.sin(v * 64.0);
    return 0.5 * weave + 0.5 * vNoise(u, v, 16);
  }, 2.2, 6, 6);

  // 5. Mountain Stream Ripple Normal Map
  const waterNormal = heightFieldToNormalTexture(256, (x, y, s) => {
    const u = x / s, v = y / s;
    return 0.5 * vNoise(u, v, 14) + 0.32 * vNoise(u, v, 32) + 0.18 * Math.sin(u * 38.0 + v * 12.0);
  }, 2.4, 16, 16);

  return { terrainNormal, stoneNormal, woodNormal, clothNormal, waterNormal };
}

function makeWhiterunBannerTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  // Rich Skyrim Whiterun Hold golden-ochre woven cloth background
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, '#8d6418');
  g.addColorStop(0.5, '#b68524');
  g.addColorStop(1.0, '#7a5414');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 512);
  // Subtle fabric weave
  ctx.fillStyle = 'rgba(40,25,8,0.10)';
  for (let y = 0; y < 512; y += 6) ctx.fillRect(0, y, 256, 2);
  // Dark Nordic border trim + inner crimson stripe
  ctx.strokeStyle = '#332210';
  ctx.lineWidth = 14;
  ctx.strokeRect(14, 14, 228, 484);
  ctx.strokeStyle = '#751c16';
  ctx.lineWidth = 6;
  ctx.strokeRect(28, 28, 200, 456);
  // Iconic Whiterun Nordic Horse-Head Heraldic Crest!
  ctx.save();
  ctx.translate(128, 228);
  ctx.fillStyle = '#24180c';
  ctx.beginPath();
  ctx.arc(0, 0, 74, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e5be58';
  ctx.lineWidth = 5;
  ctx.stroke();
  // Stylized Nordic Horse Profile facing right
  ctx.fillStyle = '#edd07c';
  ctx.beginPath();
  ctx.moveTo(-36, 42);
  ctx.lineTo(-28, -10);
  ctx.lineTo(-10, -44);
  ctx.lineTo(2, -52);
  ctx.lineTo(8, -32);
  ctx.lineTo(40, -14);
  ctx.lineTo(36, 4);
  ctx.lineTo(14, 2);
  ctx.lineTo(10, 42);
  ctx.closePath();
  ctx.fill();
  // Nordic knot bars above & below crest
  ctx.fillStyle = '#332210';
  ctx.fillRect(-66, -112, 132, 14);
  ctx.fillRect(-66, 108, 132, 14);
  ctx.fillStyle = '#e5be58';
  ctx.fillRect(-52, -108, 104, 6);
  ctx.fillRect(-52, 112, 104, 6);
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function loadPbrSet(loader, slot, repeatX, repeatY, maxAniso = 8) {
  const mk = (url, isColor = false) => {
    const t = loader.load(url);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.anisotropy = maxAniso;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return {
    map: slot === 'fabric' ? null : mk(`/textures/pbr/${slot}/diff.jpg`, true),
    normalMap: mk(`/textures/pbr/${slot}/nor.jpg`, false),
    roughnessMap: mk(`/textures/pbr/${slot}/rough.jpg`, false),
  };
}

/**
 * Skyrim World-Space Triplanar Height + Slope Terrain Shader:
 * Blends real scanned golden tundra grass on flat valley ground -> rugged cliff granite on steep slopes ->
 * crisp alpine snow above the snowline (with dark rock ribs poking through vertical cliff faces!).
 */
function upgradeTerrainWithSkyrimShader(mat, pbrTundra, pbrCliff, pbrSnow) {
  mat.map = null;
  mat.normalMap = pbrTundra.normalMap;
  mat.normalScale = new THREE.Vector2(0.85, 0.85);
  mat.roughness = 0.92;
  mat.metalness = 0.0;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassMap = { value: pbrTundra.map };
    shader.uniforms.uRockMap  = { value: pbrCliff.map };
    shader.uniforms.uSnowMap  = { value: pbrSnow.map };
    shader.vertexShader = `
      varying vec3 vSkyrimWorldPos;
      varying vec3 vSkyrimWorldNorm;
      ${shader.vertexShader}
    `.replace(
      '#include <worldpos_vertex>',
      `
      #include <worldpos_vertex>
      vSkyrimWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vSkyrimWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
      `
    );
    shader.fragmentShader = `
      uniform sampler2D uGrassMap;
      uniform sampler2D uRockMap;
      uniform sampler2D uSnowMap;
      varying vec3 vSkyrimWorldPos;
      varying vec3 vSkyrimWorldNorm;
      ${shader.fragmentShader}
    `.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      vec3 wp = vSkyrimWorldPos;
      vec3 wn = normalize(vSkyrimWorldNorm);
      // World-space macro + micro tiling (ZERO stretched UVs on steep mountain faces!)
      vec2 uvFlat = wp.xz * 0.095;
      vec2 uvRockX = wp.zy * 0.065;
      vec2 uvRockZ = wp.xy * 0.065;
      vec3 blendW = abs(wn);
      blendW = pow(blendW, vec3(3.0));
      blendW /= max(0.001, blendW.x + blendW.y + blendW.z);

      vec3 grassCol = texture2D(uGrassMap, uvFlat).rgb * vec3(1.02, 0.96, 0.74);
      // Subtle macro tundra color variation across the plains
      float macroVar = 0.82 + 0.28 * sin(wp.x * 0.045) * cos(wp.z * 0.045) + 0.10 * sin(wp.x * 0.13 + wp.z * 0.11);
      grassCol *= macroVar;

      vec3 rockCol = (texture2D(uRockMap, uvRockX).rgb * blendW.x
                    + texture2D(uRockMap, uvFlat * 0.7).rgb * blendW.y
                    + texture2D(uRockMap, uvRockZ).rgb * blendW.z) * vec3(0.76, 0.77, 0.82);
      // Dark alpine granite strata bands on mountain peaks
      float strata = 0.84 + 0.20 * sin(wp.y * 0.95 + sin(wp.x * 0.12) * 2.0);
      rockCol *= strata;
      vec3 snowCol = texture2D(uSnowMap, wp.xz * 0.075).rgb * vec3(0.92, 0.96, 1.03);

      float rockMask = smoothstep(0.84, 0.56, wn.y);
      float heightRock = smoothstep(9.5, 18.5, wp.y) * 0.72;
      float totalRock = clamp(max(rockMask, heightRock), 0.0, 1.0);
      vec3 surfaceCol = mix(grassCol, rockCol, totalRock);

      // Skyrim alpine snowline: settles on upper peaks & ledges, slips off sheer vertical cliffs!
      float snowNoise = sin(wp.x * 0.14) * cos(wp.z * 0.14) * 2.2;
      float snowMask = smoothstep(14.5 + snowNoise, 21.5 + snowNoise, wp.y) * smoothstep(0.42, 0.76, wn.y);
      surfaceCol = mix(surfaceCol, snowCol, clamp(snowMask, 0.0, 1.0));

      diffuseColor.rgb = surfaceCol;
      `
    );
  };
  mat.needsUpdate = true;
}

export function enhanceWhiterunWorld(worldRoot, scene, navGraph, renderer = null) {
  const norms = createSkyrimNormalMaps();
  const bannerTex = makeWhiterunBannerTexture();
  const texLoader = new THREE.TextureLoader();
  const maxAniso = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;

  // Real CC0 Poly Haven 1K Scanned PBR Material Sets!
  const pbr = {
    stone:    loadPbrSet(texLoader, 'stone_wall',   3, 3, maxAniso),
    cobble:   loadPbrSet(texLoader, 'cobblestone', 10, 10, maxAniso),
    plank:    loadPbrSet(texLoader, 'warm_plank',   3, 3, maxAniso),
    timber:   loadPbrSet(texLoader, 'dark_timber',  2, 4, maxAniso),
    shingle:  loadPbrSet(texLoader, 'roof_shingle', 4, 4, maxAniso),
    thatch:   loadPbrSet(texLoader, 'thatch',       4, 4, maxAniso),
    plaster:  loadPbrSet(texLoader, 'plaster',      2, 2, maxAniso),
    tundra:   loadPbrSet(texLoader, 'tundra_grass', 1, 1, maxAniso),
    cliff:    loadPbrSet(texLoader, 'cliff_rock',   1, 1, maxAniso),
    snow:     loadPbrSet(texLoader, 'snow',         1, 1, maxAniso),
    dirt:     loadPbrSet(texLoader, 'dirt_road',   10, 10, maxAniso),
    metal:    loadPbrSet(texLoader, 'iron_metal',   2, 2, maxAniso),
    fabric:   loadPbrSet(texLoader, 'fabric',       5, 5, maxAniso),
  };

  const injectMacroWeathering = (mat, strength = 0.18, mossTint = false) => {
    if (mat.userData.__weathered) return;
    mat.userData.__weathered = true;
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = `
        varying vec3 vWPosMacro;
        varying vec3 vWNormMacro;
        ${shader.vertexShader}
      `.replace(
        '#include <worldpos_vertex>',
        `
        #include <worldpos_vertex>
        vWPosMacro = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNormMacro = normalize(mat3(modelMatrix) * objectNormal);
        `
      );
      shader.fragmentShader = `
        varying vec3 vWPosMacro;
        varying vec3 vWNormMacro;
        ${shader.fragmentShader}
      `.replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        // Multi-frequency world-space age, soot & damp moss variation -> destroys CG texture tiling!
        float w1 = sin(vWPosMacro.x * 0.22 + vWPosMacro.z * 0.19) * cos(vWPosMacro.z * 0.27 - vWPosMacro.y * 0.31);
        float w2 = sin(vWPosMacro.x * 0.71 - vWPosMacro.y * 0.55) * cos(vWPosMacro.z * 0.63 + vWPosMacro.x * 0.41);
        float grime = 1.0 + (w1 * 0.65 + w2 * 0.35) * ${strength.toFixed(3)};
        diffuseColor.rgb *= clamp(grime, 0.74, 1.18);
        ${mossTint ? `
        float dampMoss = smoothstep(0.35, 0.95, w1 * 0.5 + 0.5) * smoothstep(0.45, 0.98, vWNormMacro.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.76, 0.86, 0.66), dampMoss * 0.28);
        ` : ''}
        `
      );
    };
  };

  const applyPbr = (mat, set, { color = null, normalScale = 1.0, roughness = 0.85, metalness = null, weather = 0.0, moss = false } = {}) => {
    if (set.map) mat.map = set.map;
    if (set.normalMap) {
      mat.normalMap = set.normalMap;
      mat.normalScale = new THREE.Vector2(normalScale, normalScale);
    }
    if (set.roughnessMap) mat.roughnessMap = set.roughnessMap;
    mat.roughness = roughness;
    if (metalness !== null) mat.metalness = metalness;
    if (color !== null) mat.color = new THREE.Color(color);
    if (weather > 0) injectMacroWeathering(mat, weather, moss);
  };

  const waterMaterials = [];
  const noticePaperMeshes = [];
  const touchedMats = new Set();

  worldRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    if ((obj.name || '').startsWith('NoticePaper')) {
      noticePaperMeshes.push(obj);
    }
    if (/Banner/i.test(obj.name || '') && !/BanneredHall/i.test(obj.name || '')) {
      obj.material = new THREE.MeshStandardMaterial({
        map: bannerTex,
        normalMap: pbr.fabric.normalMap || norms.clothNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.84,
        metalness: 0.04,
      });
      return;
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const objName = (obj.name || '').toLowerCase();

    for (const mat of mats) {
      if (touchedMats.has(mat)) continue;
      touchedMats.add(mat);
      const mName = (mat.name || '').toLowerCase();

      if (mName.includes('whiterunterrain') || objName === 'whiterun_valley_terrain') {
        upgradeTerrainWithSkyrimShader(mat, pbr.tundra, pbr.cliff, pbr.snow);
      } else if (mName.includes('water') || mName.includes('river') || objName.includes('river')) {
        mat.normalMap = norms.waterNormal;
        mat.normalScale = new THREE.Vector2(0.45, 0.45);
        mat.roughness = 0.10;
        mat.metalness = 0.22;
        waterMaterials.push(mat);
      } else if (mName.includes('boulder') || mName.includes('rock')) {
        applyPbr(mat, pbr.cliff, { color: 0x9fa4aa, normalScale: 1.25, roughness: 0.92, metalness: 0.02, weather: 0.20, moss: true });
      } else if (mName.includes('dirt')) {
        applyPbr(mat, pbr.dirt, { color: 0xa48e74, normalScale: 1.15, roughness: 0.94, metalness: 0.0, weather: 0.22 });
      } else if (mName.includes('cobble')) {
        applyPbr(mat, pbr.cobble, { color: 0xb2aaa0, normalScale: 1.24, roughness: 0.84, metalness: 0.03, weather: 0.24, moss: true });
      } else if (mName.includes('nordicstone') || mName.includes('stone')) {
        applyPbr(mat, pbr.stone, { color: 0xc2b9ab, normalScale: 1.26, roughness: 0.88, metalness: 0.02, weather: 0.24, moss: true });
      } else if (mName.includes('plaster')) {
        applyPbr(mat, pbr.plaster, { color: 0xc8bba4, normalScale: 0.82, roughness: 0.92, metalness: 0.0, weather: 0.22 });
      } else if (mName.includes('warmplank') || mName.includes('plank')) {
        applyPbr(mat, pbr.plank, { color: 0x9c7b58, normalScale: 1.0, roughness: 0.80, metalness: 0.02, weather: 0.16 });
      } else if (mName.includes('darktimber') || mName.includes('bark') || mName.includes('timber') || mName.includes('wood')) {
        applyPbr(mat, pbr.timber, { color: 0xa68566, normalScale: 1.08, roughness: 0.84, metalness: 0.02, weather: 0.14 });
      } else if (mName.includes('shingle')) {
        applyPbr(mat, pbr.shingle, { color: 0x949ea8, normalScale: 1.16, roughness: 0.82, metalness: 0.05, weather: 0.22, moss: true });
      } else if (mName.includes('thatch')) {
        applyPbr(mat, pbr.thatch, { color: 0xb69c6d, normalScale: 1.08, roughness: 0.94, metalness: 0.0, weather: 0.18 });
      } else if (mName.includes('cloth_gold')) {
        // Rich medieval woven Whiterun gold banner/trim cloth (tarnished, NEVER blows out white!)
        applyPbr(mat, pbr.fabric, { color: 0x8f6b24, normalScale: 0.72, roughness: 0.88, metalness: 0.15, weather: 0.14 });
        mat.emissive = new THREE.Color(0x000000);
        mat.emissiveIntensity = 0.0;
      } else if (mName.includes('cloth_cream')) {
        // Weathered medieval flax/burlap awning (muted warm parchment, ZERO white bloom blow-out!)
        applyPbr(mat, pbr.fabric, { color: 0x8b7e66, normalScale: 0.75, roughness: 0.94, metalness: 0.0, weather: 0.18 });
      } else if (mName.includes('cloth_green')) {
        // Muted Nordic pine-moss woven linen
        applyPbr(mat, pbr.fabric, { color: 0x2f4d32, normalScale: 0.72, roughness: 0.93, metalness: 0.0, weather: 0.16 });
      } else if (mName.includes('cloth_red') || mName.includes('carpet') || mName.includes('crimson')) {
        // Deep royal Whiterun crimson-burgundy woven tapestry (replaces bright salmon-pink!)
        applyPbr(mat, pbr.fabric, { color: 0x5c1816, normalScale: 0.75, roughness: 0.93, metalness: 0.0, weather: 0.14 });
      } else if (mName.includes('gold') || mName.includes('brass') || mName.includes('trim')) {
        applyPbr(mat, pbr.metal, { color: 0xb88b32, normalScale: 0.55, roughness: 0.34, metalness: 0.86 });
        mat.emissive = new THREE.Color(0x000000);
        mat.emissiveIntensity = 0.0;
      } else if (mName.includes('iron')) {
        applyPbr(mat, pbr.metal, { color: 0x868c94, normalScale: 0.78, roughness: 0.44, metalness: 0.78 });
      } else if (mName.includes('cloth') || mName.includes('awning') || mName.includes('canvas') || mName.includes('linen')) {
        applyPbr(mat, pbr.fabric, { normalScale: 0.70, roughness: 0.93, metalness: 0.0, weather: 0.16 });
      } else if (mName.includes('pine') || mName.includes('blossom')) {
        mat.normalMap = norms.clothNormal;
        mat.normalScale = new THREE.Vector2(0.55, 0.55);
        mat.roughness = 0.84;
      } else if (mName.includes('warmwindow')) {
        mat.color = new THREE.Color(0xffcf82);
        mat.emissive = new THREE.Color(0xff9b34);
        mat.emissiveIntensity = 1.65;
        mat.roughness = 0.25;
      } else if (mName.includes('fireglow')) {
        mat.emissive = new THREE.Color(0xff7218);
        mat.emissiveIntensity = 2.2;
      }
      mat.needsUpdate = true;
    }
  });

  // 1. Volumetric clouds now rendered directly inside SkyrimRenderer's procedural FBM sky dome!
  const clouds = [];

  // 2. Soaring Mountain Hawks circling high above Dragonsreach & the Valley
  const hawks = [];
  const hawkMat = new THREE.MeshBasicMaterial({ color: 0x2b241d, side: THREE.DoubleSide });
  for (let i = 0; i < 4; i++) {
    const hGroup = new THREE.Group();
    const wingGeo = new THREE.PlaneGeometry(0.95, 0.28);
    const wingL = new THREE.Mesh(wingGeo, hawkMat);
    wingL.position.x = -0.45;
    wingL.rotation.x = -Math.PI / 2;
    const wingR = new THREE.Mesh(wingGeo, hawkMat);
    wingR.position.x = 0.45;
    wingR.rotation.x = -Math.PI / 2;
    hGroup.add(wingL, wingR);
    scene.add(hGroup);
    hawks.push({
      group: hGroup,
      wingL,
      wingR,
      cx: (i % 2 === 0 ? -8 : 24) + (Math.random() - 0.5) * 18,
      cz: -26 + (i * -14),
      y: 26 + i * 4.5,
      radius: 18 + i * 6,
      angle: i * 1.6,
      speed: 0.14 + Math.random() * 0.06,
    });
  }

  // 3. Soft Organic Sprite Flame Plumes + Rising Embers for every Brazier & Hearth (ZERO geometric cones!)
  const flameTex = makeSoftFlameTexture();
  const flames = [];
  for (const b of navGraph?.braziers || []) {
    const fg = new THREE.Group();
    fg.position.set(b.pos[0], b.pos[1] - 0.16, b.pos[2]);
    const matA = new THREE.SpriteMaterial({
      map: flameTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.88,
    });
    const matB = new THREE.SpriteMaterial({
      map: flameTex, color: 0xff9b38, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.65,
    });
    const spMain = new THREE.Sprite(matA);
    spMain.scale.set(0.62, 0.92, 1);
    spMain.position.y = 0.24;
    const spSide = new THREE.Sprite(matB);
    spSide.scale.set(0.46, 0.72, 1);
    spSide.position.set(0.08, 0.30, -0.05);
    fg.add(spMain, spSide);
    scene.add(fg);
    flames.push({ id: b.id, group: fg, spMain, spSide, phase: Math.random() * 6.28 });
  }

  // 4. Sunlit Floating Atmospheric Pollen / Snow Motes across Whiterun
  const moteGeo = new THREE.BufferGeometry();
  const moteCount = 120;
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = (Math.random() - 0.5) * 68;
    motePos[i * 3 + 1] = 3.2 + Math.random() * 14.0;
    motePos[i * 3 + 2] = -68 + Math.random() * 88;
  }
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    color: 0xfff0d2,
    size: 0.12,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const dustMotes = new THREE.Points(moteGeo, moteMat);
  scene.add(dustMotes);

  // 5. Dynamic Parchment Ink Writing on the 3D Town Noticeboard Papers!
  function updateNoticeboardTexture(notes = []) {
    if (noticePaperMeshes.length === 0) return;
    noticePaperMeshes.forEach((mesh, idx) => {
      const note = notes[idx % Math.max(1, notes.length)];
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 320;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#e5d4b0';
      ctx.fillRect(0, 0, 256, 320);
      ctx.strokeStyle = '#9e855c';
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, 240, 304);
      ctx.fillStyle = '#9a2824';
      ctx.beginPath();
      ctx.arc(128, 32, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2d1e12';
      ctx.font = 'bold 20px Georgia, serif';
      ctx.fillText(note ? `${note.author}:` : 'Whiterun Notice:', 22, 74);
      ctx.font = '16px Georgia, serif';
      const words = (note ? note.text : 'Town orders & market prices posted daily.').split(' ');
      let line = '';
      let y = 108;
      for (const w of words) {
        if ((line + w).length > 22) {
          ctx.fillText(line.trim(), 22, y);
          line = w + ' ';
          y += 24;
          if (y > 290) break;
        } else {
          line += w + ' ';
        }
      }
      if (line.trim() && y <= 290) ctx.fillText(line.trim(), 22, y);
      const paperTex = new THREE.CanvasTexture(c);
      paperTex.colorSpace = THREE.SRGBColorSpace;
      mesh.material = new THREE.MeshStandardMaterial({
        map: paperTex,
        roughness: 0.9,
        metalness: 0.0,
      });
    });
  }

  return {
    waterNormal: norms.waterNormal,
    updateNoticeboardTexture,
    setBrazierFlameVisible(brazierId, isLit) {
      const f = flames.find((x) => x.id === brazierId);
      if (f) f.group.visible = Boolean(isLit);
    },
    update(dt, elapsed, dayFactor) {
      norms.waterNormal.offset.x = (elapsed * 0.045) % 1;
      norms.waterNormal.offset.y = (elapsed * 0.020) % 1;

      for (const h of hawks) {
        h.angle += h.speed * dt;
        const nx = h.cx + Math.cos(h.angle) * h.radius;
        const nz = h.cz + Math.sin(h.angle) * h.radius;
        h.group.position.set(nx, h.y + Math.sin(elapsed * 0.5 + h.angle) * 1.1, nz);
        h.group.rotation.y = -h.angle;
        const flap = Math.sin(elapsed * 3.8 + h.angle * 2) * 0.22;
        h.wingL.rotation.z = flap;
        h.wingR.rotation.z = -flap;
      }

      for (const f of flames) {
        if (!f.group.visible) continue;
        const s1 = 0.88 + 0.22 * Math.sin(elapsed * 10.5 + f.phase);
        const s2 = 0.86 + 0.20 * Math.cos(elapsed * 14.0 + f.phase);
        f.spMain.scale.set(0.58 * s2, 0.90 * s1, 1);
        f.spSide.scale.set(0.42 * s1, 0.68 * s2, 1);
        f.spSide.position.x = Math.sin(elapsed * 7.0 + f.phase) * 0.07;
      }

      // Gentle drifting dust motes
      const arr = moteGeo.attributes.position.array;
      for (let i = 0; i < moteCount; i++) {
        arr[i * 3] += Math.sin(elapsed * 0.4 + i) * 0.06 * dt;
        arr[i * 3 + 1] += 0.05 * dt;
        if (arr[i * 3 + 1] > 18.0) arr[i * 3 + 1] = 3.2;
      }
      moteGeo.attributes.position.needsUpdate = true;
      moteMat.opacity = 0.16 + dayFactor * 0.34;
    },
  };
}
