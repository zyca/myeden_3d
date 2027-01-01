import * as THREE from 'three';
import { FacialLifeController } from './FacialLife.js';

const EYE_W = 400;
const EYE_H = 225;

const WORK_OR_MEAL_TARGETS = new Set([
  'blacksmith_forge', 'sawmill_job', 'whiterun_stables', 'woods_camp', 'wheat_field', 'tundra_windmill',
  'fishing_pier', 'city_gate_post', 'keep_overlook', 'outer_watchtower', 'meadhall_yard', 'jorrvaskr_hall',
  'tavern_bar', 'tavern_firepit', 'sacred_tree_plaza', 'blossoming_temple', 'standing_stones', 'market_produce', 'market_bakery',
  'jarl_throne', 'keep_war_table', 'keep_feast_hall',
]);

const FOOD_TARGETS = new Set(['market_bakery', 'market_produce', 'tavern_firepit', 'tavern_bar', 'river_campfire', 'keep_feast_hall', 'jorrvaskr_hall']);

const INDOOR_SMART_TARGETS = new Set([
  'tavern_bar', 'market_bakery', 'blossoming_temple', 'jorrvaskr_hall', 'jarl_throne', 'keep_war_table', 'keep_feast_hall',
  'bed_ulfrik', 'bed_astrid', 'bed_alden', 'bed_soren', 'bed_freya', 'bed_balgruuf',
  'chest_ulfrik', 'chest_astrid', 'chest_alden', 'chest_soren', 'chest_freya', 'chest_balgruuf',
]);

const SCENIC_TARGETS = new Set([
  'cliff_vista', 'standing_stones', 'fishing_pier', 'woods_camp', 'wheat_field',
  'keep_overlook', 'outer_watchtower', 'tundra_stream_bridge', 'river_campfire', 'sacred_tree_plaza', 'blossoming_temple',
]);

const SERENE_TARGETS = new Set([
  'sacred_tree_plaza', 'blossoming_temple', 'cliff_vista', 'standing_stones',
]);

/**
 * Layer 1: Subconscious Body, Homeostatic Drives (+Boredom), Paid Work Shifts,
 * Multi-Round Conversation Turn-Taking, DMN Idle Trigger, REM Sleep Trigger,
 * 3D Carried Item Props, and 3D A* Locomotion.
 */
export class TownsfolkAgent {
  constructor(cfg, navGraph, callbacks = {}) {
    this.id = cfg.id;
    this.name = cfg.name;
    this.role = cfg.role;
    this.color = cfg.color;
    this.modelUrl = cfg.modelUrl;
    this.homeBed = cfg.homeBed;
    this.homeChest = cfg.homeChest;
    this.workplace = cfg.workplace;
    this.startNode = cfg.startNode;
    this.nav = navGraph;
    this.onWorkComplete = callbacks.onWorkComplete || null;
    this.onChestArrive = callbacks.onChestArrive || null;
    this.onDoorCrossed = callbacks.onDoorCrossed || null;
    this.onFixWorldProp = callbacks.onFixWorldProp || null;

    this.root = new THREE.Group();
    this.root.name = `Townsfolk_${this.id}`;
    this.root.userData.agentId = this.id;

    const startVec = navGraph.nodes[this.startNode] || new THREE.Vector3(0, 3.02, 0);
    this.root.position.copy(startVec);

    this.mixer = null;
    this.actions = {};
    this.currentAnim = null;
    this.model = null;
    this.facialLife = null;
    this.handRightBone = null;
    this.carriedPropMesh = null;
    this.weaponMeshes = [];
    this.bedTransform = null; // { pos: Vector3, yaw: number } extracted from actual 3D Bed_* in scene!
    this.currentSpeed = 0;
    this._groundTimer = 0;
    this._wallStuckTimer = 0;

    // Head-mounted Eye-Cam (far=440 so snowy peaks & sky dome never clip)
    this.eyeCamera = new THREE.PerspectiveCamera(66, EYE_W / EYE_H, 0.14, 440);
    this.eyeTarget = new THREE.WebGLRenderTarget(EYE_W, EYE_H, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    this._pixelBuf = new Uint8Array(EYE_W * EYE_H * 4);
    this._srgbLut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      const lin = (i / 255) * 1.45;
      const mapped = lin / (1.0 + lin * 0.42);
      this._srgbLut[i] = Math.min(255, Math.round(Math.pow(Math.max(0, mapped), 1 / 2.2) * 255));
    }
    this._canvas = document.createElement('canvas');
    this._canvas.width = EYE_W;
    this._canvas.height = EYE_H;
    this._ctx = this._canvas.getContext('2d');
    this.lastEyeDataUrl = null;

    this.resetState();
  }

  resetState() {
    const startVec = this.nav.nodes[this.startNode] || new THREE.Vector3(0, 3.02, 0);
    this.root.position.copy(startVec);
    // Orient naturally toward workplace facePos so nobody spawns staring at a blank wall!
    const wpObj = this.nav.smartObjects[this.workplace];
    if (wpObj?.facePos) {
      this.root.rotation.y = Math.atan2(wpObj.facePos[0] - startVec.x, wpObj.facePos[2] - startVec.z);
    } else {
      this.root.rotation.y = 0;
    }

    this.drives = {
      hunger: 18 + Math.random() * 18,
      sleepiness: 10 + Math.random() * 12,
      social: 24 + Math.random() * 20,
      duty: 54 + Math.random() * 16,
      curiosity: 30 + Math.random() * 22,
      boredom: 10 + Math.random() * 12,
    };

    this.gold = 40;
    this.inventory = [];
    this.homeName = '';
    this.homeStorage = [];
    this.workShiftsToday = 0;
    this.lifeStory = '';
    this.personality = '';
    this.age = 35;

    this.primaryGoal = {
      summary: `Begin morning shift at ${this.nav.smartObjects[this.workplace]?.label || this.workplace}`,
      steps: [{ action: 'goto_and_use', target: this.workplace, duration_sec: 24 + Math.round(Math.random() * 8) }],
      status: 'active',
    };
    this.interruptGoal = null;

    this.pathQueue = [];
    this.activeStep = null;
    this.stepPhase = 'idle'; // 'idle' | 'moving' | 'opening_door' | 'performing'
    this.performTimer = 0;
    this.facePos = null;
    this.openingDoor = null;
    this.doorOpenTimer = 0;
    this.doorWaitElapsed = 0;
    this.passingDoor = null;
    this.passingDoorEntering = false;
    this.pendingWorldFix = null; // { type: 'close_door' | 'relight_brazier', targetObj }
    this.envNoticeCooldown = {};

    // Cognitive State: 'subconscious' | 'conscious' | 'dmn' | 'rem_dreaming'
    this.cognitiveState = 'subconscious';
    this.emotion = 'Equanimous';
    this.emotionalState = {
      valence: 15,
      calmness: 62,
      warmth: 64,
      craving: 34,
      mood: 'Equanimous',
      moodCause: 'Settled in the rhythm of Whiterun',
    };
    this.baselineEmo = { valence: 15, calmness: 62, warmth: 64, craving: 34 };
    this.workingMemory = { activeThread: '', expectation: '', unresolvedTension: '' };
    this.isThinking = false;
    this.pendingTrigger = null;
    this.pendingSpeechIn = null;
    this.activeConversationId = null;
    this.conversationPartnerId = null;
    this.lastThoughtTime = 0;
    this.lastUrgentTriggerTime = 0;
    this.lastSocialDesireTime = 0;
    this.idleDmnTimer = 0;
    this.hasDreamedThisSleep = false;
    this.lastDreamDay = -1;
    this.sleepPosture = 'Sleep';       // 'Sleep' (supine/facing up) | 'SleepSideL' | 'SleepSideR'
    this.sleepTurnTimer = 18 + Math.random() * 14; // Real-time seconds between gentle overnight turns (~3-5 turns/night!)
    this.sittingOnBed = false;
    this.talkingToPlayer = false;
    this.playerTalkResumeTimer = 0;
    this.socialCooldown = {};
    this.lastSpeech = '';
    this.speechTimer = 0;

    this.thoughts = [];
    this.longTermMemories = [];
    this.dreams = [];
    this.ruminations = [];
    this.impressions = {};
    this.currentDistrict = this.nav.smartObjects[this.workplace]?.district || 'Plains District';

    if (this.actions['Idle']) this.playAnimation('Idle', 0.2);
  }

