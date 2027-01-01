import * as THREE from 'three';

/**
 * Dynamic Stateful Physical World Object Manager for Living Whiterun:
 *  - Indexes exact 3D furniture Surface Anchors (tables, counters, stalls, altars, anvils, desks)
 *  - Spawns & syncs crisp multi-part PBR 3D props flush on surfaces with zero floating/clipping
 *  - Animates live lantern flicker & steaming stew wisps
 *  - Synthesizes authentic Nordic Lute & Pine Flute melodies via Web Audio API
 *  - Feeds live physical object awareness into both The Traveler ([E]/[G]) and all 6 citizens' 色受想行识 minds!
 */
export class WorldObjectManager {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'DynamicWorldObjects';
    this.scene.add(this.group);

    this.surfaces = new Map(); // meshName -> { name, label, box, topY, center }
    this.entries = new Map();  // objectId -> { data, root, light, flameMesh, steamMeshes, appleMeshes, stewSurface }
    this._audioCtx = null;
    this._raycaster = new THREE.Raycaster();
    this._down = new THREE.Vector3(0, -1, 0);
  }

  indexSurfaces(worldRoot) {
    this.surfaces.clear();
    if (!worldRoot) return;
    worldRoot.updateMatrixWorld(true);
    const SURFACE_RE = /Table|BarTop|Bakery_Counter|MarketStall_.*_Counter|Anvil_Body|Altar$|WarTable|AlchemyDesk|Sawmill_Bench|CliffVista_Bench|RiverCamp_LogBench|StandingStones_Altar/i;

    worldRoot.traverse((obj) => {
      if (!obj.isMesh) return;
      const n = obj.name || '';
      if (!SURFACE_RE.test(n)) return;
      const box = new THREE.Box3().setFromObject(obj);
      if (box.isEmpty()) return;
      const center = new THREE.Vector3();
      box.getCenter(center);
      const label = n.replace(/_/g, ' ').replace(/\bCounter\b/i, 'Stall Counter');
      this.surfaces.set(n, { name: n, label, box, topY: box.max.y, center });
    });
  }

  resolveObjectWorldPos(data) {
    if (Array.isArray(data.position) && data.position.length === 3 && data.position.every(Number.isFinite)) {
      return new THREE.Vector3(data.position[0], data.position[1], data.position[2]);
    }
    if (data.anchor?.mesh && this.surfaces.has(data.anchor.mesh)) {
      const s = this.surfaces.get(data.anchor.mesh);
      const ox = Number(data.anchor.offset?.[0]) || 0;
      const oz = Number(data.anchor.offset?.[1]) || 0;
      return new THREE.Vector3(s.center.x + ox, s.topY + 0.002, s.center.z + oz);
    }
    return new THREE.Vector3(0, 3.02, 0);
  }

  findPlacementSpot(playerPos, playerYaw, walkableMeshes = []) {
    const fwdX = Math.sin(playerYaw);
    const fwdZ = Math.cos(playerYaw);
    const probe = new THREE.Vector3(playerPos.x + fwdX * 1.15, playerPos.y + 0.9, playerPos.z + fwdZ * 1.15);

    // 1. Prefer snapping cleanly onto a nearby table, counter, stall, or altar within 2.2m!
    let bestSurf = null;
    let bestD = 2.25;
    for (const s of this.surfaces.values()) {
      const d = Math.hypot(s.center.x - probe.x, s.center.z - probe.z);
      const dy = Math.abs(s.topY - (playerPos.y + 0.85));
      if (d < bestD && dy < 1.35) {
        bestD = d;
        bestSurf = s;
      }
    }
    if (bestSurf) {
      const px = THREE.MathUtils.clamp(probe.x, bestSurf.box.min.x + 0.16, bestSurf.box.max.x - 0.16);
      const pz = THREE.MathUtils.clamp(probe.z, bestSurf.box.min.z + 0.16, bestSurf.box.max.z - 0.16);
      return {
        position: [px, bestSurf.topY + 0.002, pz],
        rotY: playerYaw,
        surfaceLabel: bestSurf.label,
      };
    }

    // 2. Otherwise place flush on the ground 0.95m in front of the player
    const gx = playerPos.x + fwdX * 0.95;
    const gz = playerPos.z + fwdZ * 0.95;
    let gy = playerPos.y;
    if (walkableMeshes.length) {
      this._raycaster.set(new THREE.Vector3(gx, playerPos.y + 1.4, gz), this._down);
      this._raycaster.far = 4.0;
      const hits = this._raycaster.intersectObjects(walkableMeshes, false);
      if (hits.length > 0) gy = hits[0].point.y + 0.005;
    }
    return {
      position: [gx, gy, gz],
      rotY: playerYaw,
      surfaceLabel: 'the ground',
    };
  }

  syncObjects(objectsList = []) {
    const seen = new Set();
    for (const data of objectsList) {
      if (!data || data.where !== 'world') continue;
      seen.add(data.id);
      if (this.entries.has(data.id)) {
        this._updateEntry(this.entries.get(data.id), data);
      } else {
        const entry = this._buildEntry(data);
        this.group.add(entry.root);
        this.entries.set(data.id, entry);
      }
    }
    // Remove picked-up or removed objects cleanly
    for (const [id, entry] of this.entries.entries()) {
      if (!seen.has(id)) {
        this.group.remove(entry.root);
        this.entries.delete(id);
      }
    }
  }

  _buildEntry(data) {
    const root = new THREE.Group();
    root.name = `WorldObj_${data.id}`;
    const pos = this.resolveObjectWorldPos(data);
    root.position.copy(pos);
    root.rotation.y = Number(data.rotY) || 0;

    const entry = {
      data,
      root,
      worldPos: pos.clone(),
      light: null,
      flameMesh: null,
      steamMeshes: [],
      appleMeshes: [],
      stewSurface: null,
      phase: Math.random() * 6.28,
    };

    const addPart = (geo, mat, [x, y, z], [rx, ry, rz] = [0, 0, 0]) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.interactType = 'world_object';
      m.userData.objectId = data.id;
      root.add(m);
      return m;
    };

    const woodDark = new THREE.MeshStandardMaterial({ color: 0x4b2e19, roughness: 0.82 });
    const woodWarm = new THREE.MeshStandardMaterial({ color: 0x8f5b31, roughness: 0.72 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xc99c42, metalness: 0.78, roughness: 0.28 });
    const iron = new THREE.MeshStandardMaterial({ color: 0x3b4048, metalness: 0.72, roughness: 0.42 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xbcc6d0, metalness: 0.88, roughness: 0.22 });

    switch (data.type) {
      case 'lantern': {
        addPart(new THREE.CylinderGeometry(0.11, 0.13, 0.05, 8), iron, [0, 0.025, 0]);
        addPart(new THREE.CylinderGeometry(0.08, 0.12, 0.06, 8), brass, [0, 0.34, 0]);
        addPart(new THREE.TorusGeometry(0.055, 0.01, 6, 12), brass, [0, 0.40, 0]);
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
          addPart(new THREE.CylinderGeometry(0.009, 0.009, 0.28, 6), brass, [Math.cos(a) * 0.095, 0.18, Math.sin(a) * 0.095]);
        }
        const glassMat = new THREE.MeshStandardMaterial({
          color: 0xffd28a, emissive: 0xff9b35, emissiveIntensity: 1.8, transparent: true, opacity: 0.82, roughness: 0.2,
        });
        entry.flameMesh = addPart(new THREE.CylinderGeometry(0.075, 0.075, 0.24, 8), glassMat, [0, 0.18, 0]);
        const pt = new THREE.PointLight(0xffa448, 4.5, 9.5, 1.7);
        pt.position.set(0, 0.24, 0);
        root.add(pt);
        entry.light = pt;
        break;
      }

      case 'stew_pot': {
        addPart(new THREE.SphereGeometry(0.24, 14, 10, 0, Math.PI * 2, Math.PI * 0.38, Math.PI * 0.62), iron, [0, 0.24, 0]);
        addPart(new THREE.TorusGeometry(0.23, 0.022, 8, 16), iron, [0, 0.28, 0], [Math.PI / 2, 0, 0]);
        addPart(new THREE.TorusGeometry(0.05, 0.012, 6, 10), iron, [-0.24, 0.24, 0], [0, Math.PI / 2, 0]);
        addPart(new THREE.TorusGeometry(0.05, 0.012, 6, 10), iron, [0.24, 0.24, 0], [0, Math.PI / 2, 0]);
        const stewMat = new THREE.MeshStandardMaterial({ color: 0x8a3b1a, emissive: 0x2b0f04, roughness: 0.35 });
        entry.stewSurface = addPart(new THREE.CylinderGeometry(0.21, 0.21, 0.02, 14), stewMat, [0, 0.25, 0]);
        // Wooden ladle leaning in pot
        addPart(new THREE.CylinderGeometry(0.012, 0.015, 0.36, 6), woodWarm, [0.10, 0.34, 0.04], [0.22, 0, -0.35]);
        const steamMat = new THREE.MeshBasicMaterial({ color: 0xf6f0e4, transparent: true, opacity: 0.28, depthWrite: false });
        for (let i = 0; i < 3; i++) {
          const sm = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), steamMat);
          sm.position.set((i - 1) * 0.06, 0.35 + i * 0.12, (i % 2 ? 0.04 : -0.04));
          root.add(sm);
          entry.steamMeshes.push(sm);
        }
        break;
      }

      case 'lute': {
        const body = addPart(new THREE.SphereGeometry(0.20, 14, 10), woodWarm, [0, 0.075, -0.14]);
        body.scale.set(0.88, 0.42, 1.25);
        addPart(new THREE.CylinderGeometry(0.045, 0.045, 0.015, 12), woodDark, [0, 0.158, -0.12]);
        addPart(new THREE.BoxGeometry(0.055, 0.035, 0.46), woodDark, [0, 0.085, 0.24]);
        addPart(new THREE.BoxGeometry(0.06, 0.03, 0.12), woodWarm, [0, 0.07, 0.50], [0.35, 0, 0]);
        // Golden strings
        addPart(new THREE.BoxGeometry(0.025, 0.005, 0.58), brass, [0, 0.115, 0.12]);
        break;
      }

      case 'flute': {
        addPart(new THREE.CylinderGeometry(0.018, 0.015, 0.44, 10), woodWarm, [0, 0.02, 0], [0, 0, Math.PI / 2]);
        addPart(new THREE.CylinderGeometry(0.020, 0.020, 0.025, 10), brass, [-0.19, 0.02, 0], [0, 0, Math.PI / 2]);
        addPart(new THREE.CylinderGeometry(0.017, 0.017, 0.025, 10), brass, [0.19, 0.02, 0], [0, 0, Math.PI / 2]);
        break;
      }

      case 'book': {
        const leather = new THREE.MeshStandardMaterial({ color: 0x5c2418, roughness: 0.78 });
        const pageMat = new THREE.MeshStandardMaterial({ color: 0xefe3c2, roughness: 0.90 });
        const inkMat = new THREE.MeshStandardMaterial({ color: 0x2a2118, roughness: 0.95 });
        addPart(new THREE.BoxGeometry(0.38, 0.024, 0.28), leather, [0, 0.012, 0]);
        addPart(new THREE.BoxGeometry(0.17, 0.028, 0.25), pageMat, [-0.09, 0.034, 0], [0, 0, -0.05]);
        addPart(new THREE.BoxGeometry(0.17, 0.028, 0.25), pageMat, [0.09, 0.034, 0], [0, 0, 0.05]);
        // Ink lines across pages
        for (let r = -2; r <= 2; r++) {
          addPart(new THREE.BoxGeometry(0.12, 0.004, 0.012), inkMat, [-0.09, 0.050, r * 0.038]);
          addPart(new THREE.BoxGeometry(0.12, 0.004, 0.012), inkMat, [0.09, 0.050, r * 0.038]);
        }
        addPart(new THREE.BoxGeometry(0.018, 0.006, 0.30), brass, [0, 0.048, 0.02]);
        break;
      }

      case 'mead_mug': {
        const foam = new THREE.MeshStandardMaterial({ color: 0xf7e6b5, roughness: 0.8 });
        addPart(new THREE.CylinderGeometry(0.068, 0.078, 0.17, 10), woodWarm, [0, 0.085, 0]);
        addPart(new THREE.TorusGeometry(0.074, 0.008, 6, 12), iron, [0, 0.045, 0], [Math.PI / 2, 0, 0]);
        addPart(new THREE.TorusGeometry(0.070, 0.008, 6, 12), iron, [0, 0.135, 0], [Math.PI / 2, 0, 0]);
        addPart(new THREE.TorusGeometry(0.045, 0.011, 6, 10), woodDark, [0.085, 0.09, 0]);
        addPart(new THREE.CylinderGeometry(0.062, 0.062, 0.02, 10), foam, [0, 0.168, 0]);
        break;
      }

      case 'bread_loaf': {
        const crust = new THREE.MeshStandardMaterial({ color: 0xc48238, roughness: 0.86 });
        const score = new THREE.MeshStandardMaterial({ color: 0xe3b874, roughness: 0.88 });
        const loaf = addPart(new THREE.SphereGeometry(0.15, 12, 10), crust, [0, 0.065, 0]);
        loaf.scale.set(1.35, 0.56, 0.88);
        for (let i = -1; i <= 1; i++) {
          addPart(new THREE.BoxGeometry(0.022, 0.014, 0.15), score, [i * 0.07, 0.135, 0], [0, 0.25, 0]);
        }
        break;
      }

      case 'apple_basket': {
        const wicker = new THREE.MeshStandardMaterial({ color: 0x9c7240, roughness: 0.92 });
        const appleRed = new THREE.MeshStandardMaterial({ color: 0xc42f2b, roughness: 0.38 });
        const appleGold = new THREE.MeshStandardMaterial({ color: 0xd99e30, roughness: 0.42 });
        addPart(new THREE.CylinderGeometry(0.22, 0.16, 0.18, 12), wicker, [0, 0.09, 0]);
        const offsets = [[-0.08, 0.19, -0.05], [0.08, 0.19, -0.04], [-0.04, 0.20, 0.08], [0.07, 0.21, 0.07]];
        offsets.forEach((p, idx) => {
          const ap = addPart(new THREE.SphereGeometry(0.062, 10, 8), idx % 3 === 0 ? appleGold : appleRed, p);
          entry.appleMeshes.push(ap);
        });
        break;
      }

      case 'iron_dagger': {
        addPart(new THREE.BoxGeometry(0.045, 0.012, 0.30), steel, [0, 0.022, 0.12]);
        addPart(new THREE.BoxGeometry(0.14, 0.022, 0.026), iron, [0, 0.022, -0.03]);
        addPart(new THREE.CylinderGeometry(0.016, 0.018, 0.12, 8), woodDark, [0, 0.022, -0.10], [Math.PI / 2, 0, 0]);
        addPart(new THREE.SphereGeometry(0.022, 8, 8), brass, [0, 0.022, -0.17]);
        break;
      }

      case 'whetstone': {
        const stone = new THREE.MeshStandardMaterial({ color: 0x626b75, roughness: 0.85 });
        addPart(new THREE.BoxGeometry(0.26, 0.04, 0.11), woodDark, [0, 0.02, 0]);
        addPart(new THREE.BoxGeometry(0.22, 0.055, 0.08), stone, [0, 0.065, 0]);
        break;
      }

      case 'compass': {
        const dial = new THREE.MeshStandardMaterial({ color: 0xf2e8cf, roughness: 0.4 });
        const needle = new THREE.MeshStandardMaterial({ color: 0xb82b24, metalness: 0.5, roughness: 0.3 });
        addPart(new THREE.CylinderGeometry(0.085, 0.09, 0.032, 16), brass, [0, 0.016, 0]);
        addPart(new THREE.CylinderGeometry(0.070, 0.070, 0.008, 14), dial, [0, 0.034, 0]);
        addPart(new THREE.BoxGeometry(0.012, 0.006, 0.11), needle, [0, 0.040, 0]);
        break;
      }

      case 'salve_vial': {
        const glass = new THREE.MeshStandardMaterial({
          color: 0x3ec976, emissive: 0x165e32, emissiveIntensity: 0.65, transparent: true, opacity: 0.82, roughness: 0.18,
        });
        addPart(new THREE.CylinderGeometry(0.055, 0.065, 0.14, 10), glass, [0, 0.07, 0]);
        addPart(new THREE.CylinderGeometry(0.025, 0.032, 0.05, 8), glass, [0, 0.16, 0]);
        addPart(new THREE.CylinderGeometry(0.022, 0.020, 0.032, 8), woodWarm, [0, 0.195, 0]);
        break;
      }

      case 'herbs_bundle': {
        const leaf = new THREE.MeshStandardMaterial({ color: 0x3b8a4b, roughness: 0.82 });
        const flower = new THREE.MeshStandardMaterial({ color: 0x9b6ed6, roughness: 0.72 });
        for (let i = -1; i <= 1; i++) {
          addPart(new THREE.CylinderGeometry(0.022, 0.032, 0.28, 7), leaf, [i * 0.035, 0.035, 0], [Math.PI / 2, i * 0.16, 0]);
          addPart(new THREE.SphereGeometry(0.028, 7, 6), flower, [i * 0.045, 0.045, 0.14]);
        }
        addPart(new THREE.TorusGeometry(0.055, 0.009, 6, 10), woodWarm, [0, 0.035, -0.02]);
        break;
      }

      case 'firewood': {
        const bark = new THREE.MeshStandardMaterial({ color: 0x6b4528, roughness: 0.92 });
        addPart(new THREE.CylinderGeometry(0.06, 0.065, 0.44, 8), bark, [-0.06, 0.06, 0], [0, 0, Math.PI / 2]);
        addPart(new THREE.CylinderGeometry(0.06, 0.065, 0.44, 8), bark, [0.06, 0.06, 0], [0, 0, Math.PI / 2]);
        addPart(new THREE.CylinderGeometry(0.055, 0.06, 0.44, 8), bark, [0, 0.15, 0], [0, 0, Math.PI / 2]);
        break;
      }

      default: {
        const troutMat = new THREE.MeshStandardMaterial({ color: 0x6c9eb5, metalness: 0.28, roughness: 0.35 });
        const f = addPart(new THREE.SphereGeometry(0.09, 10, 8), troutMat, [0, 0.045, 0]);
        f.scale.set(0.65, 0.5, 2.2);
      }
    }

    this._applyStateVisuals(entry, data);
    return entry;
  }

  _updateEntry(entry, data) {
    entry.data = data;
    const pos = this.resolveObjectWorldPos(data);
    entry.root.position.copy(pos);
    entry.worldPos.copy(pos);
    entry.root.rotation.y = Number(data.rotY) || 0;
    this._applyStateVisuals(entry, data);
  }

  _applyStateVisuals(entry, data) {
    if (data.type === 'lantern') {
      const lit = Boolean(data.state?.lit);
      if (entry.light) entry.light.intensity = lit ? 4.8 : 0;
      if (entry.flameMesh?.material) {
        entry.flameMesh.material.emissiveIntensity = lit ? 1.9 : 0.0;
        entry.flameMesh.material.color.setHex(lit ? 0xffd28a : 0x5c6470);
      }
    }
    if (data.type === 'stew_pot') {
      const srv = data.state?.servings ?? 0;
      if (entry.stewSurface) {
        entry.stewSurface.visible = srv > 0;
        entry.stewSurface.position.y = 0.16 + (srv / 4) * 0.09;
      }
      for (const sm of entry.steamMeshes) sm.visible = srv > 0;
    }
    if (data.type === 'apple_basket') {
      const srv = data.state?.servings ?? 0;
      entry.appleMeshes.forEach((m, i) => { m.visible = i < srv; });
    }
  }

  update(dt, elapsed, dayFactor) {
    for (const entry of this.entries.values()) {
      if (entry.data.type === 'lantern' && entry.data.state?.lit && entry.light) {
        const nightBoost = 1.35 - dayFactor * 0.55;
        const flick = 0.88 + 0.14 * Math.sin(elapsed * 8.2 + entry.phase);
        entry.light.intensity = 4.5 * nightBoost * flick;
      }
      if (entry.steamMeshes.length && (entry.data.state?.servings ?? 0) > 0) {
        entry.steamMeshes.forEach((sm, idx) => {
          const cycle = (elapsed * 0.55 + idx * 0.33 + entry.phase) % 1.0;
          sm.position.y = 0.30 + cycle * 0.42;
          sm.scale.setScalar(0.65 + cycle * 0.9);
          sm.material.opacity = (1.0 - cycle) * 0.30;
        });
      }
    }
  }

  getAllWorldObjects() {
    const out = [];
    for (const entry of this.entries.values()) {
      out.push({ id: entry.data.id, data: entry.data, worldPos: entry.worldPos });
    }
    return out;
  }

  getPromptAction(data) {
    switch (data.type) {
      case 'lantern':
        return { action: 'toggle_light', label: `${data.state?.lit ? 'Extinguish' : 'Light'} ${data.name}` };
      case 'lute':
      case 'flute':
        return { action: 'play_music', label: `Play ${data.name}` };
      case 'book':
        return { action: 'open_book', label: `Read / Write ${data.name}` };
      case 'stew_pot':
        return (data.state?.servings ?? 0) > 0
          ? { action: 'ladle_stew', label: `Ladle ${data.name} (${data.state.servings} left${data.ownerId ? ' · 6g' : ''})` }
          : { action: 'ladle_stew', label: `Brew Fresh Venison Stew in ${data.name}` };
      case 'apple_basket':
        return (data.state?.servings ?? 0) > 0
          ? { action: 'use', label: `Take Mountain Apples (${data.state.servings} left${data.ownerId ? ' · 3g' : ''})` }
          : { action: 'use', label: `Restock ${data.name}` };
      case 'whetstone':
        return { action: 'use', label: `Hone Blade on ${data.name}` };
      case 'compass':
        return { action: 'use', label: `Inspect ${data.name}` };
      default:
        return { action: 'pick_up', label: `${data.ownerId && data.ownerId !== 'player' ? 'Buy & Pick Up' : 'Pick Up'} ${data.name}` };
    }
  }

  describeNearbyObjects(pos, maxDist = 10.5) {
    const out = [];
    for (const entry of this.entries.values()) {
      const d = pos.distanceTo(entry.worldPos);
      if (d > maxDist) continue;
      const o = entry.data;
      let st = '';
      if (o.type === 'lantern') st = o.state?.lit ? 'lit' : 'extinguished';
      else if (o.type === 'stew_pot') st = `${o.state?.servings ?? 0} hot servings`;
      else if (o.type === 'apple_basket') st = `${o.state?.servings ?? 0} apples`;
      else if (o.type === 'book') st = `${(o.state?.entries || []).length} entries`;
      else if (o.type === 'lute' || o.type === 'flute') st = 'playable instrument';
      out.push(`${o.name} (${o.id}, ${d.toFixed(1)}m away${st ? `, ${st}` : ''}${o.ownerId ? `, owner:${o.ownerId}` : ''})`);
    }
    return out;
  }

  /**
   * Pure Web Audio Synthesizer for Nordic Lute & Carved Pine Flute!
   */
  playInstrumentSound(kind = 'lute') {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this._audioCtx) this._audioCtx = new AudioCtx();
      const ctx = this._audioCtx;
      if (ctx.state === 'suspended') ctx.resume();

      const now = ctx.currentTime + 0.02;
      if (kind === 'lute') {
        // Warm D-minor Nordic plucked arpeggio (D3, A3, D4, F4, E4, D4, A3, D4)
        const freqs = [146.83, 220.0, 293.66, 349.23, 329.63, 293.66, 220.0, 293.66];
        freqs.forEach((f, idx) => {
          const t0 = now + idx * 0.24;
          const osc = ctx.createOscillator();
          const over = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          over.type = 'sine';
          osc.frequency.setValueAtTime(f, t0);
          over.frequency.setValueAtTime(f * 2, t0);
          gain.gain.setValueAtTime(0.001, t0);
          gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + 1.15);
          osc.connect(gain);
          over.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t0); over.start(t0);
          osc.stop(t0 + 1.2); over.stop(t0 + 1.2);
        });
      } else {
        // Soft wistful Nordic Pine Flute pentatonic phrase (A4, C5, D5, E5, D5, C5, A4)
        const freqs = [440.0, 523.25, 587.33, 659.25, 587.33, 523.25, 440.0];
        freqs.forEach((f, idx) => {
          const t0 = now + idx * 0.34;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, t0);
          gain.gain.setValueAtTime(0.001, t0);
          gain.gain.linearRampToValueAtTime(0.10, t0 + 0.08);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.36);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t0);
          osc.stop(t0 + 0.38);
        });
      }
    } catch {
      // Audio playback skipped cleanly if blocked by autoplay policy
    }
  }
}
