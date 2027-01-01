import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { NavGraph } from './navGraph.js';
import { TownsfolkAgent } from './TownsfolkAgent.js';
import { enhanceWhiterunWorld } from './worldEnhancer.js';
import { DragonController } from './DragonController.js';
import { PlayerController } from './PlayerController.js';
import { WorldObjectManager } from './WorldObjectManager.js';
import { WorldPhysics } from './WorldPhysics.js';
import { SkyrimRenderer } from './SkyrimRenderer.js';
import { buildSkyrimNature } from './SkyrimNature.js';

// ---------------------------------------------------------------------------
// Core Three.js Renderer, Scene & Controls
// ---------------------------------------------------------------------------
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x526b88);
scene.fog = new THREE.FogExp2(0x8899ad, 0.0038);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.14, 520);
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(1.0);
container.appendChild(renderer.domElement);

const skyrimFx = new SkyrimRenderer(renderer, scene, camera);
// Update shadow map cleanly every 3rd frame (or on camera/time snap) -> 3x faster shadow pass with crisp shadows!
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 1.8;
controls.maxDistance = 155;

// ---------------------------------------------------------------------------
// Dynamic 24-Hour Nordic Lighting (Physically-Based Sky + 4096px Follow-Frustum Shadows!)
// ---------------------------------------------------------------------------
const hemiLight = new THREE.HemisphereLight(0xa8c8ea, 0x5c4c36, 0.82);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xffe4bd, 2.7);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1536, 1536);
sunLight.shadow.camera.near = 5;
sunLight.shadow.camera.far = 220;
sunLight.shadow.camera.left = -46;
sunLight.shadow.camera.right = 46;
sunLight.shadow.camera.top = 46;
sunLight.shadow.camera.bottom = -46;
sunLight.shadow.bias = -0.00035;
sunLight.shadow.normalBias = 0.045;
scene.add(sunLight);
scene.add(sunLight.target);
sunLight.target.position.set(0, 5, -18);
let currentSunDir = new THREE.Vector3(0.5, 0.4, 0.45).normalize();
let currentDuskFactor = 0.0;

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
  traveler:        { label: 'Traveler',        dynamic: 'traveler' },
  dragon_lair:     { label: 'Dragon Lair',     pos: [7.5, 41.2, -94.5], target: [16.5, 37.6, -113.2] },
  follow_dragon:   { label: 'Fly Cam',         dynamic: 'dragon' },
  face_closeup:    { label: 'Face',            dynamic: 'face' },
  follow_sel:      { label: 'Follow',          dynamic: 'follow' },
  eye_pov:         { label: 'Eye-POV',         dynamic: 'eye' },
};

let navGraph = null;
let worldAtmosphere = null;
let skyrimNature = null;
let dragonCtrl = null;
let playerCtrl = null;
let worldObjMgr = null;
let activeCamMode = 'market_square';
const camPillsEl = document.getElementById('camera-pills');

