// ---------------------------------------------------------------------------
// Living Whiterun — Stateful Physical World Object Catalog & Affordance Engine
// Grounded in Gibson's Ecological Affordances: each object advertises real
// actions based on its live physical state (lit/unlit, servings, entries, owner).
// ---------------------------------------------------------------------------

export const OBJECT_TYPE_META = {
  lantern: {
    itemName: 'Brass Lantern',
    price: 8,
    carryable: true,
    emitsLight: true,
    defaultState: { lit: true, fuel: 100 },
  },
  stew_pot: {
    itemName: 'Venison Stew',
    price: 6,
    carryable: false,
    defaultState: { servings: 4, temp: 'hot' },
  },
  mead_mug: {
    itemName: 'Honeyed Mead',
    price: 5,
    carryable: true,
    edibleRestore: 22,
    defaultState: { servings: 2 },
  },
  bread_loaf: {
    itemName: 'Hearth Bread',
    price: 4,
    carryable: true,
    edibleRestore: 34,
    defaultState: { warm: true },
  },
  apple_basket: {
    itemName: 'Mountain Apples',
    price: 3,
    carryable: false,
    edibleRestore: 24,
    defaultState: { servings: 4 },
  },
  iron_dagger: {
    itemName: 'Iron Dagger',
    price: 12,
    carryable: true,
    defaultState: { sharp: true },
  },
  whetstone: {
    itemName: 'Whetstone',
    price: 5,
    carryable: false,
    defaultState: { uses: 20 },
  },
  lute: {
    itemName: 'Nordic Lute',
    price: 18,
    carryable: false,
    instrument: 'lute',
    defaultState: { tuned: true, lastPlayedBy: '' },
  },
  flute: {
    itemName: 'Carved Pine Flute',
    price: 10,
    carryable: false,
    instrument: 'flute',
    defaultState: { tuned: true, lastPlayedBy: '' },
  },
  book: {
    itemName: 'Leather Journal',
    price: 9,
    carryable: false,
    readable: true,
    defaultState: { entries: [] },
  },
  compass: {
    itemName: "Torstein's Brass Compass",
    price: 0,
    carryable: false,
    defaultState: { inspectedCount: 0 },
  },
  salve_vial: {
    itemName: 'Healing Salve',
    price: 8,
    carryable: true,
    defaultState: { doses: 2 },
  },
  herbs_bundle: {
    itemName: 'Mountain Herbs',
    price: 5,
    carryable: true,
    defaultState: { fresh: true },
  },
  firewood: {
    itemName: 'Firewood',
    price: 4,
    carryable: true,
    defaultState: { dry: true },
  },
  trout: {
    itemName: 'River Trout',
    price: 6,
    carryable: true,
    edibleRestore: 30,
    defaultState: { fresh: true },
  },
};

export function itemNameToObjectType(itemName = '') {
  const n = itemName.toLowerCase();
  if (n.includes('lantern')) return 'lantern';
  if (n.includes('mead')) return 'mead_mug';
  if (n.includes('bread') || n.includes('wheat')) return 'bread_loaf';
  if (n.includes('apple')) return 'apple_basket';
  if (n.includes('dagger') || n.includes('horseshoe') || n.includes('ingot')) return 'iron_dagger';
  if (n.includes('salve')) return 'salve_vial';
  if (n.includes('herb')) return 'herbs_bundle';
  if (n.includes('firewood') || n.includes('timber') || n.includes('plank')) return 'firewood';
  if (n.includes('trout')) return 'trout';
  if (n.includes('stew')) return 'stew_pot';
  return 'bread_loaf';
}

