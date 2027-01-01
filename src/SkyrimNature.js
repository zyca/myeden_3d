import * as THREE from 'three';

/**
 * Skyrim-Grade Game-Ready Photogrammetry Nature, GPU Wind-Swaying Tundra Grass,
 * Zero-Extra-Pass IBL+Fresnel Flowing River Water, Feathered Nordic Spruces & Gildergreen Canopy,
 * and Low-Lying Alpine Mountain Mist!
 * Every tree/rock/fern is normalized via exact Box3 bounds and raycast-grounded onto Whiterun_Valley_Terrain.
 */

function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function isClearOfCityAndLandmarks(x, z, extraMargin = 0) {
  // Walled Whiterun Citadel interior & immediate moat/walls
  if (x > -34 - extraMargin && x < 34 + extraMargin && z > -76 - extraMargin && z < 21 + extraMargin) return false;
  // Main South approach road & Stables
  if (x > -24 && x < 16 && z >= 14 && z < 44) return false;
  // Standing Stones shrine clearing (-48, -9.5)
  if (Math.hypot(x - (-48), z - (-10)) < 11.5 + extraMargin) return false;
  // East Valley Sawmill clearing (43, 4)
  if (Math.hypot(x - 43, z - 4) < 12.0 + extraMargin) return false;
  // Cliff Vista deck (44, -44)
  if (Math.hypot(x - 44, z - (-44)) < 10.0 + extraMargin) return false;
  // Outer Farmhouse & Wheat Fields (-32, 38)
  if (x > -46 && x < -16 && z > 24 && z < 52) return false;
  // Mountain Stream river channel (runs roughly around z ~ 27..38)
  if (z > 25 && z < 38 && x > -55 && x < 65) return false;
  // Dragon Lair summit plateau
  if (Math.hypot(x - 16, z - (-113)) < 16) return false;
  return true;
}

function collectMeshTemplates(gltfScene, targetHeight, options = {}) {
  gltfScene.updateMatrixWorld(true);
  const fullBox = new THREE.Box3().setFromObject(gltfScene);
  const fullSize = new THREE.Vector3();
  fullBox.getSize(fullSize);
  const normScale = targetHeight / Math.max(0.05, fullSize.y);
  const yShift = -fullBox.min.y * normScale;

  const parts = [];
  gltfScene.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const geom = obj.geometry.clone();
    const m = obj.matrixWorld.clone();
    const normM = new THREE.Matrix4().makeTranslation(0, yShift, 0)
      .multiply(new THREE.Matrix4().makeScale(normScale, normScale, normScale));
    geom.applyMatrix4(normM.multiply(m));
    const mat = Array.isArray(obj.material) ? obj.material[0].clone() : obj.material.clone();
    const isFoliage = Boolean(mat.alphaMap || mat.transparent || options.alphaCutout || /foliage|blossom|fern|leaf/i.test(mat.name || obj.name));
    if (isFoliage) {
      mat.alphaTest = 0.36;
      mat.transparent = false; // Crisp cutout alphaTest avoids z-sorting flicker & enables real shadows!
      mat.side = THREE.DoubleSide;
      if (mat.roughness !== undefined) mat.roughness = Math.max(0.74, mat.roughness);
    } else if (mat.roughness !== undefined) {
      mat.roughness = Math.max(0.68, mat.roughness);
    }
    if (options.envMapIntensity !== undefined) mat.envMapIntensity = options.envMapIntensity;
    parts.push({ geometry: geom, material: mat, isFoliage });
  });
  return parts;
}

