import * as THREE from 'three';
import { LANDMARKS, WALKABLE_BOUNDS } from './worldConfig.js';

const EYE_WIDTH = 384;
const EYE_HEIGHT = 216;

/**
 * Embodied, skeletal-animated 3D character with:
 * - Real Three.js AnimationMixer crossfading across 7 Blender skeletal clips
 * - Head-mounted First-Person PerspectiveCamera ("Eyes") rendering live snapshots
 * - Smooth 60 FPS steering, obstacle clamping, personal-space avoidance, & gaze tracking
 * - Spatial perception builder (distance, relative bearing, visible landmarks)
 */
export class AgentCharacter {
  constructor(id, displayName, modelUrl, spawnConfig) {
    this.id = id;
    this.displayName = displayName;
    this.modelUrl = modelUrl;
    this.spawnConfig = spawnConfig;

    this.root = new THREE.Group();
    this.root.name = `Agent_${id}`;
    this.root.position.set(spawnConfig.pos.x, spawnConfig.pos.y, spawnConfig.pos.z);
    this.root.rotation.y = spawnConfig.yaw;

    this.mixer = null;
    this.actions = {};
    this.currentAnim = null;
    this.headBone = null;

    // Head-mounted first-person eye camera! (far=320 so the 150m sky dome is NEVER far-clipped!)
    this.eyeCamera = new THREE.PerspectiveCamera(68, EYE_WIDTH / EYE_HEIGHT, 0.14, 320);
    this.eyeTarget = new THREE.WebGLRenderTarget(EYE_WIDTH, EYE_HEIGHT, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    this._pixelBuf = new Uint8Array(EYE_WIDTH * EYE_HEIGHT * 4);
    // Precomputed linear-to-sRGB + gentle exposure LUT so Eye-Cams match the main viewport's brightness!
    this._srgbLut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      const lin = (i / 255) * 1.35; // match ACES-like visibility
      const mapped = lin / (1.0 + lin * 0.45);
      this._srgbLut[i] = Math.min(255, Math.round(Math.pow(Math.max(0, mapped), 1 / 2.2) * 255));
    }
    this._canvas = document.createElement('canvas');
    this._canvas.width = EYE_WIDTH;
    this._canvas.height = EYE_HEIGHT;
    this._ctx = this._canvas.getContext('2d');

    // Autonomous motor intention state
    this.intent = {
      type: 'Idle',
      targetId: null,
      targetPos: null,
      speed: 0,
      reason: 'Taking in the twilight air',
    };
    this.emotion = 'reflective';
    this.lastThought = '';
    this.lastSpeech = '';
    this.speechTimer = 0;
    this.isThinking = false;
    this.lastEyeDataUrl = null;
  }

