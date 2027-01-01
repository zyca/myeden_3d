import * as THREE from 'three';

/**
 * Living Facial Expression, Organic Eye Blinking, Lip-Sync & Head/Neck Gaze Controller.
 * Shared by ALL 6 Whiterun citizens AND The Traveler so no face ever looks static or zombie-like.
 *
 * Drives real GLTF morph targets authored in build_mpfb_townsfolk.py:
 *   - Blink (human eyelids + synchronized eyelashes!)
 *   - MouthOpen (natural syllabic talking lip-sync!)
 *   - Smile (warm Duchenne smile from live mood & social warmth!)
 *   - BrowUp / BrowFurrow (forehead + synchronized eyebrows!)
 * Plus smooth post-mixer additive neck_01 + head gaze tracking & subtle organic glances.
 */
export class FacialLifeController {
  constructor(model, seedOffset = Math.random() * 100) {
    this.model = model;
    this.morphBindings = []; // { mesh, dict }
    this.headBone = null;
    this.neckBone = null;
    this.time = seedOffset;

    // Independent organic blink state machine (lively 1.8-4.0s natural human blink cadence!)
    this.blinkTimer = 0.7 + Math.random() * 2.1;
    this.blinkPhase = -1; // -1 = open, >= 0 = active blink elapsed seconds
    this.blinkDoubleQueued = false;
    this.blinkVal = 0;

    // Smooth expression weights
    this.mouthVal = 0;
    this.smileVal = 0.08;
    this.browUpVal = 0;
    this.browFurrowVal = 0;

    // Living gaze state (smooth yaw/pitch in radians, relative to body forward)
    this.gazeYaw = 0;
    this.gazePitch = 0;
    this.idleGlanceTimer = 1.5 + Math.random() * 3.5;
    this.idleGlanceYaw = 0;
    this.idleGlancePitch = 0;

    this._qYaw = new THREE.Quaternion();
    this._qPitch = new THREE.Quaternion();
    this._qDelta = new THREE.Quaternion();
    this._qInv = new THREE.Quaternion();
    this._appliedNeckDelta = new THREE.Quaternion();
    this._appliedHeadDelta = new THREE.Quaternion();
    this._hasAppliedNeck = false;
    this._hasAppliedHead = false;
    this._axisY = new THREE.Vector3(0, 1, 0);
    this._axisX = new THREE.Vector3(1, 0, 0);

    if (model) this._bindModel(model);
  }

  _bindModel(model) {
    model.traverse((n) => {
      if (n.isMesh && n.morphTargetDictionary && n.morphTargetInfluences) {
        this.morphBindings.push({
          mesh: n,
          dict: n.morphTargetDictionary,
          influences: n.morphTargetInfluences,
        });
      }
      if (n.isBone || n.type === 'Bone') {
        const bn = (n.name || '').toLowerCase();
        if (bn === 'head') this.headBone = n;
        else if (bn === 'neck_01' || bn === 'neck') this.neckBone = n;
      }
    });
  }

  /**
   * CRITICAL: Call RIGHT BEFORE `mixer.update(dt)` every frame!
   * Undoes the previous frame's additive gaze delta so clips that omit constant `neck_01`/`head`
   * tracks (e.g. `PickUp`, `Work`, `Sit`) NEVER compound head rotations frame-over-frame!
   */
  restoreBeforeMixer() {
    if (this.neckBone && this._hasAppliedNeck) {
      this._qInv.copy(this._appliedNeckDelta).invert();
      this.neckBone.quaternion.multiply(this._qInv);
      this._hasAppliedNeck = false;
    }
    if (this.headBone && this._hasAppliedHead) {
      this._qInv.copy(this._appliedHeadDelta).invert();
      this.headBone.quaternion.multiply(this._qInv);
      this._hasAppliedHead = false;
    }
  }

  _setMorph(name, value) {
    const v = THREE.MathUtils.clamp(value, 0, 1);
    for (const b of this.morphBindings) {
      const idx = b.dict[name];
      if (idx !== undefined && idx >= 0 && idx < b.influences.length) {
        b.influences[idx] = v;
      }
    }
  }