  hydrateFromServer(s, { restoreSpatial = false, allAgents = [] } = {}) {
    if (!s) return;
    if (typeof s.gold === 'number') this.gold = s.gold;
    if (Array.isArray(s.inventory)) this.inventory = [...s.inventory];
    if (s.homeName) this.homeName = s.homeName;
    if (s.homeChest) this.homeChest = s.homeChest;
    if (Array.isArray(s.homeStorage)) this.homeStorage = [...s.homeStorage];
    if (typeof s.workShiftsToday === 'number') this.workShiftsToday = s.workShiftsToday;
    if (Array.isArray(s.longTermMemories)) this.longTermMemories = [...s.longTermMemories];
    if (Array.isArray(s.dreams)) this.dreams = [...s.dreams];
    if (Array.isArray(s.ruminations)) this.ruminations = [...s.ruminations];
    if (s.impressions) this.impressions = { ...s.impressions };
    if (s.lifeStory) this.lifeStory = s.lifeStory;
    if (s.personality) this.personality = s.personality;
    if (s.age) this.age = s.age;
    if (s.baselineEmo && typeof s.baselineEmo === 'object') {
      this.baselineEmo = { ...this.baselineEmo, ...s.baselineEmo };
    }
    if (s.workingMemory && typeof s.workingMemory === 'object') {
      this.workingMemory = { ...this.workingMemory, ...s.workingMemory };
    }
    if (s.emotionalState && typeof s.emotionalState === 'object') {
      this.emotionalState = { ...this.emotionalState, ...s.emotionalState };
      if (this.emotionalState.mood) this.emotion = this.emotionalState.mood;
    }
    if (restoreSpatial) {
      if (Array.isArray(s.position) && s.position.length === 3 && s.position.every(Number.isFinite)) {
        this.root.position.set(s.position[0], s.position[1], s.position[2]);
      }
      if (typeof s.yaw === 'number' && Number.isFinite(s.yaw)) {
        this.root.rotation.y = s.yaw;
      }
      if (s.currentDistrict) this.currentDistrict = s.currentDistrict;
      if (s.drives && typeof s.drives === 'object') {
        this.drives = { ...this.drives, ...s.drives };
      }
      if (typeof s.hasDreamedThisSleep === 'boolean') {
        this.hasDreamedThisSleep = s.hasDreamedThisSleep;
      }
      if (Array.isArray(s.thoughts) && s.thoughts.length > 0) {
        this.thoughts = [...s.thoughts];
      }
      if (s.primaryGoal && typeof s.primaryGoal === 'object') {
        this.primaryGoal = {
          summary: s.primaryGoal.summary || this.primaryGoal?.summary,
          steps: Array.isArray(s.primaryGoal.steps) ? s.primaryGoal.steps.map((st) => ({ ...st })) : [],
          status: s.primaryGoal.status || 'active',
        };
      }
      if (s.interruptGoal && typeof s.interruptGoal === 'object') {
        this.interruptGoal = {
          summary: s.interruptGoal.summary || 'Conversation',
          steps: Array.isArray(s.interruptGoal.steps) ? s.interruptGoal.steps.map((st) => ({ ...st })) : [],
          status: s.interruptGoal.status || 'active',
        };
      } else {
        this.interruptGoal = null;
      }
      if (s.activeStep && typeof s.activeStep === 'object' && s.activeStep.target) {
        this.activeStep = { ...s.activeStep };
        this.stepPhase = s.stepPhase || 'performing';
        this.performTimer = typeof s.performTimer === 'number' ? s.performTimer : 10;
        if (this.stepPhase === 'moving') {
          // Rebuild smooth A* path from restored 3D position to saved target!
          const startNode = this.nav.nearestNodeId(this.root.position);
          const targetPerson = allAgents.find((a) => a.id === this.activeStep.target);
          const goalNode = this.activeStep.action === 'chat_with'
            ? (targetPerson ? this.nav.nearestNodeId(targetPerson.root.position) : null)
            : this.nav.smartObjects[this.activeStep.target]?.waypoint;
          this.pathQueue = (startNode && goalNode) ? this.nav.findPath(startNode, goalNode) : [];
        } else {
          const sm = this.nav.smartObjects[this.activeStep.target];
          if (sm?.facePos) this.facePos = new THREE.Vector3(...sm.facePos);
        }
      }
      if (s.currentAnim && this.actions[s.currentAnim]) {
        const initAnim = s.currentAnim === 'Sleep' ? this._pickInitialSleepPosture() : s.currentAnim;
        this.playAnimation(initAnim, 0.0);
        if (this.isSleeping() && this.bedTransform) {
          this.root.position.copy(this.bedTransform.pos);
          this.root.rotation.y = this.bedTransform.yaw;
        } else if (!this.isSleeping() && this.bedTransform?.box) {
          // Physical Bed Hygiene on Reload: never restore a standing citizen overlapping inside their own bed!
          const b = this.bedTransform.box;
          const p = this.root.position;
          if (p.x >= b.min.x - 0.32 && p.x <= b.max.x + 0.32 && p.z >= b.min.z - 0.32 && p.z <= b.max.z + 0.32 && Math.abs(p.y - b.min.y) < 1.2) {
            this.root.position.copy(this.bedTransform.bedsidePos);
          }
        }
      }
    }
    this._updateCarriedProp();
  }

  exportSnapshot() {
    return {
      position: [this.root.position.x, this.root.position.y, this.root.position.z],
      yaw: this.root.rotation.y,
      currentDistrict: this.currentDistrict,
      currentAnim: this.currentAnim || 'Idle',
      drives: { ...this.drives },
      emotionalState: this.emotionalState ? { ...this.emotionalState } : null,
      primaryGoal: this.primaryGoal ? {
        summary: this.primaryGoal.summary,
        status: this.primaryGoal.status,
        steps: (this.primaryGoal.steps || []).slice(0, 4),
      } : null,
      interruptGoal: this.interruptGoal ? {
        summary: this.interruptGoal.summary,
        status: this.interruptGoal.status,
        steps: (this.interruptGoal.steps || []).slice(0, 3),
      } : null,
      activeStep: this.activeStep ? { ...this.activeStep } : null,
      stepPhase: this.stepPhase,
      performTimer: this.performTimer,
      hasDreamedThisSleep: this.hasDreamedThisSleep,
    };
  }

  async load(gltfLoader, scene) {
    const gltf = await gltfLoader.loadAsync(this.modelUrl);
    this.model = gltf.scene;
    this.weaponMeshes = [];
    this.model.traverse((n) => {
      if (n.isMesh) {
        n.castShadow = true;
        n.receiveShadow = true;
        n.userData.agentId = this.id;
        if (/Guard_Sword|Guard_Scabbard/i.test(n.name || '')) {
          this.weaponMeshes.push(n);
        }
        // Enforce crisp OPAQUE depthWrite on skin, eyes & clothes, and alpha-cutout on hair/eyebrows/eyelashes!
        const mats = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
        const isBrowOrLash = /eyebrow|eyelash/i.test(n.name || '');
        const isHairPart = isBrowOrLash || /hair|braid|short0|bob0|long0|ponytail|blond/i.test(n.name || '');
        if (isHairPart) n.receiveShadow = false; // Prevents harsh black shadow-map acne patches on hair cards!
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
      if (/^hand_r$/i.test(n.name || '')) {
        this.handRightBone = n;
      }
    });
    this.root.add(this.model);
    scene.add(this.root);

    this.eyeAnchor = new THREE.Object3D();
    this.eyeAnchor.position.set(0, 1.56, 0.14);
    this.eyeCamera.rotation.set(-0.04, Math.PI, 0);
    this.eyeAnchor.add(this.eyeCamera);
    this.root.add(this.eyeAnchor);

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) {
      const a = this.mixer.clipAction(clip);
      a.setLoop(THREE.LoopRepeat);
      this.actions[clip.name] = a;
    }
    this.facialLife = new FacialLifeController(this.model);
    this.playAnimation('Idle', 0.0);
    this._updateCarriedProp();
  }

  seatOnGround(physics) {
    if (!physics?.indexed || this.isSleeping() || this.sittingOnBed) return;
    const gy = physics.sampleGroundY(this.root.position.x, this.root.position.y, this.root.position.z, { maxStepUp: 0.95 });
    if (gy !== null) this.root.position.y = gy;
  }

