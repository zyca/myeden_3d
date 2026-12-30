import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { NavGraph } from './navGraph.js';
import { TownsfolkAgent } from './TownsfolkAgent.js';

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
sunLight.shadow.bias = -0.0005;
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
    m.position.set((Math.random() - 0.5) * 14, 9.2 + Math.random() * 5.2, -23.6 + (Math.random() - 0.5) * 14);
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
    m.position.set(7.4 + (Math.random() - 0.5) * 0.8, 3.9 + Math.random() * 1.4, 6.2 + (Math.random() - 0.5) * 0.8);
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
  hero_vista:      { label: 'Hero Vista',      pos: [-11, 13.5, 52],    target: [0, 12.5, -24] },
  market_square:   { label: 'Market & Forge',  pos: [-3.8, 6.2, 8.8],   target: [3.2, 5.2, -10] },
  sacred_tree:     { label: 'Sacred Tree',     pos: [-8.5, 10.6, -15.5],target: [2.0, 12.5, -34] },
  keep_balcony:    { label: 'Keep Overlook',   pos: [6.5, 15.8, -38.5], target: [-1.5, 4.0, 12] },
  standing_stones: { label: 'Standing Stones', pos: [-54, 7.5, 4.5],    target: [-32, 5.0, -14] },
  fishing_pier:    { label: 'River Pier',      pos: [24, 5.2, 42],      target: [12, 1.5, 28] },
  follow_sel:      { label: 'Follow Being',    dynamic: 'follow' },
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
  } else if (p?.dynamic === 'follow') {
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
  { id: 'ulfrik', name: 'Ulfrik', role: 'Master Blacksmith', color: '#e08b4f', modelUrl: '/models/townsfolk/ulfrik.glb', homeBed: 'bed_ulfrik', workplace: 'blacksmith_forge', startNode: 'forge_yard' },
  { id: 'astrid', name: 'Astrid', role: 'Market Merchant',   color: '#e56b78', modelUrl: '/models/townsfolk/astrid.glb', homeBed: 'bed_astrid', workplace: 'market_produce',   startNode: 'stall_produce' },
  { id: 'alden',  name: 'Alden',  role: 'Town Guard',        color: '#e6be53', modelUrl: '/models/townsfolk/alden.glb',  homeBed: 'bed_alden',  workplace: 'city_gate_post',   startNode: 'city_gate_in' },
  { id: 'soren',  name: 'Soren',  role: 'Scholar & Herbalist',color: '#5ec98f', modelUrl: '/models/townsfolk/soren.glb',  homeBed: 'bed_soren',  workplace: 'sacred_tree_plaza',startNode: 'sacred_bench_sw' },
  { id: 'freya',  name: 'Freya',  role: 'Tavern Keeper',     color: '#f0a65b', modelUrl: '/models/townsfolk/freya.glb',  homeBed: 'bed_freya',  workplace: 'tavern_bar',       startNode: 'tavern_firepit' },
];

let navGraph = null;
let agents = [];
let selectedAgentId = 'ulfrik';
const doorControllers = [];
const brazierLights = [];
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
        map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      sp.position.copy(pos);
      sp.scale.set(1.9, 1.9, 1);
      sp.userData.interactType = 'brazier';
      sp.userData.brazierId = b.id;
      scene.add(sp);
      brazierLights.push({ id: b.id, light: pt, sprite: sp, lit: true, baseEnergy: 16, phase: Math.random() * 6.28 });
    }

    for (const [lx, ly, lz] of [[14.2, 5.4, -5.8], [13.2, 5.2, 5.8], [-13.5, 5.2, 5.2], [-14.2, 5.2, -3.6], [-13.8, 9.4, -23.6]]) {
      const il = new THREE.PointLight(0xffb460, 8, 12, 1.5);
      il.position.set(lx, ly, lz);
      scene.add(il);
    }

    loadingStatus.textContent = 'Awakening 5 citizens with persisted life stories & memories…';
    agents = TOWNSFOLK_SPECS.map((s) => new TownsfolkAgent(s, navGraph));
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
      noticeboardNotes = data.noticeboardNotes || [];
      economyLog = data.economyLog || [];
      for (const a of agents) {
        if (data.agents?.[a.id]) a.hydrateFromServer(data.agents[a.id]);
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

  sunLight.intensity = 0.25 + dayFactor * 2.55;
  sunLight.color.copy(new THREE.Color(0x7ea0e0)).lerp(new THREE.Color(0xfff1dc), dayFactor).lerp(new THREE.Color(0xff9c4a), duskFactor * 0.75);
  hemiLight.intensity = 0.38 + dayFactor * 0.92;

  const nightGlow = 1.0 - dayFactor * 0.68;
  for (const b of brazierLights) {
    const flicker = 0.88 + 0.14 * Math.sin(elapsed * 7.5 + b.phase) + 0.08 * Math.sin(elapsed * 13.0 + b.phase);
    b.light.intensity = b.lit ? (b.baseEnergy * nightGlow * flicker) : 0;
    b.sprite.visible = b.lit;
    const sc = 1.2 + 0.75 * nightGlow * flicker;
    b.sprite.scale.set(sc, sc, 1);
  }
  for (const wm of windowMaterials) wm.emissiveIntensity = 0.5 + 2.4 * nightGlow;
}

