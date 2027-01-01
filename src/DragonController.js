import * as THREE from 'three';
import { createSkyrimNormalMaps } from './worldEnhancer.js';

/**
 * Living Mountaintop Dragon Lair & Vivid Autonomous Nordic Dragon Controller.
 * - Mounts ancient Nordic Word Wall & Dragon Lair flush on the northern peak (16, 44.1, -110).
 * - Enhances dragon hide with procedural reptilian scale bump & ember-veined wing leather.
 * - Drives a natural autonomous cycle: Perched_Idle -> Roar -> Takeoff -> Sweeping Flight over
 *   Whiterun & Dragonsreach (alternating Fly_Flap & Fly_Glide with realistic banking + fire breath)
 *   -> Landing_Flare -> Perched_Idle.
 */

// Exact center of the carved flat-topped mountain summit plateau in whiterun_world.glb!
export const LAIR_WORLD_POS = new THREE.Vector3(16.0, 31.0, -110.0);
export const LAIR_YAW = -0.18;                  // Lair Word Wall sits at North (-Z), open front faces South (+Z) toward Whiterun!
export const DRAGON_PERCH_YAW = Math.PI - 0.18; // Dragon head is local -Z after glTF export, so +PI faces outward over Whiterun!

function makeScaleBumpTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#505050';
  ctx.fillRect(0, 0, 256, 256);
  const rows = 16;
  const cols = 16;
  const rw = 256 / cols;
  const rh = 256 / rows;
  for (let r = 0; r < rows + 1; r++) {
    const offX = (r % 2) * (rw * 0.5);
    for (let col = -1; col < cols + 1; col++) {
      const cx = col * rw + offX;
      const cy = r * rh;
      const g = ctx.createRadialGradient(cx, cy - 2, 1, cx, cy, rw * 0.68);
      g.addColorStop(0, '#f2f2f2');
      g.addColorStop(0.65, '#9e9e9e');
      g.addColorStop(1, '#262626');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rw * 0.62, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

function makeWingVeinTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 256, 256);
  g.addColorStop(0, '#6a120a');
  g.addColorStop(0.5, '#b82c0e');
  g.addColorStop(1, '#e85d18');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  // Organic leathery ribs & ember veins
  ctx.strokeStyle = 'rgba(255, 165, 65, 0.35)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 24; i++) {
    ctx.beginPath();
    let x = Math.random() * 256;
    let y = Math.random() * 256;
    ctx.moveTo(x, y);
    for (let s = 0; s < 5; s++) {
      x += (Math.random() - 0.5) * 48;
      y += (Math.random() - 0.5) * 48;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function makeFireGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255, 245, 190, 1.0)');
  g.addColorStop(0.32, 'rgba(255, 145, 35, 0.85)');
  g.addColorStop(0.7, 'rgba(220, 45, 10, 0.35)');
  g.addColorStop(1.0, 'rgba(120, 15, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class DragonController {
  constructor(scene, callbacks = {}) {
    this.scene = scene;
    this.onDragonEvent = callbacks.onDragonEvent || null;
    this.lairGroup = new THREE.Group();
    this.lairGroup.position.copy(LAIR_WORLD_POS);
    this.lairGroup.rotation.y = LAIR_YAW;
    scene.add(this.lairGroup);

    this.dragonRoot = new THREE.Group();
    this.dragonRoot.name = 'WhiterunDragon';
    scene.add(this.dragonRoot);

    this.perchPos = LAIR_WORLD_POS.clone().add(new THREE.Vector3(0, 1.24, 0.8));
    this.dragonRoot.position.copy(this.perchPos);
    this.dragonRoot.rotation.y = DRAGON_PERCH_YAW;

    this.mixer = null;
    this.actions = {};
    this.currentAnim = null;
    this.headBone = null;
    this.loaded = false;

    // Autonomous flight state: 'perched' | 'roar' | 'takeoff' | 'soaring' | 'landing'
    // Spaced naturally (~3-4 min real time, ~once per 1-2 game days) so citizens enjoy normal town life,
    // conversations & collaborations between rare dramatic Dragon flyovers (user can also click 🐉 Dragon anytime!).
    this.state = 'perched';
    this.stateTimer = 0;
    this.perchWait = 320 + Math.random() * 180;
    this.roarCooldown = 85;
    this.flightDuration = 42;
    this.flightProgress = 0;
    this.fireBreathActive = false;
    this.fireBreathTimer = 0;
    this.lastAlertTime = -999;

    // Sweeping dramatic 3D flight loop over Dragonsreach, Whiterun Market, Valley & Peaks!
    this.flightCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(16.5, 48.0, -96.0),   // Launch out south from grounded mountaintop lair
      new THREE.Vector3(38.0, 42.0, -68.0),   // Bank east around Dragonsreach crag
      new THREE.Vector3(34.0, 32.0, -28.0),   // Sweep low over East Valley & Sacred Tree!
      new THREE.Vector3(6.0,  28.5,   6.0),   // Majestic low pass right over Market Square & Gate!
      new THREE.Vector3(-34.0, 33.0, -14.0),  // Bank west over Standing Stones ridge
      new THREE.Vector3(-36.0, 44.0, -62.0),  // Climb along western flanks of Dragonsreach
      new THREE.Vector3(-8.0,  52.0, -100.0), // High thermal pass across northern peaks
      new THREE.Vector3(16.5,  48.0, -96.0),  // Loop back toward mountain lair
    ], true, 'catmullrom', 0.45);

    this.lairLights = [];
    this.lairFlames = [];
    this.fireParticles = [];
    this.fireLight = null;
    this.runeLight = null;
    this._fireTex = makeFireGlowTexture();
  }

  async load(gltfLoader, worldRoot = null) {
    // Physically raycast down onto the actual rendered terrain mesh so the lair NEVER floats!
    if (worldRoot) {
      worldRoot.updateMatrixWorld(true);
      const terrainMeshes = [];
      worldRoot.traverse((o) => {
        if (o.isMesh && /terrain|ground|tundra/i.test(o.name)) terrainMeshes.push(o);
      });
      if (terrainMeshes.length > 0) {
        const rc = new THREE.Raycaster(
          new THREE.Vector3(LAIR_WORLD_POS.x, 140, LAIR_WORLD_POS.z),
          new THREE.Vector3(0, -1, 0)
        );
        const hits = rc.intersectObjects(terrainMeshes, false);
        if (hits.length > 0) {
          // Seat stone plinth flush right onto the carved solid mountain plateau!
          const seatedY = hits[0].point.y - 0.08;
          LAIR_WORLD_POS.y = seatedY;
          this.lairGroup.position.copy(LAIR_WORLD_POS);
          this.perchPos.copy(LAIR_WORLD_POS).add(new THREE.Vector3(0, 1.24, 0.8));
          this.dragonRoot.position.copy(this.perchPos);
        }
      }
    }

    const [lairGltf, dragonGltf] = await Promise.all([
      gltfLoader.loadAsync('/models/dragon_lair.glb'),
      gltfLoader.loadAsync('/models/dragon.glb'),
    ]);

    // 1. Setup Ancient Mountaintop Dragon Lair with Skyrim Weathered Stone Normal Maps!
    const lairNorms = createSkyrimNormalMaps();
    const touchedLairMats = new Set();
    lairGltf.scene.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.userData.interactType = 'dragon_lair';
        const m = obj.material;
        if (m && !touchedLairMats.has(m)) {
          touchedLairMats.add(m);
          const mn = (m.name || '').toLowerCase();
          if (mn.includes('stone') || mn.includes('rock') || mn.includes('basalt')) {
            m.normalMap = mn.includes('rock') ? lairNorms.terrainNormal : lairNorms.stoneNormal;
            m.normalScale = new THREE.Vector2(0.62, 0.62);
            m.roughness = 0.88;
            m.needsUpdate = true;
          } else if (mn.includes('snow')) {
            m.normalMap = lairNorms.terrainNormal;
            m.normalScale = new THREE.Vector2(0.32, 0.32);
            m.roughness = 0.78;
            m.needsUpdate = true;
          }
        }
      }
    });
    this.lairGroup.add(lairGltf.scene);
    this._buildLairAtmosphere();

    // 2. Setup Vivid Sculpted & Animated Dragon
    const scaleBump = makeScaleBumpTexture();
    const wingTex = makeWingVeinTexture();
    const touchedMats = new Set();

    dragonGltf.scene.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false; // Large wingspan never pops out of frustum!
        obj.userData.interactType = 'dragon';
        const mat = obj.material;
        if (mat && !touchedMats.has(mat)) {
          touchedMats.add(mat);
          const mn = (mat.name || '').toLowerCase();
          if (mn.includes('crimson') || mn.includes('obsidian') || mn.includes('goldbelly')) {
            mat.bumpMap = scaleBump;
            mat.bumpScale = 0.08;
            mat.needsUpdate = true;
          } else if (mn.includes('membrane')) {
            mat.map = wingTex;
            mat.side = THREE.DoubleSide;
            mat.needsUpdate = true;
          }
        }
      }
      if (obj.isBone && obj.name === 'Head') {
        this.headBone = obj;
      }
    });

    // Scale dragon cleanly (1.12x so its ~20m wingspan looks awe-inspiring over Dragonsreach!)
    dragonGltf.scene.scale.setScalar(1.12);
    this.dragonRoot.add(dragonGltf.scene);

    // Setup skeletal AnimationMixer & all 5 NLA clips
    this.mixer = new THREE.AnimationMixer(dragonGltf.scene);
    for (const clip of dragonGltf.animations) {
      const act = this.mixer.clipAction(clip);
      act.setLoop(THREE.LoopRepeat);
      this.actions[clip.name] = act;
    }
    this.playAnimation('Perched_Idle', 0.0);

    // Setup Fire Breath dynamic light & pooled glowing ember/flame sprites
    this._buildFireBreathFX();
    this.loaded = true;
  }

  _buildLairAtmosphere() {
    // Glowing Word Wall teal rune light (at spacious 8.2m Word Wall radius!)
    this.runeLight = new THREE.PointLight(0x38f2dc, 18, 24, 1.5);
    this.runeLight.position.set(0, 3.8, -6.6);
    this.lairGroup.add(this.runeLight);

    // Twin massive blazing ritual braziers facing Whiterun (wide at X=±6.2, Z=+6.8 in Three.js)
    // Pure layered volumetric additive flame sprites (ZERO geometric cones!)
    for (const bx of [-6.2, 6.2]) {
      const bz = 6.8;
      const pt = new THREE.PointLight(0xff7d28, 34, 32, 1.4);
      pt.position.set(bx, 3.4, bz);
      this.lairGroup.add(pt);

      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._fireTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.72,
      }));
      sp.position.set(bx, 3.1, bz);
      sp.scale.set(2.4, 2.4, 1);
      this.lairGroup.add(sp);

      const outer = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._fireTex, color: 0xff6214, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.90,
      }));
      outer.position.set(bx, 3.18, bz);
      outer.scale.set(1.55, 2.25, 1);
      this.lairGroup.add(outer);

      const inner = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._fireTex, color: 0xffe484, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.95,
      }));
      inner.position.set(bx, 2.98, bz);
      inner.scale.set(0.92, 1.45, 1);
      this.lairGroup.add(inner);

      this.lairLights.push({ light: pt, sprite: sp, phase: Math.random() * 6.28 });
      this.lairFlames.push({ outer, inner, phase: Math.random() * 6.28 });
    }
  }

  _buildFireBreathFX() {
    this.fireLight = new THREE.PointLight(0xff6b1a, 0, 38, 1.4);
    this.scene.add(this.fireLight);

    for (let i = 0; i < 48; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this._fireTex,
        color: i % 3 === 0 ? 0xffe484 : 0xff6a1a,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0,
      }));
      sp.visible = false;
      this.scene.add(sp);
      this.fireParticles.push({
        sprite: sp,
        vel: new THREE.Vector3(),
        age: 99,
        life: 0.9,
        baseScale: 1.0,
      });
    }
  }

  playAnimation(name, fade = 0.45) {
    const next = this.actions[name] || this.actions['Perched_Idle'];
    if (!next || this.currentAnim === name) return;
    const prev = this.currentAnim ? this.actions[this.currentAnim] : null;
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev && fade > 0) prev.crossFadeTo(next, fade, true);
    else if (prev) prev.stop();
    this.currentAnim = name;
  }

  triggerFlight() {
    if (!this.loaded) return;
    if (this.state === 'perched' || this.state === 'roar') {
      this.state = 'takeoff';
      this.stateTimer = 0;
      this.fireBreathActive = true;
      this.fireBreathTimer = 2.2;
      this.playAnimation('Fly_Flap', 0.35);
    } else if (this.state === 'soaring') {
      // Trigger an immediate dramatic fire breath stream mid-flight!
      this.fireBreathActive = true;
      this.fireBreathTimer = 2.6;
    }
  }

  getMouthWorldPosAndDir() {
    const pos = new THREE.Vector3();
    // Local forward for the dragon head is -Z after Blender (+Y) -> glTF (-Z) conversion!
    const fwd = new THREE.Vector3(0, -0.08, -1).applyQuaternion(this.dragonRoot.quaternion).normalize();
    if (this.headBone) {
      this.headBone.getWorldPosition(pos);
      pos.addScaledVector(fwd, 1.65);
    } else {
      pos.copy(this.dragonRoot.position).add(new THREE.Vector3(0, 4.0, 0)).addScaledVector(fwd, 4.5);
    }
    return { pos, dir: fwd };
  }

  getWorldPosition(target = new THREE.Vector3()) {
    return target.copy(this.dragonRoot.position).add(new THREE.Vector3(0, 2.8, 0));
  }

  exportSnapshot() {
    return {
      state: this.state,
      stateTimer: Math.round(this.stateTimer * 10) / 10,
      flightProgress: Math.round(this.flightProgress * 1000) / 1000,
      perchWait: Math.round(this.perchWait * 10) / 10,
      position: [this.dragonRoot.position.x, this.dragonRoot.position.y, this.dragonRoot.position.z],
      quaternion: [
        this.dragonRoot.quaternion.x,
        this.dragonRoot.quaternion.y,
        this.dragonRoot.quaternion.z,
        this.dragonRoot.quaternion.w,
      ],
    };
  }

  hydrateSnapshot(snap) {
    if (!snap || !this.loaded) return;
    if (['perched', 'roar', 'takeoff', 'soaring', 'landing'].includes(snap.state)) {
      this.state = snap.state;
    }
    if (typeof snap.stateTimer === 'number') this.stateTimer = snap.stateTimer;
    if (typeof snap.flightProgress === 'number') this.flightProgress = snap.flightProgress;
    if (typeof snap.perchWait === 'number') this.perchWait = snap.perchWait;
    if (Array.isArray(snap.position) && snap.position.length === 3 && snap.position.every(Number.isFinite)) {
      this.dragonRoot.position.set(snap.position[0], snap.position[1], snap.position[2]);
    }
    if (Array.isArray(snap.quaternion) && snap.quaternion.length === 4 && snap.quaternion.every(Number.isFinite)) {
      this.dragonRoot.quaternion.set(snap.quaternion[0], snap.quaternion[1], snap.quaternion[2], snap.quaternion[3]);
    }
    const anim = this.state === 'soaring' || this.state === 'takeoff' ? 'Fly_Flap'
      : this.state === 'landing' ? 'Landing_Flare'
      : this.state === 'roar' ? 'Roar' : 'Perched_Idle';
    this.playAnimation(anim, 0.0);
  }

  getStatusLabel() {
    if (this.state === 'perched') return 'Perched in Mountain Lair';
    if (this.state === 'roar') return 'Roaring at the Summit';
    if (this.state === 'takeoff') return 'Taking Flight!';
    if (this.state === 'soaring') return this.fireBreathActive ? 'Breathing Dragonfire!' : 'Soaring Over Whiterun';
    if (this.state === 'landing') return 'Returning to Mountain Lair';
    return 'Dragon';
  }

  update(dt, elapsed, dayFactor, simRunning) {
    if (!this.loaded) return;

    // 1. Animate Lair Braziers & Word Wall Runes (always alive even when sim paused!)
    const nightBoost = 1.35 - dayFactor * 0.45;
    if (this.runeLight) {
      this.runeLight.intensity = (14 + 6 * Math.sin(elapsed * 2.1)) * nightBoost;
    }
    for (const l of this.lairLights) {
      const f = 0.86 + 0.16 * Math.sin(elapsed * 8.2 + l.phase) + 0.08 * Math.sin(elapsed * 14.5 + l.phase);
      l.light.intensity = 32 * nightBoost * f;
      const sc = 2.0 + 0.55 * f;
      l.sprite.scale.set(sc, sc, 1);
    }
    for (const f of this.lairFlames) {
      const s1 = 0.85 + 0.28 * Math.sin(elapsed * 10.5 + f.phase);
      const s2 = 0.88 + 0.22 * Math.cos(elapsed * 14.0 + f.phase);
      f.outer.scale.set(0.92 + 0.12 * s2, s1, 0.92 + 0.12 * s2);
      f.inner.scale.set(0.9, s2, 0.9);
    }

    // 2. Always animate dragon skeletal mixer so it breathes & flies vividly!
    if (this.mixer) this.mixer.update(dt);
    this.stateTimer += dt;

    // 3. Autonomous Dragon Behavior State Machine
    if (this.state === 'perched') {
      this.dragonRoot.position.lerp(this.perchPos, Math.min(1, dt * 3));
      this._smoothOrient(DRAGON_PERCH_YAW, 0, 0, dt * 4.0);
      this.playAnimation('Perched_Idle', 0.6);

      this.roarCooldown -= dt;
      if (this.roarCooldown <= 0 && this.stateTimer < this.perchWait - 4.0) {
        this.state = 'roar';
        this.stateTimer = 0;
        this.roarCooldown = 14 + Math.random() * 10;
        this.fireBreathActive = true;
        this.fireBreathTimer = 2.0;
        this.playAnimation('Roar', 0.3);
      } else if (this.stateTimer >= this.perchWait) {
        this.state = 'takeoff';
        this.stateTimer = 0;
        this.fireBreathActive = true;
        this.fireBreathTimer = 1.6;
        this.playAnimation('Fly_Flap', 0.35);
      }
    } else if (this.state === 'roar') {
      if (this.stateTimer >= 2.5) {
        this.state = 'perched';
        this.stateTimer = 0;
        this.playAnimation('Perched_Idle', 0.5);
      }
    } else if (this.state === 'takeoff') {
      const dur = 4.2;
      const t = Math.min(1, this.stateTimer / dur);
      const ease = t * t * (3 - 2 * t);
      const launchTarget = this.flightCurve.getPointAt(0);
      const arcPos = new THREE.Vector3().lerpVectors(this.perchPos, launchTarget, ease);
      arcPos.y += Math.sin(t * Math.PI) * 5.5;
      this.dragonRoot.position.copy(arcPos);

      const lookAhead = t < 0.85 ? launchTarget : this.flightCurve.getPointAt(0.04);
      const toTgt = lookAhead.clone().sub(arcPos);
      if (toTgt.lengthSq() > 0.01) {
        const targetYaw = Math.atan2(toTgt.x, toTgt.z) + Math.PI;
        this._smoothOrient(targetYaw, 0.20 * (1 - t), 0, dt * 3.5);
      }

      if (t >= 1) {
        this.state = 'soaring';
        this.stateTimer = 0;
        this.flightProgress = 0;
        this.flightDuration = 38 + Math.random() * 10;
        // Alert Whiterun citizens below occasionally when the dragon sweeps out!
        if (simRunning && elapsed - this.lastAlertTime > 240 && this.onDragonEvent) {
          this.lastAlertTime = elapsed;
          this.onDragonEvent('A massive crimson-and-obsidian dragon roared from its mountaintop lair and is circling high above Dragonsreach and Whiterun!');
        }
      }
    } else if (this.state === 'soaring') {
      this.flightProgress += dt / this.flightDuration;
      if (this.flightProgress >= 1.0) {
        this.state = 'landing';
        this.stateTimer = 0;
        this.playAnimation('Landing_Flare', 0.45);
      } else {
        const u = this.flightProgress % 1.0;
        const pos = this.flightCurve.getPointAt(u);
        const tangent = this.flightCurve.getTangentAt(u).normalize();
        const nextTangent = this.flightCurve.getTangentAt((u + 0.03) % 1.0).normalize();

        // Subtle living thermal bob
        pos.y += Math.sin(elapsed * 1.4) * 0.9;
        this.dragonRoot.position.copy(pos);

        // Compute natural HEAD-FIRST yaw (+PI since local head is -Z), pitch & wing-banking roll into turns!
        const targetYaw = Math.atan2(tangent.x, tangent.z) + Math.PI;
        const targetPitch = Math.asin(THREE.MathUtils.clamp(tangent.y, -0.65, 0.65));
        const crossY = tangent.x * nextTangent.z - tangent.z * nextTangent.x;
        const targetRoll = THREE.MathUtils.clamp(crossY * 4.8, -0.58, 0.58);
        this._smoothOrient(targetYaw, targetPitch, targetRoll, dt * 4.2);

        // Alternate powerful Fly_Flap (when climbing or every few seconds) vs regal Fly_Glide!
        const climbing = tangent.y > 0.04;
        const flapCycle = (elapsed % 8.5) < 4.4;
        this.playAnimation(climbing || flapCycle ? 'Fly_Flap' : 'Fly_Glide', 0.55);

        // Unleash dramatic dragonfire pass over Whiterun / Dragonsreach around u ≈ 0.36..0.44!
        if (u > 0.35 && u < 0.37 && !this.fireBreathActive) {
          this.fireBreathActive = true;
          this.fireBreathTimer = 2.6;
        }
      }
    } else if (this.state === 'landing') {
      const dur = 5.4;
      const t = Math.min(1, this.stateTimer / dur);
      const ease = 1 - Math.pow(1 - t, 3);
      const startPos = this.flightCurve.getPointAt(0);
      const curPos = new THREE.Vector3().lerpVectors(startPos, this.perchPos, ease);
      curPos.y += Math.sin(t * Math.PI) * 3.2;
      this.dragonRoot.position.copy(curPos);

      this._smoothOrient(DRAGON_PERCH_YAW, 0, 0, dt * 3.2);
      if (t >= 1) {
        this.state = 'perched';
        this.stateTimer = 0;
        this.perchWait = 340 + Math.random() * 180;
        this.playAnimation('Perched_Idle', 0.5);
      }
    }

    // 4. Update Fire Breath & Molten Ember Particle Stream!
    this._updateFireParticles(dt);
  }

  _smoothOrient(targetYaw, targetPitch, targetRoll, alpha) {
    const qTarget = new THREE.Quaternion().setFromEuler(new THREE.Euler(targetPitch, targetYaw, targetRoll, 'YXZ'));
    this.dragonRoot.quaternion.slerp(qTarget, Math.min(1, alpha));
  }

  _updateFireParticles(dt) {
    if (this.fireBreathActive) {
      this.fireBreathTimer -= dt;
      if (this.fireBreathTimer <= 0) this.fireBreathActive = false;
    }

    const { pos: mouthPos, dir: mouthDir } = this.getMouthWorldPosAndDir();
    if (this.fireLight) {
      this.fireLight.position.copy(mouthPos);
      this.fireLight.intensity = THREE.MathUtils.lerp(
        this.fireLight.intensity,
        this.fireBreathActive ? 45 : 0,
        Math.min(1, dt * 10)
      );
    }

    // Spawn 2-3 new fire plumes per frame while breathing fire
    let spawned = 0;
    for (const p of this.fireParticles) {
      if (this.fireBreathActive && spawned < 3 && p.age >= p.life) {
        p.age = 0;
        p.life = 0.55 + Math.random() * 0.45;
        p.baseScale = 0.9 + Math.random() * 1.1;
        p.sprite.position.copy(mouthPos);
        const spread = new THREE.Vector3(
          (Math.random() - 0.5) * 0.32,
          (Math.random() - 0.5) * 0.25 - 0.08,
          (Math.random() - 0.5) * 0.32
        );
        p.vel.copy(mouthDir).add(spread).normalize().multiplyScalar(18 + Math.random() * 10);
        p.sprite.visible = true;
        spawned++;
      }

      if (p.age < p.life) {
        p.age += dt;
        const frac = p.age / p.life;
        p.sprite.position.addScaledVector(p.vel, dt);
        p.vel.y += 2.2 * dt; // Heat rises slightly
        const sc = p.baseScale * (0.7 + frac * 3.8);
        p.sprite.scale.set(sc, sc, 1);
        p.sprite.material.opacity = Math.max(0, (1 - frac) * 0.92);
        if (p.age >= p.life) p.sprite.visible = false;
      }
    }
  }
}