export function createInitialWorldObjects() {
  return [
    {
      id: 'obj_stones_lantern',
      type: 'lantern',
      name: "Traveler's Brass Lantern",
      ownerId: null,
      where: 'world',
      anchor: { mesh: 'StandingStones_Altar', offset: [-0.36, 0.06] },
      position: null,
      rotY: 0.4,
      state: { lit: true, fuel: 100 },
    },
    {
      id: 'obj_stones_tablet',
      type: 'book',
      name: 'Ancient Standing Stones Codex',
      ownerId: null,
      where: 'world',
      anchor: { mesh: 'StandingStones_Altar', offset: [0.30, -0.05] },
      position: null,
      rotY: -0.3,
      state: {
        entries: [
          { author: 'Elder Soren', day: 1, text: 'The six monoliths on the western ridge predate even Dragonsreach. Their runes hum faintly whenever the northern dragon stirs.' },
          { author: 'Wayfarer', day: 1, text: 'Follow the dirt road east past the stables and stone arch to reach Whiterun Market Square and the Bannered Tavern.' },
        ],
      },
    },
    {
      id: 'obj_tavern_stew_pot',
      type: 'stew_pot',
      name: "Freya's Venison Stew Pot",
      ownerId: 'freya',
      where: 'world',
      anchor: { mesh: 'Tavern_BarTop', offset: [-0.55, 0.0] },
      position: null,
      rotY: 0,
      state: { servings: 4, temp: 'hot' },
    },
    {
      id: 'obj_tavern_mead_1',
      type: 'mead_mug',
      name: 'Frothing Honeyed Mead',
      ownerId: 'freya',
      where: 'world',
      anchor: { mesh: 'Tavern_BarTop', offset: [0.48, 0.06] },
      position: null,
      rotY: 0.5,
      state: { servings: 2 },
    },
    {
      id: 'obj_tavern_lute',
      type: 'lute',
      name: "Henrik's Carved Nordic Lute",
      ownerId: 'freya',
      where: 'world',
      anchor: { mesh: 'Tavern_Table_0', offset: [0.05, 0.0] },
      position: null,
      rotY: 0.65,
      state: { tuned: true, lastPlayedBy: '' },
    },
    {
      id: 'obj_tavern_lantern',
      type: 'lantern',
      name: 'Tavern Hearth Lantern',
      ownerId: 'freya',
      where: 'world',
      anchor: { mesh: 'Tavern_Table_1', offset: [0.0, 0.0] },
      position: null,
      rotY: 0.2,
      state: { lit: true, fuel: 95 },
    },
    {
      id: 'obj_bakery_bread_1',
      type: 'bread_loaf',
      name: 'Warm Hearth Bread Loaf',
      ownerId: 'astrid',
      where: 'world',
      anchor: { mesh: 'Bakery_Counter', offset: [-0.28, 0.05] },
      position: null,
      rotY: 0.3,
      state: { warm: true },
    },
    {
      id: 'obj_market_apples',
      type: 'apple_basket',
      name: 'Basket of Mountain Apples',
      ownerId: 'astrid',
      where: 'world',
      anchor: { mesh: 'MarketStall_Produce_Counter', offset: [0.36, 0.08] },
      position: null,
      rotY: 0.1,
      state: { servings: 4 },
    },
    {
      id: 'obj_market_dagger',
      type: 'iron_dagger',
      name: "Ulfrik's Forged Iron Dagger",
      ownerId: 'ulfrik',
      where: 'world',
      anchor: { mesh: 'MarketStall_Crafts_Counter', offset: [0.32, 0.06] },
      position: null,
      rotY: 0.75,
      state: { sharp: true },
    },
    {
      id: 'obj_forge_whetstone',
      type: 'whetstone',
      name: "Blacksmith's Honing Whetstone",
      ownerId: 'ulfrik',
      where: 'world',
      anchor: { mesh: 'Anvil_Body', offset: [0.16, 0.0] },
      position: null,
      rotY: 0.2,
      state: { uses: 20 },
    },
    {
      id: 'obj_ulfrik_compass',
      type: 'compass',
      name: "Torstein's Brass Compass",
      ownerId: 'ulfrik',
      where: 'world',
      anchor: { mesh: 'Blacksmith_House_Table', offset: [-0.22, 0.06] },
      position: null,
      rotY: 0.4,
      state: { inspectedCount: 0 },
    },
    {
      id: 'obj_ulfrik_lantern',
      type: 'lantern',
      name: "Blacksmith's Iron Lantern",
      ownerId: 'ulfrik',
      where: 'world',
      anchor: { mesh: 'Blacksmith_House_Table', offset: [0.26, -0.06] },
      position: null,
      rotY: 0.0,
      state: { lit: true, fuel: 90 },
    },
    {
      id: 'obj_astrid_ledger',
      type: 'book',
      name: "Astrid's Market Trade Ledger",
      ownerId: 'astrid',
      where: 'world',
      anchor: { mesh: 'Cottage_West1_Astrid_Table', offset: [0.0, 0.0] },
      position: null,
      rotY: -0.2,
      state: {
        entries: [
          { author: 'Astrid', day: 1, text: 'Apple harvest from the southern farm came in sweet and crisp. Keep two extra loaves warm for Alden after his cold gate watch.' },
          { author: 'Astrid', day: 4, text: 'A cloaked Traveler arrived from the Standing Stones asking for town news and hearth bread—seemed honest enough.' },
        ],
      },
    },
    {
      id: 'obj_alden_flute',
      type: 'flute',
      name: "Uncle's Carved Pine Flute",
      ownerId: 'alden',
      where: 'world',
      anchor: { mesh: 'Cottage_West2_Alden_Table', offset: [0.0, 0.0] },
      position: null,
      rotY: 0.5,
      state: { tuned: true, lastPlayedBy: '' },
    },
    {
      id: 'obj_soren_chronicle',
      type: 'book',
      name: 'Chronicle of Whiterun Hold',
      ownerId: 'soren',
      where: 'world',
      anchor: { mesh: 'Temple_Sanctuary_Soren_Table', offset: [0.0, 0.0] },
      position: null,
      rotY: 0.15,
      state: {
        entries: [
          { author: 'Soren', day: 1, text: 'On the Sacred Gildergreen: its pink blossoms still drift down across Wind District even when frost clings to the mountain crest.' },
          { author: 'Soren', day: 3, text: 'My eyes grow dimmer by candlelight, yet I must set down how our small town endures—blacksmith, merchant, guard, innkeeper, and Jarl bound like roots under stone.' },
        ],
      },
    },
    {
      id: 'obj_temple_salve',
      type: 'salve_vial',
      name: "Herbalist's Healing Salve",
      ownerId: 'soren',
      where: 'world',
      anchor: { mesh: 'Temple_AlchemyDesk', offset: [0.22, 0.04] },
      position: null,
      rotY: 0.0,
      state: { doses: 2 },
    },
    {
      id: 'obj_meadhall_mead',
      type: 'mead_mug',
      name: 'Companions Spiced Mead Tankard',
      ownerId: null,
      where: 'world',
      anchor: { mesh: 'MeadHall_Table_27.7', offset: [0.0, 0.0] },
      position: null,
      rotY: 0.3,
      state: { servings: 3 },
    },
    {
      id: 'obj_keep_ledger',
      type: 'book',
      name: "Jarl Balgruuf's Hold Decrees",
      ownerId: 'balgruuf',
      where: 'world',
      anchor: { mesh: 'Keep_WarTable', offset: [0.42, 0.14] },
      position: null,
      rotY: -0.4,
      state: {
        entries: [
          { author: 'Jarl Balgruuf', day: 1, text: 'Maintain watch at the Main Gate and Outer Watchtower. Should the dragon descend from the northern peak, sound the warning and shelter the townsfolk.' },
          { author: 'Jarl Balgruuf', day: 5, text: 'Autumn grain stores hold steady thanks to Astrid and the southern farms. Keep hearth fires lit through the cold mountain nights.' },
        ],
      },
    },
    {
      id: 'obj_sawmill_firewood',
      type: 'firewood',
      name: 'Split Pine Firewood Bundle',
      ownerId: null,
      where: 'world',
      anchor: { mesh: 'Sawmill_Bench', offset: [0.25, 0.0] },
      position: null,
      rotY: 0.1,
      state: { dry: true },
    },
  ];
}

export function describeObjectForPrompt(obj) {
  const parts = [`${obj.name} (${obj.id}, ${obj.type})`];
  if (obj.type === 'lantern') parts.push(obj.state?.lit ? 'LIT glowing warmly' : 'EXTINGUISHED dark');
  else if (obj.type === 'stew_pot') parts.push(`${obj.state?.servings ?? 0} hot servings left`);
  else if (obj.type === 'apple_basket') parts.push(`${obj.state?.servings ?? 0} crisp apples left`);
  else if (obj.type === 'mead_mug') parts.push(`${obj.state?.servings ?? 1} pours left`);
  else if (obj.type === 'book') parts.push(`${(obj.state?.entries || []).length} written entries`);
  else if (obj.type === 'lute' || obj.type === 'flute') parts.push('playable musical instrument');
  else if (obj.type === 'iron_dagger') parts.push(obj.state?.sharp ? 'razor-sharp' : 'dulled edge');
  if (obj.ownerId) parts.push(`belongs to ${obj.ownerId}`);
  return parts.join(' — ');
}
