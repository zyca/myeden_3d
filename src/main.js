import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { NavGraph } from './navGraph.js';
import { TownsfolkAgent } from './TownsfolkAgent.js';
import { enhanceWhiterunWorld } from './worldEnhancer.js';
import { DragonController } from './DragonController.js';

// ---------------------------------------------------------------------------
// Core Three.js Renderer, Scene & Controls
// ---------------------------------------------------------------------------
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x526b88);
scene.fog = new THREE.FogExp2(0x7c8ca0, 0.0046);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.12, 500);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 1.8;
controls.maxDistance = 155;

// ---------------------------------------------------------------------------
// Dynamic 24-Hour Nordic Sky Dome & Day/Night Lighting
// ---------------------------------------------------------------------------
const skyUniforms = {
  topColor: { value: new THREE.Color(0x2a5496) },
  midColor: { value: new THREE.Color(0x7fa4c9) },
  horizonColor: { value: new THREE.Color(0xebd2b0) },
  sunDir: { value: new THREE.Vector3(0.5, 0.4, 0.45).normalize() },
};

const skyMesh = new THREE.Mesh(
  new THREE.SphereGeometry(280, 32, 20),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      varying vec3 vPos;
      void main() {
        vec3 d = normalize(vPos);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.28, h));
        col = mix(col, topColor, smoothstep(0.24, 0.82, h));
        float sunAmt = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.82, 0.55) * pow(sunAmt, 20.0) * 0.35;
        col += vec3(1.0, 0.94, 0.80) * pow(sunAmt, 260.0) * 0.85;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
);
scene.add(skyMesh);

const hemiLight = new THREE.HemisphereLight(0xa6c4e8, 0x615038, 1.0);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffe1b5, 2.4);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 5;
sunLight.shadow.camera.far = 220;
sunLight.shadow.camera.left = -75;
sunLight.shadow.camera.right = 75;
sunLight.shadow.camera.top = 75;
sunLight.shadow.camera.bottom = -75;
sunLight.shadow.bias = -0.0004;
sunLight.shadow.normalBias = 0.06;
scene.add(sunLight);
scene.add(sunLight.target);
sunLight.target.position.set(0, 5, -18);

// ---------------------------------------------------------------------------
// Atmospheric Particles: Drifting Pink Gildergreen Petals & Forge Sparks!
// ---------------------------------------------------------------------------
const driftingPetals = [];
const forgeSparks = [];

function buildAtmosphericParticles() {
  const petalGeo = new THREE.PlaneGeometry(0.11, 0.08);
  const petalMat = new THREE.MeshBasicMaterial({ color: 0xf6a8bf, side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
  for (let i = 0; i < 42; i++) {
    const m = new THREE.Mesh(petalGeo, petalMat);
    m.position.set((Math.random() - 0.5) * 14, 9.2 + Math.random() * 5.2, -31.0 + (Math.random() - 0.5) * 14);
    scene.add(m);
    driftingPetals.push({
      mesh: m,
      speed: 0.25 + Math.random() * 0.28,
      phase: Math.random() * 6.28,
    });
  }

  const sparkGeo = new THREE.SphereGeometry(0.032, 6, 6);
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffa630 });
  for (let i = 0; i < 18; i++) {
    const m = new THREE.Mesh(sparkGeo, sparkMat);
    m.position.set(14.0 + (Math.random() - 0.5) * 0.8, 3.9 + Math.random() * 1.4, 7.2 + (Math.random() - 0.5) * 0.8);
    scene.add(m);
    forgeSparks.push({
      mesh: m,
      vy: 0.9 + Math.random() * 1.1,
      vx: (Math.random() - 0.5) * 0.5,
      vz: (Math.random() - 0.5) * 0.5,
    });
  }
}
buildAtmosphericParticles();

// ---------------------------------------------------------------------------
// Camera Presets (Including Expanded Outer Landmarks!)
// ---------------------------------------------------------------------------
const CAMERA_PRESETS = {
  hero_vista:      { label: 'Hero Vista',      pos: [-14, 16.5, 64],    target: [0, 12.5, -28] },
  aerial:          { label: 'Aerial City',     pos: [52, 42, 44],       target: [0, 6.5, -24] },
  market_square:   { label: 'Market & Forge',  pos: [-1.5, 9.2, 9.8],   target: [1.5, 5.0, -16.0] },
  sacred_tree:     { label: 'Sacred Tree',     pos: [-13.5, 13.5, -19], target: [0.5, 11.5, -42] },
  throne_hall:     { label: 'Throne Hall',     pos: [-2.4, 15.2, -55.2],target: [0.2, 13.5, -64.8] },
  sawmill:         { label: 'Sawmill',         pos: [54.0, 8.2, 16.0],  target: [43.0, 2.0, 4.0] },
  cliff_vista:     { label: 'Cliff Vista',     pos: [51.5, 6.4, -35.5], target: [44.2, 3.8, -45.0] },
  standing_stones: { label: 'Stones',          pos: [-62, 8.0, 2.5],    target: [-46, 4.0, -14] },
  dragon_lair:     { label: 'Dragon Lair',     pos: [7.5, 41.2, -94.5], target: [16.5, 37.6, -113.2] },
  follow_dragon:   { label: 'Fly Cam',         dynamic: 'dragon' },
  face_closeup:    { label: 'Face',            dynamic: 'face' },
  follow_sel:      { label: 'Follow',          dynamic: 'follow' },
  eye_pov:         { label: 'Eye-POV',         dynamic: 'eye' },
};

let activeCamMode = 'market_square';
const camPillsEl = document.getElementById('camera-pills');

function setCameraMode(key) {
  activeCamMode = key;
  document.querySelectorAll('.cam-pill').forEach((b) => b.classList.toggle('active', b.dataset.mode === key));
  const p = CAMERA_PRESETS[key];
  if (p && !p.dynamic) {
    camera.position.set(...p.pos);
    controls.target.set(...p.target);
    controls.enabled = true;
    controls.update();
  } else if (p?.dynamic === 'follow' || p?.dynamic === 'dragon') {
    controls.enabled = true;
  } else {
    controls.enabled = false;
  }
}

for (const [k, p] of Object.entries(CAMERA_PRESETS)) {
  const b = document.createElement('button');
  b.className = 'cam-pill' + (k === activeCamMode ? ' active' : '');
  b.dataset.mode = k;
  b.textContent = p.label;
  b.addEventListener('click', () => setCameraMode(k));
  camPillsEl.appendChild(b);
}
setCameraMode('market_square');