  async load(gltfLoader, scene) {
    const gltf = await gltfLoader.loadAsync(this.modelUrl);
    this.model = gltf.scene;

    this.model.traverse((node) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
      }
      if (node.name === 'Head' || (node.isBone && node.name === 'Head')) {
        this.headBone = node;
      }
    });

    this.root.add(this.model);
    scene.add(this.root);

    // Attach Eye Camera cleanly just in front of eyes (character faces local +Z; camera looks down -Z -> rotate Y PI)
    const eyeMount = new THREE.Object3D();
    eyeMount.name = `${this.id}_EyeMount`;
    if (this.headBone) {
      // Head bone origin is neck-head base; eyes are ~0.12m up and ~0.13m forward (+Z in Three.js)
      // Since Blender bones point +Y in glTF local bone space, let's attach a stable eye anchor to root synced to head world pos!
      this.eyeAnchor = new THREE.Object3D();
      this.eyeAnchor.position.set(0, this.id === 'dreamer' ? 1.65 : 1.53, 0.14);
      this.eyeCamera.rotation.set(-0.04, Math.PI, 0);
      this.eyeAnchor.add(this.eyeCamera);
      this.root.add(this.eyeAnchor);
    } else {
      eyeMount.position.set(0, 1.58, 0.14);
      this.eyeCamera.rotation.set(-0.04, Math.PI, 0);
      eyeMount.add(this.eyeCamera);
      this.root.add(eyeMount);
      this.eyeAnchor = eyeMount;
    }

    // Set up AnimationMixer & all 7 skeletal actions
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) {
      const action = this.mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat);
      this.actions[clip.name] = action;
    }

    this.playAnimation('Idle', 0.0);
  }

  reset() {
    this.root.position.set(this.spawnConfig.pos.x, this.spawnConfig.pos.y, this.spawnConfig.pos.z);
    this.root.rotation.y = this.spawnConfig.yaw;
    this.intent = {
      type: 'Idle',
      targetId: null,
      targetPos: null,
      speed: 0,
      reason: 'Standing in the quiet twilight',
    };
    this.emotion = 'reflective';
    this.lastThought = '';
    this.lastSpeech = '';
    this.speechTimer = 0;
    this.playAnimation('Idle', 0.25);
  }

  playAnimation(name, fadeSec = 0.35) {
    const next = this.actions[name] || this.actions['Idle'];
    if (!next || this.currentAnim === name) return;
    const prev = this.currentAnim ? this.actions[this.currentAnim] : null;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && fadeSec > 0) {
      prev.crossFadeTo(next, fadeSec, true);
    } else if (prev) {
      prev.stop();
    }
    this.currentAnim = name;
  }

  /**
   * Apply a structured decision returned by Gemini's private mind!
   */
  applyDecision(decision, otherAgent) {
    this.emotion = decision.emotion || this.emotion;
    this.lastThought = decision.inner_thought || '';
    if (decision.speech && decision.speech.trim()) {
      this.lastSpeech = decision.speech.trim();
      this.speechTimer = 8.5;
    }

    const act = decision.action || {};
    const type = act.type || 'stop_and_hesitate';
    const targetId = act.target || (this.id === 'dreamer' ? 'jxj' : 'dreamer');
    const reason = act.reason || type;

    let targetPos = null;
    if (targetId === 'jxj' || targetId === 'dreamer') {
      targetPos = otherAgent.root.position.clone();
    } else if (LANDMARKS[targetId]) {
      const lm = LANDMARKS[targetId];
      const p = (type === 'sit_at' && lm.sitPos) ? lm.sitPos : lm.pos;
      targetPos = new THREE.Vector3(p.x, p.y, p.z);
    }

    this.intent = {
      type,
      targetId,
      targetPos,
      speed: type === 'run_to' ? 3.2 : (type === 'walk_to' || type === 'sit_at' || type === 'keep_distance' ? 1.45 : 0),
      reason,
    };
  }

  /**
   * 60 FPS motor controller: steering, smooth yaw rotation, obstacle clamping, animation state transitions.
   */
  update(dt, otherAgent) {
    if (this.mixer) {
      this.mixer.update(dt);
    }
    if (this.speechTimer > 0) {
      this.speechTimer = Math.max(0, this.speechTimer - dt);
    }

    // Keep eye anchor subtly tracking sitting/standing height
    if (this.eyeAnchor) {
      const baseH = this.id === 'dreamer' ? 1.64 : 1.52;
      const targetY = this.currentAnim === 'Sit' ? baseH - 0.42 : baseH;
      this.eyeAnchor.position.y = THREE.MathUtils.lerp(this.eyeAnchor.position.y, targetY, Math.min(1, dt * 6));
    }

    const pos = this.root.position;
    const otherPos = otherAgent.root.position;
    const distToOther = Math.hypot(otherPos.x - pos.x, otherPos.z - pos.z);

    // Dynamic target tracking if targeting the other person
    let dest = this.intent.targetPos ? this.intent.targetPos.clone() : null;
    if (this.intent.targetId === otherAgent.id) {
      dest = otherPos.clone();
    }

    const type = this.intent.type;

    if (type === 'keep_distance') {
      // Gently step back / walk away from the other person if closer than 5m
      if (distToOther < 5.5) {
        const awayX = pos.x - otherPos.x;
        const awayZ = pos.z - otherPos.z;
        const len = Math.max(0.01, Math.hypot(awayX, awayZ));
        const stepDest = new THREE.Vector3(
          THREE.MathUtils.clamp(pos.x + (awayX / len) * 2.5, WALKABLE_BOUNDS.minX, WALKABLE_BOUNDS.maxX),
          0.04,
          THREE.MathUtils.clamp(pos.z + (awayZ / len) * 2.5, WALKABLE_BOUNDS.minZ, WALKABLE_BOUNDS.maxZ)
        );
        this._moveToward(stepDest, 1.35, dt, 0.3, 'Walk');
      } else {
        this._facePoint(otherPos, dt, 3.0);
        this.playAnimation('Hesitate', 0.35);
      }
      return;
    }

    if ((type === 'walk_to' || type === 'run_to') && dest) {
      const stopDist = (this.intent.targetId === otherAgent.id) ? 1.45 : 0.45;
      const arrived = this._moveToward(dest, this.intent.speed, dt, stopDist, type === 'run_to' ? 'Run' : 'Walk');
      if (arrived) {
        this._facePoint(otherPos, dt, 4.5);
        this.playAnimation(this.speechTimer > 0 ? 'Talk' : 'Idle', 0.35);
      }
      return;
    }

    if (type === 'sit_at' && dest) {
      const arrived = this._moveToward(dest, 1.4, dt, 0.28, 'Walk');
      if (arrived) {
        const lm = LANDMARKS[this.intent.targetId];
        const sitYaw = lm?.sitYaw ?? Math.atan2(otherPos.x - pos.x, otherPos.z - pos.z);
        this._lerpYaw(sitYaw, dt, 4.0);
        this.playAnimation('Sit', 0.4);
      }
      return;
    }

    if (type === 'turn_toward_other') {
      this._facePoint(otherPos, dt, 4.5);
      this.playAnimation(this.speechTimer > 0 ? 'Talk' : 'Idle', 0.35);
      return;
    }

    if (type === 'reach_out') {
      this._facePoint(otherPos, dt, 4.5);
      if (distToOther > 1.85) {
        this._moveToward(otherPos, 1.35, dt, 1.45, 'Walk');
      } else {
        this.playAnimation('ReachOut', 0.35);
      }
      return;
    }

    if (type === 'talk') {
      this._facePoint(otherPos, dt, 4.5);
      this.playAnimation('Talk', 0.35);
      return;
    }

    if (type === 'stop_and_hesitate') {
      this._facePoint(otherPos, dt, 2.5);
      this.playAnimation('Hesitate', 0.4);
      return;
    }

    // Default Idle
    this.playAnimation('Idle', 0.4);
  }

  _moveToward(dest, speed, dt, stopRadius, animName) {
    const pos = this.root.position;
    const dx = dest.x - pos.x;
    const dz = dest.z - pos.z;
    const dist = Math.hypot(dx, dz);

    if (dist <= stopRadius) {
      return true;
    }

    const desiredYaw = Math.atan2(dx, dz);
    this._lerpYaw(desiredYaw, dt, 5.5);

    const step = Math.min(dist - stopRadius * 0.85, speed * dt);
    const nx = THREE.MathUtils.clamp(pos.x + (dx / dist) * step, WALKABLE_BOUNDS.minX, WALKABLE_BOUNDS.maxX);
    const nz = THREE.MathUtils.clamp(pos.z + (dz / dist) * step, WALKABLE_BOUNDS.minZ, WALKABLE_BOUNDS.maxZ);
    pos.x = nx;
    pos.z = nz;
    // Slight sidewalk step elevation when walking onto curbs (|x| > 3.45)
    const targetY = Math.abs(pos.x) > 3.45 ? 0.14 : 0.04;
    pos.y = THREE.MathUtils.lerp(pos.y, targetY, Math.min(1, dt * 8));

    this.playAnimation(animName, 0.25);
    return false;
  }

  _facePoint(pt, dt, turnSpeed = 4.0) {
    const dx = pt.x - this.root.position.x;
    const dz = pt.z - this.root.position.z;
    if (Math.hypot(dx, dz) < 0.05) return;
    this._lerpYaw(Math.atan2(dx, dz), dt, turnSpeed);
  }

  _lerpYaw(targetYaw, dt, speed) {
    let diff = targetYaw - this.root.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.root.rotation.y += diff * Math.min(1, dt * speed);
  }

  /**
   * Renders a real first-person image from the character's head-mounted eye camera!
   */
  captureEyeView(renderer, scene) {
    this.root.updateMatrixWorld(true);

    // Temporarily hide our own model so our nose/hair/coat never clips into our own eye camera
    const prevVis = this.model ? this.model.visible : true;
    if (this.model) this.model.visible = false;

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.eyeTarget);
    renderer.render(scene, this.eyeCamera);
    renderer.readRenderTargetPixels(this.eyeTarget, 0, 0, EYE_WIDTH, EYE_HEIGHT, this._pixelBuf);
    renderer.setRenderTarget(prevTarget);

    if (this.model) this.model.visible = prevVis;

    // WebGL readPixels is vertically flipped & linear-space -> flip + apply sRGB LUT
    const imgData = this._ctx.createImageData(EYE_WIDTH, EYE_HEIGHT);
    const dst = imgData.data;
    const lut = this._srgbLut;
    const rowBytes = EYE_WIDTH * 4;
    for (let y = 0; y < EYE_HEIGHT; y++) {
      const srcRow = (EYE_HEIGHT - 1 - y) * rowBytes;
      const dstRow = y * rowBytes;
      for (let x = 0; x < rowBytes; x += 4) {
        dst[dstRow + x] = lut[this._pixelBuf[srcRow + x]];
        dst[dstRow + x + 1] = lut[this._pixelBuf[srcRow + x + 1]];
        dst[dstRow + x + 2] = lut[this._pixelBuf[srcRow + x + 2]];
        dst[dstRow + x + 3] = 255;
      }
    }
    this._ctx.putImageData(imgData, 0, 0);

    const dataUrl = this._canvas.toDataURL('image/jpeg', 0.72);
    this.lastEyeDataUrl = dataUrl;
    return dataUrl;
  }

  /**
   * Computes crisp egocentric spatial perception (relative bearing & distances) to ground the vision model!
   */
  buildPerception(otherAgent) {
    const pos = this.root.position;
    const fwd = new THREE.Vector3(Math.sin(this.root.rotation.y), 0, Math.cos(this.root.rotation.y));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x); // right-hand vector when Y is up

    const describeRel = (targetPos) => {
      const v = new THREE.Vector3(targetPos.x - pos.x, 0, targetPos.z - pos.z);
      const dist = v.length();
      if (dist < 0.35) return 'right here';
      v.normalize();
      const fDot = fwd.dot(v);
      const rDot = right.dot(v);
      let dir = '';
      if (fDot > 0.65) dir = 'straight ahead of you';
      else if (fDot > 0.15) dir = rDot > 0 ? 'ahead-right' : 'ahead-left';
      else if (fDot > -0.35) dir = rDot > 0 ? 'to your right' : 'to your left';
      else dir = rDot > 0 ? 'behind you to the right' : 'behind you to the left';
      return `${dist.toFixed(1)}m ${dir}`;
    };

    // Nearest landmark for selfLocation description
    let closestName = 'on the wet cobblestone campus road';
    let closestDist = 999;
    const nearbyLandmarks = [];
    for (const lm of Object.values(LANDMARKS)) {
      const d = Math.hypot(lm.pos.x - pos.x, lm.pos.z - pos.z);
      if (d < closestDist) {
        closestDist = d;
        closestName = d < 3.0 ? `right by ${lm.label}` : `on the wet campus road near ${lm.label}`;
      }
      nearbyLandmarks.push(`${lm.id} (${lm.label}): ${describeRel(lm.pos)}`);
    }

    return {
      selfLocation: closestName,
      selfAction: `${this.currentAnim || 'Idle'} (${this.intent.reason || 'standing'})`,
      otherRelation: describeRel(otherAgent.root.position),
      otherState: `${otherAgent.currentAnim || 'Idle'} (appearing ${otherAgent.emotion || 'quiet'})`,
      nearbyLandmarks,
    };
  }
}
