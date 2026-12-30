import * as THREE from 'three';

const EYE_W = 320;
const EYE_H = 180;

/**
 * Layer 1: Subconscious Body, Homeostatic Drives, DMN Idle Trigger, REM Sleep Trigger,
 * 3D Carried Item Props, and 3D A* Locomotion.
 */
export class TownsfolkAgent {
  constructor(cfg, navGraph) {
    this.id = cfg.id;
    this.name = cfg.name;
    this.role = cfg.role;
    this.color = cfg.color;
    this.modelUrl = cfg.modelUrl;
    this.homeBed = cfg.homeBed;
    this.workplace = cfg.workplace;
    this.startNode = cfg.startNode;
    this.nav = navGraph;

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
    this.root.rotation.y = 0;

    this.drives = {
      hunger: 18 + Math.random() * 18,
      sleepiness: 10 + Math.random() * 12,
      social: 22 + Math.random() * 20,
      duty: 56 + Math.random() * 18,
      curiosity: 26 + Math.random() * 22,
    };

    this.gold = 40;
    this.inventory = [];
    this.lifeStory = '';
    this.personality = '';
    this.age = 35;

    this.primaryGoal = {
      summary: `Begin morning routine at ${this.nav.smartObjects[this.workplace]?.label || this.workplace}`,
      steps: [{ action: 'goto_and_use', target: this.workplace, duration_sec: 16 }],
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
    this.emotion = 'content';
    this.isThinking = false;
    this.pendingTrigger = null;
    this.pendingSpeechIn = null;
    this.lastThoughtTime = 0;
    this.idleDmnTimer = 0;
    this.hasDreamedThisSleep = false;
    this.socialCooldown = {};
    this.lastSpeech = '';
    this.speechTimer = 0;

    this.thoughts = [];
    this.longTermMemories = [];
    this.dreams = [];
    this.ruminations = [];
    this.impressions = {};
    this.currentDistrict = 'Plains District';

    if (this.actions['Idle']) this.playAnimation('Idle', 0.2);
  }

  hydrateFromServer(s) {
    if (!s) return;
    if (typeof s.gold === 'number') this.gold = s.gold;
    if (Array.isArray(s.inventory)) this.inventory = [...s.inventory];
    if (Array.isArray(s.longTermMemories)) this.longTermMemories = [...s.longTermMemories];
    if (Array.isArray(s.dreams)) this.dreams = [...s.dreams];
    if (Array.isArray(s.ruminations)) this.ruminations = [...s.ruminations];
    if (s.impressions) this.impressions = { ...s.impressions };
    if (s.lifeStory) this.lifeStory = s.lifeStory;
    if (s.personality) this.personality = s.personality;
    if (s.age) this.age = s.age;
    this._updateCarriedProp();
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
    if (topItem.includes('Dagger') || topItem.includes('Horseshoe')) {
      mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 0.36, 0.02),
        new THREE.MeshStandardMaterial({ color: 0xb8c2cc, metalness: 0.85, roughness: 0.25 })
      );
      mesh.position.set(0, 0.14, -0.05);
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
    const isWorkHours = gameHour >= 7.5 && gameHour <= 17.5;

    const performingTarget = this.stepPhase === 'performing' ? this.activeStep?.target : null;
    const isSleeping = performingTarget && performingTarget.startsWith('bed_');
    const isEating = performingTarget && ['market_bakery', 'market_produce', 'tavern_firepit', 'tavern_bar', 'river_campfire'].includes(performingTarget);
    const isWorking = performingTarget === this.workplace;
    const isExploring = performingTarget && ['standing_stones', 'fishing_pier', 'woods_camp', 'wheat_field', 'keep_overlook', 'outer_watchtower', 'tundra_stream_bridge'].includes(performingTarget);
    const isChatting = this.stepPhase === 'performing' && this.activeStep?.action === 'chat_with';

    if (!isSleeping) this.hasDreamedThisSleep = false;

    // 1. Update Homeostatic Drives
    this.drives.hunger = THREE.MathUtils.clamp(this.drives.hunger + (isEating ? -26 : 5.0) * dHours, 0, 100);
    this.drives.sleepiness = THREE.MathUtils.clamp(
      this.drives.sleepiness + (isSleeping ? -28 : (isNight ? 9.8 : 3.2)) * dHours,
      0, 100
    );
    this.drives.social = THREE.MathUtils.clamp(this.drives.social + (isChatting ? -26 : 3.9) * dHours, 0, 100);
    this.drives.duty = THREE.MathUtils.clamp(
      this.drives.duty + (isWorking ? -15 : (isWorkHours ? 7.2 : -2.5)) * dHours,
      0, 100
    );
    this.drives.curiosity = THREE.MathUtils.clamp(
      this.drives.curiosity + (isExploring ? -24 : 4.2) * dHours,
      0, 100
    );

    const nearestObj = this._findClosestSmartObject();
    if (nearestObj) this.currentDistrict = nearestObj.district;

    // 2. Subconscious Goal Execution (60 FPS, Zero LLM Calls!)
    const goal = this.getActiveGoal();
    if (!this.activeStep) {
      if (goal && goal.steps && goal.steps.length > 0) {
        this._startStep(goal.steps.shift(), allAgents);
      } else if (this.interruptGoal) {
        this.interruptGoal = null;
      } else {
        if (this.primaryGoal) this.primaryGoal.status = 'completed';
        this.playAnimation('Idle', 0.35);
        this._raiseTrigger('plan_completed', `Finished goal: "${this.primaryGoal?.summary || 'resting'}"`);
      }
    }

    if (this.stepPhase === 'moving') {
      if (this.activeStep?.action === 'chat_with') {
        const other = allAgents.find((a) => a.id === this.activeStep.target);
        if (other && this.root.position.distanceTo(other.root.position) < 2.2) {
          this.pathQueue = [];
          this.facePos = other.root.position.clone();
          this.stepPhase = 'performing';
          this.performTimer = this.activeStep.duration_sec || 10;
          this.playAnimation('Talk', 0.3);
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
          const speed = this.drives.sleepiness > 82 ? 1.3 : 2.25;
          const step = Math.min(dist, speed * dt);
          pos.x += (dx / dist) * step;
          pos.y += (dy / dist) * step;
          pos.z += (dz / dist) * step;
          this._lerpYaw(Math.atan2(dx, dz), dt, 6.0);
          this.playAnimation('Walk', 0.25);
        }
      } else if (this.stepPhase === 'moving') {
        this.stepPhase = 'performing';
        this.performTimer = this.activeStep?.duration_sec || 14;
        const sm = this.nav.smartObjects[this.activeStep?.target];
        if (sm?.facePos) this.facePos = new THREE.Vector3(...sm.facePos);
        const anim = this.activeStep?.action === 'chat_with' ? 'Talk' : (sm?.anim || 'Idle');
        this.playAnimation(anim, 0.35);
      }
    } else if (this.stepPhase === 'performing') {
      if (this.activeStep?.action === 'chat_with') {
        const other = allAgents.find((a) => a.id === this.activeStep.target);
        if (other) this.facePos = other.root.position.clone();
      }
      if (this.facePos) {
        const dx = this.facePos.x - this.root.position.x;
        const dz = this.facePos.z - this.root.position.z;
        if (Math.hypot(dx, dz) > 0.1) this._lerpYaw(Math.atan2(dx, dz), dt, 4.5);
      }
      this.performTimer -= dt;
      if (this.performTimer <= 0) {
        this.activeStep = null;
        this.stepPhase = 'idle';
      }
    }

    // 3. Attention Filter + Default Mode Network (DMN) + REM Sleep Dreaming!
    if (!this.isThinking && !this.pendingTrigger) {
      // A) REM SLEEP DREAMING & MEMORY CONSOLIDATION when asleep in bed!
      if (isSleeping && !this.hasDreamedThisSleep) {
        this.hasDreamedThisSleep = true;
        this._raiseTrigger('rem_sleep', 'Entered deep REM sleep—dreaming and condensing today’s memories');
        return;
      }

      if (this.pendingSpeechIn && !isSleeping) {
        this._raiseTrigger('heard_speech', `${this.pendingSpeechIn.fromName} spoke to you`);
        return;
      }

      if ((this.drives.sleepiness > 78 || (isNight && this.drives.sleepiness > 58)) && performingTarget !== this.homeBed && this.activeStep?.target !== this.homeBed) {
        this._raiseTrigger('drive_urgent', 'Growing exhausted as night deepens—time to go home and sleep');
        return;
      }
      if (this.drives.hunger > 74 && !isEating && !['market_bakery', 'tavern_firepit', 'tavern_bar'].includes(this.activeStep?.target)) {
        this._raiseTrigger('drive_urgent', 'Stomach is growling—need a meal soon');
        return;
      }

      // Social proximity encounter
      if (!isSleeping && !isChatting) {
        const now = performance.now();
        for (const other of allAgents) {
          if (other.id === this.id || other.currentAnim === 'Sleep') continue;
          const d = this.root.position.distanceTo(other.root.position);
          const lastMet = this.socialCooldown[other.id] || 0;
          if (d < 4.5 && now - lastMet > 45000) {
            this.socialCooldown[other.id] = now;
            this._raiseTrigger('social_encounter', `Crossed paths with ${other.name} (${other.role}) ${d.toFixed(1)}m away`);
            return;
          }
        }
      }

      // B) DEFAULT MODE NETWORK (DMN): Quiet daytime idling / sitting / gazing triggers rumination & memory recall!
      const isQuietIdle = !isSleeping && !isChatting && ['Idle', 'Sit', 'Observe'].includes(this.currentAnim);
      if (isQuietIdle) {
        this.idleDmnTimer += dt;
        if (this.idleDmnTimer > 16.0) {
          this.idleDmnTimer = 0;
          this._raiseTrigger('dmn_idle', 'Quiet idle moment activating Default Mode Network');
          return;
        }
      } else {
        this.idleDmnTimer = Math.max(0, this.idleDmnTimer - dt * 0.5);
      }
    }
  }

