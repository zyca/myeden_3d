import * as THREE from 'three';

/**
 * 3D A* Waypoint Navigation Graph for multi-tier Whiterun
 * (Tundra Bridge -> City Gate -> Market -> Interiors -> Stairs -> Sacred Tree -> Keep).
 */
export class NavGraph {
  constructor(data) {
    this.nodes = {};
    this.adj = {};
    this.doors = data.doors || [];
    this.smartObjects = data.smartObjects || {};
    this.braziers = data.braziers || [];

    for (const [id, arr] of Object.entries(data.nodes || {})) {
      this.nodes[id] = new THREE.Vector3(arr[0], arr[1], arr[2]);
      this.adj[id] = [];
    }
    for (const [a, b] of (data.edges || [])) {
      if (this.nodes[a] && this.nodes[b]) {
        const dist = this.nodes[a].distanceTo(this.nodes[b]);
        this.adj[a].push({ id: b, cost: dist });
        this.adj[b].push({ id: a, cost: dist });
      }
    }
  }

  nearestNodeId(pos) {
    let best = null;
    let bestDist = Infinity;
    for (const [id, v] of Object.entries(this.nodes)) {
      const d = v.distanceTo(pos);
      if (d < bestDist) {
        bestDist = d;
        best = id;
      }
    }
    return best;
  }

  findPath(startId, goalId) {
    if (!this.nodes[startId] || !this.nodes[goalId]) return [];
    if (startId === goalId) return [this.nodes[goalId].clone()];

    const open = new Set([startId]);
    const cameFrom = {};
    const gScore = { [startId]: 0 };
    const fScore = { [startId]: this.nodes[startId].distanceTo(this.nodes[goalId]) };

    while (open.size > 0) {
      let current = null;
      let bestF = Infinity;
      for (const id of open) {
        const f = fScore[id] ?? Infinity;
        if (f < bestF) {
          bestF = f;
          current = id;
        }
      }
      if (!current) break;
      if (current === goalId) {
        const path = [];
        let c = current;
        while (c) {
          path.unshift(this.nodes[c].clone());
          c = cameFrom[c];
        }
        return path;
      }

      open.delete(current);
      for (const nb of this.adj[current] || []) {
        const tentativeG = (gScore[current] ?? Infinity) + nb.cost;
        if (tentativeG < (gScore[nb.id] ?? Infinity)) {
          cameFrom[nb.id] = current;
          gScore[nb.id] = tentativeG;
          fScore[nb.id] = tentativeG + this.nodes[nb.id].distanceTo(this.nodes[goalId]);
          open.add(nb.id);
        }
      }
    }
    return [this.nodes[goalId].clone()];
  }
}
