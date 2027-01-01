import * as THREE from 'three';
import { FacialLifeController } from './FacialLife.js';

/**
 * Playable Skyrim-Style Traveler Character ("The Traveler") spawning at the Ancient Standing Stones ("Stonehenge").
 * Supports:
 *  - Seamless Toggle between Observer Mode and Play Mode (3rd-Person Over-Shoulder & 1st-Person POV via [V])
 *  - Smooth WASD / Arrow locomotion + Shift Sprint + Mouse-Drag Orbit Camera
 *  - Real multi-tier terrain/stair/floor raycast grounding + physical wall & closed-door collision blocking
 *  - Contextual [E] world interactions (open/close doors, light/extinguish braziers, use forge/sawmill/pier/tavern/bakery/stones, talk to any citizen!)
 *  - Full persistence (exact 3D position, yaw, gold, inventory)
 */
export class PlayerController {
  constructor(navGraph, callbacks = {}) {
    this.id = 'player';
    this.name = 'The Traveler';
    this.role = 'Visiting Adventurer';
    this.color = '#6ec6ff';
    this.modelUrl = '/models/townsfolk/player.glb';
    this.nav = navGraph;
    this.onInteract = callbacks.onInteract || null;
    this.onDoorCrossed = callbacks.onDoorCrossed || null;

    this.root = new THREE.Group();
    this.root.name = 'Player_Traveler';
    this.root.userData.agentId = 'player';
    this.root.userData.isPlayer = true;

    const spawn = navGraph.nodes['standing_stones']?.clone() || new THREE.Vector3(-48.0, 1.5, -9.5);
    this.spawnPos = spawn.clone();
    this.root.position.copy(spawn);
    // Face Southeast toward Whiterun & the Ancient Standing Stones altar
    this.root.rotation.y = Math.atan2(48, 12);

    this.model = null;
    this.facialLife = null;
    this.mixer = null;
    this.actions = {};
    this.currentAnim = null;
    this.loaded = false;
    this.physics = null;

    // Player stats & dialogue state
    this.gold = 55;
    this.inventory = ['Hearth Bread', 'Iron Dagger', 'Mountain Herbs'];
    this.currentDistrict = 'Western Ridge';
    this.lastSpeech = '';
    this.speechTimer = 0;

    // Control & camera state
    this.active = false;          // Play Mode active?
    this.firstPerson = false;     // Toggleable with [V]
    this.camYaw = this.root.rotation.y;
    this.camPitch = 0.28;
    this.camDist = 4.6;
    this.currentCamDist = 4.6;
    this.hideModelForCloseCam = false;
    this.keys = {};
    this.actionAnimTimer = 0;
    this.talkingToAgent = null;
    this.nearbyInteractable = null;
    this.nearestCitizen = null;

    // Vertical Jump & Gravity Physics
    this.velY = 0;
    this.isGrounded = true;

    // Cached physics meshes & 3D solid furniture AABBs
    this.walkableMeshes = [];
    this.solidMeshes = [];
    this.solidBoxes = []; // Exact 3D Box3 colliders for beds, tables, chairs, chests, stalls, barrels, etc.
    this.cameraOccluderMeshes = []; // Walls, ceilings, roofs, doors, terrain, furniture for spring-arm camera collision!
    this._raycaster = new THREE.Raycaster();
    this._down = new THREE.Vector3(0, -1, 0);
    this._up = new THREE.Vector3(0, 1, 0);
    this._lastDoorSide = {};

    // First-person camera anchor
    this.fpCamera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.12, 460);
    this.fpAnchor = new THREE.Object3D();
    this.fpAnchor.position.set(0, 1.52, 0.14);
    this.fpCamera.rotation.set(0, Math.PI, 0);
    this.fpAnchor.add(this.fpCamera);
    this.root.add(this.fpAnchor);

