/**
 * Spatial coordinate map for Dream Campus (Three.js Y-up coordinates).
 * Blender (X, Y, Z) exported with export_yup=True maps to Three.js (X, Z, -Y).
 */

export const WALKABLE_BOUNDS = {
  minX: -5.4,
  maxX: 5.3,
  minZ: -48.0,
  maxZ: 10.0,
};

export const LANDMARKS = {
  classroom_window: {
    id: 'classroom_window',
    label: 'Glowing Classroom Windows (where we sat closer)',
    pos: { x: -4.8, y: 0.14, z: -7.2 },
    sitYaw: Math.PI / 2,
  },
  bench_1: {
    id: 'bench_1',
    label: 'South Campus Park Bench',
    pos: { x: 4.95, y: 0.14, z: -2.0 },
    sitPos: { x: 5.25, y: 0.14, z: -2.0 },
    sitYaw: -Math.PI / 2,
  },
  bench_2: {
    id: 'bench_2',
    label: 'Mid-Avenue Park Bench',
    pos: { x: 4.95, y: 0.14, z: -13.5 },
    sitPos: { x: 5.25, y: 0.14, z: -13.5 },
    sitYaw: -Math.PI / 2,
  },
  streetlamp_mid: {
    id: 'streetlamp_mid',
    label: 'Glowing Streetlamp by the Classroom',
    pos: { x: -2.8, y: 0.04, z: -12.5 },
  },
  road_center: {
    id: 'road_center',
    label: 'Center of the Wet Campus Road',
    pos: { x: 0.0, y: 0.04, z: -7.2 },
  },
  campus_gate: {
    id: 'campus_gate',
    label: 'Distant Misty Stone Campus Archway',
    pos: { x: 0.0, y: 0.04, z: -42.0 },
  },
  south_exit: {
    id: 'south_exit',
    label: 'South Departure Road (walking away)',
    pos: { x: -0.9, y: 0.04, z: 5.0 },
  },
};

export const INITIAL_SPAWNS = {
  dreamer: {
    pos: { x: -1.15, y: 0.04, z: -2.6 },
    // Paused mid-departure, already looking half-back down the glistening campus road toward Jxj!
    yaw: Math.PI - 0.35,
  },
  jxj: {
    pos: { x: 0.55, y: 0.04, z: -11.4 },
    // Facing +Z toward the Dreamer down the wet autumn road!
    yaw: -0.18,
  },
};

export const CAMERA_PRESETS = {
  over_shoulder: {
    label: 'Dream Moment',
    pos: [-2.35, 1.62, 0.75],
    target: [0.25, 1.28, -9.8],
  },
  wide_avenue: {
    label: 'Wide Avenue',
    pos: [3.1, 2.75, 3.6],
    target: [-0.6, 1.7, -14.5],
  },
  classroom_view: {
    label: 'From Classroom',
    pos: [-10.5, 1.85, -4.4],
    target: [-2.0, 1.25, -8.5],
  },
  close_couple: {
    label: 'Follow Pair',
    dynamic: 'midpoint',
  },
  dreamer_pov: {
    label: "Dreamer's Eyes",
    dynamic: 'eye_dreamer',
  },
  jxj_pov: {
    label: "Jxj's Eyes",
    dynamic: 'eye_jxj',
  },
};