  /**
   * Visually attaches a 3D item prop onto the being's Hand_R bone matching what they carry!
   */
  _updateCarriedProp() {
    if (!this.handRightBone) return;
    if (this.carriedPropMesh) {
      this.handRightBone.remove(this.carriedPropMesh);
      this.carriedPropMesh = null;
    }
    const topItem = this.inventory[0];
    if (!topItem) return;

    let mesh = null;
    if (topItem.includes('Dagger') || topItem.includes('Horseshoe') || topItem.includes('Ingot')) {
      // Sculpted Medieval Blacksmith Hammer / Nordic Iron Dagger seated cleanly inside the palm!
      const g = new THREE.Group();
      const handle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.016, 0.30, 8),
        new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.85 })
      );
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(0.048, 0.056, 0.115),
        new THREE.MeshStandardMaterial({ color: 0x6e757e, metalness: 0.86, roughness: 0.34 })
      );
      head.position.set(0, 0.14, 0);
      g.add(handle, head);
      g.position.set(0, 0.04, -0.02);
      g.rotation.set(0.35, 0, 0.12);
      mesh = g;
    } else if (topItem.includes('Timber') || topItem.includes('Firewood')) {
      mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.34, 0.06),
        new THREE.MeshStandardMaterial({ color: 0x8d5b32, roughness: 0.88 })
      );
      mesh.position.set(0, 0.12, -0.05);
    } else if (topItem.includes('Bread') || topItem.includes('Wheat')) {
      mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xc98c3e, roughness: 0.85 })
      );
      mesh.scale.set(1.2, 0.7, 0.9);
      mesh.position.set(0, 0.08, -0.04);
    } else if (topItem.includes('Herbs') || topItem.includes('Salve')) {
      mesh = new THREE.Mesh(
        new THREE.ConeGeometry(0.07, 0.22, 8),
        new THREE.MeshStandardMaterial({ color: 0x3f8f54, roughness: 0.7 })
      );
      mesh.position.set(0, 0.10, -0.04);
    } else if (topItem.includes('Mead') || topItem.includes('Stew')) {
      mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.05, 0.14, 10),
        new THREE.MeshStandardMaterial({ color: 0x6b3e1f, roughness: 0.65 })
      );
      mesh.position.set(0, 0.09, -0.04);
    } else if (topItem.includes('Trout')) {
      mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0x7aa4b5, metalness: 0.3, roughness: 0.35 })
      );
      mesh.scale.set(0.7, 2.2, 0.45);
      mesh.position.set(0, 0.12, -0.04);
    } else {
      mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.11, 0.11),
        new THREE.MeshStandardMaterial({ color: 0x9b7346, roughness: 0.8 })
      );
      mesh.position.set(0, 0.08, -0.04);
    }
    this.carriedPropMesh = mesh;
    mesh.visible = !this.isSleeping();
    this.handRightBone.add(mesh);
  }

  isSleeping() {
    return this.currentAnim === 'Sleep' || this.currentAnim === 'SleepSideL' || this.currentAnim === 'SleepSideR';
  }

  _pickInitialSleepPosture() {
    const r = Math.random();
    const pref = r < 0.48 ? 'Sleep' : (r < 0.74 ? 'SleepSideL' : 'SleepSideR');
    return this.actions[pref] ? pref : 'Sleep';
  }

  _rollSleepingPosture() {
    const pool = ['Sleep', 'SleepSideL', 'SleepSideR'].filter((a) => this.actions[a] && a !== this.currentAnim);
    if (!pool.length) return;
    const next = pool[Math.floor(Math.random() * pool.length)];
    this.sleepPosture = next;
    // Slow, natural 1.35s crossfade as the sleeping citizen rolls gently onto their back or other side!
    this.playAnimation(next, 1.35);
  }

  beginPlayerConversation(playerPos) {
    this.talkingToPlayer = true;
    this.playerTalkResumeTimer = 0;
    this.conversationPartnerId = 'player';
    if (playerPos) this.facePos = playerPos.clone();
    if (!this.sittingOnBed && !this.isSleeping()) {
      this.playAnimation('Talk', 0.22);
    }
  }

  endPlayerConversation() {
    this.talkingToPlayer = false;
    this.playerTalkResumeTimer = 2.6;
    if (this.conversationPartnerId === 'player') this.conversationPartnerId = null;
  }

  wakeUpForConversation(faceWorldPos) {
    if (this.isSleeping()) {
      // Sit up naturally on the open edge of the bed (feet on open side, zero leg-through-mattress clipping!)
      this.sittingOnBed = Boolean(this.bedTransform?.sitPos);
      this.playAnimation(this.sittingOnBed ? 'Sit' : 'Idle', 0.38);
      if (this.sittingOnBed && this.bedTransform) {
        this.root.position.copy(this.bedTransform.sitPos);
        this.root.rotation.y = this.bedTransform.sitYaw;
      } else if (this.bedTransform?.bedsidePos) {
        this.root.position.copy(this.bedTransform.bedsidePos);
      }
      this.performTimer = 0;
      this.activeStep = null;
      this.stepPhase = 'idle';
      this.drives.sleepiness = Math.min(this.drives.sleepiness, 45);
      if (this.emotionalState?.mood?.startsWith('Dreaming')) {
        this.emotionalState.mood = 'Just Woke Up';
        this.emotion = 'Just Woke Up';
      }
    }
    if (faceWorldPos && !this.sittingOnBed) {
      this.facePos = faceWorldPos.clone();
      const dx = faceWorldPos.x - this.root.position.x;
      const dz = faceWorldPos.z - this.root.position.z;
      if (Math.hypot(dx, dz) > 0.1) this.root.rotation.y = Math.atan2(dx, dz);
    }
  }

  playAnimation(name, fade = 0.3) {
    const next = this.actions[name] || this.actions['Idle'];
    if (!next || this.currentAnim === name) return;
    const wasSleeping = this.isSleeping();
    const prev = this.currentAnim ? this.actions[this.currentAnim] : null;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && fade > 0) prev.crossFadeTo(next, fade, true);
    else if (prev) prev.stop();
    this.currentAnim = name;
    const asleep = this.isSleeping();
    if (asleep) {
      this.sittingOnBed = false;
    } else if (name !== 'Sit') {
      // Transitioning from sleeping or sitting on bed -> step cleanly onto the floor beside the bed!
      if ((wasSleeping || this.sittingOnBed) && this.bedTransform?.bedsidePos) {
        this.root.position.copy(this.bedTransform.bedsidePos);
      }
      this.sittingOnBed = false;
    }
    if (this.carriedPropMesh) this.carriedPropMesh.visible = !asleep;
    for (const wm of this.weaponMeshes) wm.visible = !asleep;
  }

  getActiveGoal() {
    return this.interruptGoal || this.primaryGoal;
  }

  update(dt, simHoursPerSec, gameHour, allAgents, simRunning, worldEnv = null) {
    if (this.facialLife) this.facialLife.restoreBeforeMixer();
    if (this.mixer) this.mixer.update(dt);
    if (this.speechTimer > 0) this.speechTimer = Math.max(0, this.speechTimer - dt);
    if (this.carriedPropMesh) {
      // Show carried tool/item cleanly when actively working or picking up (keeps walking/talking/idle hands 100% natural & clip-free!)
      this.carriedPropMesh.visible = (this.currentAnim === 'Work' || this.currentAnim === 'PickUp');
    }

    const physics = worldEnv?.physics || null;

    // Living Facial Life (blinking, lip-sync, mood expressions & eye-contact gaze — runs even when sim is paused!)
    if (this.facialLife) {
      let lookTarget = null;
      if (this.talkingToPlayer && worldEnv?.player?.loaded) {
        lookTarget = worldEnv.player.root.position;
      } else if (this.conversationPartnerId) {
        if (this.conversationPartnerId === 'player' && worldEnv?.player?.loaded) {
          lookTarget = worldEnv.player.root.position;
        } else {
          const partner = allAgents.find((a) => a.id === this.conversationPartnerId);
          if (partner) lookTarget = partner.root.position;
        }
      } else if (worldEnv?.player?.loaded && this.root.position.distanceTo(worldEnv.player.root.position) < 5.2 && !this.isSleeping()) {
        lookTarget = worldEnv.player.root.position;
      } else if (this.facePos && this.stepPhase === 'performing') {
        lookTarget = this.facePos;
      }
      this.facialLife.update(dt, {
        rootPos: this.root.position,
        rootYaw: this.root.rotation.y,
        isSleeping: this.isSleeping(),
        isSpeaking: Boolean(this.lastSpeech && this.speechTimer > 0),
        currentAnim: this.currentAnim || 'Idle',
        emotionalState: this.emotionalState,
        lookTarget,
      });
    }

    if (this.eyeAnchor) {
      const targetY = this.isSleeping() ? 0.84 : (this.currentAnim === 'Sit' ? 1.14 : 1.51);
      this.eyeAnchor.position.y = THREE.MathUtils.lerp(this.eyeAnchor.position.y, targetY, Math.min(1, dt * 6));
    }

    // Align sleeping body squarely down the middle of the bed (head on pillow, boots inside mattress!)
    if (this.isSleeping() && this.bedTransform) {
      this.root.position.lerp(this.bedTransform.pos, Math.min(1, dt * 6));
      this._lerpYaw(this.bedTransform.yaw, dt, 6.0);
    } else if (this.sittingOnBed && this.bedTransform?.sitPos) {
      // Keep woken citizen seated cleanly on the open edge of the mattress!
      this.root.position.lerp(this.bedTransform.sitPos, Math.min(1, dt * 8));
      this._lerpYaw(this.bedTransform.sitYaw, dt, 6.0);
    } else {
      // Solid Ground-Snapping for ALL awake citizens -> ZERO floating feet on hills, cobbles, stairs & floors!
      if (physics?.indexed) {
        this._groundTimer -= dt;
        if (this._groundTimer <= 0 || this.stepPhase === 'moving') {
          this._groundTimer = 0.08;
          const gy = physics.sampleGroundY(this.root.position.x, this.root.position.y, this.root.position.z, { maxStepUp: 0.65 });
          if (gy !== null) {
            this.root.position.y = THREE.MathUtils.lerp(this.root.position.y, gy, Math.min(1, dt * 18));
          }
        }
      }
      if (worldEnv?.bedColliders?.length) {
        // Real Solid Bed Physics for ALL awake/standing/walking citizens (NEVER stand inside a bed with overlapping legs!)
        const p = this.root.position;
        const margin = 0.34;
        for (const bc of worldEnv.bedColliders) {
          const b = bc.box;
          if (Math.abs(p.y - b.min.y) > 1.25) continue;
          if (p.x >= b.min.x - margin && p.x <= b.max.x + margin && p.z >= b.min.z - margin && p.z <= b.max.z + margin) {
            p.x = THREE.MathUtils.lerp(p.x, bc.bedsidePos.x, Math.min(1, dt * 14));
            p.z = THREE.MathUtils.lerp(p.z, bc.bedsidePos.z, Math.min(1, dt * 14));
          }
        }
      }
    }

    // Overnight natural turning even while sleeping peacefully (facing up ↔ left side ↔ right side, 3-5x/night!)
    if (this.isSleeping() && simRunning) {
      this.sleepTurnTimer -= dt;
      if (this.sleepTurnTimer <= 0) {
        this.sleepTurnTimer = 18 + Math.random() * 18;
        this._rollSleepingPosture();
      }
    }

    // Keep citizen politely stopped & facing The Traveler while player dialog is open (even if sim is paused or running!)
    if (this.talkingToPlayer && worldEnv?.player?.loaded) {
      const pPos = worldEnv.player.root.position;
      this.facePos = pPos.clone();
      const dx = pPos.x - this.root.position.x;
      const dz = pPos.z - this.root.position.z;
      const hd = Math.hypot(dx, dz);
      if (hd > 0.08) this._lerpYaw(Math.atan2(dx, dz), dt, 7.5);
      // Maintain respectful 1.25m face-to-face spacing (walled-checked so we never back up through a wall!)
      if (!this.sittingOnBed && !this.isSleeping() && hd > 0.05 && hd < 1.22) {
        const back = Math.min(1.4 * dt, (1.22 - hd) * 0.5);
        const bx = -(dx / hd) * back;
        const bz = -(dz / hd) * back;
        if (physics?.indexed) {
          physics.resolveAgentMove(this.root.position, bx, bz, worldEnv?.doors || [], { radius: 0.28 });
        } else {
          this.root.position.x += bx;
          this.root.position.z += bz;
        }
      }
      if (!this.sittingOnBed && !this.isSleeping() && (this.currentAnim === 'Walk' || this.currentAnim === 'Run')) {
        this.playAnimation('Talk', 0.22);
      }
    }

    if (!simRunning) return;

    // While actively conversing with the Player (or lingering briefly after closing dialog), PAUSE walking locomotion!
    if (this.talkingToPlayer || this.playerTalkResumeTimer > 0) {
      if (!this.talkingToPlayer) this.playerTalkResumeTimer = Math.max(0, this.playerTalkResumeTimer - dt);
      if (worldEnv?.player?.loaded) {
        const pPos = worldEnv.player.root.position;
        const dx = pPos.x - this.root.position.x;
        const dz = pPos.z - this.root.position.z;
        if (Math.hypot(dx, dz) > 0.08) this._lerpYaw(Math.atan2(dx, dz), dt, 6.5);
      }
      if (!this.sittingOnBed && !this.isSleeping() && (this.currentAnim === 'Walk' || this.currentAnim === 'Run')) {
        this.playAnimation(this.talkingToPlayer ? 'Talk' : 'Idle', 0.24);
      }
      return;
    }

    const doors = worldEnv?.doors || [];
    const braziers = worldEnv?.braziers || [];
    const dragonCtrl = worldEnv?.dragonCtrl || null;

    const dHours = dt * simHoursPerSec;
    const isNight = gameHour >= 21.5 || gameHour < 5.5;
    const isWorkHours = gameHour >= 7.5 && gameHour <= 16.5;

    const performingTarget = this.stepPhase === 'performing' ? this.activeStep?.target : null;
    const isSleeping = performingTarget && performingTarget.startsWith('bed_');
    const isEating = performingTarget && FOOD_TARGETS.has(performingTarget);
    const isWorking = performingTarget && WORK_OR_MEAL_TARGETS.has(performingTarget) && performingTarget !== 'tavern_firepit' && performingTarget !== 'keep_feast_hall';
    const isExploring = performingTarget && SCENIC_TARGETS.has(performingTarget);
    const isChatting = this.stepPhase === 'performing' && this.activeStep?.action === 'chat_with';

    if (!isSleeping && gameHour >= 6.0 && gameHour < 20.0) {
      this.hasDreamedThisSleep = false;
      if (this.emotionalState?.mood?.startsWith('Dreaming')) {
        const morningTone = this.emotionalState.mood.replace(/^Dreaming\s*·\s*/i, '').trim() || 'rested';
        this.emotionalState.mood = `Woke ${morningTone}`;
        this.emotion = this.emotionalState.mood;
      }
    }

    // 1. Update Homeostatic Drives (Basal sleep metabolism + real hunger/sleep curves!)
    const hungerRate = isEating ? -32 : (isSleeping ? 1.2 : 5.0);
    this.drives.hunger = THREE.MathUtils.clamp(this.drives.hunger + hungerRate * dHours, 0, 100);
    this.drives.sleepiness = THREE.MathUtils.clamp(
      this.drives.sleepiness + (isSleeping ? -22 : (isNight ? 18.0 : 3.6)) * dHours,
      0, 100
    );
    this.drives.social = THREE.MathUtils.clamp(this.drives.social + (isChatting ? -30 : 7.2) * dHours, 0, 100);
    this.drives.duty = THREE.MathUtils.clamp(
      this.drives.duty + (isWorking ? -16 : (isWorkHours && this.workShiftsToday < 2 ? 7.5 : -3.5)) * dHours,
      0, 100
    );
    this.drives.curiosity = THREE.MathUtils.clamp(
      this.drives.curiosity + (isExploring ? -28 : (gameHour < 11.5 ? 2.8 : 5.5)) * dHours,
      0, 100
    );
    this.drives.boredom = THREE.MathUtils.clamp(
      this.drives.boredom + (isWorking ? 8.0 : (isExploring ? -26.0 : (isChatting ? 6.0 : 2.5))) * dHours,
      0, 100
    );

    // 1b. Continuous Persistent Emotional Weather (心境 · Cetasika dynamics with Vāsanā homeostatic pull)
    const em = this.emotionalState;
    const base = this.baselineEmo || { valence: 15, calmness: 62, warmth: 64, craving: 34 };
    if (em) {
      const inSanctuary = performingTarget && SERENE_TARGETS.has(performingTarget);
      if (inSanctuary) {
        em.calmness += 6.5 * dHours;
        em.craving -= 5.0 * dHours;
        em.valence += 3.0 * dHours;
      }
      if (this.drives.hunger > 65 || this.drives.sleepiness > 75) {
        em.valence -= 13.0 * dHours;
        em.calmness -= 10.0 * dHours;
        em.craving += 8.0 * dHours;
      }
      if (isEating) {
        em.valence += 8.0 * dHours;
        em.calmness += 4.5 * dHours;
        em.craving -= 5.0 * dHours;
      }
      if (isChatting) {
        em.warmth += 7.0 * dHours;
        em.valence += 4.5 * dHours;
      } else {
        em.warmth -= 2.2 * dHours;
      }
      if (isSleeping) {
        em.calmness += 6.0 * dHours;
        em.craving -= 4.5 * dHours;
      }
      if (this.drives.boredom > 55 && !inSanctuary && !isSleeping) {
        em.craving += 5.5 * dHours;
        em.calmness -= 4.5 * dHours;
      }
      // Natural homeostatic elasticity toward each individual's Vāsanā temperament (prevents robotic 100/0 saturation!)
      em.valence += (base.valence - em.valence) * 0.16 * dHours;
      em.calmness += (base.calmness - em.calmness) * 0.18 * dHours;
      em.warmth += (base.warmth - em.warmth) * 0.15 * dHours;
      em.craving += (base.craving - em.craving) * 0.18 * dHours;
      em.valence = THREE.MathUtils.clamp(em.valence, -86, 84);
      em.calmness = THREE.MathUtils.clamp(em.calmness, 14, 86);
      em.warmth = THREE.MathUtils.clamp(em.warmth, 16, 88);
      em.craving = THREE.MathUtils.clamp(em.craving, 14, 86);
    }

    const nearestObj = this._findClosestSmartObject();
    if (nearestObj) this.currentDistrict = nearestObj.district;

    // 2. Subconscious Goal Execution (60 FPS, Zero LLM Calls!)
    const goal = this.getActiveGoal();
    if (!this.activeStep) {
      if (goal && goal.steps && goal.steps.length > 0) {
        this._startStep(goal.steps.shift(), allAgents);
      } else if (this.interruptGoal) {
        this.interruptGoal = null;
        this.activeConversationId = null;
        this.conversationPartnerId = null;
      } else {
        if (this.primaryGoal) this.primaryGoal.status = 'completed';
        this.playAnimation('Idle', 0.35);
        if (!this.isThinking && !this.pendingTrigger) {
          this._raiseTrigger('plan_completed', `Finished goal: "${this.primaryGoal?.summary || 'resting'}" — ready for a fresh objective`);
        }
      }
    }

    // 2a. Physical Door Opening State Machine (NEVER ghost through a closed door!)
    if (this.stepPhase === 'opening_door' && this.openingDoor) {
      const dc = this.openingDoor;
      const dx = dc.worldPos.x - this.root.position.x;
      const dz = dc.worldPos.z - this.root.position.z;
      if (Math.hypot(dx, dz) > 0.08) this._lerpYaw(Math.atan2(dx, dz), dt, 7.0);
      this.doorOpenTimer = Math.max(0, this.doorOpenTimer - dt);
      this.doorWaitElapsed += dt;
      // Keep this door (and paired Dragonsreach leaf) physically held open while stepping across!
      const holdUntil = performance.now() + 3600;
      dc.agentHoldUntil = Math.max(dc.agentHoldUntil || 0, holdUntil);
      dc.openedByAgentId = this.id;
      if (dc.pairDoor) {
        dc.pairDoor.agentHoldUntil = Math.max(dc.pairDoor.agentHoldUntil || 0, holdUntil);
        dc.pairDoor.openedByAgentId = this.id;
      }
      const openRatio = Math.abs(dc.currentAngle) / Math.max(0.05, Math.abs(dc.openAngle));
      if ((this.doorOpenTimer <= 0.05 && openRatio >= 0.74) || this.doorWaitElapsed > 1.75) {
        this.passingDoor = dc;
        this.openingDoor = null;
        this.doorWaitElapsed = 0;
        this.stepPhase = 'moving';
        this.playAnimation('Walk', 0.22);
      }
    }

    if (this.stepPhase === 'moving') {
      if (this.activeStep?.action === 'chat_with') {
        const other = allAgents.find((a) => a.id === this.activeStep.target);
        if (other && this.root.position.distanceTo(other.root.position) < 2.25) {
          this.pathQueue = [];
          this.facePos = other.root.position.clone();
          this.stepPhase = 'performing';
          this.performTimer = this.activeStep.duration_sec || 10;
          this.conversationPartnerId = other.id;
          this.playAnimation('Talk', 0.3);
          this._logSubconscious('arrived_and_performing', 'Talk', other.id, gameHour);
        }
      }

      if (this.pathQueue.length > 0) {
        const wp = this.pathQueue[0];
        const pos = this.root.position;

        // Check if stepping toward wp crosses a physical CLOSED door!
        let blockedByClosedDoor = null;
        for (const dc of doors) {
          if (dc === this.passingDoor || !dc.outsidePos || !dc.insidePos) continue;
          const distDoor = pos.distanceTo(dc.worldPos);
          if (distDoor > 2.45) continue;
          const dWpOut = wp.distanceTo(dc.outsidePos);
          const dWpIn = wp.distanceTo(dc.insidePos);
          const dMeOut = pos.distanceTo(dc.outsidePos);
          const dMeIn = pos.distanceTo(dc.insidePos);
          const crossingIn = dWpIn < 1.35 && dMeOut < dMeIn + 0.65;
          const crossingOut = dWpOut < 1.35 && dMeIn < dMeOut + 0.65;
          if (!crossingIn && !crossingOut) continue;

          const openRatio = Math.abs(dc.currentAngle) / Math.max(0.05, Math.abs(dc.openAngle));
          if (openRatio < 0.76) {
            // Stop cleanly at threshold (~1.28m from leaf) before reaching out to open!
            if (distDoor <= 1.55) {
              blockedByClosedDoor = dc;
              this.passingDoorEntering = crossingIn;
              break;
            }
          } else {
            // Door is already open — register passingDoor so we close it politely behind us!
            this.passingDoor = dc;
            this.passingDoorEntering = crossingIn;
            dc.agentHoldUntil = Math.max(dc.agentHoldUntil || 0, performance.now() + 2600);
          }
        }

        if (blockedByClosedDoor) {
          this.openingDoor = blockedByClosedDoor;
          this.doorOpenTimer = 0.72;
          this.doorWaitElapsed = 0;
          this.stepPhase = 'opening_door';
          blockedByClosedDoor.agentHoldUntil = performance.now() + 4200;
          blockedByClosedDoor.openedByAgentId = this.id;
          if (blockedByClosedDoor.pairDoor) {
            blockedByClosedDoor.pairDoor.agentHoldUntil = performance.now() + 4200;
            blockedByClosedDoor.pairDoor.openedByAgentId = this.id;
          }
          this.playAnimation(this.actions['OpenDoor'] ? 'OpenDoor' : 'PickUp', 0.16);
          this._logSubconscious('opened_door', 'OpenDoor', blockedByClosedDoor.id, gameHour);
        } else {
          const dx = wp.x - pos.x;
          const dy = wp.y - pos.y;
          const dz = wp.z - pos.z;
          const horizDist = Math.hypot(dx, dz);
          const dist = Math.hypot(dx, dy, dz);

          if (horizDist < 0.36 && Math.abs(dy) < 0.95) {
            this.pathQueue.shift();
            this._wallStuckTimer = 0;
          } else {
            // Natural human walking speed with smooth acceleration/deceleration + 1:1 stride-locked animation!
            const targetSpeed = this.drives.sleepiness > 82 ? 1.04 : (horizDist < 0.85 && this.pathQueue.length === 1 ? 0.92 : 1.38);
            this.currentSpeed = THREE.MathUtils.lerp(this.currentSpeed, targetSpeed, Math.min(1, dt * 4.5));
            const step = Math.min(Math.max(horizDist, 0.001), this.currentSpeed * dt);
            const stepX = (dx / Math.max(horizDist, 1e-4)) * step;
            const stepZ = (dz / Math.max(horizDist, 1e-4)) * step;

            let actualDx = stepX;
            let actualDz = stepZ;
            if (physics?.indexed) {
              const res = physics.resolveAgentMove(pos, stepX, stepZ, doors, { radius: 0.28, ignoreDoor: this.passingDoor });
              actualDx = res.actualDx;
              actualDz = res.actualDz;
              if (!res.moved) {
                this._wallStuckTimer += dt;
                if (this._wallStuckTimer > 1.35) {
                  // Gracefully advance or re-path around an unexpected obstacle instead of ever clipping a wall!
                  this._wallStuckTimer = 0;
                  if (this.pathQueue.length > 1) this.pathQueue.shift();
                }
              } else {
                this._wallStuckTimer = Math.max(0, this._wallStuckTimer - dt * 2.0);
              }
              const gy = physics.sampleGroundY(pos.x, pos.y, pos.z, { maxStepUp: 0.65 });
              if (gy !== null) {
                pos.y = THREE.MathUtils.lerp(pos.y, gy, Math.min(1, dt * 20));
              } else {
                pos.y += (dy / Math.max(dist, 1e-4)) * step;
              }
            } else {
              pos.x += stepX;
              pos.y += (dy / Math.max(dist, 1e-4)) * step;
              pos.z += stepZ;
            }

            // Wall-safe personal-space collision avoidance (NEVER pushes anyone into a wall!)
            for (const other of allAgents) {
              if (other.id === this.id || other.isSleeping()) continue;
              const ox = pos.x - other.root.position.x;
              const oz = pos.z - other.root.position.z;
              const oy = Math.abs(pos.y - other.root.position.y);
              const hd = Math.hypot(ox, oz);
              if (oy < 1.2 && hd > 0.02 && hd < 0.86) {
                const push = Math.min(0.42 * dt, (0.86 - hd) * 0.45);
                const px = (ox / hd) * push;
                const pz = (oz / hd) * push;
                if (physics?.indexed) physics.resolveAgentMove(pos, px, pz, doors, { radius: 0.28, ignoreDoor: this.passingDoor });
                else { pos.x += px; pos.z += pz; }
              }
            }
            // Wall-safe citizen-to-Player avoidance (NEVER walk through The Traveler OR get pushed through walls!)
            if (worldEnv?.player?.loaded) {
              const pp = worldEnv.player.root.position;
              const px = pos.x - pp.x;
              const pz = pos.z - pp.z;
              const py = Math.abs(pos.y - pp.y);
              const phd = Math.hypot(px, pz);
              if (py < 1.25 && phd > 0.01 && phd < 1.02) {
                const radialPush = (1.02 - phd) * 0.72;
                const nx = px / phd;
                const nz = pz / phd;
                const sx = nx * radialPush - nz * 0.38 * dt;
                const sz = nz * radialPush + nx * 0.38 * dt;
                if (physics?.indexed) physics.resolveAgentMove(pos, sx, sz, doors, { radius: 0.28, ignoreDoor: this.passingDoor });
                else { pos.x += sx; pos.z += sz; }
              }
            }

            const movedLen = Math.hypot(actualDx, actualDz);
            const actualSpeed = movedLen / Math.max(dt, 0.001);
            if (movedLen > 1e-4) {
              this._lerpYaw(Math.atan2(actualDx, actualDz), dt, 5.4);
              this.playAnimation('Walk', 0.26);
              if (this.actions['Walk']) {
                // Lock Walk cycle 1:1 to actual ground velocity (V8 biomechanical stride = 1.11 m/s -> ZERO skating!)
                this.actions['Walk'].setEffectiveTimeScale(THREE.MathUtils.clamp(actualSpeed / 1.11, 0.45, 1.55));
              }
            } else {
              this._lerpYaw(Math.atan2(dx, dz), dt, 4.5);
              this.playAnimation('Idle', 0.24);
            }
          }
        }
      } else if (this.stepPhase === 'moving') {
        this.stepPhase = 'performing';
        const rawDur = Number(this.activeStep?.duration_sec) || 20;
        const isBedStep = this.activeStep?.target?.startsWith('bed_');
        this.performTimer = isBedStep ? Math.min(36, Math.max(24, rawDur)) : Math.min(28, Math.max(14, rawDur));
        const sm = this.nav.smartObjects[this.activeStep?.target];
        if (sm?.facePos) this.facePos = new THREE.Vector3(...sm.facePos);
        let anim = this.activeStep?.action === 'chat_with' ? 'Talk' : (sm?.anim || 'Idle');
        if (anim === 'Sleep') {
          anim = this._pickInitialSleepPosture();
          this.sleepPosture = anim;
          this.sleepTurnTimer = 16 + Math.random() * 16;
        }
        this.playAnimation(anim, 0.35);
        this._logSubconscious('arrived_and_performing', anim, this.activeStep?.target, gameHour);
      }

      // Close passingDoor cleanly behind citizen once they have cleared the doorway!
      if (this.passingDoor) {
        const pd = this.passingDoor;
        const dClear = this.root.position.distanceTo(pd.worldPos);
        if (dClear < 1.50) {
          pd.agentHoldUntil = Math.max(pd.agentHoldUntil || 0, performance.now() + 1200);
          if (pd.pairDoor) pd.pairDoor.agentHoldUntil = Math.max(pd.pairDoor.agentHoldUntil || 0, performance.now() + 1200);
        } else {
          // Crossed cleanly! Notify room occupants if entering, and politely let the door close behind us!
          const someoneElseInDoor = allAgents.some((o) => o.id !== this.id && o.root.position.distanceTo(pd.worldPos) < 1.55);
          if (!someoneElseInDoor && pd.openedByAgentId === this.id) {
            pd.agentHoldUntil = 0;
            pd.openedByAgentId = null;
            if (pd.pairDoor) { pd.pairDoor.agentHoldUntil = 0; pd.pairDoor.openedByAgentId = null; }
          }
          if (this.passingDoorEntering && this.onDoorCrossed) {
            this.onDoorCrossed(this, pd);
          }
          this.passingDoor = null;
          this.passingDoorEntering = false;
        }
      }
    } else if (this.stepPhase === 'performing') {
      if (this.activeStep?.action === 'chat_with') {
        const other = allAgents.find((a) => a.id === this.activeStep.target);
        if (other) {
          this.facePos = other.root.position.clone();
          const dPartner = this.root.position.distanceTo(other.root.position);
          // Maintain comfortable 1.45m human conversational spacing (wall-safe so nobody backs into a wall!)
          if (dPartner > 0.05 && dPartner < 1.45) {
            const awayX = ((this.root.position.x - other.root.position.x) / dPartner) * Math.min(0.35, dt * 1.1);
            const awayZ = ((this.root.position.z - other.root.position.z) / dPartner) * Math.min(0.35, dt * 1.1);
            if (physics?.indexed) physics.resolveAgentMove(this.root.position, awayX, awayZ, doors, { radius: 0.28 });
            else { this.root.position.x += awayX; this.root.position.z += awayZ; }
          }
          // If partner walked far away (>6.5m) mid-chat, gracefully conclude chat instead of talking to thin air!
          if (dPartner > 6.5) {
            this.performTimer = 0;
          }
        }
      }
      if (this.facePos && !this.isSleeping()) {
        const dx = this.facePos.x - this.root.position.x;
        const dz = this.facePos.z - this.root.position.z;
        if (Math.hypot(dx, dz) > 0.1) this._lerpYaw(Math.atan2(dx, dz), dt, 4.5);
      }
      // Keep sleeping peacefully through the entire night until dawn (06:00+) and rested!
      if (isSleeping && (gameHour >= 21.0 || gameHour < 6.0 || this.drives.sleepiness > 18)) {
        this.performTimer = Math.max(this.performTimer, 4.0);
      } else {
        this.performTimer -= dt;
      }

      if (this.performTimer <= 0) {
        const finishedTarget = this.activeStep?.target;
        const finishedAction = this.activeStep?.action;
        this.activeStep = null;
        this.stepPhase = 'idle';

        // Paid Work Shift OR Customer Meal (server distinguishes owner/open-job vs patron!)
        if (finishedAction === 'goto_and_use' && finishedTarget && WORK_OR_MEAL_TARGETS.has(finishedTarget)) {
          if (this.onWorkComplete) this.onWorkComplete(this, finishedTarget);
        }
        // Physical Home Chest Interaction!
        if (finishedAction === 'goto_and_use' && finishedTarget === this.homeChest) {
          if (this.onChestArrive) this.onChestArrive(this);
        }
        if (finishedTarget && SCENIC_TARGETS.has(finishedTarget)) {
          this.drives.boredom = Math.max(0, this.drives.boredom - 35);
          this.drives.curiosity = Math.max(0, this.drives.curiosity - 30);
        }
      }
    }

    // 3. Attention Filter (色 → 受 Immediate Homeostatic Imperatives) + DMN + REM Sleep!
    if (!this.isThinking && !this.pendingTrigger) {
      // A) REM SLEEP DREAMING — strictly ONCE per night; never disturb sleep for hunger/boredom!
      if (isSleeping) {
        if (!this.hasDreamedThisSleep) {
          this.hasDreamedThisSleep = true;
          this._raiseTrigger('rem_sleep', 'Entered deep REM sleep—dreaming and condensing today’s memories');
        }
        return;
      }

      if (this.pendingSpeechIn) {
        this._raiseTrigger('heard_speech', `${this.pendingSpeechIn.fromName} spoke to you in conversation`);
        return;
      }

      const nowMs = performance.now();
      const canUrgent = nowMs - this.lastUrgentTriggerTime > 12000;
      const headingToFood = this.activeStep?.target && FOOD_TARGETS.has(this.activeStep.target);
      const headingToBed = this.activeStep?.target === this.homeBed;

      // IMMEDIATE HUNGER IMPERATIVE (never interrupt an active meal or bed rest)
      if (canUrgent && this.drives.hunger >= 66 && !isEating && !headingToFood && (!isNight || this.drives.sleepiness < 85)) {
        this.lastUrgentTriggerTime = nowMs;
        this._raiseTrigger('drive_urgent', `Very hungry (${Math.round(this.drives.hunger)}/100) — must eat food immediately or stop at tavern/bakery for a meal`);
        return;
      }
      // IMMEDIATE SLEEP IMPERATIVE (don't interrupt a quick meal in progress!)
      if (canUrgent && (this.drives.sleepiness >= 72 || (isNight && this.drives.sleepiness >= 45)) && !headingToBed && !isEating && !headingToFood) {
        this.lastUrgentTriggerTime = nowMs;
        this._raiseTrigger('drive_urgent', `Very sleepy (${Math.round(this.drives.sleepiness)}/100) — must go directly to ${this.homeBed} and sleep`);
        return;
      }
      if (canUrgent && this.drives.boredom > 74 && isWorking) {
        this.lastUrgentTriggerTime = nowMs;
        this._raiseTrigger('drive_urgent', 'Growing restless from working—time to chat with a neighbor, trade, check home, or explore');
        return;
      }
      // Proactive Social Desire (90s cooldown, daytime only, never interrupts walking home to bed!)
      if (canUrgent && !isNight && !headingToBed && !isChatting && !this.activeConversationId
          && this.drives.social >= 62 && this.drives.hunger < 62 && this.drives.sleepiness < 68
          && (nowMs - this.lastSocialDesireTime > 90000)) {
        this.lastSocialDesireTime = nowMs;
        this.lastUrgentTriggerTime = nowMs;
        this._raiseTrigger('social_desire', `In the mood for company (${Math.round(this.drives.social)}/100)—seek out someone in town to catch up, share an idea, or do something together`);
        return;
      }

      // Situational World-Awareness Sensors (NEVER passively ignore unusual scenes or people!)
      const nowEnv = performance.now();

      // 1) Door left wide open in the cold night (after 20:30 or before 05:30)
      if (isNight || gameHour >= 20.5) {
        for (const dc of doors) {
          if (!dc.manualOpen) continue;
          const dDoor = this.root.position.distanceTo(dc.worldPos);
          const cdKey = `door_${dc.id}`;
          if (dDoor < 7.5 && (nowEnv - (this.envNoticeCooldown[cdKey] || 0) > 65000)) {
            this.envNoticeCooldown[cdKey] = nowEnv;
            dc.manualOpen = false; // Physically shut the open night door!
            if (dc.pairDoor) dc.pairDoor.manualOpen = false;
            if (this.onFixWorldProp) this.onFixWorldProp(this, 'closed_night_door', dc.label);
            this.playAnimation(this.actions['OpenDoor'] ? 'OpenDoor' : 'PickUp', 0.2);
            this.facePos = dc.worldPos.clone();
            this._raiseTrigger('unusual_scene', `Cold night air was pouring through ${dc.label}, which had been left wide open—you just pulled it shut!`);
            return;
          }
        }
      }

      // 2) Extinguished street/plaza brazier after dusk (after 18:30 or before 06:00)
      if (gameHour >= 18.5 || gameHour < 6.0) {
        for (const br of braziers) {
          if (br.lit) continue;
          const dBr = this.root.position.distanceTo(br.light.position);
          const cdKey = `brazier_${br.id}`;
          if (dBr < 7.5 && (nowEnv - (this.envNoticeCooldown[cdKey] || 0) > 65000)) {
            this.envNoticeCooldown[cdKey] = nowEnv;
            br.lit = true; // Physically relight the cold brazier!
            if (this.onFixWorldProp) this.onFixWorldProp(this, 'relit_brazier', br.id.replace(/_/g, ' '));
            this.playAnimation('PickUp', 0.2);
            this.facePos = br.light.position.clone();
            this._raiseTrigger('unusual_scene', `Noticed ${br.id.replace(/_/g, ' ')} had gone dark and cold in the chill dusk—you stopped to relight the coals!`);
            return;
          }
        }
      }

      // 3) Neighbor visibly in distress (genuine hunger, heavy sorrow, or daytime exhaustion — NOT normal bedtime walk!)
      if (!isSleeping && !isChatting && !headingToBed && !this.activeConversationId) {
        for (const other of allAgents) {
          if (other.id === this.id || other.isSleeping()) continue;
          const d = this.root.position.distanceTo(other.root.position);
          const distressed = other.drives.hunger >= 74
            || (other.emotionalState?.valence ?? 0) <= -28
            || (!isNight && gameHour < 21.0 && other.drives.sleepiness >= 80);
          const cdKey = `distress_${other.id}`;
          if (distressed && d < 5.8 && (nowEnv - (this.envNoticeCooldown[cdKey] || 0) > 110000)) {
            this.envNoticeCooldown[cdKey] = nowEnv;
            this.socialCooldown[other.id] = nowEnv;
            this.conversationPartnerId = other.id;
            const reason = other.drives.hunger >= 74 ? 'visibly gaunt and hungry'
              : (other.emotionalState?.valence ?? 0) <= -28 ? `looking heavy-hearted (${other.emotionalState?.mood || 'troubled'})`
              : 'drooping with exhaustion in the middle of the day';
            this._raiseTrigger('neighbor_distress', `Noticed ${other.name} (${other.role}) ${d.toFixed(1)}m away ${reason}—react with genuine human care instead of walking past!`);
            return;
          }
        }
      }

      // Social proximity encounter (wider 6.8m neighbor awareness & 45s cooldown so acquaintances actually greet & talk!)
      if (!isSleeping && !isChatting && !this.activeConversationId) {
        const now = performance.now();
        // Also naturally notice The Traveler if they walk right up to us!
        const player = worldEnv?.player;
        if (player?.loaded) {
          const dp = this.root.position.distanceTo(player.root.position);
          const lastMetP = this.socialCooldown['player'] || 0;
          if (dp < 4.5 && now - lastMetP > 110000) {
            this.socialCooldown['player'] = now;
            this.facePos = player.root.position.clone();
            this.conversationPartnerId = 'player';
            this._raiseTrigger('social_encounter', `A cloaked Traveler (player, Visiting Adventurer) just walked up ${dp.toFixed(1)}m away—notice them and greet them naturally!`);
            return;
          }
        }
        for (const other of allAgents) {
          if (other.id === this.id || other.isSleeping() || other.activeConversationId) continue;
          const d = this.root.position.distanceTo(other.root.position);
          const lastMet = this.socialCooldown[other.id] || 0;
          if (d < 6.8 && now - lastMet > 45000) {
            this.socialCooldown[other.id] = now;
            other.socialCooldown[this.id] = now;
            this.conversationPartnerId = other.id;
            this._raiseTrigger('social_encounter', `Spotted ${other.name} (${other.role}) ${d.toFixed(1)}m away—greet them, exchange ideas, or build your acquaintance!`);
            return;
          }
        }
      }

      // B) DEFAULT MODE NETWORK (DMN): Quiet daytime idling / sitting / gazing triggers rumination & curiosity urges!
      const isQuietIdle = !isSleeping && !isChatting && ['Idle', 'Sit', 'Observe'].includes(this.currentAnim);
      if (isQuietIdle) {
        this.idleDmnTimer += dt;
        if (this.idleDmnTimer > 13.0) {
          this.idleDmnTimer = 0;
          this._raiseTrigger('dmn_idle', 'Quiet idle moment activating Default Mode Network');
          return;
        }
      } else {
        this.idleDmnTimer = Math.max(0, this.idleDmnTimer - dt * 0.4);
      }
    }
  }

  _startStep(step, allAgents) {
    // Normalize goto_and_use targeting a person into chat_with
    const targetPerson = allAgents.find((a) => a.id === step.target);
    const normalizedStep = targetPerson ? { ...step, action: 'chat_with' } : step;
    this.activeStep = normalizedStep;
    this.facePos = null;
    const startNode = this.nav.nearestNodeId(this.root.position);

    let goalNode = null;
    if (normalizedStep.action === 'chat_with') {
      if (targetPerson) {
        goalNode = this.nav.nearestNodeId(targetPerson.root.position);
        this.conversationPartnerId = targetPerson.id;
      }
    } else if (this.nav.smartObjects[normalizedStep.target]) {
      goalNode = this.nav.smartObjects[normalizedStep.target].waypoint;
    }

    if (goalNode && startNode) {
      this.pathQueue = this.nav.findPath(startNode, goalNode);
      this.stepPhase = 'moving';
      this._logSubconscious('departed', normalizedStep.action, normalizedStep.target);
    } else {
      this.pathQueue = [];
      this.stepPhase = 'performing';
      this.performTimer = 8;
    }
  }

  _logSubconscious(phase, action, target, gameHour = null) {
    const timeLabel = gameHour !== null
      ? `${String(Math.floor(gameHour) % 24).padStart(2, '0')}:${String(Math.floor((gameHour % 1) * 60)).padStart(2, '0')}`
      : '';
    fetch('/api/whiterun/log_activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentId: this.id,
        phase,
        action,
        target,
        district: this.currentDistrict,
        timeLabel,
        drives: this.drives,
      }),
    }).catch(() => {});
  }

  _raiseTrigger(type, description) {
    this.pendingTrigger = { type, description, raisedAt: performance.now() };
  }

  _pickVariedFallbackTarget() {
    const options = this.workShiftsToday >= 2
      ? ['cliff_vista', 'market_produce', 'tavern_firepit', 'standing_stones', 'fishing_pier', this.homeChest, 'sawmill_job']
      : [this.workplace, 'sawmill_job', 'market_produce', 'cliff_vista'];
    return options[Math.floor(Math.random() * options.length)];
  }

  applyConsciousDecision(decision, allAgents, player = null) {
    this.pendingTrigger = null;
    if (decision.emotionalState && typeof decision.emotionalState === 'object') {
      this.emotionalState = { ...this.emotionalState, ...decision.emotionalState };
    }
    if (decision.workingMemory && typeof decision.workingMemory === 'object') {
      this.workingMemory = { ...this.workingMemory, ...decision.workingMemory };
    }
    this.emotion = this.emotionalState?.mood || decision.emotion || this.emotion;
    if (typeof decision.gold === 'number') this.gold = decision.gold;
    if (Array.isArray(decision.inventory)) {
      this.inventory = [...decision.inventory];
      this._updateCarriedProp();
    }
    if (Array.isArray(decision.homeStorage)) this.homeStorage = [...decision.homeStorage];
    if (typeof decision.workShiftsToday === 'number') this.workShiftsToday = decision.workShiftsToday;
    // CRITICAL: Actually reduce bodily hunger when food was eaten via eat_item!
    if (typeof decision.hungerRestored === 'number' && decision.hungerRestored > 0) {
      this.drives.hunger = Math.max(0, this.drives.hunger - decision.hungerRestored);
    }
    if (decision.longTermMemories) this.longTermMemories = decision.longTermMemories;
    if (decision.dreams) this.dreams = decision.dreams;
    if (decision.ruminations) this.ruminations = decision.ruminations;
    if (decision.impressions) this.impressions = decision.impressions;

    this.thoughts.unshift(decision);
    if (this.thoughts.length > 24) this.thoughts.pop();

    const conv = decision.conversation;
    const convEnded = Boolean(decision.end_conversation || conv?.ended);

    // Handle multi-round speech handoff cleanly (strict turn-taking, no infinite loops!)
    if (decision.speech && decision.speech.trim()) {
      this.lastSpeech = decision.speech.trim();
      this.speechTimer = 9.0;

      // Physical Earshot Rule: only deliver spoken words to a partner who is actually within earshot (< 9.5m)!
      let partner = null;
      const targetPartnerId = conv?.partnerId || this.conversationPartnerId;
      if (targetPartnerId === 'player' && player?.loaded) {
        // Citizen is speaking directly to The Traveler (player-controlled)!
        this.facePos = player.root.position.clone();
        this.activeConversationId = convEnded ? null : (conv?.id || this.activeConversationId);
        this.conversationPartnerId = convEnded ? null : 'player';
        // Stay sitting naturally on the edge of the bed if woken in bed, otherwise use Talk animation!
        if (!this.sittingOnBed) this.playAnimation('Talk', 0.22);
        if (!convEnded) {
          this.stepPhase = 'performing';
          this.performTimer = Math.max(this.performTimer || 0, 12);
        }
      } else {
        if (targetPartnerId) {
          const cand = allAgents.find((a) => a.id === targetPartnerId && !a.isSleeping());
          if (cand && this.root.position.distanceTo(cand.root.position) < 9.5) partner = cand;
        }
        if (!partner) {
          let bestD = 8.5;
          for (const other of allAgents) {
            if (other.id === this.id || other.isSleeping()) continue;
            const d = this.root.position.distanceTo(other.root.position);
            if (d < bestD) { bestD = d; partner = other; }
          }
        }

        if (partner && !convEnded) {
          this.activeConversationId = conv?.id || this.activeConversationId;
          this.conversationPartnerId = partner.id;
          // Turn speaker & partner toward each other so neither speaks to empty air or walls!
          this.facePos = partner.root.position.clone();
          partner.facePos = this.root.position.clone();
          partner.activeConversationId = this.activeConversationId;
          partner.conversationPartnerId = this.id;
          partner.pendingSpeechIn = {
            fromId: this.id,
            fromName: this.name,
            text: this.lastSpeech,
            conversationId: this.activeConversationId,
          };
        } else if (partner && convEnded) {
          // Farewell delivered! End conversation cleanly on BOTH sides and set cooldown
          const now = performance.now();
          this.socialCooldown[partner.id] = now;
          partner.socialCooldown[this.id] = now;
          this.activeConversationId = null;
          this.conversationPartnerId = null;
          partner.activeConversationId = null;
          partner.conversationPartnerId = null;
          partner.pendingSpeechIn = null;
          if (partner.interruptGoal) partner.interruptGoal = null;
        }
      }
    } else if (convEnded) {
      this.activeConversationId = null;
      this.conversationPartnerId = null;
    }

    const mode = decision.goal_mode || 'NEW_GOAL';
    const steps = (decision.plan && decision.plan.length > 0) ? decision.plan : [];

    if (mode === 'PAUSE_FOR_CHAT' && steps.length > 0 && !convEnded) {
      if (this.activeStep && this.primaryGoal) this.primaryGoal.steps.unshift(this.activeStep);
      this.interruptGoal = { summary: decision.goal_summary || 'Conversation', steps, status: 'active' };
      this.activeStep = null;
      this.stepPhase = 'idle';
    } else if (mode === 'NEW_GOAL' || convEnded || !this.primaryGoal || this.primaryGoal.status === 'completed') {
      const fallbackStep = steps.length > 0
        ? steps
        : [{ action: 'goto_and_use', target: this._pickVariedFallbackTarget(), duration_sec: 14 }];
      this.interruptGoal = null;
      this.primaryGoal = {
        summary: decision.goal_summary || 'Going about daily life in Whiterun',
        steps: fallbackStep,
        status: 'active',
      };
      this.activeStep = null;
      this.stepPhase = 'idle';
      this.drives.boredom = Math.max(0, this.drives.boredom - 18);
    } else {
      if (this.primaryGoal && (!this.primaryGoal.steps || this.primaryGoal.steps.length === 0) && !this.activeStep) {
        const contStep = steps[0] || { action: 'goto_and_use', target: this._pickVariedFallbackTarget(), duration_sec: 15 };
        this.primaryGoal.steps = [contStep];
        this.primaryGoal.status = 'active';
      }
    }
  }

  applyDmnRumination(dmn, allAgents) {
    this.pendingTrigger = null;
    if (dmn.emotionalState && typeof dmn.emotionalState === 'object') {
      this.emotionalState = { ...this.emotionalState, ...dmn.emotionalState };
    }
    if (dmn.workingMemory && typeof dmn.workingMemory === 'object') {
      this.workingMemory = { ...this.workingMemory, ...dmn.workingMemory };
    }
    this.emotion = this.emotionalState?.mood || dmn.emotion || 'reflective';
    if (dmn.ruminations) this.ruminations = dmn.ruminations;
    this.thoughts.unshift({
      mode: 'dmn',
      step: 'DMN',
      timeLabel: dmn.timeLabel,
      emotion: this.emotionalState?.mood || dmn.emotion,
      emotionalState: this.emotionalState ? { ...this.emotionalState } : null,
      visual_observation: `Recalled memory: “${dmn.recalled_memory || ''}”`,
      inner_thought: dmn.rumination,
      goal_mode: dmn.spontaneous_urge?.target ? 'DMN URGE' : 'RUMINATING',
    });

    const urgeTarget = dmn.spontaneous_urge?.target;
    if (urgeTarget && (this.nav.smartObjects[urgeTarget] || allAgents.some((a) => a.id === urgeTarget))) {
      const isPerson = allAgents.some((a) => a.id === urgeTarget);
      this.primaryGoal = {
        summary: dmn.spontaneous_urge.summary || `Follow curiosity toward ${urgeTarget}`,
        steps: [{ action: isPerson ? 'chat_with' : 'goto_and_use', target: urgeTarget, duration_sec: 14 }],
        status: 'active',
      };
      this.activeStep = null;
      this.stepPhase = 'idle';
      this.drives.boredom = Math.max(0, this.drives.boredom - 20);
    }
  }

  applySleepDream(dreamRes) {
    this.pendingTrigger = null;
    this.hasDreamedThisSleep = true;
    if (dreamRes.emotionalState && typeof dreamRes.emotionalState === 'object') {
      this.emotionalState = { ...this.emotionalState, ...dreamRes.emotionalState };
    }
    if (dreamRes.dreams) this.dreams = dreamRes.dreams;
    if (dreamRes.longTermMemories) this.longTermMemories = dreamRes.longTermMemories;
    this.workShiftsToday = 0;
    if (dreamRes.dream) {
      this.emotion = this.emotionalState?.mood || dreamRes.dream.mood || 'rested';
      this.thoughts.unshift({
        mode: 'dream',
        step: 'REM',
        timeLabel: dreamRes.dream.time,
        emotion: this.emotionalState?.mood || 'dreaming',
        emotionalState: this.emotionalState ? { ...this.emotionalState } : null,
        visual_observation: `REM Sleep Dream: “${dreamRes.dream.title}”`,
        inner_thought: dreamRes.dream.summary,
        goal_mode: 'CONSOLIDATED',
      });
    }
  }

  _lerpYaw(targetYaw, dt, speed) {
    let diff = targetYaw - this.root.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.root.rotation.y += diff * Math.min(1, dt * speed);
  }

  _findClosestSmartObject() {
    let best = null;
    let bestD = Infinity;
    for (const [id, sm] of Object.entries(this.nav.smartObjects)) {
      const v = this.nav.nodes[sm.waypoint];
      if (!v) continue;
      const d = v.distanceTo(this.root.position);
      // Indoor objects (beds, chests, interiors) ONLY match when citizen is actually inside that room (< 2.5m)!
      if ((INDOOR_SMART_TARGETS.has(id) || sm.indoor) && d > 2.5) continue;
      if (d < bestD) {
        bestD = d;
        best = sm;
      }
    }
    return best;
  }

  captureEyeView(renderer, scene) {
    this.root.updateMatrixWorld(true);
    const prevVis = this.model ? this.model.visible : true;
    if (this.model) this.model.visible = false;

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.eyeTarget);
    renderer.render(scene, this.eyeCamera);
    renderer.readRenderTargetPixels(this.eyeTarget, 0, 0, EYE_W, EYE_H, this._pixelBuf);
    renderer.setRenderTarget(prevTarget);

    if (this.model) this.model.visible = prevVis;

    const imgData = this._ctx.createImageData(EYE_W, EYE_H);
    const dst = imgData.data;
    const lut = this._srgbLut;
    const rowBytes = EYE_W * 4;
    for (let y = 0; y < EYE_H; y++) {
      const srcRow = (EYE_H - 1 - y) * rowBytes;
      const dstRow = y * rowBytes;
      for (let x = 0; x < rowBytes; x += 4) {
        dst[dstRow + x] = lut[this._pixelBuf[srcRow + x]];
        dst[dstRow + x + 1] = lut[this._pixelBuf[srcRow + x + 1]];
        dst[dstRow + x + 2] = lut[this._pixelBuf[srcRow + x + 2]];
        dst[dstRow + x + 3] = 255;
      }
    }
    this._ctx.putImageData(imgData, 0, 0);
    this.lastEyeDataUrl = this._canvas.toDataURL('image/jpeg', 0.72);
    return this.lastEyeDataUrl;
  }

  describeEmbodiedState(gameHour = 12) {
    const bedNode = this.nav.nodes[this.nav.smartObjects[this.homeBed]?.waypoint];
    const chestNode = this.nav.nodes[this.nav.smartObjects[this.homeChest]?.waypoint];
    const wpNode = this.nav.nodes[this.nav.smartObjects[this.workplace]?.waypoint];
    const inOwnHome = Boolean(
      (bedNode && this.root.position.distanceTo(bedNode) < 6.2)
      || (chestNode && this.root.position.distanceTo(chestNode) < 6.2)
      || (this.id === 'balgruuf' && this.currentDistrict === 'Dragonsreach Keep')
      || (this.id === 'freya' && this.currentDistrict === 'Bannered Tavern')
    );
    const inOwnWorkplace = Boolean(wpNode && this.root.position.distanceTo(wpNode) < 4.5);
    return { inOwnHome, inOwnWorkplace, hour: gameHour };
  }

  describeNearbyPeople(allAgents, player = null) {
    const out = [];
    if (player?.loaded) {
      const dp = this.root.position.distanceTo(player.root.position);
      if (dp < 16.0) {
        out.push(`${player.name} (player, ${player.role}): ${dp.toFixed(1)}m away, carrying [${player.inventory.join(', ') || 'nothing'}], purse ${player.gold}g, currently ${player.currentAnim || 'Idle'} (visiting Whiterun)`);
      }
    }
    for (const other of allAgents) {
      if (other.id === this.id) continue;
      const d = this.root.position.distanceTo(other.root.position);
      if (d < 16.0) {
        out.push(`${other.name} (${other.id}, ${other.role}): ${d.toFixed(1)}m away, carrying [${other.inventory.join(', ') || 'nothing'}], currently ${other.currentAnim || 'Idle'} (${other.getActiveGoal()?.summary || 'wandering'})`);
      }
    }
    return out;
  }
}