function setCameraMode(key) {
  if (playerCtrl?.active) setPlayMode(false);
  activeCamMode = key;
  document.querySelectorAll('.cam-pill').forEach((b) => b.classList.toggle('active', b.dataset.mode === key));
  const p = CAMERA_PRESETS[key];
  renderer.shadowMap.needsUpdate = true;
  if (p && !p.dynamic) {
    camera.position.set(...p.pos);
    controls.target.set(...p.target);
    controls.enabled = true;
    controls.update();
  } else if (p?.dynamic === 'traveler') {
    controls.enabled = true;
    if (playerCtrl?.loaded) {
      const pPos = playerCtrl.root.position;
      const pYaw = playerCtrl.root.rotation.y;
      const lookTgt = new THREE.Vector3(pPos.x, pPos.y + 1.28, pPos.z);
      camera.position.set(
        pPos.x + Math.sin(pYaw + 0.42) * 3.4,
        pPos.y + 2.05,
        pPos.z + Math.cos(pYaw + 0.42) * 3.4
      );
      controls.target.copy(lookTgt);
      controls.update();
    }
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

let agents = [];
let selectedAgentId = 'ulfrik';
const doorControllers = [];
const brazierLights = [];
const indoorLights = [];
const bedColliders = [];
let worldPhysics = null;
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
let worldHydrated = false;
const SIM_HOURS_PER_SEC = 0.068;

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
    loadingStatus.textContent = 'Applying scanned CC0 PBR stone, timber, reflective water & photogrammetry forest…';
    worldAtmosphere = enhanceWhiterunWorld(worldGltf.scene, scene, navGraph, renderer);
    skyrimNature = await buildSkyrimNature(worldGltf.scene, scene, gltfLoader, worldAtmosphere.waterNormal);
    worldObjMgr = new WorldObjectManager(scene);
    worldObjMgr.indexSurfaces(worldGltf.scene);

    loadingStatus.textContent = 'Awakening ancient Dragon & Mountaintop Word-Wall Lair…';
    dragonCtrl = new DragonController(scene, {
      onDragonEvent: (text) => {
        showToast(`🐉 ${text}`);
        fetch('/api/whiterun/event', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
        }).catch(() => {});
        const dPos = dragonCtrl?.getWorldPosition?.() || new THREE.Vector3(16, 40, -60);
        for (const a of agents) {
          if (!a.isSleeping()) {
            a.facePos = dPos.clone();
            if (a.stepPhase === 'performing' || a.stepPhase === 'idle') {
              a.playAnimation('Observe', 0.25);
            }
            a._raiseTrigger('dragon_alert', `URGENT DRAGON SIGHTING: ${text}`);
          }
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
          worldPos: wp, openAngle: d.openAngle || 1.45,
          outsideNode: d.outsideNode || null, insideNode: d.insideNode || null,
          outsidePos: d.outsideNode ? navGraph.nodes[d.outsideNode] : null,
          insidePos: d.insideNode ? navGraph.nodes[d.insideNode] : null,
          ownerId: d.ownerId || null, pairId: d.pairId || null, pairDoor: null,
          manualOpen: false, agentHoldUntil: 0, openedByAgentId: null, currentAngle: 0,
        });
      }
    }
    for (const dc of doorControllers) {
      if (dc.pairId) dc.pairDoor = doorControllers.find((x) => x.id === dc.pairId) || null;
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
      [19.0, 9.8, -31.0, 'hall'],                            // Jorrvaskr Companions Mead Hall
      [0.0, 16.5, -58.6, 'hall'], [0.0, 16.5, -63.8, 'hall'],// Dragonsreach Great Hall & Throne
      [-4.8, 15.6, -63.5, 'hall'], [5.2, 15.6, -63.5, 'cottage'],// War Table & Royal Bedchamber
      [-4.4, 5.2, 17.0, 'lantern'], [4.4, 5.2, 17.0, 'lantern'], // Whiterun Gatehouse Exterior Torches
      [-12.2, 4.2, 22.8, 'lantern'], [0.0, 5.0, 12.2, 'lantern'],// Stables & Main Gate Archway Lanterns
      [-10.6, 5.7, 4.5, 'lantern'], [-10.6, 5.7, -4.8, 'lantern'], // Street Lanterns West
      [10.6, 5.7, 1.5, 'lantern'], [4.0, 5.7, -8.8, 'lantern'],    // Street Lanterns East
    ]) {
      const il = new THREE.PointLight(kind === 'lantern' ? 0xffa84c : 0xffb562, 11, kind === 'lantern' ? 11 : 13, 1.5);
      il.position.set(lx, ly, lz);
      scene.add(il);
      indoorLights.push({ light: il, kind });
    }

    loadingStatus.textContent = 'Awakening 6 citizens with homes, belongings & living minds…';
    agents = TOWNSFOLK_SPECS.map((s) => new TownsfolkAgent(s, navGraph, {
      onWorkComplete: handleWorkShiftComplete,
      onChestArrive: handleChestInteract,
      onDoorCrossed: handleDoorCrossed,
      onFixWorldProp: handleFixWorldProp,
    }));
    await Promise.all(agents.map((a) => a.load(gltfLoader, scene)));

    // Bind each citizen to their exact 3D Bed world center, open-side sitting edge, bedside floor spot & collision Box3!
    const BED_OBJ_NAMES = {
      balgruuf: 'Bed_Balgruuf', ulfrik: 'Bed_Ulfrik', astrid: 'Bed_Astrid',
      alden: 'Bed_Alden', soren: 'Bed_Soren', freya: 'Bed_Freya',
    };
    bedColliders.length = 0;
    worldGltf.scene.updateMatrixWorld(true);
    for (const a of agents) {
      const bObj = worldGltf.scene.getObjectByName(BED_OBJ_NAMES[a.id]);
      if (bObj) {
        const bedBox = new THREE.Box3().setFromObject(bObj);
        const bedCenter = new THREE.Vector3();
        const bedSize = new THREE.Vector3();
        bedBox.getCenter(bedCenter);
        bedBox.getSize(bedSize);

        const bPos = new THREE.Vector3();
        bObj.getWorldPosition(bPos);
        const pillowObj = worldGltf.scene.getObjectByName(`${BED_OBJ_NAMES[a.id]}_Pillow`);
        const blanketObj = worldGltf.scene.getObjectByName(`${BED_OBJ_NAMES[a.id]}_Blanket`);
        let bedYaw = 0;
        if (pillowObj && blanketObj) {
          const pW = new THREE.Vector3();
          const blW = new THREE.Vector3();
          pillowObj.getWorldPosition(pW);
          blanketObj.getWorldPosition(blW);
          // Feet point from pillow -> blanket (+Z local), so head rests squarely on the pillow!
          bedYaw = Math.atan2(blW.x - pW.x, blW.z - pW.z);
          const dirX = Math.sin(bedYaw), dirZ = Math.cos(bedYaw);
          bPos.x += dirX * 0.08;
          bPos.z += dirZ * 0.08;
        }

        // Determine the OPEN ROOM SIDE perpendicular to the bed's long axis (using navGraph bed facePos!)
        const smBed = navGraph.smartObjects[a.homeBed];
        const roomRef = smBed?.facePos ? new THREE.Vector3(...smBed.facePos) : bedCenter.clone().add(new THREE.Vector3(2, 0, 0));
        let sideX = Math.cos(bedYaw);
        let sideZ = -Math.sin(bedYaw);
        const toRoomX = roomRef.x - bedCenter.x;
        const toRoomZ = roomRef.z - bedCenter.z;
        if (sideX * toRoomX + sideZ * toRoomZ < 0) {
          sideX = -sideX;
          sideZ = -sideZ;
        }
        const halfW = (Math.abs(sideX) * bedSize.x + Math.abs(sideZ) * bedSize.z) * 0.5;
        const floorY = bedBox.min.y + 0.02;

        // Sitting cleanly on the open mattress edge (calves/boots outside the bed frame, zero overlap!)
        const sitPos = new THREE.Vector3(
          bedCenter.x + sideX * (halfW + 0.06),
          floorY,
          bedCenter.z + sideZ * (halfW + 0.06)
        );
        const sitYaw = Math.atan2(sideX, sideZ);

        // Standing cleanly on the wooden floor beside the open side of the bed (zero bed clipping!)
        const bedsidePos = new THREE.Vector3(
          bedCenter.x + sideX * (halfW + 0.48),
          floorY,
          bedCenter.z + sideZ * (halfW + 0.48)
        );

        a.bedTransform = { pos: bPos, yaw: bedYaw, sitPos, sitYaw, bedsidePos, box: bedBox, sideX, sideZ };
        bedColliders.push({ ownerId: a.id, box: bedBox, bedsidePos, sitPos, sitYaw, sideX, sideZ });

        // Keep navGraph bed waypoint at bedside floor so citizens walk beside the bed, NEVER onto the mattress!
        if (smBed?.waypoint && navGraph.nodes[smBed.waypoint]) {
          navGraph.nodes[smBed.waypoint].copy(bedsidePos);
        }
      }
    }

    loadingStatus.textContent = 'Indexing solid terrain, stairs & building walls…';
    worldPhysics = new WorldPhysics();
    worldPhysics.indexWorld(worldGltf.scene);

    loadingStatus.textContent = 'Summoning The Traveler at the Ancient Standing Stones…';
    playerCtrl = new PlayerController(navGraph, {
      onDoorCrossed: handleDoorCrossed,
    });
    await playerCtrl.load(gltfLoader, scene, worldGltf.scene, worldPhysics);

    for (const a of agents) {
      const wrap = document.createElement('div');
      wrap.className = 'world-tag';
      wrap.innerHTML = `<div class="speech-pop hidden"></div><span class="name-pill" style="border-color:${a.color}">${a.name}</span>`;
      labelsRoot.appendChild(wrap);
      labelEls[a.id] = { wrap, speech: wrap.querySelector('.speech-pop') };
    }
    {
      const pWrap = document.createElement('div');
      pWrap.className = 'world-tag';
      pWrap.innerHTML = `<div class="speech-pop hidden"></div><span class="name-pill player-pill">🧭 The Traveler</span>`;
      labelsRoot.appendChild(pWrap);
      labelEls['player'] = { wrap: pWrap, speech: pWrap.querySelector('.speech-pop') };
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
      if (data.player && playerCtrl) {
        playerCtrl.hydrateFromServer(data.player);
      }
      if (Array.isArray(data.objects) && worldObjMgr) {
        worldObjMgr.syncObjects(data.objects);
      }
      // First pass: restore positions/stats so chat_with paths resolve cleanly
      for (const a of agents) {
        if (data.agents?.[a.id]) {
          a.hydrateFromServer(data.agents[a.id], { restoreSpatial: true, allAgents: agents });
          a.seatOnGround(worldPhysics);
          if (!a.isSleeping() && gameHour >= 6.0 && gameHour < 20.0 && a.emotionalState?.mood?.startsWith('Dreaming')) {
            const tone = a.emotionalState.mood.replace(/^Dreaming\s*·\s*/i, '').trim() || 'rested';
            a.emotionalState.mood = `Woke ${tone}`;
            a.emotion = a.emotionalState.mood;
          }
        }
      }
      if (data.lastSavedAt) {
        setTimeout(() => showToast(`Resumed Whiterun · ${formatClock(gameHour)}`), 750);
      }
    } else {
      for (const a of agents) a.seatOnGround(worldPhysics);
    }

    worldHydrated = true;
    renderRoster();
    renderInspector();
    renderNoticeboard();
    renderPlayerHud();

    updateDayNight(gameHour, 0);
    skyrimFx.render(camera);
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

  // Northern-latitude Skyrim sun arc (05:30 dawn -> 19:30 sunset so 18:00-18:45 is true glowing Golden Hour!)
  const sunRad = ((hour - 5.5) / 14.0) * Math.PI;
  const sunY = Math.sin(sunRad);
  const sunX = Math.cos(sunRad) * 0.85;
  const sunZ = 0.48;
  const sunDir = new THREE.Vector3(sunX, Math.max(-0.22, sunY), sunZ).normalize();
  currentSunDir.copy(sunDir);

  const dayFactor = THREE.MathUtils.clamp((sunY + 0.14) / 0.52, 0, 1);
  const duskFactor = Math.exp(-Math.pow((sunY - 0.15) / 0.24, 2));
  currentDuskFactor = duskFactor;

  skyrimFx.updateAtmosphere(hour, sunDir, dayFactor, duskFactor, elapsed);
  skyrimFx.updateShadowFrustum(sunLight, sunDir, controls.target);

  const fogCol = new THREE.Color(0x142038)
    .lerp(new THREE.Color(0x6e98c8), dayFactor)
    .lerp(new THREE.Color(0xd68452), duskFactor * 0.72);
  scene.fog.color.copy(fogCol);
  scene.fog.density = 0.0012 + (1.0 - dayFactor) * 0.0012 + duskFactor * 0.0005;

  sunLight.intensity = 0.42 + dayFactor * 2.55 + duskFactor * 0.35;
  sunLight.color.copy(new THREE.Color(0x7898db)).lerp(new THREE.Color(0xfff0d8), dayFactor).lerp(new THREE.Color(0xff9b48), duskFactor * 0.78);
  hemiLight.intensity = 0.44 + dayFactor * 0.60 + duskFactor * 0.16;
  hemiLight.color.copy(new THREE.Color(0x526b9e)).lerp(new THREE.Color(0xa6c8f2), dayFactor).lerp(new THREE.Color(0xd8a07a), duskFactor * 0.32);
  hemiLight.groundColor.copy(new THREE.Color(0x2d241c)).lerp(new THREE.Color(0x6e5b41), dayFactor);

  // Dim cottage interiors into warm candlelit night glow & light street lanterns after dusk!
  for (const il of indoorLights) {
    if (il.kind === 'lantern') {
      il.light.intensity = (1.0 - dayFactor * 0.85) * 14.0;
    } else if (il.kind === 'cottage') {
      il.light.intensity = 2.4 + dayFactor * 9.5;
    } else {
      il.light.intensity = 5.4 + dayFactor * 8.5;
    }
  }

  const nightGlow = 1.0 - dayFactor * 0.68;
  for (const b of brazierLights) {
    const flicker = 0.88 + 0.14 * Math.sin(elapsed * 7.5 + b.phase) + 0.08 * Math.sin(elapsed * 13.0 + b.phase);
    b.light.intensity = b.lit ? (b.baseEnergy * nightGlow * flicker) : 0;
    b.sprite.visible = b.lit;
    if (worldAtmosphere?.setBrazierFlameVisible) worldAtmosphere.setBrazierFlameVisible(b.id, b.lit);
    const sc = 0.78 + 0.42 * nightGlow * flicker;
    b.sprite.scale.set(sc, sc, 1);
  }
  for (const wm of windowMaterials) wm.emissiveIntensity = 0.35 + 1.45 * nightGlow;
  return dayFactor;
}