timeSlider.addEventListener('input', () => {
  gameHour = parseFloat(timeSlider.value);
  updateDayNight(gameHour, clock.elapsedTime);
});

// ---------------------------------------------------------------------------
// Cognitive Dispatchers: Conscious Mind | Default Mode Network | REM Sleep Dream
// ---------------------------------------------------------------------------
let simRunning = false;
let llmBusy = false;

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
        currentGoal: activeGoal ? { summary: activeGoal.summary, status: activeGoal.status } : null,
        locationLabel: `${agent.currentDistrict} (near ${agent.nav.nearestNodeId(agent.root.position)})`,
        nearbyPeople: agent.describeNearbyPeople(agents),
        heardSpeech: heard,
      }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const decision = await resp.json();
    agent.applyConsciousDecision(decision, agents);
    agent.lastThoughtTime = performance.now();
    if (decision.noticeboardNotes) { noticeboardNotes = decision.noticeboardNotes; renderNoticeboard(); }
    if (decision.economyLog) economyLog = decision.economyLog;
    if (decision.econLogMsg) showToast(`🪙 ${decision.econLogMsg}`);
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

  const rank = { rem_sleep: 5, heard_speech: 4, drive_urgent: 3, world_event: 3, social_encounter: 2, dmn_idle: 2, plan_completed: 1 };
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
  const stalest = [...agents].sort((a, b) => a.lastThoughtTime - b.lastThoughtTime)[0];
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
      if (dc) { dc.manualOpen = !dc.manualOpen; showToast(`${dc.label}: ${dc.manualOpen ? 'Opened' : 'Closed'}`); return; }
    }
    if (ud?.interactType === 'brazier') {
      const br = brazierLights.find((b) => b.id === ud.brazierId);
      if (br) { br.lit = !br.lit; showToast(`${br.id.replace(/_/g, ' ')}: ${br.lit ? 'Lit 🔥' : 'Extinguished'}`); return; }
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
  document.getElementById('insp-role').textContent = `${a.role} · ${a.emotion}`;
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

  // Tab 1: Unified Mind Stream
  const thBox = document.getElementById('tab-thoughts');
  thBox.innerHTML = a.thoughts.length ? a.thoughts.map((t) => `
    <div class="thought-card ${t.mode || ''}">
      <div class="thought-meta"><span>${t.mode === 'dmn' ? '🧠 DMN' : t.mode === 'dream' ? '💤 REM DREAM' : `#${t.step}`} · ${t.emotion || ''} · ${t.goal_mode || ''}</span><span>${t.timeLabel || ''}</span></div>
      ${t.visual_observation ? `<div class="thought-saw">${t.visual_observation}</div>` : ''}
      <div class="thought-inner">“${t.inner_thought}”</div>
      ${t.econLogMsg ? `<div class="thought-econ">🪙 ${t.econLogMsg}</div>` : ''}
      ${t.speech ? `<div class="thought-speech">💬 “${t.speech}”</div>` : ''}
    </div>
  `).join('') : `<div class="empty-msg">Press <strong>Start Living World</strong> or click <strong>⚡ Conscious / 🧠 DMN / 💤 Dream</strong> to observe ${a.name}'s mind.</div>`;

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

  // Tab 3: Seeded Life Story & Consolidated Long-Term Memories
  const impEntries = Object.entries(a.impressions || {});
  document.getElementById('tab-life').innerHTML = `
    <div class="section-title">LIFE STORY (AGE ${a.age})</div>
    <div class="bio-text">${a.lifeStory || ''}</div>
    <div class="section-title" style="margin-top:6px">CONDENSED LONG-TERM MEMORIES</div>
    ${a.longTermMemories.map((m) => `<div class="note-card">${m}</div>`).join('')}
    <div class="section-title" style="margin-top:6px">IMPRESSIONS OF NEIGHBORS</div>
    ${impEntries.length ? impEntries.map(([id, note]) => `<div class="note-card"><div class="note-author">${id.toUpperCase()}</div>${note}</div>`).join('') : '<div class="empty-msg">Neighbor impressions evolve as they converse.</div>'}
  `;

  // Tab 4: Purse, Inventory & Town Economy Ledger
  document.getElementById('tab-economy').innerHTML = `
    <div class="section-title">${a.name.toUpperCase()}'S PURSE &amp; CARRYING (${a.gold}g)</div>
    <div class="inv-chips">${a.inventory.length ? a.inventory.map((it) => `<span class="inv-chip">${it}</span>`).join('') : '<span class="empty-msg">Empty-handed</span>'}</div>
    <div class="section-title" style="margin-top:8px">WHITERUN TRADE &amp; CRAFT LEDGER</div>
    ${economyLog.map((e) => `<div class="note-card"><div class="note-author">${e.time}</div>${e.text}</div>`).join('') || '<div class="empty-msg">No transactions yet today.</div>'}
  `;
}

function renderNoticeboard() {
  const list = document.getElementById('board-notes-list');
  list.innerHTML = noticeboardNotes.map((n) => `
    <div class="note-card"><div class="note-author">Pinned by ${n.author}</div><div>${n.text}</div></div>
  `).join('') || '<div class="empty-msg">No notices pinned yet.</div>';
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
  simRunning = run;
  statusDot.classList.toggle('live', run);
  btnPlay.classList.toggle('running', run);
  btnPlay.textContent = run ? '⏸ Pause World' : '▶ Start Living World';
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

document.getElementById('btn-reset').addEventListener('click', async () => {
  setSimRunning(false);
  currentDay = 1;
  gameHour = 9.0;
  for (const a of agents) a.resetState();
  await fetch('/api/whiterun/reset', { method: 'POST' }).catch(() => null);
  const stResp = await fetch('/api/whiterun/state').catch(() => null);
  if (stResp && stResp.ok) {
    const d = await stResp.json();
    noticeboardNotes = d.noticeboardNotes || [];
    economyLog = d.economyLog || [];
    for (const a of agents) if (d.agents?.[a.id]) a.hydrateFromServer(d.agents[a.id]);
  }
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

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (simRunning) {
    const nextH = gameHour + dt * SIM_HOURS_PER_SEC;
    if (nextH >= 24.0) currentDay += 1;
    gameHour = nextH % 24.0;
  }
  updateDayNight(gameHour, elapsed);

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
      s.mesh.position.set(7.4 + (Math.random() - 0.5) * 0.7, 3.9, 6.2 + (Math.random() - 0.5) * 0.7);
    }
  }

  for (const a of agents) a.update(dt, SIM_HOURS_PER_SEC, gameHour, agents, simRunning);

  for (const dc of doorControllers) {
    let open = dc.manualOpen;
    for (const a of agents) if (a.root.position.distanceTo(dc.worldPos) < 2.35) { open = true; break; }
    dc.currentAngle = THREE.MathUtils.lerp(dc.currentAngle, open ? dc.openAngle : 0, Math.min(1, dt * 5));
    dc.pivotObj.rotation.y = dc.baseRotY + dc.currentAngle;
  }

  let renderCam = camera;
  const selAgent = agents.find((a) => a.id === selectedAgentId);
  const preset = CAMERA_PRESETS[activeCamMode];
  if (preset?.dynamic === 'follow' && selAgent) {
    controls.target.lerp(selAgent.root.position.clone().add(new THREE.Vector3(0, 1.4, 0)), Math.min(1, dt * 4));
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
    const proj = a.root.position.clone().add(new THREE.Vector3(0, 2.08, 0)).project(renderCam);
    if (proj.z > 1.0 || renderCam === a.eyeCamera) { el.wrap.classList.add('hidden'); continue; }
    el.wrap.classList.remove('hidden');
    el.wrap.style.left = `${(proj.x * 0.5 + 0.5) * window.innerWidth}px`;
    el.wrap.style.top = `${(-proj.y * 0.5 + 0.5) * window.innerHeight}px`;
    if (a.lastSpeech && a.speechTimer > 0) { el.speech.textContent = `“${a.lastSpeech}”`; el.speech.classList.remove('hidden'); }
    else el.speech.classList.add('hidden');
  }

  uiAccum += dt;
  if (uiAccum > 0.7 && agents.length) { uiAccum = 0; renderRoster(); renderInspector(); }
  eyeAccum += dt;
  if (eyeAccum > 0.8 && agents.length) { eyeAccum = 0; refreshSelectedEyeCam(); }
  cogAccum += dt;
  if (cogAccum > 1.0) { cogAccum = 0; checkCognitiveQueue(); }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

initWhiterun();
animate();