// ---------------------------------------------------------------------------
// World State & 5 Citizens
// ---------------------------------------------------------------------------
const TOWNSFOLK_SPECS = [
  { id: 'balgruuf', name: 'Jarl Balgruuf', role: 'Jarl of Whiterun', color: '#f5cf58', modelUrl: '/models/townsfolk/balgruuf.glb', homeBed: 'bed_balgruuf', homeChest: 'chest_balgruuf', workplace: 'jarl_throne', startNode: 'keep_throne' },
  { id: 'ulfrik', name: 'Ulfrik', role: 'Master Blacksmith', color: '#e08b4f', modelUrl: '/models/townsfolk/ulfrik.glb', homeBed: 'bed_ulfrik', homeChest: 'chest_ulfrik', workplace: 'blacksmith_forge', startNode: 'forge_yard' },
  { id: 'astrid', name: 'Astrid', role: 'Market Merchant',   color: '#e56b78', modelUrl: '/models/townsfolk/astrid.glb', homeBed: 'bed_astrid', homeChest: 'chest_astrid', workplace: 'market_produce',   startNode: 'stall_produce' },
  { id: 'alden',  name: 'Alden',  role: 'Town Guard',        color: '#e6be53', modelUrl: '/models/townsfolk/alden.glb',  homeBed: 'bed_alden',  homeChest: 'chest_alden',  workplace: 'city_gate_post',   startNode: 'city_gate_in' },
  { id: 'soren',  name: 'Soren',  role: 'Scholar & Herbalist',color: '#5ec98f', modelUrl: '/models/townsfolk/soren.glb',  homeBed: 'bed_soren',  homeChest: 'chest_soren',  workplace: 'sacred_tree_plaza',startNode: 'sacred_bench_sw' },
  { id: 'freya',  name: 'Freya',  role: 'Tavern Keeper',     color: '#f0a65b', modelUrl: '/models/townsfolk/freya.glb',  homeBed: 'bed_freya',  homeChest: 'chest_freya',  workplace: 'tavern_bar',       startNode: 'tavern_firepit' },
];

let navGraph = null;
let worldAtmosphere = null;
let dragonCtrl = null;
let agents = [];
let selectedAgentId = 'ulfrik';
const doorControllers = [];
const brazierLights = [];
const indoorLights = [];
let windowMaterials = [];
let noticeboardNotes = [];
let economyLog = [];

function makeGlowTex() {
  const c = document.createElement('canvas');
  c.width = 96; c.height = 96;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(48, 48, 2, 48, 48, 48);
  g.addColorStop(0.0, 'rgba(255, 220, 140, 0.95)');
  g.addColorStop(0.35, 'rgba(255, 145, 50, 0.45)');
  g.addColorStop(1.0, 'rgba(255, 110, 30, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 96, 96);
  return new THREE.CanvasTexture(c);
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('interact-toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
}

// ---------------------------------------------------------------------------
// Load Expanded Whiterun World & Persisted Citizen State
// ---------------------------------------------------------------------------
const gltfLoader = new GLTFLoader();
const loadingScreen = document.getElementById('loading-screen');
const loadingStatus = document.getElementById('loading-status');
const labelsRoot = document.getElementById('world-labels');
const labelEls = {};

let currentDay = 1;
let gameHour = 9.0;
const SIM_HOURS_PER_SEC = 0.048;

async function initWhiterun() {
  try {
    loadingStatus.textContent = 'Loading expanded 3D A* NavGraph & 24 Smart Objects…';
    const navResp = await fetch('/models/whiterun_navgraph.json');
    navGraph = new NavGraph(await navResp.json());

    loadingStatus.textContent = 'Loading Whiterun Citadel, Standing Stones & River Pier…';
    const worldGltf = await gltfLoader.loadAsync('/models/whiterun_world.glb');
    worldGltf.scene.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.material?.name === 'Mat_WarmWindow') windowMaterials.push(obj.material);
        if (obj.name.startsWith('Noticeboard') || obj.name.startsWith('NoticePaper')) obj.userData.interactType = 'noticeboard';
      }
    });
    scene.add(worldGltf.scene);
    worldAtmosphere = enhanceWhiterunWorld(worldGltf.scene, scene, navGraph);

    loadingStatus.textContent = 'Awakening ancient Dragon & Mountaintop Word-Wall Lair…';
    dragonCtrl = new DragonController(scene, {
      onDragonEvent: (text) => {
        showToast(`🐉 ${text}`);
        fetch('/api/whiterun/event', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
        }).catch(() => {});
        for (const a of agents) {
          if (a.currentAnim !== 'Sleep') a._raiseTrigger('world_event', text);
        }
      },
    });
    await dragonCtrl.load(gltfLoader, worldGltf.scene);
    // Keep Dragon Lair preset synced to the exact raycast-seated summit height!
    CAMERA_PRESETS.dragon_lair.pos = [dragonCtrl.lairGroup.position.x - 9.0, dragonCtrl.lairGroup.position.y + 6.4, dragonCtrl.lairGroup.position.z + 19.0];
    CAMERA_PRESETS.dragon_lair.target = [dragonCtrl.lairGroup.position.x, dragonCtrl.lairGroup.position.y + 2.8, dragonCtrl.lairGroup.position.z];

    for (const d of navGraph.doors) {
      const pivot = worldGltf.scene.getObjectByName(d.id);
      if (pivot) {
        pivot.traverse((ch) => {
          if (ch.isMesh) { ch.userData.interactType = 'door'; ch.userData.doorId = d.id; }
        });
        const wp = new THREE.Vector3();
        pivot.getWorldPosition(wp);
        doorControllers.push({
          id: d.id, label: d.label, pivotObj: pivot, baseRotY: pivot.rotation.y,
          worldPos: wp, openAngle: d.openAngle || 1.45, manualOpen: false, currentAngle: 0,
        });
      }
    }

    const glowTex = makeGlowTex();
    for (const b of navGraph.braziers) {
      const pos = new THREE.Vector3(...b.pos);
      const pt = new THREE.PointLight(0xff8c38, 12, 16, 1.5);
      pt.position.copy(pos);
      scene.add(pt);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.45,
      }));
      sp.position.copy(pos);
      sp.scale.set(1.15, 1.15, 1);
      sp.userData.interactType = 'brazier';
      sp.userData.brazierId = b.id;
      scene.add(sp);
      brazierLights.push({ id: b.id, light: pt, sprite: sp, lit: true, baseEnergy: 16, phase: Math.random() * 6.28 });
    }

    for (const [lx, ly, lz, kind] of [
      [20.8, 5.4, -7.6, 'hall'], [23.2, 4.6, -9.2, 'hall'],  // Bannered Tavern
      [21.5, 5.2, 7.2, 'cottage'],                           // Ulfrik's Cottage
      [-21.0, 5.2, 7.8, 'cottage'],                          // Astrid's Cottage
      [-21.0, 5.2, -0.8, 'cottage'],                         // Alden's Cottage
      [-20.8, 5.2, -9.4, 'cottage'],                         // Whiterun Hearth Bakery
      [-19.2, 9.4, -26.6, 'cottage'],                        // Soren's Sanctuary
      [-19.2, 9.4, -36.2, 'hall'],                           // Temple of the Blossoming Grove
      [0.0, 16.5, -58.6, 'hall'], [0.0, 16.5, -63.8, 'hall'],// Dragonsreach Great Hall & Throne
      [-4.8, 15.6, -63.5, 'hall'], [5.2, 15.6, -63.5, 'cottage'],// War Table & Royal Bedchamber
    ]) {
      const il = new THREE.PointLight(0xffb562, 11, 13, 1.5);
      il.position.set(lx, ly, lz);
      scene.add(il);
      indoorLights.push({ light: il, kind });
    }

    loadingStatus.textContent = 'Awakening 6 citizens with homes, belongings & living minds…';
    agents = TOWNSFOLK_SPECS.map((s) => new TownsfolkAgent(s, navGraph, {
      onWorkComplete: handleWorkShiftComplete,
      onChestArrive: handleChestInteract,
    }));
    await Promise.all(agents.map((a) => a.load(gltfLoader, scene)));

    for (const a of agents) {
      const wrap = document.createElement('div');
      wrap.className = 'world-tag';
      wrap.innerHTML = `<div class="speech-pop hidden"></div><span class="name-pill" style="border-color:${a.color}">${a.name}</span>`;
      labelsRoot.appendChild(wrap);
      labelEls[a.id] = { wrap, speech: wrap.querySelector('.speech-pop') };
    }

    const stResp = await fetch('/api/whiterun/state').catch(() => null);
    if (stResp && stResp.ok) {
      const data = await stResp.json();
      currentDay = data.day || 1;
      if (typeof data.hour === 'number' && Number.isFinite(data.hour)) {
        gameHour = ((data.hour % 24) + 24) % 24;
      }
      noticeboardNotes = data.noticeboardNotes || [];
      economyLog = data.economyLog || [];
      if (data.doors && typeof data.doors === 'object') {
        for (const dc of doorControllers) {
          if (typeof data.doors[dc.id] === 'boolean') dc.manualOpen = data.doors[dc.id];
        }
      }
      if (data.braziers && typeof data.braziers === 'object') {
        for (const br of brazierLights) {
          if (typeof data.braziers[br.id] === 'boolean') br.lit = data.braziers[br.id];
        }
      }
      if (data.dragon && dragonCtrl) {
        dragonCtrl.hydrateSnapshot(data.dragon);
      }
      // First pass: restore positions/stats so chat_with paths resolve cleanly
      for (const a of agents) {
        if (data.agents?.[a.id]) {
          a.hydrateFromServer(data.agents[a.id], { restoreSpatial: true, allAgents: agents });
          if (a.currentAnim !== 'Sleep' && gameHour >= 6.0 && gameHour < 20.0 && a.emotionalState?.mood?.startsWith('Dreaming')) {
            const tone = a.emotionalState.mood.replace(/^Dreaming\s*·\s*/i, '').trim() || 'rested';
            a.emotionalState.mood = `Woke ${tone}`;
            a.emotion = a.emotionalState.mood;
          }
        }
      }
      if (data.lastSavedAt) {
        showToast(`Resumed Whiterun · ${formatClock(gameHour)}`);
      }
    }

    renderRoster();
    renderInspector();
    renderNoticeboard();

    updateDayNight(gameHour, 0);
    renderer.render(scene, camera);
    refreshSelectedEyeCam();

    loadingScreen.classList.add('fade-out');
    setTimeout(() => loadingScreen.remove(), 650);
  } catch (err) {
    loadingStatus.textContent = `Load error: ${err.message}`;
    console.error(err);
  }
}