timeSlider.addEventListener('input', () => {
  const prevHour = gameHour;
  gameHour = parseFloat(timeSlider.value);
  renderer.shadowMap.needsUpdate = true;
  updateDayNight(gameHour, clock.elapsedTime);
  // When scrubbing into late night, help awake citizens feel natural evening weariness promptly
  if (gameHour >= 21.5 || gameHour < 5.0) {
    for (const a of agents) {
      if (!a.isSleeping()) a.drives.sleepiness = Math.max(a.drives.sleepiness, 58);
    }
  }
  // When scrubbing from night directly to dawn/morning, advance day if crossing midnight & wake ALL sleeping/drowsy citizens cleanly!
  if ((prevHour >= 20.0 || prevHour < 6.0) && gameHour >= 6.0 && gameHour < 12.0) {
    if (prevHour >= 20.0) currentDay += 1;
    for (const a of agents) {
      a.drives.sleepiness = 8;
      a.hasDreamedThisSleep = false;
      if (a.isSleeping() || a.activeStep?.target?.startsWith('bed_') || /bed_|sleep/i.test(a.primaryGoal?.summary || '')) {
        a.performTimer = 0;
        a.activeStep = null;
        a.stepPhase = 'idle';
        a.playAnimation('Idle', 0.25);
        a.primaryGoal = {
          summary: `Start the morning at ${a.nav.smartObjects[a.workplace]?.label || a.workplace}`,
          steps: [{ action: 'goto_and_use', target: a.workplace, duration_sec: 22 }],
          status: 'active',
        };
      }
      if (a.emotionalState?.mood?.startsWith('Dreaming')) {
        const tone = a.emotionalState.mood.replace(/^Dreaming\s*·\s*/i, '').trim() || 'rested';
        a.emotionalState.mood = `Woke ${tone}`;
        a.emotion = a.emotionalState.mood;
      }
    }
    updateDayNight(gameHour, clock.elapsedTime);
    renderRoster();
    renderInspector();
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
    player: playerCtrl?.loaded ? playerCtrl.exportSnapshot() : null,
    agents: agentSnaps,
  };
}

let saveInFlight = false;
function persistWorldSnapshot(useBeacon = false) {
  if (!worldHydrated || !agents.length) return;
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

function handleDoorCrossed(visitor, doorCtrl) {
  if (!doorCtrl?.insidePos) return;
  const now = performance.now();
  for (const other of agents) {
    if (other.id === visitor.id || other.isSleeping() || other.activeConversationId) continue;
    const distToRoom = other.root.position.distanceTo(doorCtrl.insidePos);
    if (distToRoom < 8.5 && (now - (other.socialCooldown[visitor.id] || 0) > 55000)) {
      other.socialCooldown[visitor.id] = now;
      other.facePos = visitor.root.position.clone();
      other.conversationPartnerId = visitor.id;
      other._raiseTrigger(
        'visitor_arrived',
        `${visitor.name} (${visitor.role}) just opened ${doorCtrl.label} and walked right inside!`
      );
    }
  }
}

function handleFixWorldProp(agent, kind, label) {
  if (kind === 'closed_night_door') {
    showToast(`🚪 ${agent.name} shut ${label} against the cold night air`);
  } else if (kind === 'relit_brazier') {
    showToast(`🔥 ${agent.name} relit ${label}`);
  }
  persistWorldSnapshot();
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
        embodied: agent.describeEmbodiedState(gameHour),
        currentGoal: activeGoal ? { summary: activeGoal.summary, status: activeGoal.status } : null,
        locationLabel: (() => {
          const nearObj = agent._findClosestSmartObject();
          return nearObj
            ? `${nearObj.label} in ${agent.currentDistrict}`
            : `${agent.currentDistrict} (near ${agent.nav.nearestNodeId(agent.root.position)})`;
        })(),
        nearbyPeople: agent.describeNearbyPeople(agents, playerCtrl),
        nearbyObjects: worldObjMgr ? worldObjMgr.describeNearbyObjects(agent.root.position, 10.5) : [],
        worldContext: {
          dragonStatus: dragonCtrl?.loaded ? dragonCtrl.getStatusLabel() : 'Perched high on the northern crag',
          dragonAirborne: Boolean(dragonCtrl?.loaded && dragonCtrl.state === 'soaring'),
          openDoorsNearby: doorControllers
            .filter((dc) => dc.manualOpen && dc.worldPos.distanceTo(agent.root.position) < 9.5)
            .map((dc) => dc.label),
          darkBraziersNearby: brazierLights
            .filter((br) => !br.lit && br.light.position.distanceTo(agent.root.position) < 9.5)
            .map((br) => br.id.replace(/_/g, ' ')),
        },
        heardSpeech: heard,
        conversationId: heard?.conversationId || agent.activeConversationId,
        chatPartnerId: heard?.fromId || agent.conversationPartnerId,
      }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const decision = await resp.json();
    agent.applyConsciousDecision(decision, agents, playerCtrl);
    agent.lastThoughtTime = performance.now();
    if (decision.player && playerCtrl) {
      playerCtrl.gold = decision.player.gold;
      playerCtrl.inventory = [...decision.player.inventory];
      renderPlayerHud();
    }
    if (decision.noticeboardNotes) { noticeboardNotes = decision.noticeboardNotes; renderNoticeboard(); }
    if (decision.economyLog) economyLog = decision.economyLog;
    if (decision.econLogMsg) showToast(`🪙 ${decision.econLogMsg}`);
    if (Array.isArray(decision.objects) && worldObjMgr) {
      worldObjMgr.syncObjects(decision.objects);
      if (decision.objectActionResult?.soundEffect) worldObjMgr.playInstrumentSound(decision.objectActionResult.soundEffect);
      if (decision.objectActionResult?.message) showToast(`✨ ${agent.name}: ${decision.objectActionResult.message}`);
    }
    // If citizen just replied in a conversation with The Traveler, update live dialogue box!
    if ((decision.conversation?.partnerId === 'player' || playerDialogTarget?.id === agent.id) && decision.speech) {
      appendPlayerDialogMsg(agent.id, 'citizen', agent.name, decision.speech);
      if (decision.econLogMsg) appendPlayerDialogMsg(agent.id, 'system', '', `🪙 ${decision.econLogMsg}`);
      if (playerDialogTarget?.id === agent.id) renderPlayerDialog();
    }
    // Sync peer-to-peer trade/gift updates across all citizens
    if (decision.economy_action?.type === 'trade_with' || decision.economy_action?.type === 'give_item') {
      fetch('/api/whiterun/state').then((r) => r.ok ? r.json() : null).then((st) => {
        if (st?.agents) for (const ag of agents) if (st.agents[ag.id]) ag.hydrateFromServer(st.agents[ag.id]);
        if (st?.player && playerCtrl) {
          playerCtrl.gold = st.player.gold;
          playerCtrl.inventory = [...st.player.inventory];
          renderPlayerHud();
        }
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

  const rank = {
    dragon_alert: 7,
    drive_urgent: 6,
    unusual_scene: 5,
    rem_sleep: 5,
    visitor_arrived: 5,
    heard_speech: 5,
    neighbor_distress: 4,
    world_event: 4,
    social_encounter: 3,
    social_desire: 3,
    dmn_idle: 2,
    plan_completed: 2,
  };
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
  const awakeAgents = agents.filter((a) => !(a.isSleeping() && a.hasDreamedThisSleep));
  const stalest = [...awakeAgents].sort((a, b) => a.lastThoughtTime - b.lastThoughtTime)[0];
  if (stalest && now - stalest.lastThoughtTime > 24000) {
    if (stalest.isSleeping()) triggerSleepDream(stalest);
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
let playerDragging = false;
let lastDragPos = { x: 0, y: 0 };

renderer.domElement.addEventListener('pointerdown', (e) => {
  downPos = { x: e.clientX, y: e.clientY };
  if (playerCtrl?.active && e.button === 0) {
    playerDragging = true;
    lastDragPos = { x: e.clientX, y: e.clientY };
  }
});
window.addEventListener('pointermove', (e) => {
  if (!playerDragging || !playerCtrl?.active) return;
  const dx = e.clientX - lastDragPos.x;
  const dy = e.clientY - lastDragPos.y;
  lastDragPos = { x: e.clientX, y: e.clientY };
  playerCtrl.adjustCamera(dx, dy);
});
window.addEventListener('pointerup', () => {
  playerDragging = false;
});
renderer.domElement.addEventListener('wheel', (e) => {
  if (playerCtrl?.active && !playerCtrl.firstPerson) {
    playerCtrl.zoomCamera(e.deltaY);
  }
}, { passive: true });

renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  for (const h of raycaster.intersectObjects(scene.children, true)) {
    const ud = h.object.userData;
    if (ud?.isPlayer) {
      if (!playerCtrl?.active) { setPlayMode(true); showToast('🧭 Now playing as The Traveler! Use WASD + E to explore'); }
      return;
    }
    if (ud?.agentId) {
      const clickedAgent = agents.find((a) => a.id === ud.agentId);
      if (clickedAgent) {
        selectAgent(ud.agentId);
        if (playerCtrl?.active && playerCtrl.root.position.distanceTo(clickedAgent.root.position) < 6.5) {
          if (clickedAgent.isSleeping()) {
            clickedAgent.wakeUpForConversation(playerCtrl.root.position);
            showToast(`☀️ Gently woke ${clickedAgent.name}`);
          }
          openPlayerDialog(clickedAgent);
        } else {
          showToast(`Observing ${clickedAgent.name}`);
        }
      }
      return;
    }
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
    if (ud?.interactType === 'world_object' && worldObjMgr) {
      const wo = worldObjMgr.entries.get(ud.objectId);
      if (wo) {
        if (wo.data.type === 'book') { openBookModal(wo.data); return; }
        if (playerCtrl?.active && playerCtrl.root.position.distanceTo(wo.worldPos) < 4.5) {
          const info = worldObjMgr.getPromptAction(wo.data);
          performPlayerWorldObjectAction(wo.data, info.action, wo.worldPos);
        } else {
          const info = worldObjMgr.getPromptAction(wo.data);
          showToast(`📦 ${wo.data.name} — walk closer in Play Mode & press [E] (${info.label})`);
        }
        return;
      }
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
  if (a.isSleeping()) return 'Sleep';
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
      ${t.prediction_error && !/^steady and as expected\.?$/i.test(t.prediction_error.trim()) ? `<div class="skandha-row"><span class="skandha-tag pred">异</span> ${t.prediction_error}</div>` : ''}
      ${t.vedana_feeling ? `<div class="skandha-row"><span class="skandha-tag vedana">受</span>${vedanaToneBadge(t.vedana_tone)} ${t.vedana_feeling}</div>` : ''}
      ${t.sati_awareness ? `<div class="skandha-row sati"><span class="skandha-tag sati">觉</span> ${t.sati_awareness}</div>` : ''}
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

  // Tab 3: Seeded Life Story, Home Ownership, Living Impressions & Consolidated Long-Term Memories
  const impEntries = Object.entries(a.impressions || {});
  document.getElementById('tab-life').innerHTML = `
    <div class="section-title">HOME &amp; PERSONAL SANCTUARY</div>
    <div class="note-card"><div class="note-author">${a.homeName || a.homeBed}</div>Stored in Home Chest: ${a.homeStorage.length ? a.homeStorage.join(' · ') : 'Empty'}</div>
    <div class="section-title" style="margin-top:6px">IMPRESSIONS &amp; ACQUAINTANCES</div>
    ${impEntries.length ? impEntries.map(([id, note]) => `<div class="note-card"><div class="note-author">${id.toUpperCase()}</div>${note}</div>`).join('') : '<div class="empty-msg">Impressions and acquaintances evolve organically as citizens talk and spend time together.</div>'}
    <div class="section-title" style="margin-top:6px">LIFE STORY (AGE ${a.age})</div>
    <div class="bio-text">${a.lifeStory || ''}</div>
    <div class="section-title" style="margin-top:6px">CONDENSED LONG-TERM MEMORIES</div>
    ${a.longTermMemories.map((m) => `<div class="note-card">${m}</div>`).join('')}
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

// ---------------------------------------------------------------------------
// Playable Traveler Mode, World Interaction ([E]) & Live Citizen Dialogue
// ---------------------------------------------------------------------------
const btnPlayTraveler = document.getElementById('btn-play-traveler');
const playerHudEl = document.getElementById('player-hud');
const playerPromptEl = document.getElementById('player-interact-prompt');
const playerPromptText = document.getElementById('player-interact-text');
const playerDialogEl = document.getElementById('player-dialog-panel');
const playerDialogLogEl = document.getElementById('player-dialog-log');
const playerDialogInput = document.getElementById('player-dialog-input');
const btnDialogSend = document.getElementById('btn-dialog-send');
const btnPlayerPov = document.getElementById('btn-player-pov');
const btnPlayerTalk = document.getElementById('btn-player-talk');

let playerDialogTarget = null;
const playerDialogLogs = {};

function renderPlayerHud() {
  if (!playerCtrl) return;
  document.getElementById('player-hud-district').textContent = playerCtrl.currentDistrict || 'Western Ridge';
  document.getElementById('player-hud-gold').textContent = `🪙 ${playerCtrl.gold}g`;
  btnPlayerPov.textContent = playerCtrl.firstPerson ? '👁 1st Person' : '👁 3rd Person';
  if (playerCtrl.nearestCitizen && !playerDialogTarget) {
    const nc = playerCtrl.nearestCitizen;
    btnPlayerTalk.textContent = nc.sleeping ? `☀️ Wake ${nc.agent.name} (E)` : `💬 Talk to ${nc.agent.name} (E)`;
    btnPlayerTalk.classList.remove('hidden');
  } else {
    btnPlayerTalk.classList.add('hidden');
  }
  const chips = document.getElementById('player-inv-chips');
  chips.innerHTML = '';
  if (playerCtrl.inventory.length) {
    playerCtrl.inventory.forEach((it) => {
      const sp = document.createElement('span');
      sp.className = 'inv-chip clickable';
      sp.textContent = it;
      sp.title = `Click to place ${it} into the world (or press G)`;
      sp.addEventListener('click', () => handlePlayerPlaceItem(it));
      chips.appendChild(sp);
    });
  } else {
    chips.innerHTML = '<span class="empty-msg">Pack is empty</span>';
  }
}

function setPlayMode(on) {
  if (!playerCtrl?.loaded) return;
  playerCtrl.active = Boolean(on);
  document.body.classList.toggle('play-mode', playerCtrl.active);
  btnPlayTraveler.classList.toggle('active', playerCtrl.active);
  btnPlayTraveler.textContent = playerCtrl.active ? '🎮 Playing (P)' : '🎮 Play Traveler';
  playerHudEl.classList.toggle('hidden', !playerCtrl.active);
  if (playerCtrl.active) {
    // Release button focus so pressing Spacebar always jumps instead of toggling the Play button!
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    controls.enabled = false;
    document.querySelectorAll('.cam-pill').forEach((b) => b.classList.toggle('active', b.dataset.mode === 'traveler'));
    activeCamMode = 'traveler';
    // Snap camera immediately behind The Traveler with spring-arm collision check so indoor entry never clips a wall!
    const pos = playerCtrl.root.position;
    playerCtrl.camYaw = playerCtrl.root.rotation.y;
    const lookTgt = new THREE.Vector3(pos.x, pos.y + 1.48, pos.z);
    const ideal = new THREE.Vector3(
      pos.x - Math.sin(playerCtrl.camYaw) * playerCtrl.camDist,
      pos.y + 2.35,
      pos.z - Math.cos(playerCtrl.camYaw) * playerCtrl.camDist
    );
    const arm = playerCtrl.resolveCameraSpringArm(lookTgt, ideal, 0.28, 0.38);
    playerCtrl.currentCamDist = arm.dist;
    camera.position.copy(arm.pos);
    controls.target.copy(lookTgt);
    controls.update();
    renderPlayerHud();
    showToast('🧭 Playing as The Traveler · WASD to move, Drag/Q,R to look, E to interact');
  } else {
    controls.enabled = true;
    playerPromptEl.classList.add('hidden');
    closePlayerDialog();
    document.body.classList.remove('peek-mind');
    persistWorldSnapshot();
  }
}

function appendPlayerDialogMsg(agentId, kind, speaker, text) {
  if (!playerDialogLogs[agentId]) playerDialogLogs[agentId] = [];
  const arr = playerDialogLogs[agentId];
  const last = arr[arr.length - 1];
  if (last && last.kind === kind && last.text === text) return;
  arr.push({ kind, speaker, text });
  if (arr.length > 24) arr.shift();
}

function renderPlayerDialog() {
  if (!playerDialogTarget) return;
  const a = playerDialogTarget;
  document.getElementById('dialog-partner-name').textContent = a.name;
  document.getElementById('dialog-partner-meta').textContent = `${a.role} · ${a.emotionalState?.mood || a.emotion} · 🪙 ${a.gold}g`;
  const entries = playerDialogLogs[a.id] || [];
  playerDialogLogEl.innerHTML = entries.length
    ? entries.map((m) => `
      <div class="dialog-msg ${m.kind}">
        ${m.speaker ? `<div class="dialog-speaker">${m.speaker}</div>` : ''}
        <div>${m.text}</div>
      </div>
    `).join('')
    : `<div class="empty-msg">You stand face-to-face with ${a.name} (${a.role}). Say hello, ask about Whiterun, trade items, or share a thought!</div>`;
  playerDialogLogEl.scrollTop = playerDialogLogEl.scrollHeight;
}

function openPlayerDialog(agent) {
  if (!agent) return;
  if (playerDialogTarget && playerDialogTarget !== agent) {
    playerDialogTarget.endPlayerConversation();
  }
  playerDialogTarget = agent;
  selectAgent(agent.id);
  // Immediately halt the citizen's walk & turn both Traveler and citizen face-to-face!
  if (playerCtrl?.loaded) {
    const dx = agent.root.position.x - playerCtrl.root.position.x;
    const dz = agent.root.position.z - playerCtrl.root.position.z;
    if (Math.hypot(dx, dz) > 0.1) playerCtrl.root.rotation.y = Math.atan2(dx, dz);
    agent.beginPlayerConversation(playerCtrl.root.position);
  } else {
    agent.beginPlayerConversation(null);
  }
  playerDialogEl.classList.remove('hidden');
  renderPlayerDialog();
  setTimeout(() => playerDialogInput.focus(), 40);
}

function closePlayerDialog() {
  if (playerDialogTarget) {
    playerDialogTarget.endPlayerConversation();
  }
  playerDialogTarget = null;
  playerDialogEl.classList.add('hidden');
}

// Book Reader & Writer Modal (Chronicles, Ledgers, Standing Stones Codex)
const bookModalEl = document.getElementById('book-modal');
const bookTitleEl = document.getElementById('book-title');
const bookOwnerEl = document.getElementById('book-owner');
const bookEntriesEl = document.getElementById('book-entries');
const bookWriteInput = document.getElementById('book-write-input');
let activeBookObj = null;

function renderBookModal() {
  if (!activeBookObj) return;
  bookTitleEl.textContent = activeBookObj.name;
  bookOwnerEl.textContent = activeBookObj.ownerId ? `Kept by ${activeBookObj.ownerId}` : 'Public Codex';
  const entries = activeBookObj.state?.entries || [];
  bookEntriesEl.innerHTML = entries.length
    ? entries.map((en) => `
      <div class="book-entry">
        <div class="book-entry-meta">${en.author} · Day ${en.day || 1}</div>
        <div>“${en.text}”</div>
      </div>
    `).join('')
    : '<div class="empty-msg">No entries inscribed yet. Leave the first mark!</div>';
  bookEntriesEl.scrollTop = bookEntriesEl.scrollHeight;
}

function openBookModal(bookObj) {
  activeBookObj = bookObj;
  renderBookModal();
  bookModalEl.classList.remove('hidden');
  setTimeout(() => bookWriteInput.focus(), 40);
}

function closeBookModal() {
  activeBookObj = null;
  bookModalEl.classList.add('hidden');
}

document.getElementById('btn-book-close').addEventListener('click', () => closeBookModal());
document.getElementById('book-write-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = bookWriteInput.value.trim();
  if (!activeBookObj || !text) return;
  bookWriteInput.value = '';
  const resp = await fetch('/api/whiterun/object_action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      actorId: 'player',
      objectId: activeBookObj.id,
      action: 'write_entry',
      payload: { text },
      timeLabel: formatClock(gameHour),
    }),
  }).catch(() => null);
  if (resp && resp.ok) {
    const res = await resp.json();
    if (Array.isArray(res.objects) && worldObjMgr) {
      worldObjMgr.syncObjects(res.objects);
      const updated = res.objects.find((o) => o.id === activeBookObj.id);
      if (updated) activeBookObj = updated;
      renderBookModal();
    }
    if (res.economyLog) economyLog = res.economyLog;
    if (res.message) showToast(`📜 ${res.message}`);
    notifyWitnessesOfObjectAction(playerCtrl?.root.position, res.witnessEvent, null);
  }
});

function notifyWitnessesOfObjectAction(originPos, witnessEvent, soundEffect = null) {
  if (!originPos || !witnessEvent) return;
  for (const a of agents) {
    if (a.isSleeping()) continue;
    const d = a.root.position.distanceTo(originPos);
    if (d < 11.0) {
      if (soundEffect === 'lute' || soundEffect === 'flute') {
        if (a.emotionalState) {
          a.emotionalState.valence = Math.min(84, (a.emotionalState.valence ?? 10) + 10);
          a.emotionalState.calmness = Math.min(86, (a.emotionalState.calmness ?? 60) + 8);
          a.emotionalState.warmth = Math.min(88, (a.emotionalState.warmth ?? 60) + 8);
        }
      }
      a.facePos = originPos.clone();
      a._raiseTrigger('unusual_scene', `${witnessEvent} React naturally to this physical change in your surroundings!`);
    }
  }
}

async function performPlayerWorldObjectAction(objData, action, worldPos) {
  if (!objData) return;
  if (action === 'open_book' || objData.type === 'book') {
    playerCtrl?.playTemporaryAction('Observe', 1.2);
    openBookModal(objData);
    return;
  }
  if (playerCtrl && worldPos) {
    const dx = worldPos.x - playerCtrl.root.position.x;
    const dz = worldPos.z - playerCtrl.root.position.z;
    if (Math.hypot(dx, dz) > 0.1) playerCtrl.root.rotation.y = Math.atan2(dx, dz);
    playerCtrl.playTemporaryAction(action === 'play_music' ? 'Talk' : 'PickUp', 1.4);
  }
  try {
    const resp = await fetch('/api/whiterun/object_action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorId: 'player',
        objectId: objData.id,
        action,
        timeLabel: formatClock(gameHour),
      }),
    });
    if (!resp.ok) return;
    const res = await resp.json();
    if (Array.isArray(res.objects) && worldObjMgr) worldObjMgr.syncObjects(res.objects);
    if (res.player && playerCtrl) {
      playerCtrl.gold = res.player.gold;
      playerCtrl.inventory = [...res.player.inventory];
      renderPlayerHud();
    }
    if (res.economyLog) economyLog = res.economyLog;
    if (res.soundEffect && worldObjMgr) worldObjMgr.playInstrumentSound(res.soundEffect);
    if (res.message) showToast(res.message);
    if (res.witnessEvent) notifyWitnessesOfObjectAction(worldPos || playerCtrl?.root.position, res.witnessEvent, res.soundEffect);
    // Sync owner purse if Traveler paid Freya/Astrid/Ulfrik/Soren
    fetch('/api/whiterun/state').then((r) => r.ok ? r.json() : null).then((st) => {
      if (st?.agents) for (const ag of agents) if (st.agents[ag.id]) ag.gold = st.agents[ag.id].gold;
    }).catch(() => {});
  } catch (err) {
    console.warn('[WorldObjectAction]', err);
  }
}

async function handlePlayerPlaceItem(itemName = null) {
  if (!playerCtrl?.active || !worldObjMgr) return;
  const chosen = itemName || playerCtrl.inventory[0];
  if (!chosen) { showToast('Your pack is empty — pick up an item first!'); return; }
  const spot = worldObjMgr.findPlacementSpot(playerCtrl.root.position, playerCtrl.root.rotation.y, playerCtrl.walkableMeshes);
  playerCtrl.playTemporaryAction('PickUp', 1.1);
  try {
    const resp = await fetch('/api/whiterun/object_action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorId: 'player',
        action: 'place_item',
        payload: { itemName: chosen, position: spot.position, rotY: spot.rotY, surfaceLabel: spot.surfaceLabel },
        timeLabel: formatClock(gameHour),
      }),
    });
    if (!resp.ok) return;
    const res = await resp.json();
    if (Array.isArray(res.objects)) worldObjMgr.syncObjects(res.objects);
    if (res.player) {
      playerCtrl.gold = res.player.gold;
      playerCtrl.inventory = [...res.player.inventory];
      renderPlayerHud();
    }
    if (res.economyLog) economyLog = res.economyLog;
    if (res.message) showToast(`📦 ${res.message}`);
    if (res.witnessEvent) notifyWitnessesOfObjectAction(new THREE.Vector3(...spot.position), res.witnessEvent, null);
  } catch (err) {
    console.warn('[PlaceItem]', err);
  }
}

async function handlePlayerInteract() {
  if (!playerCtrl?.active) return;
  const item = playerCtrl.nearbyInteractable;
  if (!item) {
    showToast('Nothing close enough to interact with — walk closer to a door, brazier, landmark, or citizen');
    return;
  }
  if (item.type === 'world_object') {
    await performPlayerWorldObjectAction(item.target, item.objAction, item.worldPos);
    return;
  }
  if (item.type === 'door') {
    const dc = item.target;
    dc.manualOpen = !dc.manualOpen;
    if (dc.pairDoor) dc.pairDoor.manualOpen = dc.manualOpen;
    playerCtrl.playTemporaryAction('OpenDoor', 1.1);
    persistWorldSnapshot();
    showToast(`🚪 ${dc.label}: ${dc.manualOpen ? 'Opened' : 'Closed'}`);
    return;
  }
  if (item.type === 'brazier') {
    const br = item.target;
    br.lit = !br.lit;
    playerCtrl.playTemporaryAction('PickUp', 1.1);
    persistWorldSnapshot();
    showToast(`🔥 ${br.id.replace(/_/g, ' ')}: ${br.lit ? 'Lit' : 'Extinguished'}`);
    return;
  }
  if (item.type === 'noticeboard') {
    playerCtrl.playTemporaryAction('Observe', 1.2);
    document.body.classList.add('peek-mind');
    switchTab('board');
    showToast('📋 Market Noticeboard opened — pin a notice if you wish!');
    return;
  }
  if (item.type === 'citizen') {
    if (item.target.isSleeping()) {
      item.target.wakeUpForConversation(playerCtrl.root.position);
      showToast(`☀️ Gently woke ${item.target.name}`);
    }
    openPlayerDialog(item.target);
    return;
  }
  if (item.type === 'smart_object') {
    const sm = item.target;
    if (sm?.facePos) {
      const dx = sm.facePos[0] - playerCtrl.root.position.x;
      const dz = sm.facePos[2] - playerCtrl.root.position.z;
      if (Math.hypot(dx, dz) > 0.1) playerCtrl.root.rotation.y = Math.atan2(dx, dz);
    }
    playerCtrl.playTemporaryAction(sm?.anim || 'Work', 1.6);
    try {
      const resp = await fetch('/api/whiterun/player_interact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: item.id, label: sm?.label || item.id, timeLabel: formatClock(gameHour) }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.player) {
          playerCtrl.gold = data.player.gold;
          playerCtrl.inventory = [...data.player.inventory];
          renderPlayerHud();
        }
        if (data.economyLog) economyLog = data.economyLog;
        if (data.message) showToast(`🧭 ${data.message}`);
        persistWorldSnapshot();
      }
    } catch (err) {
      console.warn('[PlayerInteract]', err);
    }
  }
}

btnPlayTraveler.addEventListener('click', () => { btnPlayTraveler.blur(); setPlayMode(!playerCtrl?.active); });
btnPlayerTalk.addEventListener('click', () => {
  btnPlayerTalk.blur();
  const nc = playerCtrl?.nearestCitizen;
  if (!nc) return;
  if (nc.agent.isSleeping()) {
    nc.agent.wakeUpForConversation(playerCtrl.root.position);
    showToast(`☀️ Gently woke ${nc.agent.name}`);
  }
  openPlayerDialog(nc.agent);
});
document.getElementById('btn-player-exit').addEventListener('click', () => { document.activeElement?.blur(); setPlayMode(false); });
btnPlayerPov.addEventListener('click', () => {
  btnPlayerPov.blur();
  if (!playerCtrl) return;
  playerCtrl.firstPerson = !playerCtrl.firstPerson;
  renderPlayerHud();
});
document.getElementById('btn-player-peek').addEventListener('click', () => {
  document.activeElement?.blur();
  document.body.classList.toggle('peek-mind');
});
document.getElementById('btn-dialog-peek').addEventListener('click', () => {
  document.body.classList.toggle('peek-mind');
  if (playerDialogTarget) { selectAgent(playerDialogTarget.id); switchTab('thoughts'); }
});
document.getElementById('btn-player-stones').addEventListener('click', () => {
  document.activeElement?.blur();
  if (!playerCtrl) return;
  playerCtrl.teleportTo(playerCtrl.spawnPos.clone(), Math.atan2(48, 12));
  showToast('🏛 Returned to the Ancient Standing Stones');
  persistWorldSnapshot();
});
playerPromptEl.addEventListener('click', () => handlePlayerInteract());
document.getElementById('btn-dialog-close').addEventListener('click', () => closePlayerDialog());

document.getElementById('player-dialog-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const agent = playerDialogTarget;
  const text = playerDialogInput.value.trim();
  if (!agent || !text) return;
  playerDialogInput.value = '';
  playerCtrl.speak(text, agent);
  appendPlayerDialogMsg(agent.id, 'player', 'You (The Traveler)', text);
  renderPlayerDialog();

  btnDialogSend.disabled = true;
  btnDialogSend.textContent = '…';

  // Wait briefly if another citizen's LLM call is wrapping up
  const waitStart = performance.now();
  while (llmBusy && performance.now() - waitStart < 7000) {
    await new Promise((r) => setTimeout(r, 180));
  }

  agent.conversationPartnerId = 'player';
  agent.facePos = playerCtrl.root.position.clone();
  agent.pendingSpeechIn = {
    fromId: 'player',
    fromName: 'The Traveler',
    text,
    conversationId: agent.activeConversationId,
  };
  try {
    await wakeConsciousMind(agent, `The Traveler spoke directly to you face-to-face: "${text}"`);
  } finally {
    btnDialogSend.disabled = false;
    btnDialogSend.textContent = 'Say';
    renderPlayerDialog();
    renderPlayerHud();
  }
});

document.getElementById('btn-reset').addEventListener('click', async () => {
  setSimRunning(false);
  currentDay = 1;
  gameHour = 9.0;
  for (const a of agents) a.resetState();
  if (playerCtrl) playerCtrl.resetToStonehenge();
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
    if (Array.isArray(d.objects) && worldObjMgr) worldObjMgr.syncObjects(d.objects);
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
  labelsRoot.classList.toggle('hidden', !v);
  document.getElementById('btn-show-hud').classList.toggle('hidden', v);
}
document.getElementById('btn-toggle-hud').addEventListener('click', () => setHud(false));
document.getElementById('btn-show-hud').addEventListener('click', () => setHud(true));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && activeBookObj) { closeBookModal(); return; }
  if (e.key === 'Escape' && playerDialogTarget) { closePlayerDialog(); return; }
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if (e.key === 'h' || e.key === 'H') setHud(!hudVis);
  else if (e.key === 'p' || e.key === 'P') setPlayMode(!playerCtrl?.active);
  else if ((e.key === 'v' || e.key === 'V') && playerCtrl?.active) {
    playerCtrl.firstPerson = !playerCtrl.firstPerson;
    renderPlayerHud();
  } else if ((e.key === 'e' || e.key === 'E') && playerCtrl?.active && !playerDialogTarget && !activeBookObj) {
    handlePlayerInteract();
  } else if ((e.key === 'g' || e.key === 'G') && playerCtrl?.active && !playerDialogTarget && !activeBookObj) {
    handlePlayerPlaceItem();
  }
});

// ---------------------------------------------------------------------------
// 60 FPS Main Loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
let uiAccum = 0;
let eyeAccum = 0;
let cogAccum = 0;
let saveAccum = 0;
let shadowFrameCounter = 0;
const _cullLightsBuf = [];

/**
 * Dynamically keeps only the 6 closest active PointLights within 34m of the camera enabled!
 * Cuts forward WebGL PBR fragment shader cost by ~65-70% while distant fire sprites & windows stay glowing.
 */
function updatePointLightCulling(camPos) {
  _cullLightsBuf.length = 0;
  for (const b of brazierLights) {
    if (!b.lit || b.light.intensity <= 0.05) { b.light.visible = false; continue; }
    const d2 = camPos.distanceToSquared(b.light.position);
    if (d2 < 34 * 34) _cullLightsBuf.push({ light: b.light, d2 });
    else b.light.visible = false;
  }
  for (const il of indoorLights) {
    if (il.light.intensity <= 0.05) { il.light.visible = false; continue; }
    const d2 = camPos.distanceToSquared(il.light.position);
    if (d2 < 34 * 34) _cullLightsBuf.push({ light: il.light, d2 });
    else il.light.visible = false;
  }
  _cullLightsBuf.sort((a, b) => a.d2 - b.d2);
  for (let i = 0; i < _cullLightsBuf.length; i++) {
    _cullLightsBuf[i].light.visible = i < 6;
  }
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (simRunning) {
    // Auto-accelerate deep sleeping night hours once everyone is tucked in & dreamed so multi-day runs flow seamlessly!
    const allAsleepDeepNight = (gameHour >= 23.2 || gameHour < 5.8)
      && agents.length > 0
      && agents.every((a) => a.isSleeping() && a.hasDreamedThisSleep);
    const speedMult = allAsleepDeepNight ? 4.8 : 1.0;
    const nextH = gameHour + dt * SIM_HOURS_PER_SEC * speedMult;
    if (nextH >= 24.0) currentDay += 1;
    gameHour = nextH % 24.0;
  }
  const dayFactor = updateDayNight(gameHour, elapsed);
  if (worldAtmosphere) worldAtmosphere.update(dt, elapsed, dayFactor);
  if (skyrimNature) skyrimNature.update(dt, elapsed, currentSunDir, dayFactor, currentDuskFactor);
  if (worldObjMgr) worldObjMgr.update(dt, elapsed, dayFactor);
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

  const worldEnv = { doors: doorControllers, braziers: brazierLights, dragonCtrl, player: playerCtrl, bedColliders, physics: worldPhysics };
  for (const a of agents) a.update(dt, SIM_HOURS_PER_SEC, gameHour, agents, simRunning, worldEnv);
  if (playerCtrl?.loaded) {
    playerCtrl.update(dt, agents, doorControllers, brazierLights, worldObjMgr);
    if (playerCtrl.active && !playerDialogTarget && !activeBookObj && playerCtrl.nearbyInteractable) {
      playerPromptText.textContent = playerCtrl.nearbyInteractable.label;
      playerPromptEl.classList.remove('hidden');
    } else {
      playerPromptEl.classList.add('hidden');
    }
  }

  // Real Physical Hinged Doors: ONLY swing open when manually opened by user OR physically opened by an agent!
  const nowDoorMs = performance.now();
  for (const dc of doorControllers) {
    const shouldBeOpen = Boolean(dc.manualOpen || nowDoorMs < (dc.agentHoldUntil || 0));
    dc.currentAngle = THREE.MathUtils.lerp(dc.currentAngle, shouldBeOpen ? dc.openAngle : 0, Math.min(1, dt * 4.8));
    dc.pivotObj.rotation.y = dc.baseRotY + dc.currentAngle;
  }

  let renderCam = camera;
  const selAgent = agents.find((a) => a.id === selectedAgentId);
  const preset = CAMERA_PRESETS[activeCamMode];
  if (playerCtrl?.active && playerCtrl.loaded) {
    renderCam = playerCtrl.updateCamera(camera, controls, dt);
  } else if (preset?.dynamic === 'traveler' && playerCtrl?.loaded) {
    const pPos = playerCtrl.root.position;
    const pYaw = playerCtrl.root.rotation.y;
    const lookTgt = new THREE.Vector3(pPos.x, pPos.y + 1.32, pPos.z);
    const desiredCam = lookTgt.clone().add(new THREE.Vector3(Math.sin(pYaw + 0.55) * 3.8, 0.85, Math.cos(pYaw + 0.55) * 3.8));
    if (camera.position.distanceTo(lookTgt) > 7.5 || camera.position.y < pPos.y + 0.4) {
      camera.position.lerp(desiredCam, Math.min(1, dt * 4.5));
    }
    const arm = playerCtrl.resolveCameraSpringArm(lookTgt, camera.position, 0.26, 0.55);
    if (arm.blocked) camera.position.lerp(arm.pos, Math.min(1, dt * 20));
    controls.target.lerp(lookTgt, Math.min(1, dt * 5.0));
    controls.update();
  } else if (preset?.dynamic === 'follow' && selAgent) {
    const nearObj = selAgent._findClosestSmartObject();
    const isIndoors = nearObj && /Indoors|Cottage|Tavern|Keep|Bed|Chest|Temple|Sanctuary/i.test(nearObj.label || '');
    const followTarget = selAgent.root.position.clone().add(new THREE.Vector3(0, selAgent.isSleeping() ? 0.95 : 1.38, 0));
    const yaw = selAgent.root.rotation.y;
    const dist = isIndoors ? 2.6 : 5.8;
    const lift = isIndoors ? 1.25 : 3.1;
    // Gently pull camera into an unobstructed over-shoulder vantage when switching/moving
    const desiredCam = followTarget.clone().add(new THREE.Vector3(-Math.sin(yaw) * dist, lift, -Math.cos(yaw) * dist));
    if (camera.position.distanceTo(followTarget) > (isIndoors ? 4.2 : 11.0) || camera.position.y < selAgent.root.position.y + 0.5) {
      camera.position.lerp(desiredCam, Math.min(1, dt * 4.5));
    }
    // Spring-arm anti-occlusion so Follow camera NEVER gets stuck outside cottage walls or ceilings!
    if (playerCtrl?.loaded) {
      const arm = playerCtrl.resolveCameraSpringArm(followTarget, camera.position, 0.26, 0.55);
      if (arm.blocked) camera.position.lerp(arm.pos, Math.min(1, dt * 22));
    }
    controls.target.lerp(followTarget, Math.min(1, dt * 5.0));
    controls.update();
  } else if (preset?.dynamic === 'dragon' && dragonCtrl?.loaded) {
    const dPos = dragonCtrl.getWorldPosition();
    // Dragon local forward is -Z; frame cleanly in open center-left viewport so right HUD panel doesn't cover wings!
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(dragonCtrl.dragonRoot.quaternion).normalize();
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(dragonCtrl.dragonRoot.quaternion).normalize();
    const desiredCam = dPos.clone().addScaledVector(fwd, -26.0).addScaledVector(side, 12.0).add(new THREE.Vector3(0, 8.8, 0));
    camera.position.lerp(desiredCam, Math.min(1, dt * 3.0));
    const hudShift = hudVis ? 4.5 : 0.0;
    controls.target.lerp(dPos.clone().addScaledVector(fwd, 2.5).addScaledVector(side, hudShift), Math.min(1, dt * 4.2));
    controls.update();
  } else if (preset?.dynamic === 'face' && selAgent) {
    const yaw = selAgent.root.rotation.y;
    const faceTarget = selAgent.root.position.clone().add(new THREE.Vector3(0, 1.48, 0));
    const desiredCam = faceTarget.clone().add(new THREE.Vector3(Math.sin(yaw) * 1.08, 0.06, Math.cos(yaw) * 1.08));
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
  const prevPlayerVis = playerCtrl?.model ? playerCtrl.model.visible : true;
  if (playerCtrl?.model && (renderCam === playerCtrl.fpCamera || (playerCtrl.active && playerCtrl.hideModelForCloseCam))) {
    playerCtrl.model.visible = false;
  }
  // Throttle shadow map rendering to every 3rd frame + cull distant PointLights for smooth 60 FPS!
  shadowFrameCounter = (shadowFrameCounter + 1) % 3;
  if (shadowFrameCounter === 0) renderer.shadowMap.needsUpdate = true;
  updatePointLightCulling(renderCam.position);

  skyrimFx.render(renderCam);
  if (selAgent && selAgent.model) selAgent.model.visible = prevVis;
  if (playerCtrl?.model) playerCtrl.model.visible = prevPlayerVis;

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
    const isQuietFar = !isSpeaking && a.id !== selectedAgentId && (a.isSleeping() || camDist > 42);
    el.wrap.style.opacity = isQuietFar ? '0.32' : '1.0';
    if (isSpeaking) { el.speech.textContent = `“${a.lastSpeech}”`; el.speech.classList.remove('hidden'); }
    else el.speech.classList.add('hidden');
  }

  // Project Playable Traveler nameplate & speech bubble
  if (playerCtrl?.loaded && labelEls['player']) {
    const pel = labelEls['player'];
    const pWorld = playerCtrl.root.position.clone().add(new THREE.Vector3(0, 2.08, 0));
    const pProj = pWorld.project(renderCam);
    if (pProj.z > 1.0 || renderCam === playerCtrl.fpCamera) {
      pel.wrap.classList.add('hidden');
    } else {
      pel.wrap.classList.remove('hidden');
      const sx = (pProj.x * 0.5 + 0.5) * window.innerWidth;
      const sy = (-pProj.y * 0.5 + 0.5) * window.innerHeight;
      pel.wrap.style.left = `${sx}px`;
      pel.wrap.style.top = `${sy}px`;
      const pSpeaking = Boolean(playerCtrl.lastSpeech && playerCtrl.speechTimer > 0);
      pel.wrap.style.opacity = playerCtrl.active && !pSpeaking ? '0.65' : '1.0';
      if (pSpeaking) { pel.speech.textContent = `“${playerCtrl.lastSpeech}”`; pel.speech.classList.remove('hidden'); }
      else pel.speech.classList.add('hidden');
    }
  }

  uiAccum += dt;
  if (uiAccum > 0.7 && agents.length) { uiAccum = 0; renderRoster(); renderInspector(); if (playerCtrl?.active) renderPlayerHud(); }
  eyeAccum += dt;
  const inspectorVisible = hudVis && (!playerCtrl?.active || document.body.classList.contains('peek-mind'));
  if (eyeAccum > 1.8 && agents.length && inspectorVisible) { eyeAccum = 0; refreshSelectedEyeCam(); }
  cogAccum += dt;
  if (cogAccum > 1.0) { cogAccum = 0; checkCognitiveQueue(); }
  saveAccum += dt;
  if (saveAccum > 4.0 && agents.length && (simRunning || dragonCtrl?.state === 'soaring' || playerCtrl?.active)) {
    saveAccum = 0;
    persistWorldSnapshot();
  }
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  skyrimFx.setSize(window.innerWidth, window.innerHeight);
});

initWhiterun();
animate();