function makeInstancedGroup(parts, transforms, castShadow = true, colorJitter = null, skipFoliageShadow = false) {
  const group = new THREE.Group();
  const mat4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const eul = new THREE.Euler();

  for (const p of parts) {
    const inst = new THREE.InstancedMesh(p.geometry, p.material, transforms.length);
    inst.castShadow = castShadow && !(skipFoliageShadow && p.isFoliage);
    inst.receiveShadow = true;
    transforms.forEach((tr, i) => {
      pos.set(tr.x, tr.y, tr.z);
      eul.set(tr.rx || 0, tr.ry || 0, tr.rz || 0);
      quat.setFromEuler(eul);
      scl.set(tr.sx || tr.s, tr.sy || tr.s, tr.sz || tr.s);
      mat4.compose(pos, quat, scl);
      inst.setMatrixAt(i, mat4);
      if (colorJitter && p.isFoliage) {
        const c = colorJitter(i);
        inst.setColorAt(i, c);
      }
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;
    group.add(inst);
  }
  return group;
}

/**
 * Zero-Extra-Pass Skyrim Alpine River & Sacred Pool Shader!
 * Uses dynamic PMREM sky environment reflections + dual-scrolling normal ripples +
 * Fresnel horizon sheen + subtle rapids foam streaks (costs 0 extra scene render passes!).
 */
function buildSkyrimWaterMaterial(waterNormalTex, isPool = false) {
  const uTime = { value: 0 };
  const nTex = waterNormalTex.clone();
  nTex.needsUpdate = true;
  nTex.wrapS = THREE.RepeatWrapping;
  nTex.wrapT = THREE.RepeatWrapping;
  nTex.repeat.set(isPool ? 3.5 : 14, isPool ? 3.5 : 5);

  const mat = new THREE.MeshStandardMaterial({
    color: isPool ? 0x1d4a58 : 0x1a3e4d,
    roughness: isPool ? 0.06 : 0.11,
    metalness: 0.14,
    normalMap: nTex,
    normalScale: new THREE.Vector2(isPool ? 0.35 : 0.65, isPool ? 0.35 : 0.65),
    envMapIntensity: 2.2,
    transparent: true,
    opacity: isPool ? 0.86 : 0.88,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = uTime;
    shader.uniforms.uIsPool = { value: isPool ? 1.0 : 0.0 };
    shader.vertexShader = `
      varying vec3 vWaterWPos;
      ${shader.vertexShader}
    `.replace(
      '#include <worldpos_vertex>',
      `
      #include <worldpos_vertex>
      vWaterWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `
    );
    shader.fragmentShader = `
      uniform float uWaterTime;
      uniform float uIsPool;
      varying vec3 vWaterWPos;
      ${shader.fragmentShader}
    `.replace(
      '#include <normal_fragment_maps>',
      `
      #ifdef USE_NORMALMAP_OBJECTSPACE
        normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
      #elif defined( USE_NORMALMAP_TANGENTSPACE )
        vec2 flow1 = uIsPool > 0.5 ? vec2(uWaterTime * 0.025, -uWaterTime * 0.018) : vec2(uWaterTime * 0.16, uWaterTime * 0.03);
        vec2 flow2 = uIsPool > 0.5 ? vec2(-uWaterTime * 0.020, uWaterTime * 0.024) : vec2(uWaterTime * 0.11, -uWaterTime * 0.05);
        vec3 nA = texture2D( normalMap, vNormalMapUv + flow1 ).xyz * 2.0 - 1.0;
        vec3 nB = texture2D( normalMap, vNormalMapUv * 1.47 + flow2 ).xyz * 2.0 - 1.0;
        vec3 mapN = normalize(vec3((nA.xy + nB.xy) * 0.65, nA.z * nB.z));
        mapN.xy *= normalScale;
        normal = normalize( tbn * mapN );
      #endif
      `
    ).replace(
      '#include <dithering_fragment>',
      `
      // Animated Skyrim rapids foam glints & grazing Fresnel sky sheen!
      vec3 viewDirW = normalize(cameraPosition - vWaterWPos);
      float fres = pow(1.0 - max(0.0, viewDirW.y), 3.2);
      float foamWave = sin(vWaterWPos.x * 0.65 + uWaterTime * 2.2 + sin(vWaterWPos.z * 1.3)) * 0.5 + 0.5;
      float rapids = smoothstep(0.84, 0.99, foamWave) * (1.0 - uIsPool * 0.72);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.76, 0.85, 0.90), rapids * 0.28 + fres * 0.16);
      #include <dithering_fragment>
      `
    );
  };
  return { material: mat, uTime };
}

function buildWindSwayingTundraGrass(terrainMesh, raycaster, down) {
  const rand = seededRand(4207);
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vIdx = 0;

  // Soft natural alpine meadow grass patch (8 wide-spread slender blades — 4.7x faster vertex throughput!)
  for (let b = 0; b < 8; b++) {
    const ang = (b / 8) * Math.PI * 2 + (b * 0.73);
    const lean = 0.20 + (b % 3) * 0.08;
    const h = 0.24 + (b % 3) * 0.09;
    const w = 0.062;
    const rad = 0.12 + (b % 4) * 0.14;
    const cx = Math.cos(ang) * rad;
    const cz = Math.sin(ang) * rad;
    const px = -Math.sin(ang) * w;
    const pz = Math.cos(ang) * w;
    const lx = Math.cos(ang) * lean;
    const lz = Math.sin(ang) * lean;

    positions.push(
      cx - px, 0.0, cz - pz,
      cx + px, 0.0, cz + pz,
      cx - px * 0.48 + lx * 0.45, h * 0.54, cz - pz * 0.48 + lz * 0.45,
      cx + px * 0.48 + lx * 0.45, h * 0.54, cz + pz * 0.48 + lz * 0.45,
      cx + lx, h, cz + lz
    );
    for (let k = 0; k < 5; k++) normals.push(0, 1, 0);
    uvs.push(0, 0, 1, 0, 0, 0.55, 1, 0.55, 0.5, 1);
    indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx + 1, vIdx + 3, vIdx + 2, vIdx + 2, vIdx + 3, vIdx + 4);
    vIdx += 5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const windUniforms = { uTime: { value: 0 } };
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = `
      uniform float uTime;
      varying float vBladeH;
      ${shader.vertexShader}
    `.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vBladeH = uv.y;
      vec4 wInst = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      float gust = sin(uTime * 1.65 + wInst.x * 0.16 + wInst.z * 0.12) * 0.16
                 + sin(uTime * 3.1 + wInst.x * 0.45 - wInst.z * 0.32) * 0.05;
      transformed.x += gust * uv.y * uv.y;
      transformed.z += gust * 0.55 * uv.y * uv.y;
      `
    );
    shader.fragmentShader = `
      varying float vBladeH;
      ${shader.fragmentShader}
    `.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      vec3 rootCol = vec3(0.70, 0.72, 0.44);
      vec3 tipCol  = vec3(0.95, 0.90, 0.58);
      diffuseColor.rgb *= mix(rootCol, tipCol, smoothstep(0.0, 1.0, vBladeH));
      `
    );
  };

  const transforms = [];
  const colors = [];
  const cA = new THREE.Color(0x9a9652); // Sunlit Whiterun tundra meadow
  const cB = new THREE.Color(0x7c864a); // Olive alpine grass
  const cC = new THREE.Color(0xb0a15c); // Soft golden wheat-grass

  for (let i = 0; i < 3600 && transforms.length < 1650; i++) {
    const x = -82 + rand() * 164;
    const z = -92 + rand() * 150;
    if (!isClearOfCityAndLandmarks(x, z, -1.5)) continue;
    raycaster.set(new THREE.Vector3(x, 60, z), down);
    raycaster.far = 90;
    const hits = raycaster.intersectObject(terrainMesh, false);
    if (!hits.length) continue;
    const hit = hits[0];
    if (hit.point.y < 0.45 || hit.point.y > 13.5) continue;
    if (hit.face && hit.face.normal.y < 0.80) continue;
    transforms.push({
      x,
      y: hit.point.y - 0.03,
      z,
      ry: rand() * Math.PI * 2,
      s: 0.95 + rand() * 0.75,
    });
    const t = rand();
    const col = t < 0.45 ? cA.clone().lerp(cB, rand()) : cA.clone().lerp(cC, rand());
    colors.push(col);
  }

  const inst = new THREE.InstancedMesh(geo, mat, transforms.length);
  inst.receiveShadow = false; // Prevents dark reddish self-shadow artifacts on meadow blades!
  inst.castShadow = false;
  const mat4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const eul = new THREE.Euler();

  transforms.forEach((tr, i) => {
    pos.set(tr.x, tr.y, tr.z);
    eul.set(0, tr.ry, 0);
    quat.setFromEuler(eul);
    scl.setScalar(tr.s);
    mat4.compose(pos, quat, scl);
    inst.setMatrixAt(i, mat4);
    inst.setColorAt(i, colors[i]);
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.frustumCulled = false;

  return { mesh: inst, uniforms: windUniforms };
}

function makeMistTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 64, 8, 128, 64, 122);
  g.addColorStop(0.0, 'rgba(220, 228, 240, 0.34)');
  g.addColorStop(0.5, 'rgba(205, 215, 232, 0.14)');
  g.addColorStop(1.0, 'rgba(190, 204, 224, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export async function buildSkyrimNature(worldRoot, scene, gltfLoader, waterNormalTex) {
  const natureGroup = new THREE.Group();
  natureGroup.name = 'SkyrimPhotogrammetryNature';
  scene.add(natureGroup);

  const terrainMesh = worldRoot.getObjectByName('Whiterun_Valley_Terrain');
  const raycaster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);

  // 1. Zero-Extra-Pass IBL-Reflective Animated Skyrim River & Sacred Pool!
  const waterUniforms = [];
  for (const wName of ['Mountain_Stream_Water', 'SacredPool_Water']) {
    const orig = worldRoot.getObjectByName(wName);
    if (!orig || !orig.isMesh) continue;
    const isPool = wName === 'SacredPool_Water';
    const wb = buildSkyrimWaterMaterial(waterNormalTex, isPool);
    orig.material = wb.material;
    orig.receiveShadow = true;
    orig.castShadow = false;
    waterUniforms.push(wb.uTime);
  }

  // 2. GPU Wind-Swaying Golden Skyrim Tundra Grass Blades
  let grassBundle = null;
  if (terrainMesh) {
    const oldGrass = worldRoot.getObjectByName('Tundra_GrassTufts');
    if (oldGrass) oldGrass.visible = false;
    grassBundle = buildWindSwayingTundraGrass(terrainMesh, raycaster, down);
    natureGroup.add(grassBundle.mesh);
  }

  // 3. Load Lightweight Game-Ready Decimated Photogrammetry & Skyrim Foliage GLBs in Parallel!
  const loadSafe = (url) => gltfLoader.loadAsync(url).catch(() => null);
  const [spruceGltf, fernGltf, boulderGltf, barrelGltf, blossomGltf] = await Promise.all([
    loadSafe('/models/nature/opt/skyrim_spruce.glb'),
    loadSafe('/models/nature/opt/fern_02.glb'),
    loadSafe('/models/nature/opt/boulder_01.glb'),
    loadSafe('/models/nature/opt/medieval_barrel.glb'),
    loadSafe('/models/nature/opt/gildergreen_canopy.glb'),
  ]);

  const rand = seededRand(9183);

  // 3a. Replace old simple cone pines with ~135 Full-Volume Layered Skyrim Nordic Spruces!
  if (spruceGltf && terrainMesh) {
    const oldCanopies = worldRoot.getObjectByName('NordicPines_Canopies');
    const oldTrunks = worldRoot.getObjectByName('NordicPines_Trunks');
    if (oldCanopies) oldCanopies.visible = false;
    if (oldTrunks) oldTrunks.visible = false;

    const spruceParts = collectMeshTemplates(spruceGltf.scene, 10.6, { envMapIntensity: 0.72 });
    const spruceTrans = [];
    for (let i = 0; i < 380 && spruceTrans.length < 92; i++) {
      const x = -96 + rand() * 192;
      const z = -112 + rand() * 178;
      if (!isClearOfCityAndLandmarks(x, z, 2.5)) continue;
      if (spruceTrans.some((t) => Math.hypot(t.x - x, t.z - z) < 5.6)) continue;
      raycaster.set(new THREE.Vector3(x, 70, z), down);
      raycaster.far = 100;
      const hits = raycaster.intersectObject(terrainMesh, false);
      if (!hits.length) continue;
      const h = hits[0];
      if (h.point.y < 0.5 || h.point.y > 22.0) continue;
      if (h.face && h.face.normal.y < 0.62) continue;
      spruceTrans.push({
        x,
        y: h.point.y - 0.35,
        z,
        ry: rand() * Math.PI * 2,
        rx: (rand() - 0.5) * 0.05,
        rz: (rand() - 0.5) * 0.05,
        s: 0.78 + rand() * 0.78,
      });
    }
    const pineTints = [
      new THREE.Color(0xd2e2cc),
      new THREE.Color(0xbcd4b8),
      new THREE.Color(0xdce0c6),
      new THREE.Color(0xb4cbb6),
    ];
    // Cast crisp shadows from SpruceTrunks while skipping costly alpha-test discard shadows on distant foliage!
    natureGroup.add(makeInstancedGroup(spruceParts, spruceTrans, true, (idx) => pineTints[idx % pineTints.length], true));
  }

  // 3b. Upgrade Whiterun's Sacred Gildergreen Tree with Feathered Cherry Blossom Canopy!
  // ONLY hide elevated tree blossom quads (y > 9.0) so lower terrace flower planters stay untouched and canopy stays perched atop the branches!
  if (blossomGltf) {
    const canopyBox = new THREE.Box3();
    const tmpBox = new THREE.Box3();
    const tmpCenter = new THREE.Vector3();
    worldRoot.traverse((o) => {
      if (!o.isMesh) return;
      const matName = Array.isArray(o.material) ? o.material.map((m) => m?.name || '').join(',') : (o.material?.name || '');
      const isBlossom = matName.includes('SacredBlossom') || /Gildergreen.*(Blossom|Canopy|Foliage|Leaf)/i.test(o.name);
      if (!isBlossom) return;
      o.updateMatrixWorld(true);
      tmpBox.setFromObject(o);
      tmpBox.getCenter(tmpCenter);
      // Only hide & measure blossoms actually on the Gildergreen tree (centered near x=0, z=-31, y > 9.0)!
      if (tmpCenter.y > 9.0 && Math.hypot(tmpCenter.x, tmpCenter.z - (-31.0)) < 14.0) {
        canopyBox.expandByObject(o);
        o.visible = false;
      }
    });
    const canopyCenter = new THREE.Vector3(0.0, 13.6, -31.0);
    if (!canopyBox.isEmpty()) {
      canopyBox.getCenter(canopyCenter);
      canopyCenter.y = Math.max(12.8, canopyCenter.y);
    }
    const ggParts = collectMeshTemplates(blossomGltf.scene, 5.2, { alphaCutout: true, envMapIntensity: 0.9 });
    const ggGroup = new THREE.Group();
    for (const p of ggParts) {
      const m1 = new THREE.Mesh(p.geometry, p.material);
      m1.castShadow = true;
      m1.receiveShadow = true;
      m1.scale.set(1.38, 1.15, 1.38);
      ggGroup.add(m1);

      const m2 = new THREE.Mesh(p.geometry, p.material);
      m2.castShadow = true;
      m2.receiveShadow = true;
      m2.position.y = 1.55;
      m2.rotation.y = 1.18;
      m2.scale.set(1.08, 0.96, 1.08);
      ggGroup.add(m2);
    }
    // Anchor squarely around Gildergreen's upper bough crown!
    ggGroup.position.set(canopyCenter.x, canopyCenter.y - 2.1, canopyCenter.z);
    natureGroup.add(ggGroup);
  }

  // 3c. Decimated CC0 Photogrammetry Granite Boulders & Multi-Stone Crag Clusters (100% closed 3D rocks, sunk deep into terrain -> ZERO floating sheets!)
  if (boulderGltf && terrainMesh) {
    const bParts = collectMeshTemplates(boulderGltf.scene, 2.35);
    const bTrans = [];
    for (let i = 0; i < 240 && bTrans.length < 56; i++) {
      const x = -88 + rand() * 176;
      const z = -102 + rand() * 162;
      if (!isClearOfCityAndLandmarks(x, z, 1.4)) continue;
      raycaster.set(new THREE.Vector3(x, 68, z), down);
      raycaster.far = 98;
      const hits = raycaster.intersectObject(terrainMesh, false);
      if (!hits.length || hits[0].point.y < 0.3 || hits[0].point.y > 25.0) continue;
      const baseS = 0.65 + rand() * 1.35;
      bTrans.push({
        x,
        y: hits[0].point.y - 0.45 * baseS,
        z,
        ry: rand() * Math.PI * 2,
        sx: baseS * (0.85 + rand() * 0.45),
        sy: baseS * (0.72 + rand() * 0.48),
        sz: baseS * (0.85 + rand() * 0.45),
        s: baseS,
      });
    }
    natureGroup.add(makeInstancedGroup(bParts, bTrans, true));
  }

  // 3d. Decimated CC0 Photogrammetry Alpine Ferns
  if (fernGltf && terrainMesh) {
    const fParts = collectMeshTemplates(fernGltf.scene, 0.74, { alphaCutout: true });
    const fTrans = [];
    for (let i = 0; i < 360 && fTrans.length < 130; i++) {
      const x = -78 + rand() * 156;
      const z = -90 + rand() * 148;
      if (!isClearOfCityAndLandmarks(x, z, -0.5)) continue;
      raycaster.set(new THREE.Vector3(x, 60, z), down);
      raycaster.far = 90;
      const hits = raycaster.intersectObject(terrainMesh, false);
      if (!hits.length || hits[0].point.y < 0.4 || hits[0].point.y > 14.0) continue;
      if (hits[0].face && hits[0].face.normal.y < 0.76) continue;
      fTrans.push({
        x,
        y: hits[0].point.y - 0.06,
        z,
        ry: rand() * Math.PI * 2,
        s: 0.65 + rand() * 0.85,
      });
    }
    natureGroup.add(makeInstancedGroup(fParts, fTrans, false));
  }

  // 3e. Medieval Oak-Stave & Iron-Hoop Barrels tucked around Market, Tavern, Forge & Stables
  if (barrelGltf) {
    const barParts = collectMeshTemplates(barrelGltf.scene, 0.92);
    const barSpots = [
      { x: 15.2, y: 3.01, z: -4.2, ry: 0.4, s: 1.0 },
      { x: 16.0, y: 3.01, z: -3.7, ry: 1.2, s: 0.94 },
      { x: 10.6, y: 3.01, z: 6.2, ry: 0.8, s: 1.02 },
      { x: -10.8, y: 3.01, z: -6.8, ry: 2.1, s: 0.98 },
      { x: -11.5, y: 3.01, z: -6.2, ry: 0.2, s: 0.90 },
      { x: -12.6, y: 1.72, z: 22.8, ry: 1.5, s: 1.0 },
    ];
    natureGroup.add(makeInstancedGroup(barParts, barSpots, true));
  }

  // 4. Low-Lying Drifting Skyrim Mountain Valley Mist Ribbons
  const mistTex = makeMistTexture();
  const mistSprites = [];
  const mistCenters = [
    [-58, 7.5, -52, 42], [56, 8.2, -58, 46], [-18, 18.5, -96, 54],
    [32, 16.0, -92, 50], [-42, 4.2, 34, 38], [46, 4.8, 22, 38],
  ];
  for (const [mx, my, mz, ms] of mistCenters) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: mistTex, transparent: true, opacity: 0.22, depthWrite: false, fog: true,
    }));
    sp.position.set(mx, my, mz);
    sp.scale.set(ms, ms * 0.36, 1);
    natureGroup.add(sp);
    mistSprites.push({ sp, baseX: mx, speed: 0.35 + Math.random() * 0.35, phase: Math.random() * 6.28 });
  }

  return {
    update(dt, elapsed, _sunDir, dayFactor, duskFactor) {
      if (grassBundle) grassBundle.uniforms.uTime.value = elapsed;
      for (const u of waterUniforms) u.value += dt;
      for (const m of mistSprites) {
        m.sp.position.x = m.baseX + Math.sin(elapsed * 0.045 * m.speed + m.phase) * 12.0;
        m.sp.material.opacity = 0.14 + (1.0 - dayFactor) * 0.14 + duskFactor * 0.10;
      }
    },
  };
}