// ---------------------------------------------------------------------------
// Dynamic 24-Hour Day/Night Lighting & Atmosphere
// ---------------------------------------------------------------------------
const timeSlider = document.getElementById('time-slider');
const clockDisplay = document.getElementById('clock-display');

function formatClock(h) {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  let period = 'Night';
  if (h >= 5.5 && h < 8.5) period = 'Dawn';
  else if (h >= 8.5 && h < 12.0) period = 'Morning';
  else if (h >= 12.0 && h < 17.0) period = 'Afternoon';
  else if (h >= 17.0 && h < 20.5) period = 'Golden Dusk';
  return `Day ${currentDay} · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ${period}`;
}

function updateDayNight(hour, elapsed) {
  clockDisplay.textContent = formatClock(hour);
  if (document.activeElement !== timeSlider) timeSlider.value = hour.toFixed(2);

  const sunRad = ((hour - 6.0) / 12.0) * Math.PI;
  const sunY = Math.sin(sunRad);
  const sunX = Math.cos(sunRad) * 0.85;
  const sunZ = 0.45;
  const sunDir = new THREE.Vector3(sunX, Math.max(-0.25, sunY), sunZ).normalize();

  skyUniforms.sunDir.value.copy(sunDir);
  sunLight.position.copy(sunDir).multiplyScalar(105);

  const dayFactor = THREE.MathUtils.clamp((sunY + 0.12) / 0.55, 0, 1);
  const duskFactor = Math.exp(-Math.pow((sunY - 0.08) / 0.22, 2));

  skyUniforms.topColor.value.copy(new THREE.Color(0x090e1d)).lerp(new THREE.Color(0x285494), dayFactor);
  skyUniforms.midColor.value.copy(new THREE.Color(0x151e34)).lerp(new THREE.Color(0x7aa0c4), dayFactor).lerp(new THREE.Color(0x88535d), duskFactor * 0.45);
  skyUniforms.horizonColor.value.copy(new THREE.Color(0x182138)).lerp(new THREE.Color(0xd8ccb8), dayFactor).lerp(new THREE.Color(0xe68b4c), duskFactor * 0.78);
  scene.fog.color.copy(skyUniforms.horizonColor.value).lerp(skyUniforms.midColor.value, 0.35);

  sunLight.intensity = 0.22 + dayFactor * 2.58;
  sunLight.color.copy(new THREE.Color(0x6e8fd4)).lerp(new THREE.Color(0xfff1dc), dayFactor).lerp(new THREE.Color(0xff9c4a), duskFactor * 0.75);
  hemiLight.intensity = 0.20 + dayFactor * 1.08;

  // Dim cottage interiors into warm candlelit night glow after dark!
  for (const il of indoorLights) {
    il.light.intensity = il.kind === 'cottage'
      ? (2.2 + dayFactor * 9.5)
      : (5.2 + dayFactor * 8.5);
  }

  const nightGlow = 1.0 - dayFactor * 0.68;
  for (const b of brazierLights) {
    const flicker = 0.88 + 0.14 * Math.sin(elapsed * 7.5 + b.phase) + 0.08 * Math.sin(elapsed * 13.0 + b.phase);
    b.light.intensity = b.lit ? (b.baseEnergy * nightGlow * flicker) : 0;
    b.sprite.visible = b.lit;
    const sc = 0.78 + 0.42 * nightGlow * flicker;
    b.sprite.scale.set(sc, sc, 1);
  }
  for (const wm of windowMaterials) wm.emissiveIntensity = 0.35 + 1.45 * nightGlow;
  return dayFactor;
}

timeSlider.addEventListener('input', () => {
  const prevHour = gameHour;
  gameHour = parseFloat(timeSlider.value);
  updateDayNight(gameHour, clock.elapsedTime);
  // When scrubbing into late night, help awake citizens feel natural evening weariness promptly
  if (gameHour >= 21.5 || gameHour < 5.0) {
    for (const a of agents) {
      if (a.currentAnim !== 'Sleep') a.drives.sleepiness = Math.max(a.drives.sleepiness, 58);
    }
  }
  // When scrubbing from night directly to dawn/morning, refresh sleeping citizens so they wake with the sun
  if ((prevHour >= 21.0 || prevHour < 5.5) && gameHour >= 6.0 && gameHour < 11.0) {
    for (const a of agents) {
      if (a.currentAnim === 'Sleep' || a.drives.sleepiness > 40) {
        a.drives.sleepiness = Math.min(a.drives.sleepiness, 10);
      }
    }
  }
  persistWorldSnapshot();
});