  /**
   * Call EVERY frame AFTER `mixer.update(dt)` (runs even when sim is paused so eyes still blink & breathe!).
   * @param {number} dt
   * @param {object} ctx
   * @param {THREE.Vector3} ctx.rootPos - character world position
   * @param {number} ctx.rootYaw - character world yaw
   * @param {boolean} ctx.isSleeping
   * @param {boolean} ctx.isSpeaking - speech bubble active right now
   * @param {string} ctx.currentAnim - 'Idle' | 'Walk' | 'Talk' | 'Work' | 'Observe' | 'Sleep' ...
   * @param {object|null} ctx.emotionalState - { valence, warmth, calmness, craving }
   * @param {THREE.Vector3|null} ctx.lookTarget - optional world position to glance / make eye contact with
   */
  update(dt, ctx = {}) {
    const clampedDt = Math.min(dt, 0.08);
    this.time += clampedDt;

    const {
      rootPos = null,
      rootYaw = 0,
      isSleeping = false,
      isSpeaking = false,
      currentAnim = 'Idle',
      emotionalState = null,
      lookTarget = null,
    } = ctx;

    // ------------------------------------------------------------------
    // 1. ORGANIC EYE BLINKING (or calm closed eyes while sleeping!)
    // ------------------------------------------------------------------
    let targetBlink = 0;
    if (isSleeping) {
      targetBlink = 1.0;
      this.blinkPhase = -1;
      this.blinkVal = THREE.MathUtils.lerp(this.blinkVal, 1.0, Math.min(1, clampedDt * 6.5));
    } else {
      if (this.blinkPhase >= 0) {
        this.blinkPhase += clampedDt;
        const tClose = 0.065;
        const tHold = 0.036;
        const tOpen = 0.115;
        const total = tClose + tHold + tOpen;
        if (this.blinkPhase < tClose) {
          targetBlink = this.blinkPhase / tClose;
        } else if (this.blinkPhase < tClose + tHold) {
          targetBlink = 1.0;
        } else if (this.blinkPhase < total) {
          const p = (this.blinkPhase - tClose - tHold) / tOpen;
          targetBlink = 1.0 - (p * p * (3 - 2 * p)); // smoothstep open
        } else {
          this.blinkPhase = -1;
          targetBlink = 0;
          if (this.blinkDoubleQueued) {
            this.blinkDoubleQueued = false;
            this.blinkTimer = 0.16 + Math.random() * 0.10;
          } else {
            this.blinkTimer = 1.8 + Math.random() * 2.2;
            this.blinkDoubleQueued = Math.random() < 0.20;
          }
        }
        this.blinkVal = targetBlink;
      } else {
        this.blinkTimer -= clampedDt;
        if (this.blinkTimer <= 0) {
          this.blinkPhase = 0;
        }
        this.blinkVal = THREE.MathUtils.lerp(this.blinkVal, 0, Math.min(1, clampedDt * 18));
      }
    }
    this._setMorph('Blink', this.blinkVal);

    // ------------------------------------------------------------------
    // 2. LIVE SYLLABIC SPEECH LIP-SYNC
    // ------------------------------------------------------------------
    let targetMouth = 0;
    if (!isSleeping && (isSpeaking || currentAnim === 'Talk')) {
      const t = this.time;
      // Natural multi-frequency speech cadence with realistic breath pauses between clauses
      const phraseGate = Math.sin(t * 2.1) > -0.58 ? 1.0 : 0.12;
      const syl = Math.abs(Math.sin(t * 11.2) * 0.65 + Math.sin(t * 17.7 + 1.3) * 0.35);
      const amp = isSpeaking ? 0.68 : 0.38;
      targetMouth = THREE.MathUtils.clamp(syl * phraseGate * amp, 0.02, 0.72);
    } else if (!isSleeping) {
      // Subtle relaxed micro-parting on deep breath (prevents welded mannequin lips)
      targetMouth = 0.025 + 0.02 * Math.sin(this.time * 1.5);
    }
    this.mouthVal = THREE.MathUtils.lerp(this.mouthVal, targetMouth, Math.min(1, clampedDt * 16));
    this._setMorph('MouthOpen', this.mouthVal);

    // ------------------------------------------------------------------
    // 3. EMOTIONAL MICRO-EXPRESSIONS (Smile, BrowUp, BrowFurrow)
    // ------------------------------------------------------------------
    const val = emotionalState?.valence ?? 15;
    const warm = emotionalState?.warmth ?? 60;
    const calm = emotionalState?.calmness ?? 60;

    let targetSmile = 0.06;
    let targetBrowUp = 0.0;
    let targetBrowFurrow = 0.0;

    if (isSleeping) {
      targetSmile = val > 10 ? 0.12 : 0.03;
    } else {
      // Natural warm baseline expression so humans look approachable instead of stone-faced zombies
      if (val > 0 || warm > 55) {
        targetSmile = THREE.MathUtils.clamp(0.08 + (val / 100) * 0.28 + ((warm - 50) / 100) * 0.18, 0.04, 0.52);
      }
      if (isSpeaking || currentAnim === 'Talk') {
        targetSmile = Math.max(targetSmile, 0.22 + 0.10 * Math.sin(this.time * 1.7));
        targetBrowUp = 0.14 + 0.14 * Math.max(0, Math.sin(this.time * 2.6));
      } else if (currentAnim === 'Observe') {
        targetBrowUp = 0.24 + 0.08 * Math.sin(this.time * 1.2);
      } else if (currentAnim === 'Work') {
        targetBrowFurrow = 0.28 + 0.10 * Math.abs(Math.sin(this.time * 3.2));
        targetSmile = 0.04;
      }
      if (val < -18 || calm < 35) {
        targetBrowFurrow = Math.max(targetBrowFurrow, THREE.MathUtils.clamp((-val / 70) * 0.45, 0.12, 0.52));
        targetSmile *= 0.25;
      }
    }

    const exprLerp = Math.min(1, clampedDt * 4.2);
    this.smileVal = THREE.MathUtils.lerp(this.smileVal, targetSmile, exprLerp);
    this.browUpVal = THREE.MathUtils.lerp(this.browUpVal, targetBrowUp, exprLerp);
    this.browFurrowVal = THREE.MathUtils.lerp(this.browFurrowVal, targetBrowFurrow, exprLerp);

    this._setMorph('Smile', this.smileVal);
    this._setMorph('BrowUp', this.browUpVal);
    this._setMorph('BrowFurrow', this.browFurrowVal);

    // ------------------------------------------------------------------
    // 4. LIVING HEAD & NECK GAZE TRACKING (Eye Contact & Organic Glances)
    // ------------------------------------------------------------------
    if (!this.headBone || isSleeping) return;

    let desiredYaw = 0;
    let desiredPitch = 0;

    if (lookTarget && rootPos) {
      const dx = lookTarget.x - rootPos.x;
      const dz = lookTarget.z - rootPos.z;
      const hd = Math.hypot(dx, dz);
      if (hd > 0.25 && hd < 12.0) {
        const worldAng = Math.atan2(dx, dz);
        let relYaw = worldAng - rootYaw;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;
        // Only track naturally if target is in front hemisphere (otherwise keep gentle idle glance)
        if (Math.abs(relYaw) < 1.35) {
          desiredYaw = THREE.MathUtils.clamp(relYaw, -0.48, 0.48);
          const eyeY = rootPos.y + 1.54;
          const targetY = (lookTarget.y || rootPos.y) + 1.52;
          desiredPitch = THREE.MathUtils.clamp(Math.atan2(eyeY - targetY, Math.max(0.8, hd)), -0.22, 0.22);
        }
      }
    } else {
      // Subtle organic alive idle glances around Whiterun so nobody stares forward like a mannequin!
      this.idleGlanceTimer -= clampedDt;
      if (this.idleGlanceTimer <= 0) {
        this.idleGlanceTimer = 2.8 + Math.random() * 4.2;
        const mag = currentAnim === 'Walk' ? 0.14 : 0.26;
        this.idleGlanceYaw = (Math.random() * 2 - 1) * mag;
        this.idleGlancePitch = (Math.random() * 2 - 1) * 0.08;
      }
      desiredYaw = this.idleGlanceYaw;
      desiredPitch = this.idleGlancePitch;
    }

    const gazeRate = Math.min(1, clampedDt * 4.5);
    this.gazeYaw = THREE.MathUtils.lerp(this.gazeYaw, desiredYaw, gazeRate);
    this.gazePitch = THREE.MathUtils.lerp(this.gazePitch, desiredPitch, gazeRate);

    // Apply gently post-mixer (36% neck_01, 64% head) and record exact delta for next frame's restoreBeforeMixer()!
    if (this.neckBone && (Math.abs(this.gazeYaw) > 0.002 || Math.abs(this.gazePitch) > 0.002)) {
      this._qYaw.setFromAxisAngle(this._axisY, this.gazeYaw * 0.36);
      this._qPitch.setFromAxisAngle(this._axisX, this.gazePitch * 0.36);
      this._appliedNeckDelta.copy(this._qYaw).multiply(this._qPitch);
      this.neckBone.quaternion.multiply(this._appliedNeckDelta);
      this._hasAppliedNeck = true;
    }
    if (Math.abs(this.gazeYaw) > 0.002 || Math.abs(this.gazePitch) > 0.002) {
      this._qYaw.setFromAxisAngle(this._axisY, this.gazeYaw * 0.64);
      this._qPitch.setFromAxisAngle(this._axisX, this.gazePitch * 0.64);
      this._appliedHeadDelta.copy(this._qYaw).multiply(this._qPitch);
      this.headBone.quaternion.multiply(this._appliedHeadDelta);
      this._hasAppliedHead = true;
    }
  }
}