  _startStep(step, allAgents) {
    this.activeStep = step;
    this.facePos = null;
    const startNode = this.nav.nearestNodeId(this.root.position);

    let goalNode = null;
    if (step.action === 'chat_with') {
      const other = allAgents.find((a) => a.id === step.target);
      if (other) goalNode = this.nav.nearestNodeId(other.root.position);
    } else if (this.nav.smartObjects[step.target]) {
      goalNode = this.nav.smartObjects[step.target].waypoint;
    }

    if (goalNode && startNode) {
      this.pathQueue = this.nav.findPath(startNode, goalNode);
      this.stepPhase = 'moving';
    } else {
      this.pathQueue = [];
      this.stepPhase = 'performing';
      this.performTimer = 8;
    }
  }

  _raiseTrigger(type, description) {
    this.pendingTrigger = { type, description, raisedAt: performance.now() };
  }

  applyConsciousDecision(decision, allAgents) {
    this.emotion = decision.emotion || this.emotion;
    if (typeof decision.gold === 'number') this.gold = decision.gold;
    if (Array.isArray(decision.inventory)) {
      this.inventory = [...decision.inventory];
      this._updateCarriedProp();
    }
    if (decision.longTermMemories) this.longTermMemories = decision.longTermMemories;
    if (decision.dreams) this.dreams = decision.dreams;
    if (decision.ruminations) this.ruminations = decision.ruminations;
    if (decision.impressions) this.impressions = decision.impressions;

    this.thoughts.unshift(decision);
    if (this.thoughts.length > 22) this.thoughts.pop();

    if (decision.speech && decision.speech.trim()) {
      this.lastSpeech = decision.speech.trim();
      this.speechTimer = 9.0;
      for (const other of allAgents) {
        if (other.id === this.id || other.currentAnim === 'Sleep') continue;
        if (this.root.position.distanceTo(other.root.position) < 8.0) {
          other.pendingSpeechIn = { fromId: this.id, fromName: this.name, text: this.lastSpeech };
        }
      }
    }

    const mode = decision.goal_mode || 'NEW_GOAL';
    const steps = (decision.plan && decision.plan.length > 0) ? decision.plan : [];

    if (mode === 'PAUSE_FOR_CHAT' && steps.length > 0) {
      if (this.activeStep && this.primaryGoal) this.primaryGoal.steps.unshift(this.activeStep);
      this.interruptGoal = { summary: decision.goal_summary || 'Conversation', steps, status: 'active' };
      this.activeStep = null;
      this.stepPhase = 'idle';
    } else if (mode === 'NEW_GOAL' || !this.primaryGoal || this.primaryGoal.status === 'completed') {
      const fallbackStep = steps.length > 0 ? steps : [{ action: 'goto_and_use', target: this.workplace, duration_sec: 16 }];
      this.interruptGoal = null;
      this.primaryGoal = {
        summary: decision.goal_summary || 'Going about daily life in Whiterun',
        steps: fallbackStep,
        status: 'active',
      };
      this.activeStep = null;
      this.stepPhase = 'idle';
    } else {
      if (this.primaryGoal && (!this.primaryGoal.steps || this.primaryGoal.steps.length === 0) && !this.activeStep) {
        const contStep = steps[0] || { action: 'goto_and_use', target: this.workplace, duration_sec: 18 };
        this.primaryGoal.steps = [contStep];
        this.primaryGoal.status = 'active';
      }
    }
  }