// ---------------------------------------------------------------------------
// Universal World Persistence Snapshot (Clock, Positions, Drives, Doors, Braziers, Dragon)
// ---------------------------------------------------------------------------
function buildWorldSnapshotPayload() {
  const agentSnaps = {};
  for (const a of agents) agentSnaps[a.id] = a.exportSnapshot();
  const doors = {};
  for (const dc of doorControllers) doors[dc.id] = Boolean(dc.manualOpen);
  const braziers = {};
  for (const br of brazierLights) braziers[br.id] = Boolean(br.lit);
  return {
    day: currentDay,
    hour: gameHour,
    doors,
    braziers,
    dragon: dragonCtrl?.loaded ? dragonCtrl.exportSnapshot() : null,
    agents: agentSnaps,
  };
}

let saveInFlight = false;
function persistWorldSnapshot(useBeacon = false) {
  if (!agents.length) return;
  const payload = JSON.stringify(buildWorldSnapshotPayload());
  if (useBeacon && navigator.sendBeacon) {
    navigator.sendBeacon('/api/whiterun/snapshot', new Blob([payload], { type: 'application/json' }));
    return;
  }
  if (saveInFlight) return;
  saveInFlight = true;
  fetch('/api/whiterun/snapshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => {}).finally(() => { saveInFlight = false; });
}

window.addEventListener('pagehide', () => persistWorldSnapshot(true));
window.addEventListener('beforeunload', () => persistWorldSnapshot(true));

// ---------------------------------------------------------------------------
// Cognitive Dispatchers: Conscious Mind | Default Mode Network | REM Sleep Dream
// ---------------------------------------------------------------------------
let simRunning = false;
let llmBusy = false;

async function handleWorkShiftComplete(agent, target) {
  try {
    const resp = await fetch('/api/whiterun/work_complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: agent.id, target, timeLabel: formatClock(gameHour), hunger: agent.drives.hunger }),
    });
    if (!resp.ok) return;
    const data = await resp.json();
    if (typeof data.gold === 'number') agent.gold = data.gold;
    if (Array.isArray(data.inventory)) {
      agent.inventory = [...data.inventory];
      agent._updateCarriedProp();
    }
    if (Array.isArray(data.homeStorage)) agent.homeStorage = [...data.homeStorage];
    if (typeof data.workShiftsToday === 'number') agent.workShiftsToday = data.workShiftsToday;
    if (typeof data.hungerRestored === 'number' && data.hungerRestored > 0) {
      agent.drives.hunger = Math.max(0, agent.drives.hunger - data.hungerRestored);
      agent.drives.boredom = Math.max(0, agent.drives.boredom - 15);
      if (agent.emotionalState) {
        agent.emotionalState.valence = Math.min(100, agent.emotionalState.valence + 8);
        agent.emotionalState.calmness = Math.min(100, agent.emotionalState.calmness + 4);
      }
    }
    if (data.mode === 'work_shift') {
      agent.drives.duty = Math.max(0, agent.drives.duty - 24);
      agent.drives.boredom = Math.min(100, agent.drives.boredom + 22);
      if (agent.emotionalState) {
        agent.emotionalState.valence = Math.min(100, agent.emotionalState.valence + 5);
      }
    }
    if (data.economyLog) economyLog = data.economyLog;
    if (data.logMsg) showToast(`${data.mode === 'customer_meal' ? '🍲' : '⚒'} ${data.logMsg}`);
    // Sync owner purse if a customer paid Freya or Astrid
    if (data.mode === 'customer_meal') {
      fetch('/api/whiterun/state').then((r) => r.ok ? r.json() : null).then((st) => {
        if (st?.agents) for (const ag of agents) if (st.agents[ag.id]) ag.gold = st.agents[ag.id].gold;
      }).catch(() => {});
    }
    renderRoster();
    if (agent.id === selectedAgentId) renderInspector();
  } catch (err) {
    console.warn(`[WorkComplete ${agent.name}]`, err);
  }
}

async function handleChestInteract(agent) {
  try {
    const resp = await fetch('/api/whiterun/chest_interact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: agent.id, timeLabel: formatClock(gameHour) }),
    });
    if (!resp.ok) return;
    const data = await resp.json();
    if (Array.isArray(data.inventory)) {
      agent.inventory = [...data.inventory];
      agent._updateCarriedProp();
    }
    if (Array.isArray(data.homeStorage)) agent.homeStorage = [...data.homeStorage];
    if (data.economyLog) economyLog = data.economyLog;
    if (data.logMsg) showToast(`📦 ${data.logMsg}`);
    renderRoster();
    if (agent.id === selectedAgentId) renderInspector();
  } catch (err) {
    console.warn(`[ChestInteract ${agent.name}]`, err);
  }
}

async function wakeConsciousMind(agent, triggerOverride = null) {
  if (llmBusy || agent.isThinking) return;
  llmBusy = true;
  agent.isThinking = true;
  agent.cognitiveState = 'conscious';
  const trigger = triggerOverride || agent.pendingTrigger?.description || 'Checking surroundings & daily plan';
  const heard = agent.pendingSpeechIn;
  agent.pendingTrigger = null;
  agent.pendingSpeechIn = null;

  renderRoster();
  if (agent.id === selectedAgentId) renderInspector();

  try {
    const eyeImg = agent.captureEyeView(renderer, scene);
    if (agent.id === selectedAgentId) document.getElementById('insp-eyecam').src = eyeImg;

    const activeGoal = agent.getActiveGoal();
    const resp = await fetch('/api/whiterun/think', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId: agent.id,
        eyeImageBase64: eyeImg,
        trigger,
        timeLabel: formatClock(gameHour),
        hour: gameHour,
        day: currentDay,
        drives: agent.drives,
        emotionalState: agent.emotionalState,
        currentGoal: activeGoal ? { summary: activeGoal.summary, status: activeGoal.status } : null,
        locationLabel: (() => {
          const nearObj = agent._findClosestSmartObject();
          return nearObj
            ? `${nearObj.label} in ${agent.currentDistrict}`
            : `${agent.currentDistrict} (near ${agent.nav.nearestNodeId(agent.root.position)})`;
        })(),
        nearbyPeople: agent.describeNearbyPeople(agents),
        heardSpeech: heard,
        conversationId: heard?.conversationId || agent.activeConversationId,
        chatPartnerId: heard?.fromId || agent.conversationPartnerId,
      }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const decision = await resp.json();
    agent.applyConsciousDecision(decision, agents);
    agent.lastThoughtTime = performance.now();
    if (decision.noticeboardNotes) { noticeboardNotes = decision.noticeboardNotes; renderNoticeboard(); }
    if (decision.economyLog) economyLog = decision.economyLog;
    if (decision.econLogMsg) showToast(`🪙 ${decision.econLogMsg}`);
    // Sync peer-to-peer trade updates across all citizens if a trade happened
    if (decision.economy_action?.type === 'trade_with') {
      fetch('/api/whiterun/state').then((r) => r.ok ? r.json() : null).then((st) => {
        if (st?.agents) for (const ag of agents) if (st.agents[ag.id]) ag.hydrateFromServer(st.agents[ag.id]);
      }).catch(() => {});
    }
  } catch (err) {
    console.error(`[Conscious ${agent.name}]`, err);
    showToast(`Mind hiccup (${agent.name}): ${err.message}`);
  } finally {
    agent.isThinking = false;
    agent.cognitiveState = 'subconscious';
    llmBusy = false;
    renderRoster();
    if (agent.id === selectedAgentId) renderInspector();
  }
}

