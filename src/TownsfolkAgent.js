import * as THREE from 'three';

const EYE_W = 640;
const EYE_H = 360;

const WORK_OR_MEAL_TARGETS = new Set([
  'blacksmith_forge', 'sawmill_job', 'whiterun_stables', 'woods_camp', 'wheat_field', 'tundra_windmill',
  'fishing_pier', 'city_gate_post', 'keep_overlook', 'outer_watchtower', 'meadhall_yard',
  'tavern_bar', 'tavern_firepit', 'sacred_tree_plaza', 'standing_stones', 'market_produce', 'market_bakery',
  'jarl_throne', 'keep_war_table', 'keep_feast_hall',
]);

const FOOD_TARGETS = new Set(['market_bakery', 'market_produce', 'tavern_firepit', 'tavern_bar', 'river_campfire', 'keep_feast_hall']);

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

    this.root = new THREE.Group();
    this.root.name = `Townsfolk_${this.id}`;
    this.root.userData.agentId = this.id;

    const startVec = navGraph.nodes[this.startNode] || new THREE.Vector3(0, 3.02, 0);
    this.root.position.copy(startVec);

    this.mixer = null;
    this.actions = {};
    this.currentAnim = null;
    this.model = null;
    this.handRightBone = null;
    this.carriedPropMesh = null;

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
    this.stepPhase = 'idle';
    this.performTimer = 0;
    this.facePos = null;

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
    this.isThinking = false;
    this.pendingTrigger = null;
    this.pendingSpeechIn = null;
    this.activeConversationId = null;
    this.conversationPartnerId = null;
    this.lastThoughtTime = 0;
    this.lastUrgentTriggerTime = 0;
    this.idleDmnTimer = 0;
    this.hasDreamedThisSleep = false;
    this.lastDreamDay = -1;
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
        this.playAnimation(s.currentAnim, 0.0);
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
    this.model.traverse((n) => {
      if (n.isMesh) {
        n.castShadow = true;
        n.receiveShadow = true;
        n.userData.agentId = this.id;
      }
      if (n.name === 'Hand_R' || (n.isBone && n.name === 'Hand_R')) {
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
    this.playAnimation('Idle', 0.0);
    this._updateCarriedProp();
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
      mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 0.36, 0.025),
        new THREE.MeshStandardMaterial({ color: 0xb8c2cc, metalness: 0.85, roughness: 0.25 })
      );
      mesh.position.set(0, 0.14, -0.05);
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
    this.handRightBone.add(mesh);
  }

  playAnimation(name, fade = 0.3) {
    const next = this.actions[name] || this.actions['Idle'];
    if (!next || this.currentAnim === name) return;
    const prev = this.currentAnim ? this.actions[this.currentAnim] : null;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && fade > 0) prev.crossFadeTo(next, fade, true);
    else if (prev) prev.stop();
    this.currentAnim = name;
  }

  getActiveGoal() {
    return this.interruptGoal || this.primaryGoal;
  }

  update(dt, simHoursPerSec, gameHour, allAgents, simRunning) {
    if (this.mixer) this.mixer.update(dt);
    if (this.speechTimer > 0) this.speechTimer = Math.max(0, this.speechTimer - dt);

    if (this.eyeAnchor) {
      const targetY = this.currentAnim === 'Sleep' ? 0.82 : (this.currentAnim === 'Sit' ? 1.18 : 1.56);
      this.eyeAnchor.position.y = THREE.MathUtils.lerp(this.eyeAnchor.position.y, targetY, Math.min(1, dt * 6));
    }

    if (!simRunning) return;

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
    this.drives.social = THREE.MathUtils.clamp(this.drives.social + (isChatting ? -28 : 4.2) * dHours, 0, 100);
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

    // 1b. Continuous Persistent Emotional Weather (心境 · Cetasika dynamics at 60 FPS)
    const em = this.emotionalState;
    if (em) {
      const inSanctuary = performingTarget && SERENE_TARGETS.has(performingTarget);
      if (inSanctuary) {
        em.calmness += 12.0 * dHours;
        em.craving -= 10.0 * dHours;
        em.valence += 4.0 * dHours;
      }
      if (this.drives.hunger > 65 || this.drives.sleepiness > 75) {
        em.valence -= 14.0 * dHours;
        em.calmness -= 12.0 * dHours;
        em.craving += 7.0 * dHours;
      }
      if (isEating) {
        em.valence += 10.0 * dHours;
        em.calmness += 6.0 * dHours;
        em.craving -= 6.0 * dHours;
      }
      if (isChatting) {
        em.warmth += 14.0 * dHours;
        em.valence += 6.0 * dHours;
      } else {
        em.warmth -= 2.0 * dHours;
      }
      if (isSleeping) {
        em.calmness += 14.0 * dHours;
        em.craving -= 8.0 * dHours;
      }
      if (this.drives.boredom > 60 && !inSanctuary && !isSleeping) {
        em.craving += 4.0 * dHours;
        em.calmness -= 4.0 * dHours;
      }
      // Gentle natural regression toward baseline equanimity (舍)
      em.valence += (10 - em.valence) * 0.08 * dHours;
      em.calmness += (60 - em.calmness) * 0.06 * dHours;
      em.valence = THREE.MathUtils.clamp(em.valence, -100, 100);
      em.calmness = THREE.MathUtils.clamp(em.calmness, 0, 100);
      em.warmth = THREE.MathUtils.clamp(em.warmth, 0, 100);
      em.craving = THREE.MathUtils.clamp(em.craving, 0, 100);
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

    if (this.stepPhase === 'moving') {
      if (this.activeStep?.action === 'chat_with') {
        const other = allAgents.find((a) => a.id === this.activeStep.target);
        if (other && this.root.position.distanceTo(other.root.position) < 2.3) {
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
        const dx = wp.x - pos.x;
        const dy = wp.y - pos.y;
        const dz = wp.z - pos.z;
        const dist = Math.hypot(dx, dy, dz);

        if (dist < 0.38) {
          this.pathQueue.shift();
        } else {
          const speed = this.drives.sleepiness > 82 ? 1.35 : 2.35;
          const step = Math.min(dist, speed * dt);
          pos.x += (dx / dist) * step;
          pos.y += (dy / dist) * step;
          pos.z += (dz / dist) * step;
          this._lerpYaw(Math.atan2(dx, dz), dt, 6.0);
          this.playAnimation('Walk', 0.25);
        }
      } else if (this.stepPhase === 'moving') {
        this.stepPhase = 'performing';
        const rawDur = Number(this.activeStep?.duration_sec) || 20;
        const isBedStep = this.activeStep?.target?.startsWith('bed_');
        this.performTimer = isBedStep ? Math.min(36, Math.max(24, rawDur)) : Math.min(28, Math.max(14, rawDur));
        const sm = this.nav.smartObjects[this.activeStep?.target];
        if (sm?.facePos) this.facePos = new THREE.Vector3(...sm.facePos);
        const anim = this.activeStep?.action === 'chat_with' ? 'Talk' : (sm?.anim || 'Idle');
        this.playAnimation(anim, 0.35);
        this._logSubconscious('arrived_and_performing', anim, this.activeStep?.target, gameHour);
      }
    } else if (this.stepPhase === 'performing') {
      if (this.activeStep?.action === 'chat_with') {
        const other = allAgents.find((a) => a.id === this.activeStep.target);
        if (other) {
          this.facePos = other.root.position.clone();
          const dPartner = this.root.position.distanceTo(other.root.position);
          // Maintain comfortable 1.45m human conversational spacing so Eye-Cams never clip into partner's face!
          if (dPartner > 0.05 && dPartner < 1.45) {
            const awayX = (this.root.position.x - other.root.position.x) / dPartner;
            const awayZ = (this.root.position.z - other.root.position.z) / dPartner;
            this.root.position.x += awayX * Math.min(0.4, dt * 1.2);
            this.root.position.z += awayZ * Math.min(0.4, dt * 1.2);
          }
          // If partner walked far away (>6.5m) mid-chat, gracefully conclude chat instead of talking to thin air!
          if (dPartner > 6.5) {
            this.performTimer = 0;
          }
        }
      }
      if (this.facePos) {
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
        this._raiseTrigger('drive_urgent', 'Growing restless from working—time to trade, check home, or explore a scenic view');
        return;
      }

      // Social proximity encounter (respects pair cooldowns so finished chats don't immediately re-trigger!)
      if (!isSleeping && !isChatting && !this.activeConversationId) {
        const now = performance.now();
        for (const other of allAgents) {
          if (other.id === this.id || other.currentAnim === 'Sleep' || other.activeConversationId) continue;
          const d = this.root.position.distanceTo(other.root.position);
          const lastMet = this.socialCooldown[other.id] || 0;
          if (d < 4.5 && now - lastMet > 75000) {
            this.socialCooldown[other.id] = now;
            other.socialCooldown[this.id] = now;
            this.conversationPartnerId = other.id;
            this._raiseTrigger('social_encounter', `Crossed paths with ${other.name} (${other.role}) ${d.toFixed(1)}m away`);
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

  applyConsciousDecision(decision, allAgents) {
    this.pendingTrigger = null;
    if (decision.emotionalState && typeof decision.emotionalState === 'object') {
      this.emotionalState = { ...this.emotionalState, ...decision.emotionalState };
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

      // Pick the single intended conversation partner
      let partner = null;
      const targetPartnerId = conv?.partnerId || this.conversationPartnerId;
      if (targetPartnerId) {
        partner = allAgents.find((a) => a.id === targetPartnerId && a.currentAnim !== 'Sleep');
      }
      if (!partner) {
        let bestD = 8.5;
        for (const other of allAgents) {
          if (other.id === this.id || other.currentAnim === 'Sleep') continue;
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
    for (const sm of Object.values(this.nav.smartObjects)) {
      const v = this.nav.nodes[sm.waypoint];
      if (!v) continue;
      const d = v.distanceTo(this.root.position);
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

  describeNearbyPeople(allAgents) {
    const out = [];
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