  applyDmnRumination(dmn, allAgents) {
    this.emotion = dmn.emotion || 'reflective';
    if (dmn.ruminations) this.ruminations = dmn.ruminations;
    // Also surface in thought stream tagged as DMN!
    this.thoughts.unshift({
      mode: 'dmn',
      step: 'DMN',
      timeLabel: dmn.timeLabel,
      emotion: dmn.emotion,
      visual_observation: `Recalled memory: “${dmn.recalled_memory || ''}”`,
      inner_thought: dmn.rumination,
      goal_mode: dmn.spontaneous_urge?.target ? 'DMN URGE' : 'RUMINATING',
    });

    // If rumination sparked a spontaneous urge to explore or visit someone, follow it!
    const urgeTarget = dmn.spontaneous_urge?.target;
    if (urgeTarget && (this.nav.smartObjects[urgeTarget] || allAgents.some((a) => a.id === urgeTarget))) {
      const isPerson = allAgents.some((a) => a.id === urgeTarget);
      this.primaryGoal = {
        summary: dmn.spontaneous_urge.summary || `Follow a sudden thought toward ${urgeTarget}`,
        steps: [{ action: isPerson ? 'chat_with' : 'goto_and_use', target: urgeTarget, duration_sec: 15 }],
        status: 'active',
      };
      this.activeStep = null;
      this.stepPhase = 'idle';
    }
  }

  applySleepDream(dreamRes) {
    if (dreamRes.dreams) this.dreams = dreamRes.dreams;
    if (dreamRes.longTermMemories) this.longTermMemories = dreamRes.longTermMemories;
    if (dreamRes.dream) {
      this.emotion = dreamRes.dream.mood || 'rested';
      this.thoughts.unshift({
        mode: 'dream',
        step: 'REM',
        timeLabel: dreamRes.dream.time,
        emotion: 'dreaming',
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
        out.push(`${other.name} (${other.id}, ${other.role}): ${d.toFixed(1)}m away, currently ${other.currentAnim || 'Idle'} (${other.getActiveGoal()?.summary || 'wandering'})`);
      }
    }
    return out;
  }
}