async function triggerDMN(agent) {
  if (llmBusy || agent.isThinking) return;
  llmBusy = true;
  agent.isThinking = true;
  agent.cognitiveState = 'dmn';
  agent.pendingTrigger = null;

  renderRoster();
  if (agent.id === selectedAgentId) renderInspector();

  try {
    const resp = await fetch('/api/whiterun/dmn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId: agent.id,
        timeLabel: formatClock(gameHour),
        locationLabel: agent.currentDistrict,
        drives: agent.drives,
        emotionalState: agent.emotionalState,
      }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const dmn = await resp.json();
    agent.applyDmnRumination(dmn, agents);
    agent.lastThoughtTime = performance.now();
    showToast(`🧠 ${agent.name}'s Default Mode Network recalled a memory`);
  } catch (err) {
    console.error(`[DMN ${agent.name}]`, err);
  } finally {
    agent.isThinking = false;
    agent.cognitiveState = 'subconscious';
    llmBusy = false;
    renderRoster();
    if (agent.id === selectedAgentId) renderInspector();
  }
}

async function triggerSleepDream(agent) {
  if (llmBusy || agent.isThinking) return;
  llmBusy = true;
  agent.isThinking = true;
  agent.cognitiveState = 'rem_dreaming';
  agent.pendingTrigger = null;

  renderRoster();
  if (agent.id === selectedAgentId) renderInspector();

  try {
    const resp = await fetch('/api/whiterun/sleep_dream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId: agent.id,
        timeLabel: formatClock(gameHour),
        day: currentDay,
      }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const dreamRes = await resp.json();
    agent.applySleepDream(dreamRes);
    agent.lastThoughtTime = performance.now();
    showToast(`💤 ${agent.name} dreamt “${dreamRes.dream?.title || 'Dream'}” & consolidated memories`);
  } catch (err) {
    console.error(`[Dream ${agent.name}]`, err);
  } finally {
    agent.isThinking = false;
    agent.cognitiveState = 'subconscious';
    llmBusy = false;
    renderRoster();
    if (agent.id === selectedAgentId) renderInspector();
  }
}

function checkCognitiveQueue() {
  if (!simRunning || llmBusy || agents.length === 0) return;

  const rank = { drive_urgent: 6, rem_sleep: 5, heard_speech: 4, world_event: 4, social_encounter: 2, dmn_idle: 2, plan_completed: 2 };
  let candidate = null;
  let best = -1;
  for (const a of agents) {
    if (a.pendingTrigger) {
      const r = rank[a.pendingTrigger.type] || 1;
      if (r > best) { best = r; candidate = a; }
    }
  }
  if (candidate) {
    const t = candidate.pendingTrigger.type;
    if (t === 'rem_sleep') triggerSleepDream(candidate);
    else if (t === 'dmn_idle') triggerDMN(candidate);
    else wakeConsciousMind(candidate);
    return;
  }

  const now = performance.now();
  const awakeAgents = agents.filter((a) => !(a.currentAnim === 'Sleep' && a.hasDreamedThisSleep));
  const stalest = [...awakeAgents].sort((a, b) => a.lastThoughtTime - b.lastThoughtTime)[0];
  if (stalest && now - stalest.lastThoughtTime > 24000) {
    if (stalest.currentAnim === 'Sleep') triggerSleepDream(stalest);
    else if (['Idle', 'Sit', 'Observe'].includes(stalest.currentAnim)) triggerDMN(stalest);
    else wakeConsciousMind(stalest, 'Checking surroundings & daily plan');
  }
}

// ---------------------------------------------------------------------------
// Direct 3D Raycast Interaction
// ---------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downPos = { x: 0, y: 0 };

renderer.domElement.addEventListener('pointerdown', (e) => { downPos = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  for (const h of raycaster.intersectObjects(scene.children, true)) {
    const ud = h.object.userData;
    if (ud?.agentId) { selectAgent(ud.agentId); showToast(`Observing ${agents.find((a) => a.id === ud.agentId)?.name}`); return; }
    if (ud?.interactType === 'door') {
      const dc = doorControllers.find((d) => d.id === ud.doorId);
      if (dc) { dc.manualOpen = !dc.manualOpen; persistWorldSnapshot(); showToast(`${dc.label}: ${dc.manualOpen ? 'Opened' : 'Closed'}`); return; }
    }
    if (ud?.interactType === 'brazier') {
      const br = brazierLights.find((b) => b.id === ud.brazierId);
      if (br) { br.lit = !br.lit; persistWorldSnapshot(); showToast(`${br.id.replace(/_/g, ' ')}: ${br.lit ? 'Lit 🔥' : 'Extinguished'}`); return; }
    }
    if (ud?.interactType === 'dragon' || ud?.interactType === 'dragon_lair') {
      if (dragonCtrl) {
        dragonCtrl.triggerFlight();
        showToast(`🐉 ${dragonCtrl.getStatusLabel()}`);
      }
      return;
    }
    if (ud?.interactType === 'noticeboard') { switchTab('board'); showToast('Market Noticeboard opened'); return; }
  }
});

// ---------------------------------------------------------------------------
// Ethnographer HUD Rendering (Roster, Drives, Stream, DMN/Dreams, Life, Economy)
// ---------------------------------------------------------------------------
function selectAgent(id) {
  selectedAgentId = id;
  renderRoster();
  renderInspector();
  refreshSelectedEyeCam();
}

function refreshSelectedEyeCam() {
  const a = agents.find((x) => x.id === selectedAgentId);
  if (!a || !a.model) return;
  a.eyeCamera.aspect = 16 / 9;
  a.eyeCamera.updateProjectionMatrix();
  document.getElementById('insp-eyecam').src = a.captureEyeView(renderer, scene);
  document.getElementById('insp-eyecam-label').textContent = `EYE-CAM · ${a.name.toUpperCase()}`;
}

function modeBadgeText(a) {
  if (a.cognitiveState === 'conscious') return '⚡ Conscious';
  if (a.cognitiveState === 'dmn') return '🧠 DMN';
  if (a.cognitiveState === 'rem_dreaming') return '💤 Dreaming';
  return a.currentAnim || 'Auto';
}

function renderRoster() {
  const list = document.getElementById('roster-list');
  list.innerHTML = '';
  for (const a of agents) {
    const card = document.createElement('div');
    card.className = 'roster-card' + (a.id === selectedAgentId ? ' selected' : '');
    card.innerHTML = `
      <div class="roster-top">
        <span class="roster-name"><span class="color-dot" style="background:${a.color}"></span>${a.name}</span>
        <span class="roster-mode ${a.cognitiveState}">${modeBadgeText(a)}</span>
      </div>
      <div class="roster-sub"><span>${a.currentDistrict}</span><span>🪙 ${a.gold}g</span></div>
      <div class="roster-goal">${a.getActiveGoal()?.summary || 'Wandering Whiterun'}</div>
    `;
    card.addEventListener('click', () => selectAgent(a.id));
    list.appendChild(card);
  }
}