    this._bindInput();
  }

  _bindInput() {
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.code === 'Space' && this.active) {
        e.preventDefault();
        if (this.isGrounded) {
          this.velY = 5.65;
          this.isGrounded = false;
          this.actionAnimTimer = 0;
          this.playAnimation('Run', 0.08);
        }
      }
      this.keys[e.code] = true;
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });
    window.addEventListener('blur', () => {
      this.keys = {};
    });
  }

  async load(gltfLoader, scene, worldRoot, sharedPhysics = null) {
    if (sharedPhysics?.indexed) {
      this.physics = sharedPhysics;
      this.walkableMeshes = sharedPhysics.walkableMeshes;
      this.solidMeshes = sharedPhysics.solidMeshes;
      this.solidBoxes = sharedPhysics.solidBoxes;
      this.cameraOccluderMeshes = sharedPhysics.cameraOccluderMeshes;
    } else {
      this._indexWorldMeshes(worldRoot);
    }

    const gltf = await gltfLoader.loadAsync(this.modelUrl);
    this.model = gltf.scene;
    this.model.traverse((n) => {
      if (n.isMesh) {
        n.castShadow = true;
        n.receiveShadow = true;
        n.userData.agentId = 'player';
        n.userData.isPlayer = true;
        const mats = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
        const isBrowOrLash = /eyebrow|eyelash/i.test(n.name || '');
        const isHairPart = isBrowOrLash || /hair|braid|short0|bob0|long0|ponytail|blond/i.test(n.name || '');
        if (isHairPart) n.receiveShadow = false;
        for (const m of mats) {
          if (!m) continue;
          if (isHairPart || /hair|eyebrow|eyelash|braid|short0|blond/i.test(m.name || '')) {
            m.alphaTest = isBrowOrLash ? 0.15 : 0.26;
            m.transparent = false;
            m.depthWrite = true;
            m.side = THREE.DoubleSide;
          } else {
            m.transparent = false;
            m.depthWrite = true;
            m.alphaTest = 0;
            m.side = THREE.FrontSide;
          }
          if (/eye|high-poly|low-poly/i.test(n.name || '') && !isHairPart) {
            m.roughness = 0.14;
            m.metalness = 0.04;
          }
        }
      }
    });
    this.root.add(this.model);
    scene.add(this.root);

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) {
      const a = this.mixer.clipAction(clip);
      a.setLoop(THREE.LoopRepeat);
      this.actions[clip.name] = a;
    }
    this.facialLife = new FacialLifeController(this.model, 7.3);
    this.playAnimation('Idle', 0.0);
    this.seatOnGround();
    this.loaded = true;
  }

  _indexWorldMeshes(worldRoot) {
    this.walkableMeshes = [];
    this.solidMeshes = [];
    this.solidBoxes = [];
    this.cameraOccluderMeshes = [];
    if (!worldRoot) return;
    worldRoot.updateMatrixWorld(true);

    const WALKABLE_RE = /Terrain|Plaza|Cobble|Deck|InteriorFloor|Step|Stair|Ramp|Road|Bridge_Deck|Pier_Deck|Dais|Plinth|Foundation|RoyalCarpet|Tavern_Rug|Temple_Carpet|_Rug|Stables_Floor|Keep_PorchBase|Keep_ThroneStep|MeadHall_EntryStep|MeadHall_Base/i;
    const NON_BLOCKING_RE = /GrassTuft|Wildflower|Petal|Spark|Window|Flame|Fire$|Ember|Glow|Water|Sky|Canopy|Canopies|Blossom|Roof|Ridge|Awning|Banner|Ceiling|OverheadBridge|Header|UpperTimberTrim|FrameT|RoseWindow|Sun_|WarMap|Scroll|Tome|Carpet|Rug/i;
    const CAM_IGNORE_RE = /GrassTuft|Wildflower|Petal|Spark|Flame|Fire$|Ember|Glow|Water|Sky|Canopy|Canopies|Blossom|Sun_|Scroll|Tome|Carpet|Rug|Banner/i;
    const FURNITURE_BOX_RE = /Bed_|Table|Chair|Stool|Bench|Chest|Barrel|Crate|Stall|Cart|Counter|Oven|Anvil|Brazier|Bookshelf|Altar|Throne|MarketWell|Trough|Log|Haystack|Grindstone|Bellows|WeaponRack|StandingStone_|Boulder|Rock|Noticeboard|Trunk|Hearth|Cauldron|ChopBlock/i;

    worldRoot.traverse((obj) => {
      if (!obj.isMesh) return;
      const n = obj.name || '';
      // Camera spring-arm collides with ALL opaque architecture (walls, roofs, ceilings, floors, terrain, doors, furniture!)
      if (!CAM_IGNORE_RE.test(n)) {
        this.cameraOccluderMeshes.push(obj);
      }
      if (WALKABLE_RE.test(n)) {
        this.walkableMeshes.push(obj);
        return;
      }
      // Exclude hinged swinging door leaves/bands (handled dynamically by _isBlockedByClosedDoor)
      let isDoorChild = false;
      let cur = obj;
      while (cur) {
        if (/^Door_/i.test(cur.name || '')) { isDoorChild = true; break; }
        cur = cur.parent;
      }
      if (isDoorChild) return;
      if (NON_BLOCKING_RE.test(n)) return;

      // Every other physical 3D object (beds, tables, chairs, benches, chests, counters, stalls, barrels,
      // crates, ovens, anvils, braziers, bookshelves, altars, thrones, trees, walls, boulders) is SOLID!
      this.solidMeshes.push(obj);

      // Build tight 3D AABB colliders for furniture & solid props so player can NEVER clip into beds/tables/chests!
      if (FURNITURE_BOX_RE.test(n)) {
        const box = new THREE.Box3().setFromObject(obj);
        if (!box.isEmpty()) {
          const size = new THREE.Vector3();
          box.getSize(size);
          // Skip giant world meshes or tiny slivers
          if (size.x < 12 && size.z < 12 && size.y >= 0.12 && size.y < 10) {
            this.solidBoxes.push({ name: n, box });
          }
        }
      }
    });
  }

  seatOnGround() {
    if (!this.walkableMeshes.length) return;
    const origin = new THREE.Vector3(this.root.position.x, this.root.position.y + 3.0, this.root.position.z);
    this._raycaster.set(origin, this._down);
    this._raycaster.far = 10.0;
    const hits = this._raycaster.intersectObjects(this.walkableMeshes, false);
    if (hits.length > 0) {
      // Pick the highest walkable surface at or just below our feet (flush 0.000m boot-sole contact, ZERO floating!)
      const valid = hits.find((h) => h.point.y <= this.root.position.y + 1.2);
      if (valid) this.root.position.y = valid.point.y;
    }
  }

  resetToStonehenge() {
    this.root.position.copy(this.spawnPos);
    this.root.rotation.y = Math.atan2(48, 12);
    this.camYaw = this.root.rotation.y;
    this.camPitch = 0.28;
    this.gold = 55;
    this.inventory = ['Hearth Bread', 'Iron Dagger', 'Mountain Herbs'];
    this.currentDistrict = 'Western Ridge';
    this.lastSpeech = '';
    this.speechTimer = 0;
    this.seatOnGround();
    this.playAnimation('Idle', 0.15);
  }

  hydrateFromServer(p) {
    if (!p || typeof p !== 'object') return;
    if (typeof p.gold === 'number') this.gold = p.gold;
    if (Array.isArray(p.inventory)) this.inventory = [...p.inventory];
    if (Array.isArray(p.position) && p.position.length === 3 && p.position.every(Number.isFinite)) {
      this.root.position.set(p.position[0], p.position[1], p.position[2]);
    }
    if (typeof p.yaw === 'number' && Number.isFinite(p.yaw)) {
      this.root.rotation.y = p.yaw;
      this.camYaw = p.yaw;
    }
    if (p.currentDistrict) this.currentDistrict = p.currentDistrict;
    this.seatOnGround();
  }

  exportSnapshot() {
    return {
      position: [
        Math.round(this.root.position.x * 1000) / 1000,
        Math.round(this.root.position.y * 1000) / 1000,
        Math.round(this.root.position.z * 1000) / 1000,
      ],
      yaw: Math.round(this.root.rotation.y * 1000) / 1000,
      currentDistrict: this.currentDistrict,
      gold: this.gold,
      inventory: [...this.inventory],
    };
  }

  playAnimation(name, fade = 0.22) {
    const next = this.actions[name] || this.actions['Idle'];
    if (!next || this.currentAnim === name) return;
    const prev = this.currentAnim ? this.actions[this.currentAnim] : null;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && fade > 0) prev.crossFadeTo(next, fade, true);
    else if (prev) prev.stop();
    this.currentAnim = name;
  }

  playTemporaryAction(animName, duration = 1.4) {
    this.actionAnimTimer = duration;
    this.playAnimation(animName, 0.16);
  }

  speak(text, targetAgent = null) {
    this.lastSpeech = text;
    this.speechTimer = 8.5;
    if (targetAgent) {
      const dx = targetAgent.root.position.x - this.root.position.x;
      const dz = targetAgent.root.position.z - this.root.position.z;
      if (Math.hypot(dx, dz) > 0.1) this.root.rotation.y = Math.atan2(dx, dz);
    }
    this.playTemporaryAction('Talk', 2.4);
  }

  teleportTo(pos, yaw = null) {
    this.root.position.copy(pos);
    if (yaw !== null) {
      this.root.rotation.y = yaw;
      this.camYaw = yaw;
    }
    this.seatOnGround();
  }

  adjustCamera(deltaX, deltaY) {
    this.camYaw -= deltaX * 0.0055;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + deltaY * 0.0045, -0.35, 0.85);
  }

  zoomCamera(deltaY) {
    this.camDist = THREE.MathUtils.clamp(this.camDist + deltaY * 0.004, 2.2, 10.5);
  }

  _isBlockedByClosedDoor(curPos, nextPos, doors) {
    for (const dc of doors) {
      const openRatio = Math.abs(dc.currentAngle) / Math.max(0.05, Math.abs(dc.openAngle));
      if (openRatio >= 0.65) continue;
      const distNext = nextPos.distanceTo(dc.worldPos);
      const distCur = curPos.distanceTo(dc.worldPos);
      if (distNext < 0.92 && distNext < distCur) return true;
      // Also prevent crossing between outsidePos and insidePos while door is closed
      if (dc.outsidePos && dc.insidePos && distCur < 2.2) {
        const wasOut = curPos.distanceTo(dc.outsidePos) < curPos.distanceTo(dc.insidePos);
        const nowOut = nextPos.distanceTo(dc.outsidePos) < nextPos.distanceTo(dc.insidePos);
        if (wasOut !== nowOut) return true;
      }
    }
    return false;
  }

  _isBlockedBySolid(fromPos, candPos, dirVec, dist) {
    // 1. Exact 3D Capsule-vs-AABB check for all furniture & solid props (beds, tables, chairs, chests, counters, etc.)
    // Allows jumping cleanly ONTO low objects once feet rise above box.max.y - 0.14!
    const radius = 0.34;
    const feetY = candPos.y + 0.14;
    const headY = candPos.y + 1.68;
    for (const entry of this.solidBoxes) {
      const b = entry.box;
      if (headY < b.min.y || feetY > b.max.y) continue;
      const cx = THREE.MathUtils.clamp(candPos.x, b.min.x, b.max.x);
      const cz = THREE.MathUtils.clamp(candPos.z, b.min.z, b.max.z);
      const dCandSq = (candPos.x - cx) * (candPos.x - cx) + (candPos.z - cz) * (candPos.z - cz);
      if (dCandSq < radius * radius) {
        // Allow stepping OUT if somehow already overlapping, but NEVER allow stepping DEEPER into the object!
        const fx = THREE.MathUtils.clamp(fromPos.x, b.min.x, b.max.x);
        const fz = THREE.MathUtils.clamp(fromPos.z, b.min.z, b.max.z);
        const dFromSq = (fromPos.x - fx) * (fromPos.x - fx) + (fromPos.z - fz) * (fromPos.z - fz);
        if (dCandSq <= dFromSq + 1e-4) return true;
      }
    }

    // 2. Multi-height + whisker raycast for angled walls, towers, fences & architecture
    if (!this.solidMeshes.length) return false;
    const reach = dist + 0.42;
    const heights = [0.28, 0.72, 1.38];
    const angles = [0, 0.46, -0.46];
    const testDir = new THREE.Vector3();
    const origin = new THREE.Vector3();

    for (const h of heights) {
      origin.set(fromPos.x, fromPos.y + h, fromPos.z);
      for (const ang of angles) {
        if (ang === 0) {
          testDir.copy(dirVec);
        } else {
          const c = Math.cos(ang), s = Math.sin(ang);
          testDir.set(dirVec.x * c - dirVec.z * s, 0, dirVec.x * s + dirVec.z * c);
        }
        this._raycaster.set(origin, testDir);
        this._raycaster.far = ang === 0 ? reach : reach * 0.92;
        if (this._raycaster.intersectObjects(this.solidMeshes, false).length > 0) {
          return true;
        }
      }
    }
    return false;
  }

  _hasCeilingAbove(pos) {
    if (!this.solidMeshes.length) return false;
    this._raycaster.set(new THREE.Vector3(pos.x, pos.y + 1.1, pos.z), this._up);
    this._raycaster.far = 0.78;
    return this._raycaster.intersectObjects(this.solidMeshes, false).length > 0;
  }

  _sampleSupportY(x, curY, z, allowSolidTop = false) {
    const targets = allowSolidTop ? [...this.walkableMeshes, ...this.solidMeshes] : this.walkableMeshes;
    if (!targets.length) return curY;
    const origin = new THREE.Vector3(x, curY + 0.65, z);
    this._raycaster.set(origin, this._down);
    this._raycaster.far = 6.5;
    const hits = this._raycaster.intersectObjects(targets, false);
    const maxStepUp = this.isGrounded ? 0.44 : 0.25;
    for (const h of hits) {
      if (h.point.y <= curY + maxStepUp && h.point.y >= curY - 5.5) {
        return h.point.y;
      }
    }
    return null;
  }

  scanNearestInteractable(agents, doors, braziers, worldObjMgr = null) {
    const pos = this.root.position;
    let best = null;
    let bestScore = Infinity;
    let closestCitizen = null;
    let closestCitizenDist = Infinity;

    // 1. Nearby Citizens (Awake < 4.8m, Sleeping < 4.2m — press [E] to talk or gently wake!)
    for (const a of agents) {
      const d = pos.distanceTo(a.root.position);
      const sleeping = a.isSleeping ? a.isSleeping() : a.currentAnim === 'Sleep';
      const maxRange = sleeping ? 4.2 : 4.8;
      if (d < 5.4 && d < closestCitizenDist) {
        closestCitizenDist = d;
        closestCitizen = { agent: a, dist: d, sleeping };
      }
      if (d < maxRange) {
        const score = d * (sleeping ? 0.78 : 0.66);
        if (score < bestScore) {
          bestScore = score;
          best = {
            type: 'citizen',
            target: a,
            dist: d,
            sleeping,
            label: sleeping ? `Wake & Talk to ${a.name} (Sleeping)` : `Talk to ${a.name} (${a.role})`,
          };
        }
      }
    }
    this.nearestCitizen = closestCitizen;

    // 1b. Dynamic Physical World Objects (< 2.7m — lanterns, books, lutes, stew pots, bread, apples, daggers!)
    if (worldObjMgr) {
      for (const wo of worldObjMgr.getAllWorldObjects()) {
        const d = pos.distanceTo(wo.worldPos);
        if (d < 2.7) {
          const score = d * 0.64;
          if (score < bestScore) {
            bestScore = score;
            const info = worldObjMgr.getPromptAction(wo.data);
            best = {
              type: 'world_object',
              id: wo.id,
              target: wo.data,
              worldPos: wo.worldPos,
              objAction: info.action,
              dist: d,
              label: info.label,
            };
          }
        }
      }
    }

    // 2. Doors (< 2.55m)
    for (const dc of doors) {
      const d = pos.distanceTo(dc.worldPos);
      if (d < 2.55) {
        const isOpen = Math.abs(dc.currentAngle) / Math.max(0.05, Math.abs(dc.openAngle)) > 0.5;
        const score = d * 0.72;
        if (score < bestScore) {
          bestScore = score;
          best = { type: 'door', target: dc, dist: d, label: `${isOpen ? 'Close' : 'Open'} ${dc.label}` };
        }
      }
    }

    // 3. Braziers (< 2.7m)
    for (const br of braziers) {
      const d = pos.distanceTo(br.light.position);
      if (d < 2.7) {
        const score = d * 0.92;
        if (score < bestScore) {
          bestScore = score;
          best = { type: 'brazier', target: br, dist: d, label: `${br.lit ? 'Extinguish' : 'Light'} ${br.id.replace(/_/g, ' ')}` };
        }
      }
    }

    // 4. Smart Objects (< 3.2m)
    for (const [id, sm] of Object.entries(this.nav.smartObjects || {})) {
      if (id.startsWith('bed_') || id.startsWith('chest_')) continue;
      const node = this.nav.nodes[sm.waypoint];
      if (!node) continue;
      const d = pos.distanceTo(node);
      if (d < 3.2) {
        const score = d * 0.98;
        if (score < bestScore) {
          bestScore = score;
          if (id === 'town_noticeboard') {
            best = { type: 'noticeboard', id, target: sm, dist: d, label: 'Read / Pin Note on Town Noticeboard' };
          } else {
            best = { type: 'smart_object', id, target: sm, dist: d, label: `Interact: ${sm.label}` };
          }
        }
      }
    }

    this.nearbyInteractable = best;
    return best;
  }

  update(dt, agents, doors, braziers, worldObjMgr = null) {
    if (!this.loaded) return;
    if (this.facialLife) this.facialLife.restoreBeforeMixer();
    if (this.mixer) this.mixer.update(dt);
    if (this.speechTimer > 0) this.speechTimer = Math.max(0, this.speechTimer - dt);

    // Living Facial Life (blinking, lip-sync, warm expressions & eye contact with nearby citizens!)
    if (this.facialLife) {
      const lookTarget = this.talkingToAgent?.root?.position
        || (this.nearestCitizen && this.nearestCitizen.dist < 5.0 ? this.nearestCitizen.agent.root.position : null);
      this.facialLife.update(dt, {
        rootPos: this.root.position,
        rootYaw: this.root.rotation.y,
        isSleeping: false,
        isSpeaking: Boolean(this.lastSpeech && this.speechTimer > 0),
        currentAnim: this.currentAnim || 'Idle',
        emotionalState: { valence: 22, warmth: 68, calmness: 66 },
        lookTarget,
      });
    }

    // Update player's current district cleanly
    let bestDist = Infinity;
    for (const [id, sm] of Object.entries(this.nav.smartObjects || {})) {
      const n = this.nav.nodes[sm.waypoint];
      if (!n) continue;
      const d = n.distanceTo(this.root.position);
      if ((id.startsWith('bed_') || id.startsWith('chest_') || sm.indoor) && d > 2.5) continue;
      if (d < bestDist) {
        bestDist = d;
        this.currentDistrict = sm.district;
      }
    }

    if (!this.active) {
      if (this.actionAnimTimer > 0) {
        this.actionAnimTimer -= dt;
        if (this.actionAnimTimer <= 0) this.playAnimation('Idle', 0.25);
      }
      this.nearbyInteractable = null;
      return;
    }

    // Keyboard turning fallback (Q/R) in addition to smooth mouse drag
    if (this.keys['KeyQ']) this.camYaw += 1.9 * dt;
    if (this.keys['KeyR']) this.camYaw -= 1.9 * dt;

    // Movement vector relative to camera heading!
    let fwdInput = 0;
    let rightInput = 0;
    if (this.keys['KeyW'] || this.keys['ArrowUp']) fwdInput += 1;
    if (this.keys['KeyS'] || this.keys['ArrowDown']) fwdInput -= 1;
    if (this.keys['KeyD'] || this.keys['ArrowRight']) rightInput += 1;
    if (this.keys['KeyA'] || this.keys['ArrowLeft']) rightInput -= 1;

    const moving = fwdInput !== 0 || rightInput !== 0;
    if (moving) {
      this.actionAnimTimer = 0;
      const sprinting = Boolean(this.keys['ShiftLeft'] || this.keys['ShiftRight']);
      // Natural brisk adventurer walk (2.05 m/s) & athletic sprint (5.1 m/s) locked 1:1 to stride animation!
      const speed = sprinting ? 5.1 : 2.05;
      const startX = this.root.position.x;
      const startZ = this.root.position.z;

      // Forward direction on XZ plane: camera looks along (+sin(camYaw), +cos(camYaw))
      const fwdX = Math.sin(this.camYaw);
      const fwdZ = Math.cos(this.camYaw);
      const rightX = -fwdZ;
      const rightZ = fwdX;

      let mx = fwdX * fwdInput + rightX * rightInput;
      let mz = fwdZ * fwdInput + rightZ * rightInput;
      const mlen = Math.hypot(mx, mz) || 1;
      mx /= mlen; mz /= mlen;

      const stepDist = speed * dt;
      const curPos = this.root.position;
      const dirVec = new THREE.Vector3(mx, 0, mz);

      let moved = false;
      const tryMove = (dx, dz) => {
        const cand = new THREE.Vector3(curPos.x + dx, curPos.y, curPos.z + dz);
        // Clamp safely inside valley bounds
        if (Math.abs(cand.x) > 105 || cand.z < -125 || cand.z > 78) return false;
        const dLen = Math.hypot(dx, dz);
        if (dLen < 1e-5) return false;
        const stepDir = new THREE.Vector3(dx / dLen, 0, dz / dLen);
        if (this._isBlockedByClosedDoor(curPos, cand, doors)) return false;
        if (this._isBlockedBySolid(curPos, cand, stepDir, dLen)) return false;
        const groundY = this._sampleSupportY(cand.x, curPos.y, cand.z, true);
        if (groundY === null && this.isGrounded) return false;
        curPos.x = cand.x;
        curPos.z = cand.z;
        if (this.isGrounded && groundY !== null) {
          if (groundY < curPos.y - 0.42) {
            this.isGrounded = false;
            this.velY = 0;
          } else {
            curPos.y = THREE.MathUtils.lerp(curPos.y, groundY, Math.min(1, dt * 16));
          }
        }
        return true;
      };

      if (tryMove(mx * stepDist, mz * stepDist)) {
        moved = true;
      } else {
        // Smooth Skyrim wall-slide along X or Z independently!
        if (Math.abs(mx) > 0.1 && tryMove(mx * stepDist * 0.85, 0)) moved = true;
        else if (Math.abs(mz) > 0.1 && tryMove(0, mz * stepDist * 0.85)) moved = true;
      }

      // Soft personal space against citizens
      for (const a of agents) {
        if (a.isSleeping ? a.isSleeping() : a.currentAnim === 'Sleep') continue;
        const ox = curPos.x - a.root.position.x;
        const oz = curPos.z - a.root.position.z;
        const oy = Math.abs(curPos.y - a.root.position.y);
        const hd = Math.hypot(ox, oz);
        if (oy < 1.2 && hd > 0.02 && hd < 0.78) {
          const push = (0.78 - hd) * 0.5;
          curPos.x += (ox / hd) * push;
          curPos.z += (oz / hd) * push;
        }
      }

      // Rotate character smoothly toward travel direction
      const targetYaw = Math.atan2(mx, mz);
      let diff = targetYaw - this.root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.root.rotation.y += diff * Math.min(1, dt * 12);

      if (this.isGrounded) {
        const animName = moved ? (sprinting ? 'Run' : 'Walk') : 'Idle';
        this.playAnimation(animName, 0.20);
        if (moved && this.actions[animName]) {
          const actualSpd = Math.hypot(curPos.x - startX, curPos.z - startZ) / Math.max(dt, 0.001);
          const natSpd = sprinting ? 3.12 : 1.11;
          this.actions[animName].setEffectiveTimeScale(THREE.MathUtils.clamp(actualSpd / natSpd, 0.55, 1.85));
        }
      }

      // Detect entering a building through an open door so occupants notice the Traveler walking in!
      for (const dc of doors) {
        if (!dc.outsidePos || !dc.insidePos) continue;
        if (curPos.distanceTo(dc.worldPos) < 2.6) {
          const isInside = curPos.distanceTo(dc.insidePos) < curPos.distanceTo(dc.outsidePos);
          const prevInside = this._lastDoorSide[dc.id];
          if (prevInside === false && isInside && this.onDoorCrossed) {
            this.onDoorCrossed(this, dc);
          }
          this._lastDoorSide[dc.id] = isInside;
        }
      }
    } else if (this.isGrounded) {
      if (this.actionAnimTimer > 0) {
        this.actionAnimTimer -= dt;
        if (this.actionAnimTimer <= 0) this.playAnimation('Idle', 0.25);
      } else {
        this.playAnimation('Idle', 0.25);
      }
    }

    // Vertical Jump & Gravity Integration (Spacebar Jump + landing on floors or furniture tops!)
    if (!this.isGrounded) {
      const curPos = this.root.position;
      if (this.velY > 0 && this._hasCeilingAbove(curPos)) {
        this.velY = -0.5;
      }
      curPos.y += this.velY * dt;
      this.velY -= 15.8 * dt;
      const supportY = this._sampleSupportY(curPos.x, curPos.y, curPos.z, true);
      if (this.velY <= 0 && supportY !== null && curPos.y <= supportY + 0.04) {
        curPos.y = supportY;
        this.velY = 0;
        this.isGrounded = true;
        this.playAnimation(moving ? 'Walk' : 'Idle', 0.14);
      }
    }

    // Update contextual nearby interactable prompt
    this.scanNearestInteractable(agents, doors, braziers, worldObjMgr);
  }

  /**
   * AAA Spring-Arm Camera Collision:
   * Casts 5 whisker rays (center + 4 frustum-margin offsets) from lookTarget toward desiredCam
   * against all walls, ceilings, roofs, doors, terrain & solid props so nothing EVER blocks the view!
   */
  resolveCameraSpringArm(lookTarget, desiredCam, margin = 0.28, minDist = 0.42) {
    if (!this.cameraOccluderMeshes.length) return { pos: desiredCam.clone(), dist: lookTarget.distanceTo(desiredCam), blocked: false };
    const toCam = desiredCam.clone().sub(lookTarget);
    const fullDist = toCam.length();
    if (fullDist < 0.05) return { pos: desiredCam.clone(), dist: fullDist, blocked: false };
    const dir = toCam.clone().divideScalar(fullDist);

    // Build orthonormal basis around ray for 4 frustum-corner whisker probes (±0.17m)
    const upRef = Math.abs(dir.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(dir, upRef).normalize();
    const up = new THREE.Vector3().crossVectors(right, dir).normalize();
    const spread = 0.17;
    const offsets = [
      new THREE.Vector3(0, 0, 0),
      right.clone().multiplyScalar(spread),
      right.clone().multiplyScalar(-spread),
      up.clone().multiplyScalar(spread),
      up.clone().multiplyScalar(-spread),
    ];

    let minHit = fullDist + margin;
    let blocked = false;
    const probeOrigin = new THREE.Vector3();
    const probeDir = new THREE.Vector3();

    for (const off of offsets) {
      // Probe from lookTarget slightly offset toward desired corner so near-clip edges never poke through walls/ceilings
      probeOrigin.copy(lookTarget).addScaledVector(off, 0.35);
      probeDir.copy(desiredCam).add(off).sub(probeOrigin);
      const pLen = probeDir.length();
      if (pLen < 0.05) continue;
      probeDir.divideScalar(pLen);

      this._raycaster.set(probeOrigin, probeDir);
      this._raycaster.near = 0.04;
      this._raycaster.far = pLen + 0.12;
      const hits = this._raycaster.intersectObjects(this.cameraOccluderMeshes, false);
      if (hits.length > 0 && hits[0].distance < minHit) {
        minHit = hits[0].distance;
        blocked = true;
      }
    }

    const safeDist = blocked ? Math.max(minDist, minHit - margin) : fullDist;
    const safePos = lookTarget.clone().addScaledVector(dir, Math.min(fullDist, safeDist));
    return { pos: safePos, dist: Math.min(fullDist, safeDist), blocked };
  }

  updateCamera(camera, controls, dt) {
    if (!this.active || !this.loaded) return camera;
    if (this.firstPerson) {
      this.hideModelForCloseCam = false;
      this.root.rotation.y = this.camYaw;
      this.fpCamera.rotation.set(this.camPitch * 0.65, Math.PI, 0);
      this.fpCamera.aspect = window.innerWidth / window.innerHeight;
      this.fpCamera.updateProjectionMatrix();
      return this.fpCamera;
    }

    // Smooth 3rd-person Skyrim over-the-shoulder camera with real spring-arm anti-occlusion!
    const pos = this.root.position;
    const isIndoors = /Home|Tavern|Bakery|Temple|Keep|Jorrvaskr/i.test(this.currentDistrict || '');
    const targetDist = Math.min(this.camDist, isIndoors ? 3.1 : this.camDist);
    const lookTarget = new THREE.Vector3(pos.x, pos.y + 1.48, pos.z);
    const horiz = Math.cos(this.camPitch) * targetDist;
    const vert = Math.sin(this.camPitch) * targetDist + 0.42;
    // Slight over-right-shoulder Skyrim framing offset (auto-reduced in tight spaces)
    const shoulder = isIndoors ? 0.22 : 0.36;
    const rightX = -Math.cos(this.camYaw) * shoulder;
    const rightZ = Math.sin(this.camYaw) * shoulder;
    const idealDesired = new THREE.Vector3(
      pos.x - Math.sin(this.camYaw) * horiz + rightX,
      Math.max(pos.y + 0.35, pos.y + 1.38 + vert),
      pos.z - Math.cos(this.camYaw) * horiz + rightZ
    );

    const arm = this.resolveCameraSpringArm(lookTarget, idealDesired, 0.28, 0.38);
    // Fast pull-in when hitting a wall/ceiling/object so nothing ever clips across the screen; smooth ease-out when clear!
    const pullIn = arm.dist < this.currentCamDist;
    const speed = pullIn ? 28.0 : 7.5;
    this.currentCamDist = THREE.MathUtils.lerp(this.currentCamDist, arm.dist, Math.min(1, dt * speed));
    const dir = idealDesired.clone().sub(lookTarget).normalize();
    const finalCamPos = lookTarget.clone().addScaledVector(dir, Math.min(arm.dist, this.currentCamDist));

    // If pulled super close inside a tight corner (< 0.78m), hide Traveler mesh so own cloak/head never blocks the lens!
    this.hideModelForCloseCam = finalCamPos.distanceTo(lookTarget) < 0.78;

    camera.position.copy(finalCamPos);
    controls.target.lerp(lookTarget, Math.min(1, dt * 16));
    controls.update();
    return camera;
  }
}
