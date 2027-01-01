import * as THREE from 'three';

/**
 * Shared 3D Ground-Snapping, Solid Wall & Furniture Collision Engine for Whiterun.
 * Indexed ONCE from worldRoot and shared across PlayerController AND all 6 TownsfolkAgents so:
 *   1. ZERO floating feet (exact downward surface raycast to 0.000m on terrain, stairs, cobbles & floors!)
 *   2. ZERO wall penetration (multi-height whisker wall raycasts + 3D furniture AABBs + closed door checks!)
 *   3. Smooth Skyrim wall-sliding so neither citizens nor The Traveler ever clip through walls or counters.
 */
export class WorldPhysics {
  constructor() {
    this.walkableMeshes = [];
    this.solidMeshes = [];
    this.solidBoxes = [];
    this.cameraOccluderMeshes = [];
    this._raycaster = new THREE.Raycaster();
    this._down = new THREE.Vector3(0, -1, 0);
    this._up = new THREE.Vector3(0, 1, 0);
    this._tmpOrigin = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    this._tmpCand = new THREE.Vector3();
    this.indexed = false;
  }

  indexWorld(worldRoot) {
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
      if (!CAM_IGNORE_RE.test(n)) {
        this.cameraOccluderMeshes.push(obj);
      }
      if (WALKABLE_RE.test(n)) {
        this.walkableMeshes.push(obj);
        return;
      }
      // Exclude hinged swinging door leaves/bands (handled dynamically by closed-door checks)
      let isDoorChild = false;
      let cur = obj;
      while (cur) {
        if (/^Door_/i.test(cur.name || '')) { isDoorChild = true; break; }
        cur = cur.parent;
      }
      if (isDoorChild) return;
      if (NON_BLOCKING_RE.test(n)) return;

      this.solidMeshes.push(obj);

      if (FURNITURE_BOX_RE.test(n)) {
        const box = new THREE.Box3().setFromObject(obj);
        if (!box.isEmpty()) {
          const size = new THREE.Vector3();
          box.getSize(size);
          if (size.x < 12 && size.z < 12 && size.y >= 0.12 && size.y < 10) {
            this.solidBoxes.push({ name: n, box });
          }
        }
      }
    });
    this.indexed = true;
  }

  /**
   * Exact ground/floor surface Y directly beneath (x, curY, z) — returns flush Y (0.000m gap, ZERO floating!).
   */
  sampleGroundY(x, curY, z, { allowSolidTop = false, maxStepUp = 0.52, maxDrop = 5.5 } = {}) {
    const targets = allowSolidTop ? [...this.walkableMeshes, ...this.solidMeshes] : this.walkableMeshes;
    if (!targets.length) return null;
    this._tmpOrigin.set(x, curY + 0.85, z);
    this._raycaster.set(this._tmpOrigin, this._down);
    this._raycaster.far = 0.85 + maxDrop;
    const hits = this._raycaster.intersectObjects(targets, false);
    for (const h of hits) {
      if (h.point.y <= curY + maxStepUp && h.point.y >= curY - maxDrop) {
        return h.point.y;
      }
    }
    return null;
  }

  /**
   * Checks whether stepping from curPos to nextPos crosses a CLOSED hinged door leaf.
   */
  isBlockedByClosedDoor(curPos, nextPos, doors, ignoreDoor = null) {
    if (!doors || !doors.length) return false;
    for (const dc of doors) {
      if (dc === ignoreDoor) continue;
      const openRatio = Math.abs(dc.currentAngle) / Math.max(0.05, Math.abs(dc.openAngle));
      if (openRatio >= 0.65) continue;
      const distNext = nextPos.distanceTo(dc.worldPos);
      const distCur = curPos.distanceTo(dc.worldPos);
      if (distNext < 0.88 && distNext < distCur) return true;
      if (dc.outsidePos && dc.insidePos && distCur < 2.2) {
        const wasOut = curPos.distanceTo(dc.outsidePos) < curPos.distanceTo(dc.insidePos);
        const nowOut = nextPos.distanceTo(dc.outsidePos) < nextPos.distanceTo(dc.insidePos);
        if (wasOut !== nowOut) return true;
      }
    }
    return false;
  }

  /**
   * Checks solid walls, bastion towers, fences & 3D furniture AABBs.
   * Uses fast multi-height whisker raycasts (zero wall penetration, allows stepping OUT if slightly inside).
   */
  isBlockedBySolid(fromPos, candPos, dirVec, dist, { radius = 0.32, checkFurnitureBoxes = true, fastAgent = false } = {}) {
    if (checkFurnitureBoxes) {
      const feetY = candPos.y + 0.14;
      const headY = candPos.y + 1.68;
      for (const entry of this.solidBoxes) {
        const b = entry.box;
        if (headY < b.min.y || feetY > b.max.y) continue;
        const cx = THREE.MathUtils.clamp(candPos.x, b.min.x, b.max.x);
        const cz = THREE.MathUtils.clamp(candPos.z, b.min.z, b.max.z);
        const dCandSq = (candPos.x - cx) * (candPos.x - cx) + (candPos.z - cz) * (candPos.z - cz);
        if (dCandSq < radius * radius) {
          const fx = THREE.MathUtils.clamp(fromPos.x, b.min.x, b.max.x);
          const fz = THREE.MathUtils.clamp(fromPos.z, b.min.z, b.max.z);
          const dFromSq = (fromPos.x - fx) * (fromPos.x - fx) + (fromPos.z - fz) * (fromPos.z - fz);
          if (dCandSq <= dFromSq + 1e-4) return true;
        }
      }
    }

    if (!this.solidMeshes.length) return false;
    const reach = dist + (fastAgent ? 0.36 : 0.42);
    const heights = fastAgent ? [0.55, 1.32] : [0.28, 0.72, 1.38];
    const angles = fastAgent ? [0, 0.42, -0.42] : [0, 0.46, -0.46];

    for (const h of heights) {
      this._tmpOrigin.set(fromPos.x, fromPos.y + h, fromPos.z);
      for (const ang of angles) {
        if (ang === 0) {
          this._tmpDir.copy(dirVec);
        } else {
          const c = Math.cos(ang), s = Math.sin(ang);
          this._tmpDir.set(dirVec.x * c - dirVec.z * s, 0, dirVec.x * s + dirVec.z * c);
        }
        this._raycaster.set(this._tmpOrigin, this._tmpDir);
        this._raycaster.far = ang === 0 ? reach : reach * 0.90;
        if (this._raycaster.intersectObjects(this.solidMeshes, false).length > 0) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Resolves a horizontal step (dx, dz) for any citizen with solid wall blocking & smooth tangent wall-sliding.
   * NEVER allows walking or being pushed sideways through a wall, bastion tower, or closed door!
   */
  resolveAgentMove(pos, dx, dz, doors, { radius = 0.28, ignoreDoor = null } = {}) {
    const dLen = Math.hypot(dx, dz);
    if (dLen < 1e-5) return { moved: false, actualDx: 0, actualDz: 0, blocked: false };

    const tryStep = (sx, sz) => {
      const len = Math.hypot(sx, sz);
      if (len < 1e-5) return false;
      this._tmpCand.set(pos.x + sx, pos.y, pos.z + sz);
      if (Math.abs(this._tmpCand.x) > 105 || this._tmpCand.z < -125 || this._tmpCand.z > 78) return false;
      if (this.isBlockedByClosedDoor(pos, this._tmpCand, doors, ignoreDoor)) return false;
      const dir = new THREE.Vector3(sx / len, 0, sz / len);
      if (this.isBlockedBySolid(pos, this._tmpCand, dir, len, { radius, checkFurnitureBoxes: true, fastAgent: true })) {
        return false;
      }
      pos.x = this._tmpCand.x;
      pos.z = this._tmpCand.z;
      return true;
    };

    if (tryStep(dx, dz)) {
      return { moved: true, actualDx: dx, actualDz: dz, blocked: false };
    }
    // Smooth tangent slide along X or Z independently (prevents clipping corners & prevents getting wedged!)
    if (Math.abs(dx) > Math.abs(dz)) {
      if (tryStep(dx * 0.85, 0)) return { moved: true, actualDx: dx * 0.85, actualDz: 0, blocked: true };
      if (tryStep(0, dz * 0.85)) return { moved: true, actualDx: 0, actualDz: dz * 0.85, blocked: true };
    } else {
      if (tryStep(0, dz * 0.85)) return { moved: true, actualDx: 0, actualDz: dz * 0.85, blocked: true };
      if (tryStep(dx * 0.85, 0)) return { moved: true, actualDx: dx * 0.85, actualDz: 0, blocked: true };
    }
    // Gentle perpendicular step-around if head-on against a small prop/brazier/post
    const px = -dz * 0.65;
    const pz = dx * 0.65;
    if (tryStep(px, pz)) return { moved: true, actualDx: px, actualDz: pz, blocked: true };
    if (tryStep(-px, -pz)) return { moved: true, actualDx: -px, actualDz: -pz, blocked: true };

    return { moved: false, actualDx: 0, actualDz: 0, blocked: true };
  }

  hasCeilingAbove(pos) {
    if (!this.solidMeshes.length) return false;
    this._tmpOrigin.set(pos.x, pos.y + 1.1, pos.z);
    this._raycaster.set(this._tmpOrigin, this._up);
    this._raycaster.far = 0.78;
    return this._raycaster.intersectObjects(this.solidMeshes, false).length > 0;
  }
}