function renderInspector() {
  const a = agents.find((x) => x.id === selectedAgentId);
  if (!a) return;

  document.getElementById('insp-name').textContent = a.name;
  document.getElementById('insp-role').textContent = `${a.role} · ${a.emotionalState?.mood || a.emotion}`;
  document.getElementById('insp-purse').textContent = `🪙 ${a.gold}g`;

  const ms = document.getElementById('insp-mind-state');
  ms.className = `mind-state-pill ${a.cognitiveState}`;
  ms.textContent = a.cognitiveState === 'conscious' ? '⚡ Conscious Mind'
    : a.cognitiveState === 'dmn' ? '🧠 DMN Ruminating'
    : a.cognitiveState === 'rem_dreaming' ? '💤 REM Dreaming'
    : '⚙ Subconscious · Auto';

  const setBar = (k, val) => {
    const v = Math.round(val);
    document.getElementById(`bar-${k}`).style.width = `${v}%`;
    document.getElementById(`val-${k}`).textContent = v;
  };
  setBar('hunger', a.drives.hunger);
  setBar('sleep', a.drives.sleepiness);
  setBar('duty', a.drives.duty);
  setBar('social', a.drives.social);
  setBar('curiosity', a.drives.curiosity);

  // Persistent Emotional State (心境 · Cetasika Affective Weather)
  const em = a.emotionalState || { valence: 15, calmness: 60, warmth: 60, craving: 30, mood: a.emotion || 'Equanimous', moodCause: '' };
  const valInt = Math.round(em.valence ?? 0);
  const calmInt = Math.round(em.calmness ?? 60);
  const warmInt = Math.round(em.warmth ?? 60);
  const cravInt = Math.round(em.craving ?? 30);
  document.getElementById('insp-mood-label').textContent = em.mood || 'Equanimous';
  document.getElementById('insp-mood-cause').textContent = em.moodCause || 'Settled in Whiterun';
  document.getElementById('bar-mood-valence').style.width = `${Math.max(0, Math.min(100, (valInt + 100) / 2))}%`;
  document.getElementById('val-mood-valence').textContent = `${valInt > 0 ? '+' : ''}${valInt}`;
  document.getElementById('bar-mood-calm').style.width = `${Math.max(0, Math.min(100, calmInt))}%`;
  document.getElementById('val-mood-calm').textContent = calmInt;
  document.getElementById('bar-mood-warmth').style.width = `${Math.max(0, Math.min(100, warmInt))}%`;
  document.getElementById('val-mood-warmth').textContent = warmInt;
  document.getElementById('bar-mood-craving').style.width = `${Math.max(0, Math.min(100, cravInt))}%`;
  document.getElementById('val-mood-craving').textContent = cravInt;

  document.getElementById('insp-goal-primary').textContent = a.primaryGoal?.summary || 'Deciding next goal…';
  document.getElementById('insp-goal-step').textContent = a.activeStep
    ? `Subconscious (${a.stepPhase}): ${a.activeStep.action} → ${a.activeStep.target}`
    : 'Subconscious: Idle';

  const intEl = document.getElementById('insp-goal-interrupt');
  if (a.interruptGoal) {
    intEl.textContent = `⏸ Paused for chat: ${a.interruptGoal.summary}`;
    intEl.classList.remove('hidden');
  } else {
    intEl.classList.add('hidden');
  }

  // Tab 1: Five Aggregates Consciousness Stream (色 · 受 · 想 · 行 · 识)
  const vedanaToneBadge = (tone) => {
    if (tone === 'pleasant') return '<span class="vedana-pill pleasant">乐受</span>';
    if (tone === 'unpleasant') return '<span class="vedana-pill unpleasant">苦受</span>';
    if (tone === 'neutral') return '<span class="vedana-pill neutral">舍受</span>';
    return '';
  };
  const thBox = document.getElementById('tab-thoughts');
  thBox.innerHTML = a.thoughts.length ? a.thoughts.map((t) => `
    <div class="thought-card ${t.mode || ''}">
      <div class="thought-meta"><span>${t.mode === 'dmn' ? '🧠 DMN · 想' : t.mode === 'dream' ? '💤 REM DREAM' : `#${t.step}`} · ${t.emotionalState?.mood || t.emotion || ''} · ${t.goal_mode || ''}</span><span>${t.timeLabel || ''}</span></div>
      ${t.rupa_sense
        ? `<div class="skandha-row"><span class="skandha-tag rupa">色</span> ${t.rupa_sense}</div>`
        : (t.visual_observation ? `<div class="thought-saw">${t.visual_observation}</div>` : '')}
      ${t.vedana_feeling ? `<div class="skandha-row"><span class="skandha-tag vedana">受</span>${vedanaToneBadge(t.vedana_tone)} ${t.vedana_feeling}</div>` : ''}
      <div class="thought-inner">${t.sanna_thought ? `<span class="skandha-tag sanna">想</span> ` : ''}“${t.sanna_thought || t.inner_thought}”</div>
      ${t.goal_summary && t.mode !== 'dmn' && t.mode !== 'dream' ? `<div class="skandha-row"><span class="skandha-tag sankhara">行</span> ${t.goal_summary}</div>` : ''}
      ${t.vinnana_imprint ? `<div class="skandha-row imprint"><span class="skandha-tag vinnana">识</span> ${t.vinnana_imprint}</div>` : ''}
      ${t.econLogMsg ? `<div class="thought-econ">🪙 ${t.econLogMsg}</div>` : ''}
      ${t.speech ? `<div class="thought-speech">💬 “${t.speech}”</div>` : ''}
    </div>
  `).join('') : `<div class="empty-msg">Press <strong>Start Living World</strong> or click <strong>⚡ Conscious / 🧠 DMN / 💤 Dream</strong> to observe ${a.name}'s 色受想行识 mind stream.</div>`;

  // Tab 2: Default Mode Network & REM Dreams
  document.getElementById('tab-dmn').innerHTML = `
    <div class="section-title">💤 REM SLEEP DREAMS (MEMORY CONSOLIDATION)</div>
    ${a.dreams.length ? a.dreams.map((d) => `
      <div class="thought-card dream">
        <div class="thought-meta"><span>Day ${d.day} · ${d.title}</span><span>${d.mood}</span></div>
        <div class="thought-inner">“${d.summary}”</div>
      </div>
    `).join('') : '<div class="empty-msg">Dreams occur when sleeping in bed at night—or click <strong>💤 Dream</strong> below to experience one now!</div>'}
    <div class="section-title" style="margin-top:6px">🧠 DEFAULT MODE NETWORK (IDLE RUMINATIONS)</div>
    ${a.ruminations.length ? a.ruminations.map((r) => `
      <div class="thought-card dmn">
        <div class="thought-meta"><span>${r.location} · ${r.emotion}</span><span>${r.time}</span></div>
        <div class="thought-saw">Sparked by memory: “${r.recalled}”</div>
        <div class="thought-inner">“${r.text}”</div>
      </div>
    `).join('') : '<div class="empty-msg">Triggers automatically during quiet daytime idling—or click <strong>🧠 DMN</strong> below.</div>'}
  `;

  // Tab 3: Seeded Life Story, Home Ownership & Consolidated Long-Term Memories
  const impEntries = Object.entries(a.impressions || {});
  document.getElementById('tab-life').innerHTML = `
    <div class="section-title">HOME &amp; PERSONAL SANCTUARY</div>
    <div class="note-card"><div class="note-author">${a.homeName || a.homeBed}</div>Stored in Home Chest: ${a.homeStorage.length ? a.homeStorage.join(' · ') : 'Empty'}</div>
    <div class="section-title" style="margin-top:6px">LIFE STORY (AGE ${a.age})</div>
    <div class="bio-text">${a.lifeStory || ''}</div>
    <div class="section-title" style="margin-top:6px">CONDENSED LONG-TERM MEMORIES</div>
    ${a.longTermMemories.map((m) => `<div class="note-card">${m}</div>`).join('')}
    <div class="section-title" style="margin-top:6px">IMPRESSIONS OF NEIGHBORS</div>
    ${impEntries.length ? impEntries.map(([id, note]) => `<div class="note-card"><div class="note-author">${id.toUpperCase()}</div>${note}</div>`).join('') : '<div class="empty-msg">Neighbor impressions evolve as they converse.</div>'}
  `;

  // Tab 4: Purse, Inventory, Home Chest & Town Economy Ledger
  document.getElementById('tab-economy').innerHTML = `
    <div class="section-title">${a.name.toUpperCase()}'S PURSE &amp; CARRYING (${a.gold}g · ${a.workShiftsToday} shifts today)</div>
    <div class="inv-chips">${a.inventory.length ? a.inventory.map((it) => `<span class="inv-chip">${it}</span>`).join('') : '<span class="empty-msg">Empty-handed</span>'}</div>
    <div class="section-title" style="margin-top:8px">HOME CHEST BELONGINGS (${a.homeChest || 'chest'})</div>
    <div class="inv-chips">${a.homeStorage.length ? a.homeStorage.map((it) => `<span class="inv-chip">${it}</span>`).join('') : '<span class="empty-msg">Chest is empty</span>'}</div>
    <div class="section-title" style="margin-top:8px">WHITERUN WORK, CRAFT &amp; TRADE LEDGER</div>
    ${economyLog.map((e) => `<div class="note-card"><div class="note-author">${e.time}</div>${e.text}</div>`).join('') || '<div class="empty-msg">No transactions yet today.</div>'}
  `;
}

function renderNoticeboard() {
  const list = document.getElementById('board-notes-list');
  list.innerHTML = noticeboardNotes.map((n) => `
    <div class="note-card"><div class="note-author">Pinned by ${n.author}</div><div>${n.text}</div></div>
  `).join('') || '<div class="empty-msg">No notices pinned yet.</div>';
  if (worldAtmosphere?.updateNoticeboardTexture) {
    worldAtmosphere.updateNoticeboardTexture(noticeboardNotes);
  }
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab-content').forEach((c) => c.classList.toggle('hidden', c.id !== `tab-${tabName}`));
}
document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

// Director Controls Wiring
const btnPlay = document.getElementById('btn-play-pause');
const statusDot = document.getElementById('sim-status-dot');

function setSimRunning(run) {
  const wasRunning = simRunning;
  simRunning = run;
  statusDot.classList.toggle('live', run);
  btnPlay.classList.toggle('running', run);
  btnPlay.textContent = run ? '⏸ Pause World' : '▶ Start Living World';
  if (wasRunning && !run) persistWorldSnapshot();
}
btnPlay.addEventListener('click', () => setSimRunning(!simRunning));

document.getElementById('btn-wake-selected').addEventListener('click', () => {
  const a = agents.find((x) => x.id === selectedAgentId);
  if (a) wakeConsciousMind(a, 'Observing surroundings, finances, and deciding next move');
});
document.getElementById('btn-trigger-dmn').addEventListener('click', () => {
  const a = agents.find((x) => x.id === selectedAgentId);
  if (a) { switchTab('dmn'); triggerDMN(a); }
});
document.getElementById('btn-trigger-dream').addEventListener('click', () => {
  const a = agents.find((x) => x.id === selectedAgentId);
  if (a) { switchTab('dmn'); triggerSleepDream(a); }
});
document.getElementById('btn-trigger-dragon').addEventListener('click', () => {
  if (!dragonCtrl) return;
  dragonCtrl.triggerFlight();
  setCameraMode('follow_dragon');
  showToast(`🐉 ${dragonCtrl.getStatusLabel()}`);
});

document.getElementById('btn-reset').addEventListener('click', async () => {
  setSimRunning(false);
  currentDay = 1;
  gameHour = 9.0;
  for (const a of agents) a.resetState();
  for (const dc of doorControllers) dc.manualOpen = false;
  for (const br of brazierLights) br.lit = true;
  if (dragonCtrl) {
    dragonCtrl.state = 'perched';
    dragonCtrl.stateTimer = 0;
    dragonCtrl.dragonRoot.position.copy(dragonCtrl.perchPos);
    dragonCtrl.playAnimation('Perched_Idle', 0.0);
  }
  await fetch('/api/whiterun/reset', { method: 'POST' }).catch(() => null);
  const stResp = await fetch('/api/whiterun/state').catch(() => null);
  if (stResp && stResp.ok) {
    const d = await stResp.json();
    noticeboardNotes = d.noticeboardNotes || [];
    economyLog = d.economyLog || [];
    for (const a of agents) if (d.agents?.[a.id]) a.hydrateFromServer(d.agents[a.id]);
  }
  persistWorldSnapshot();
  renderRoster();
  renderInspector();
  renderNoticeboard();
  showToast('Whiterun reset to Day 1 · 09:00 Morning');
});

document.getElementById('event-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = document.getElementById('event-input');
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  showToast(`World Event: “${text}”`);
  await fetch('/api/whiterun/event', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
  }).catch(() => {});
  for (const a of agents) a._raiseTrigger('world_event', `Town Event occurred: ${text}`);
  if (!simRunning) {
    const sel = agents.find((x) => x.id === selectedAgentId);
    if (sel) wakeConsciousMind(sel, `Town Event occurred: ${text}`);
  }
});

document.getElementById('note-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = document.getElementById('note-input');
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  const r = await fetch('/api/whiterun/note', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ author: 'Observer', text }),
  }).catch(() => null);
  if (r && r.ok) {
    noticeboardNotes = (await r.json()).noticeboardNotes || [];
    renderNoticeboard();
    showToast('Pinned note to Whiterun Noticeboard!');
  }
});

let hudVis = true;
function setHud(v) {
  hudVis = v;
  document.querySelectorAll('.hud-element').forEach((el) => el.classList.toggle('hidden', !v));
  document.getElementById('btn-show-hud').classList.toggle('hidden', v);
}
document.getElementById('btn-toggle-hud').addEventListener('click', () => setHud(false));
document.getElementById('btn-show-hud').addEventListener('click', () => setHud(true));
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'h' || e.key === 'H') setHud(!hudVis);
});

// ---------------------------------------------------------------------------
// 60 FPS Main Loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
let uiAccum = 0;
let eyeAccum = 0;
let cogAccum = 0;
let saveAccum = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (simRunning) {
    const nextH = gameHour + dt * SIM_HOURS_PER_SEC;
    if (nextH >= 24.0) currentDay += 1;
    gameHour = nextH % 24.0;
  }
  const dayFactor = updateDayNight(gameHour, elapsed);
  if (worldAtmosphere) worldAtmosphere.update(dt, elapsed, dayFactor);
  if (dragonCtrl) dragonCtrl.update(dt, elapsed, dayFactor, simRunning);

  // Drifting Gildergreen petals & Forge sparks
  for (const p of driftingPetals) {
    p.mesh.position.y -= p.speed * dt;
    p.mesh.position.x += Math.sin(elapsed * 1.1 + p.phase) * 0.25 * dt;
    p.mesh.rotation.x += 0.9 * dt;
    p.mesh.rotation.y += 0.7 * dt;
    if (p.mesh.position.y < 7.3) p.mesh.position.y = 13.8 + Math.random() * 1.2;
  }
  for (const s of forgeSparks) {
    s.mesh.position.y += s.vy * dt;
    s.mesh.position.x += s.vx * dt;
    s.mesh.position.z += s.vz * dt;
    if (s.mesh.position.y > 5.8) {
      s.mesh.position.set(14.0 + (Math.random() - 0.5) * 0.7, 3.9, 7.2 + (Math.random() - 0.5) * 0.7);
    }
  }

  for (const a of agents) a.update(dt, SIM_HOURS_PER_SEC, gameHour, agents, simRunning);

  for (const dc of doorControllers) {
    let open = dc.manualOpen;
    const triggerDist = dc.id.startsWith('Door_Keep') ? 3.4 : 2.35;
    for (const a of agents) if (a.root.position.distanceTo(dc.worldPos) < triggerDist) { open = true; break; }
    dc.currentAngle = THREE.MathUtils.lerp(dc.currentAngle, open ? dc.openAngle : 0, Math.min(1, dt * 5));
    dc.pivotObj.rotation.y = dc.baseRotY + dc.currentAngle;
  }

  let renderCam = camera;
  const selAgent = agents.find((a) => a.id === selectedAgentId);
  const preset = CAMERA_PRESETS[activeCamMode];
  if (preset?.dynamic === 'follow' && selAgent) {
    const nearObj = selAgent._findClosestSmartObject();
    const isIndoors = nearObj && /Indoors|Cottage|Tavern|Keep|Bed|Chest|Temple|Sanctuary/i.test(nearObj.label || '');
    const followTarget = selAgent.root.position.clone().add(new THREE.Vector3(0, 1.38, 0));
    const yaw = selAgent.root.rotation.y;
    const dist = isIndoors ? 3.0 : 5.8;
    const lift = isIndoors ? 1.45 : 3.1;
    // Gently pull camera into an unobstructed over-shoulder vantage when switching/moving
    const desiredCam = followTarget.clone().add(new THREE.Vector3(-Math.sin(yaw) * dist, lift, -Math.cos(yaw) * dist));
    if (camera.position.distanceTo(followTarget) > (isIndoors ? 4.8 : 11.0) || camera.position.y < selAgent.root.position.y + 0.6) {
      camera.position.lerp(desiredCam, Math.min(1, dt * 4.5));
    }
    controls.target.lerp(followTarget, Math.min(1, dt * 5.0));
    controls.update();
  } else if (preset?.dynamic === 'dragon' && dragonCtrl?.loaded) {
    const dPos = dragonCtrl.getWorldPosition();
    // Dragon local forward is -Z; chase from elevated rear-side angle framing full 20m wingspan & Whiterun below!
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(dragonCtrl.dragonRoot.quaternion).normalize();
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(dragonCtrl.dragonRoot.quaternion).normalize();
    const desiredCam = dPos.clone().addScaledVector(fwd, -25.0).addScaledVector(side, 13.5).add(new THREE.Vector3(0, 8.5, 0));
    camera.position.lerp(desiredCam, Math.min(1, dt * 3.0));
    controls.target.lerp(dPos.clone().addScaledVector(fwd, 3.0), Math.min(1, dt * 4.2));
    controls.update();
  } else if (preset?.dynamic === 'face' && selAgent) {
    const yaw = selAgent.root.rotation.y;
    const faceTarget = selAgent.root.position.clone().add(new THREE.Vector3(0, 1.54, 0));
    const desiredCam = faceTarget.clone().add(new THREE.Vector3(Math.sin(yaw) * 1.15, 0.08, Math.cos(yaw) * 1.15));
    camera.position.lerp(desiredCam, Math.min(1, dt * 6));
    controls.target.lerp(faceTarget, Math.min(1, dt * 8));
    controls.update();
  } else if (preset?.dynamic === 'eye' && selAgent) {
    selAgent.eyeCamera.aspect = window.innerWidth / window.innerHeight;
    selAgent.eyeCamera.updateProjectionMatrix();
    renderCam = selAgent.eyeCamera;
  } else {
    controls.update();
  }

  const prevVis = selAgent?.model ? selAgent.model.visible : true;
  if (selAgent && renderCam === selAgent.eyeCamera && selAgent.model) selAgent.model.visible = false;
  renderer.render(scene, renderCam);
  if (selAgent && selAgent.model) selAgent.model.visible = prevVis;

  for (const a of agents) {
    const el = labelEls[a.id];
    if (!el) continue;
    const worldPos = a.root.position.clone().add(new THREE.Vector3(0, 2.08, 0));
    const camDist = renderCam.position.distanceTo(worldPos);
    const proj = worldPos.project(renderCam);
    if (proj.z > 1.0 || renderCam === a.eyeCamera) { el.wrap.classList.add('hidden'); continue; }
    el.wrap.classList.remove('hidden');
    let sx = (proj.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
    const isSpeaking = Boolean(a.lastSpeech && a.speechTimer > 0);
    // Keep active speech bubbles safely inside open viewport (never clipped behind left/right HUD panels!)
    if (hudVis && isSpeaking) {
      const minX = 365;
      const maxX = Math.max(minX + 120, window.innerWidth - 695);
      sx = THREE.MathUtils.clamp(sx, minX, maxX);
    }
    el.wrap.style.left = `${sx}px`;
    el.wrap.style.top = `${sy}px`;
    // Softly dim distant/sleeping labels so indoor citizens don't clutter outdoor plazas
    const isQuietFar = !isSpeaking && a.id !== selectedAgentId && (a.currentAnim === 'Sleep' || camDist > 42);
    el.wrap.style.opacity = isQuietFar ? '0.32' : '1.0';
    if (isSpeaking) { el.speech.textContent = `“${a.lastSpeech}”`; el.speech.classList.remove('hidden'); }
    else el.speech.classList.add('hidden');
  }

  uiAccum += dt;
  if (uiAccum > 0.7 && agents.length) { uiAccum = 0; renderRoster(); renderInspector(); }
  eyeAccum += dt;
  if (eyeAccum > 0.8 && agents.length) { eyeAccum = 0; refreshSelectedEyeCam(); }
  cogAccum += dt;
  if (cogAccum > 1.0) { cogAccum = 0; checkCognitiveQueue(); }
  saveAccum += dt;
  if (saveAccum > 4.0 && agents.length && (simRunning || dragonCtrl?.state === 'soaring')) {
    saveAccum = 0;
    persistWorldSnapshot();
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

initWhiterun();
animate();
