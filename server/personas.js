/**
 * Living Whiterun Circular Scarcity Economy:
 *  - Input-gated crafting (Astrid needs Wheat + Firewood to bake; Freya needs Fish/Venison + Firewood to cook; Ulfrik needs Firewood)
 *  - Standing Town Buy-Orders (direct delivery payouts from buyer's finite purse!)
 *  - Daily Hold Taxes (shopkeepers -> Jarl Balgruuf) funding real Guard & Temple stipends
 *  - Tiered Shelter: Private Wayside Inn Room (8g), Tavern Hearth Straw Mat (3g), Rough Outdoor Sleep (0g)
 *  - Personal Credit Tabs (Debt) & Exhaustion/Starvation Collapse + Neighbor Empathy Rescues
 *  - Slowly Regenerating Natural Resource Pools (fish, wild game, firewood, wheat, herbs, timber)
 *  - Periodic External Caravan (every 3 days at City Gate)
 */

export const INN_NIGHTLY_PRICE = 8;
export const TAVERN_HEARTH_PRICE = 3;
export const INN_OWNER_ID = 'freya';
export const INN_BED_TARGET = 'inn_bed';
export const HEARTH_BED_TARGET = 'tavern_hearth_bed';
export const INN_KEY_NAME = 'Wayside Inn Room Key';

export const ITEM_PRICES = {
  'Mountain Apples': 3,
  'Hearth Bread': 4,
  'Honeyed Mead': 4,
  'Venison Stew': 6,
  'Firewood': 3,
  'Wheat Bundle': 4,
  'Mountain Herbs': 4,
  'River Trout': 5,
  'Timber Planks': 5,
  'Raw Venison': 6,
  'Healing Salve': 8,
  'Iron Ingot': 7,
  'Steel Horseshoe': 9,
  'Iron Dagger': 13,
};

export const EDIBLE_ITEMS = {
  'Venison Stew': 56,
  'Hearth Bread': 42,
  'River Trout': 38,
  'Mountain Apples': 30,
  'Honeyed Mead': 20,
};

/**
 * Slowly regenerating natural resource pools in Whiterun Hold.
 * Prevents infinite farming — once depleted, citizens must wait hours or adapt!
 */
export const RESOURCE_POOL_CONFIG = {
  river_fish:     { label: 'White River Trout',   item: 'River Trout',    max: 3, start: 2, regenHours: 6.0, targets: ['fishing_pier'] },
  eastern_wood:   { label: 'Eastern Firewood',    item: 'Firewood',       max: 4, start: 3, regenHours: 5.0, targets: ['woods_camp'] },
  wild_game:      { label: 'Highland Game',       item: 'Raw Venison',    max: 2, start: 2, regenHours: 10.0, targets: ['outer_watchtower', 'cliff_vista'] },
  wheat_harvest:  { label: 'Southern Wheat',      item: 'Wheat Bundle',   max: 4, start: 3, regenHours: 6.0, targets: ['wheat_field', 'whiterun_stables', 'tundra_windmill'] },
  wild_herbs:     { label: 'Standing-Stones Herbs', item: 'Mountain Herbs', max: 4, start: 3, regenHours: 6.0, targets: ['standing_stones'] },
  sawmill_timber: { label: 'Sawmill Logs',        item: 'Timber Planks',  max: 3, start: 2, regenHours: 7.0, targets: ['sawmill_job'] },
};

/**
 * Real Supply-Chain Recipes: Shopkeepers CANNOT conjure finished food/steel from thin air!
 * Every batch consumes real raw inputs and produces realistic margin!
 */
export const CRAFT_RECIPES = {
  market_bakery: {
    owner: 'astrid',
    inputs: ['Wheat Bundle', 'Firewood'],
    outputItem: 'Hearth Bread',
    outputCount: 3, // Input cost 4+3=7g -> 3 loaves @ 4g = 12g (net +5g margin!)
    verb: 'baked 3 fresh loaves of Hearth Bread',
  },
  tavern_bar: {
    owner: 'freya',
    inputsAnyOf: [['River Trout', 'Raw Venison'], ['Firewood']],
    outputItem: 'Venison Stew',
    outputCount: 2, // Input cost 5-6+3=8-9g -> 2 bowls @ 6g = 12g (net +3-4g margin!)
    verb: 'simmered 2 steaming pots of Venison Stew',
  },
  blacksmith_forge: {
    owner: 'ulfrik',
    inputs: ['Firewood'],
    outputItem: 'Steel Horseshoe',
    altOutput: 'Iron Dagger',
    outputCount: 1, // Input cost 3g -> sells for 9-13g
    verb: 'forged steel',
  },
  sacred_tree_plaza: {
    owner: 'soren',
    inputs: ['Mountain Herbs'],
    outputItem: 'Healing Salve',
    outputCount: 1, // Input cost 4g -> sells for 8g
    verb: 'compounded Healing Salve',
  },
};

/**
 * Standing Town Buy-Orders: Laborers bringing raw goods to a buyer's workplace get paid
 * DIRECTLY out of the buyer's real purse (only if buyer has enough gold & stock < cap)!
 */
export const STANDING_BUY_ORDERS = [
  { buyerId: 'astrid',   target: 'market_bakery',    item: 'Wheat Bundle',   price: 4, maxStock: 3, label: 'Astrid buys Wheat Bundle (4g)' },
  { buyerId: 'astrid',   target: 'market_bakery',    item: 'Firewood',       price: 3, maxStock: 3, label: 'Astrid buys Firewood (3g)' },
  { buyerId: 'astrid',   target: 'market_produce',   item: 'Wheat Bundle',   price: 4, maxStock: 3, label: 'Astrid buys Wheat Bundle (4g)' },
  { buyerId: 'astrid',   target: 'market_produce',   item: 'Firewood',       price: 3, maxStock: 3, label: 'Astrid buys Firewood (3g)' },
  { buyerId: 'freya',    target: 'tavern_bar',       item: 'River Trout',    price: 5, maxStock: 3, label: 'Freya buys River Trout (5g)' },
  { buyerId: 'freya',    target: 'tavern_bar',       item: 'Raw Venison',    price: 6, maxStock: 2, label: 'Freya buys Raw Venison (6g)' },
  { buyerId: 'freya',    target: 'tavern_bar',       item: 'Firewood',       price: 3, maxStock: 3, label: 'Freya buys Firewood (3g)' },
  { buyerId: 'freya',    target: 'tavern_bar',       item: 'Mountain Herbs', price: 4, maxStock: 2, label: 'Freya buys Mountain Herbs (4g)' },
  { buyerId: 'freya',    target: 'tavern_firepit',   item: 'Firewood',       price: 3, maxStock: 3, label: 'Freya buys Firewood (3g)' },
  { buyerId: 'freya',    target: 'tavern_firepit',   item: 'River Trout',    price: 5, maxStock: 3, label: 'Freya buys River Trout (5g)' },
  { buyerId: 'ulfrik',   target: 'blacksmith_forge', item: 'Firewood',       price: 3, maxStock: 3, label: 'Ulfrik buys Firewood for forge (3g)' },
  { buyerId: 'ulfrik',   target: 'blacksmith_forge', item: 'Healing Salve',  price: 7, maxStock: 1, label: 'Ulfrik buys Healing Salve for shoulder (7g)' },
  { buyerId: 'balgruuf', target: 'jarl_throne',      item: 'Timber Planks',  price: 5, maxStock: 2, label: 'Jarl buys Timber Planks for wall repair (5g)' },
  { buyerId: 'balgruuf', target: 'jarl_throne',      item: 'Steel Horseshoe', price: 8, maxStock: 2, label: 'Jarl buys Steel Horseshoe for stables (8g)' },
  { buyerId: 'balgruuf', target: 'jarl_throne',      item: 'Healing Salve',  price: 7, maxStock: 2, label: 'Jarl buys Healing Salve for Hold stores (7g)' },
];

/**
 * Daily Property & Shop Taxes paid at dawn strictly into Jarl Balgruuf's finite purse (zero-sum!).
 */
export const DAILY_HOLD_TAXES = {
  astrid: { amount: 4, minReserve: 10, label: 'Bakery & Cottage Hold Tax (4g)' },
  freya:  { amount: 3, minReserve: 10, label: 'Tavern & Wayside Inn Tax (3g)' },
  ulfrik: { amount: 2, minReserve: 10, label: 'Forge & Cottage Tax (2g)' },
};

/**
 * Real Public-Service Contracts paid DIRECTLY out of Jarl Balgruuf's finite purse (max 1/day each!)
 * so Hold taxes circulate right back to homeless laborers who perform genuine civic duty!
 */
export const HOLD_SERVICE_CONTRACTS = {
  alden: {
    targets: ['city_gate_post', 'outer_watchtower', 'keep_overlook'],
    pay: 5,
    minJarlPurse: 10,
    label: 'City Gate Watch Duty Pay (5g from Jarl Balgruuf)',
  },
  soren: {
    targets: ['blossoming_temple'],
    pay: 4,
    minJarlPurse: 10,
    label: 'Temple & Chronicle Stipend (4g from Jarl Balgruuf)',
  },
};

export const DOOR_LOCK_RULES = {
  Door_Blacksmith: { label: "Ulfrik's Cottage Door", mode: 'always_locked', keyName: "Ulfrik's Cottage Key", ownerId: 'ulfrik' },
  Door_Astrid:     { label: "Astrid's Cottage Door", mode: 'always_locked', keyName: "Astrid's Cottage Key", ownerId: 'astrid' },
  Door_Alden:      { label: 'The Wayside Inn Door (8g/night)', mode: 'always_locked', keyName: INN_KEY_NAME, masterKey: 'Wayside Inn Master Key', ownerId: 'freya', isInn: true },
  Door_Soren:      { label: 'Foreclosed Wind District Cottage (Locked)', mode: 'always_locked', keyName: 'Foreclosed Cottage Key', ownerId: 'balgruuf' },
  Door_Tavern:     { label: 'Bannered Tavern Door', mode: 'night_locked', openHours: [7.0, 23.5], keyName: 'Bannered Tavern Key', ownerId: 'freya' },
  Door_Bakery:     { label: 'Whiterun Hearth Bakery Door', mode: 'night_locked', openHours: [6.5, 20.5], keyName: 'Bakery Key', ownerId: 'astrid' },
  Door_Temple:     { label: 'Blossoming Temple Door', mode: 'night_locked', openHours: [6.5, 20.0], keyName: 'Temple Key', ownerId: 'balgruuf' },
  Door_MeadHall:   { label: 'Jorrvaskr Mead Hall Door', mode: 'night_locked', openHours: [7.0, 21.0], keyName: 'Jorrvaskr Key', ownerId: 'balgruuf' },
  Door_KeepL:      { label: 'Dragonsreach Keep Door', mode: 'night_locked', openHours: [7.0, 21.0], keyName: 'Dragonsreach Key', ownerId: 'balgruuf' },
  Door_KeepR:      { label: 'Dragonsreach Keep Door', mode: 'night_locked', openHours: [7.0, 21.0], keyName: 'Dragonsreach Key', ownerId: 'balgruuf' },
};

export function doorAllowsEntry(doorId, agentKeys = [], hour = 12.0) {
  const rule = DOOR_LOCK_RULES[doorId];
  if (!rule) return { allowed: true, reason: 'unlocked' };
  const keys = Array.isArray(agentKeys) ? agentKeys : [];
  if (keys.includes(rule.keyName) || (rule.masterKey && keys.includes(rule.masterKey))) {
    return { allowed: true, reason: 'key', usedKey: keys.includes(rule.keyName) ? rule.keyName : rule.masterKey };
  }
  if (rule.mode === 'night_locked' && Array.isArray(rule.openHours)) {
    const [openH, closeH] = rule.openHours;
    if (hour >= openH && hour < closeH) return { allowed: true, reason: 'public_hours' };
    return { allowed: false, reason: 'locked_night', keyName: rule.keyName, label: rule.label };
  }
  return { allowed: false, reason: 'locked_private', keyName: rule.keyName, label: rule.label };
}

export const OWNER_WORKPLACES = {
  blacksmith_forge: 'ulfrik',
  market_produce: 'astrid',
  market_bakery: 'astrid',
  tavern_bar: 'freya',
  city_gate_post: 'alden',
  keep_overlook: 'alden',
  outer_watchtower: 'alden',
  meadhall_yard: 'alden',
  sacred_tree_plaza: 'soren',
  blossoming_temple: 'soren',
  standing_stones: 'soren',
  jarl_throne: 'balgruuf',
  keep_war_table: 'balgruuf',
};

export const OPEN_TOWN_JOBS = new Set([
  'sawmill_job',
  'woods_camp',
  'wheat_field',
  'tundra_windmill',
  'fishing_pier',
  'whiterun_stables',
  'standing_stones',
  'cliff_vista',
]);

export const CUSTOMER_FOOD_SPOTS = {
  tavern_bar:      { owner: 'freya',  meal: 'Venison Stew',    price: 6, hungerRestore: 56, place: 'Bannered Tavern', requiredStock: 'Venison Stew' },
  tavern_firepit:  { owner: 'freya',  meal: 'Honeyed Mead & Stew', price: 5, hungerRestore: 46, place: 'Bannered Tavern Firepit', requiredStock: 'Venison Stew' },
  market_bakery:   { owner: 'astrid', meal: 'Hearth Bread',    price: 4, hungerRestore: 42, place: 'Whiterun Hearth Bakery', requiredStock: 'Hearth Bread' },
  market_produce:  { owner: 'astrid', meal: 'Mountain Apples', price: 3, hungerRestore: 30, place: 'Market Square Produce Stall', requiredStock: 'Mountain Apples' },
  keep_feast_hall: { owner: 'balgruuf', meal: 'Royal Venison Feast', price: 8, hungerRestore: 56, place: 'Dragonsreach Great Hall', ownerOnlyFree: true },
  jorrvaskr_hall:  { owner: 'freya',  meal: 'Spiced Mead',     price: 4, hungerRestore: 28, place: 'Jorrvaskr Mead Hall' },
};

/**
 * All natural gathering sites draw from finite slowly-regenerating `RESOURCE_POOL_CONFIG` pools!
 * All wages = 0g (money ONLY circulates via Standing Buy-Orders, Hold Contracts, Trade, Barter, or Caravan!).
 */
export const WORK_PRODUCTION = {
  blacksmith_forge:  { jobLabel: 'Blacksmith Forge',          items: ['Steel Horseshoe', 'Iron Dagger'], wage: 0, verb: 'forged', recipeKey: 'blacksmith_forge' },
  sawmill_job:       { jobLabel: 'East Valley Sawmill',       items: ['Timber Planks'],  wage: 0, verb: 'sawed',     resourcePool: 'sawmill_timber' },
  whiterun_stables:  { jobLabel: 'Whiterun Stables',          items: ['Wheat Bundle'],   wage: 0, verb: 'baled',     resourcePool: 'wheat_harvest' },
  woods_camp:        { jobLabel: 'Eastern Pine Woods Camp',   items: ['Firewood'],       wage: 0, verb: 'chopped',   resourcePool: 'eastern_wood' },
  wheat_field:       { jobLabel: 'Southern Wheat Fields',     items: ['Wheat Bundle'],   wage: 0, verb: 'harvested', resourcePool: 'wheat_harvest' },
  tundra_windmill:   { jobLabel: 'Valley Windmill',           items: ['Wheat Bundle'],   wage: 0, verb: 'milled',    resourcePool: 'wheat_harvest' },
  fishing_pier:      { jobLabel: 'White River Fishing Pier',  items: ['River Trout'],    wage: 0, verb: 'caught',    resourcePool: 'river_fish', catchChance: 0.72 },
  outer_watchtower:  { jobLabel: 'Outer Tundra Watch & Hunt', items: ['Raw Venison'],    wage: 0, verb: 'hunted',    resourcePool: 'wild_game', catchChance: 0.65 },
  cliff_vista:       { jobLabel: 'Highland Game Trail',       items: ['Raw Venison'],    wage: 0, verb: 'tracked',   resourcePool: 'wild_game', catchChance: 0.55 },
  city_gate_post:    { jobLabel: 'Whiterun Main Gate Watch',  items: [],                 wage: 0, verb: 'patrolled' },
  keep_overlook:     { jobLabel: 'Dragonsreach Keep Watch',   items: [],                 wage: 0, verb: 'stood lookout at' },
  meadhall_yard:     { jobLabel: 'Companions Training Yard',  items: [],                 wage: 0, verb: 'drilled at' },
  jorrvaskr_hall:    { jobLabel: 'Jorrvaskr Great Mead Hall', items: [],                 wage: 0, verb: 'sharpened blades at' },
  tavern_bar:        { jobLabel: 'Bannered Tavern Hearth',    items: ['Venison Stew'],   wage: 0, verb: 'simmered',  recipeKey: 'tavern_bar' },
  sacred_tree_plaza: { jobLabel: 'Sacred Tree Apothecary',    items: ['Healing Salve'],  wage: 0, verb: 'compounded', recipeKey: 'sacred_tree_plaza' },
  blossoming_temple: { jobLabel: 'Temple of the Blossoming Grove', items: [],            wage: 0, verb: 'tended and chronicled at' },
  standing_stones:   { jobLabel: 'Standing Stones Herb Gathering', items: ['Mountain Herbs'], wage: 0, verb: 'foraged', resourcePool: 'wild_herbs' },
  market_produce:    { jobLabel: 'Market Square Produce Stall', items: ['Mountain Apples'], wage: 0, verb: 'sorted' },
  market_bakery:     { jobLabel: 'Market Square Bakery',      items: ['Hearth Bread'],   wage: 0, verb: 'baked',     recipeKey: 'market_bakery' },
  jarl_throne:       { jobLabel: 'Dragonsreach High Throne',  items: [],                 wage: 0, verb: 'governed from' },
  keep_war_table:    { jobLabel: 'Dragonsreach War Table',    items: [],                 wage: 0, verb: 'planned Hold defenses at' },
};

export const TOWNSFOLK_PROFILES = {
  ulfrik: {
    id: 'ulfrik',
    name: 'Ulfrik',
    pronoun: 'his',
    age: 46,
    role: 'Master Blacksmith',
    housed: true,
    ownedKeys: ["Ulfrik's Cottage Key"],
    dailyRhythm: 'Needs Firewood (3g) to fuel his forge and craft Steel Horseshoes (9g) & Iron Daggers (13g). Sells steel to Jarl Balgruuf, neighbors, or the periodic Merchant Caravan, and pays 2g/day cottage tax.',
    favoriteSpots: ['blacksmith_forge', 'woods_camp', 'city_gate_post', 'market_bakery', 'jarl_throne', 'tavern_firepit', 'chest_ulfrik'],
    homeName: "Ulfrik's Blacksmith Cottage (locked private cottage behind the forge)",
    homeBed: 'bed_ulfrik',
    homeChest: 'chest_ulfrik',
    workplace: 'blacksmith_forge',
    startingGold: 18,
    startingInventory: ['Firewood', 'Steel Horseshoe', 'Iron Dagger'],
    startingHomeStorage: ["Torstein's Brass Compass", 'Iron Ingot'],
    startingMood: { valence: 10, calmness: 58, warmth: 56, craving: 38, mood: 'Steady & Frugal', moodCause: 'Forge needs firewood and buyers to pay daily tax and meals' },
    lifeStory: `Born 46 winters ago in snowy Windhelm to a line of ship-smiths. Built his forge inside Whiterun's gate and owns his locked timber cottage (2g/day Hold tax). His forge burns real Firewood to hammer horseshoes and daggers—he buys Firewood from laborers (3g) and sells steel to Jarl Balgruuf, neighbors, or the visiting merchant caravan.`,
    personality: `Gruff on the surface, deeply loyal and tender-hearted underneath. Short, clipped Nordic phrasing—says "Hah", "Good iron", "By Shor's beard"—grounded in weight, heat, calluses, and fair trade.`,
    relationships: `Freya: owes her deep gratitude and eats her stew when coin allows. Astrid: sharp haggling rival. Alden: respects the homeless guard and gladly pays 3g when Alden hauls him Firewood. Soren: buys his Healing Salve (7g) for his aching shoulder when coin allows. Jarl Balgruuf: loyal customer for steel.`,
    privateSecret: `His left shoulder stiffness worsens every winter; secretly fears seeing a good man collapse hungry in his town.`,
    coreMemories: [
      'Forging my first balanced iron blade at age fourteen beside my father.',
      'Standing on Windhelm’s frozen pier watching Torstein’s ship vanish—keeping only his brass compass in my locked cottage.',
      'The evening Freya brought hot stew to my anvil in the pouring rain.',
      'Paying my 2g Hold tax faithfully so Whiterun stays strong.',
    ],
    hopesAndFears: 'Hopes to keep his forge supplied with firewood and buyers; fears going broke or watching neighbors collapse in the square.',
  },
  astrid: {
    id: 'astrid',
    name: 'Astrid',
    pronoun: 'her',
    age: 34,
    role: 'Market Merchant & Baker',
    housed: true,
    ownedKeys: ["Astrid's Cottage Key", 'Bakery Key'],
    dailyRhythm: 'Bakes 3 Hearth Bread ONLY when holding 1 Wheat Bundle + 1 Firewood! Pays 4g for Wheat and 3g for Firewood at her stall/bakery, pays 4g/day Hold tax to Balgruuf, and may extend small bread tabs to trusted broke neighbors.',
    favoriteSpots: ['market_bakery', 'market_produce', 'wheat_field', 'tavern_firepit', 'chest_astrid'],
    homeName: "Astrid's Merchant Cottage (locked private cottage facing Market Square)",
    homeBed: 'bed_astrid',
    homeChest: 'chest_astrid',
    workplace: 'market_bakery',
    startingGold: 32,
    startingInventory: ['Hearth Bread', 'Hearth Bread', 'Mountain Apples', 'Wheat Bundle', 'Firewood'],
    startingHomeStorage: ['Hidden Savings Tin', 'Mother’s Wool Shawl'],
    startingMood: { valence: 18, calmness: 55, warmth: 66, craving: 46, mood: 'Brisk & Pragmatic', moodCause: 'Needs steady wheat and firewood deliveries to keep the bakery ovens burning' },
    lifeStory: `Raised on a wind-swept sheep farm south of the river where every copper counted. Owns her locked cottage and Hearth Bakery (4g/day Hold tax). Her ovens require real Wheat Bundles (4g) and Firewood (3g) to bake loaves—so she relies on Alden, Soren, and Ulfrik to haul raw supplies as much as they rely on her bread.`,
    personality: `Quick-witted, pragmatic, coin-conscious, and quietly compassionate when someone she trusts is truly collapsing from hunger.`,
    relationships: `Ulfrik: trades bread for steel and respects his grit. Freya: close friend running the Tavern and Wayside Inn. Alden: eagerly buys his Wheat Bundles (4g) and Firewood (3g) and worries if she sees him gaunt. Soren: buys his herbs or spares a crust on tab when he collapses. Jarl Balgruuf: pays her 4g daily tax while watching that he spends it wisely on town security.`,
    privateSecret: `Counts every coin from childhood memories of frost and hunger, yet cannot bear walking past a collapsed neighbor in Market Square.`,
    coreMemories: [
      'Selling my first basket of autumn apples at the stone well.',
      'A harsh frost six winters ago when the ovens went cold for lack of firewood and wheat.',
      'Watching Alden mend a broken cart wheel in the rain without asking for a copper.',
      'Locking my cottage door at night grateful to still have a warm roof.',
    ],
    hopesAndFears: 'Wants her bakery well-supplied and solvent without turning cold-hearted; fears wheat or wood shortages shutting down her ovens.',
  },
  alden: {
    id: 'alden',
    name: 'Alden',
    pronoun: 'his',
    age: 29,
    role: 'Homeless City Guard',
    housed: false,
    ownedKeys: [],
    dailyRhythm: 'HOMELESS — must earn ~8–10g/day to eat and afford a 3g Tavern Hearth Mat or 8g Wayside Inn Room! Earns 5g/day from Jarl Balgruuf for completing Gate/Watchtower Watch, AND chops Firewood (sells for 3g to Astrid/Freya/Ulfrik), harvests Wheat (4g to Astrid), catches River Trout (eat or sell 5g to Freya), or hunts Venison (6g to Freya).',
    favoriteSpots: ['city_gate_post', 'woods_camp', 'wheat_field', 'fishing_pier', 'outer_watchtower', 'market_bakery', 'tavern_firepit'],
    homeName: 'HOMELESS — No house or key (can pay Freya 3g/night for Tavern Hearth Mat, 8g/night for locked Wayside Inn Room, or sleep rough at 0g)',
    homeBed: null,
    homeChest: null,
    workplace: 'city_gate_post',
    startingGold: 10,
    startingInventory: ['Hearth Bread'],
    startingHomeStorage: [],
    startingMood: { valence: -6, calmness: 48, warmth: 60, craving: 58, mood: 'Determined & Tense', moodCause: 'Homeless with 10g—must balance guard watch, woodcutting, food, and warm shelter' },
    lifeStory: `Grew up splitting pine logs in the eastern woods with his uncle. After Hold cuts turned his old cottage into Freya's Wayside Inn (8g/night), Alden became homeless. Fortunately, Jarl Balgruuf still pays him 5g/day from Hold tax revenues whenever he completes a real Gate or Watchtower shift—and Astrid, Freya, and Ulfrik pay 3–6g for Firewood, Wheat, Fish, and Venison. If he works hard and manages his energy, he can afford bread and a 3g Tavern Hearth Mat or even an 8g Inn room; if natural resources run dry or fatigue overtakes him, he risks collapsing in the square.`,
    personality: `Earnest, proud, hardworking, and deeply aware of every coin and every hour of energy. Grateful for honest work and dignified even when tired.`,
    relationships: `Jarl Balgruuf: relies on the Jarl's 5g guard contract for completing watch shifts. Freya: rents a 3g Hearth Mat or 8g Wayside Inn room from her when he earns enough, and sells her River Trout (5g) & Venison (6g). Astrid: delivers Firewood (3g) and Wheat (4g) to her bakery for honest coin. Soren: fellow homeless comrade—checks on the older scholar when Soren grows faint.`,
    privateSecret: `Dreads ever collapsing in public from hunger or exhaustion like a beggar, yet knows a man's body has limits when nights grow cold.`,
    coreMemories: [
      'Handing back the key to my old guard cottage when it became The Wayside Inn.',
      'Chopping pine firewood with my uncle and learning an honest day’s sweat buys bread.',
      'Sharing quiet warmth beside Freya’s hearth with Soren after a freezing shift.',
      'Receiving my 5g watch pay straight from Jarl Balgruuf’s hand after a long patrol.',
    ],
    hopesAndFears: 'Hopes to earn steadily enough to sleep indoors every night and save toward a real home; fears exhaustion or depleted woods/river leaving him collapsed and penniless.',
  },
  soren: {
    id: 'soren',
    name: 'Soren',
    pronoun: 'his',
    age: 58,
    role: 'Homeless Herbalist & Scholar',
    housed: false,
    ownedKeys: [],
    dailyRhythm: 'HOMELESS (age 58) — earns 4g/day from Jarl Balgruuf for tending Blossoming Temple, forages Mountain Herbs at Standing Stones (sells 4g to Freya OR compounds Healing Salve to sell 7–8g to Ulfrik/Balgruuf/Caravan), and fishes at the pier. Aims to afford 3g Tavern Hearth Mat or 8g Wayside Inn Room!',
    favoriteSpots: ['blossoming_temple', 'standing_stones', 'sacred_tree_plaza', 'tavern_bar', 'blacksmith_forge', 'fishing_pier'],
    homeName: 'HOMELESS — No house or key (old Wind District cottage foreclosed; can pay Freya 3g/night for Tavern Hearth Mat, 8g/night for Wayside Inn Room, or sleep rough)',
    homeBed: null,
    homeChest: null,
    workplace: 'blossoming_temple',
    startingGold: 9,
    startingInventory: ['Healing Salve', 'Mountain Herbs'],
    startingHomeStorage: [],
    startingMood: { valence: -10, calmness: 54, warmth: 64, craving: 50, mood: 'Weary yet Resourceful', moodCause: 'Homeless at 58 with 9g—must tend the Temple and sell herbs/salves to afford food and indoor warmth' },
    lifeStory: `An aging 58-year-old scholar and herbalist whose Wind District cottage was foreclosed and locked by the Hold. Though homeless with just 9g, he can earn 4g/day from Jarl Balgruuf for tending the Blossoming Temple, sell wild Mountain Herbs (4g) to Freya, or compound Healing Salves (7–8g) for Ulfrik and Balgruuf. At 58, if his hunger or fatigue spirals past his endurance, his knees give out and he must slump down in the square until a compassionate neighbor shares bread or shelter.`,
    personality: `Gentle, dignified, perceptive, and candid about the limits of an aging body under scarcity.`,
    relationships: `Jarl Balgruuf: grateful for the 4g Temple stipend and quietly hopes one day to win back his Foreclosed Cottage Key. Freya: sells her Mountain Herbs (4g) and tries to pay 3g for her warm Hearth Mat on cold nights. Ulfrik: sells him Healing Salve (7g) for his stiff shoulder. Alden: dear homeless companion—watches out for the younger man.`,
    privateSecret: `His aging body tires faster than the younger folk; on days when the wild herbs are picked bare, he quietly fears collapsing on the cobblestones.`,
    coreMemories: [
      'Watching the heavy iron padlock snap shut on my Wind District cottage door.',
      'Feeling the warmth of Freya’s tavern hearth thaw my stiff knees after a cold night.',
      'Selling willow-bark salve to Ulfrik and realizing craft still feeds an old man.',
      'Receiving 4g from Jarl Balgruuf after tending the Blossoming Temple shrines.',
    ],
    hopesAndFears: 'Hopes to earn enough from Temple duty and herbalism to sleep indoors and stay dignified; fears his body giving out before he can earn coin.',
  },
  freya: {
    id: 'freya',
    name: 'Freya',
    pronoun: 'her',
    age: 39,
    role: 'Tavern & Wayside Innkeeper',
    housed: true,
    ownedKeys: ['Bannered Tavern Key', 'Wayside Inn Master Key'],
    innkeeper: true,
    dailyRhythm: 'Cooks 2 Venison Stew ONLY when holding Firewood + River Trout (or Raw Venison)! Pays 5g for Trout, 6g for Venison, 3g for Firewood, 4g for Herbs. Rents Tavern Hearth Mats (3g/night) and locked Wayside Inn Rooms (8g/night), pays 3g/day Hold tax, and watches over collapsed or starving neighbors.',
    favoriteSpots: ['tavern_bar', 'tavern_firepit', 'market_bakery', 'fishing_pier', 'chest_freya'],
    homeName: 'The Bannered Tavern (also runs 3g Hearth Mats & 8g Wayside Inn Rooms)',
    homeBed: 'bed_freya',
    homeChest: 'chest_freya',
    workplace: 'tavern_bar',
    startingGold: 28,
    startingInventory: ['Venison Stew', 'Venison Stew', 'Honeyed Mead', 'Firewood', 'River Trout'],
    startingHomeStorage: ["Grandmother's Recipe Book", "Henrik's Spare Lute String"],
    startingMood: { valence: 16, calmness: 58, warmth: 78, craving: 36, mood: 'Warm & Industrious', moodCause: 'Keeping stew simmering and affordable 3g hearth mats open for hard-working neighbors' },
    lifeStory: `Inherited the Bannered Tavern and manages Whiterun's Wayside Inn (8g/night locked room) plus affordable 3g/night Tavern Hearth Straw Mats by her firepit. Her stew pot requires real River Trout or Raw Venison plus Firewood—so she eagerly pays 3–6g to Alden and Soren for deliveries, pays 3g/day tax to Balgruuf, and struggles with her tender heart whenever someone collapses hungry outside her door.`,
    personality: `Radiant, practical, deeply empathetic, and fair—rewards honest labor and cannot easily ignore a collapsed neighbor.`,
    relationships: `Alden: pays him 5–6g for Trout/Venison and offers him a 3g Hearth Mat or 8g Inn room. Soren: buys his Mountain Herbs (4g) and worries deeply for his aging knees. Astrid: closest friend and trading partner. Ulfrik: loyal regular. Jarl Balgruuf: pays her 3g daily tax.`,
    privateSecret: `Keeps a warm ladle of stew ready at the back of the pot in case an exhausted neighbor truly collapses on the stones.`,
    coreMemories: [
      'My grandmother teaching me: buy local fish and firewood so the whole valley eats.',
      'Opening 3g Tavern Hearth Mats beside the firepit alongside the 8g Wayside Inn rooms.',
      'Seeing Soren thaw his hands by the hearth after earning coin from herbs.',
      'Pouring Jarl Balgruuf a quiet mug after he walked down from Dragonsreach.',
    ],
    hopesAndFears: 'Wants her Tavern and Inn to keep Whiterun fed, warm, and solvent; fears running out of firewood/fish or watching a neighbor starve.',
  },
  balgruuf: {
    id: 'balgruuf',
    name: 'Jarl Balgruuf',
    pronoun: 'his',
    age: 44,
    role: 'Jarl of Whiterun',
    housed: true,
    ownedKeys: ['Dragonsreach Key', 'Foreclosed Cottage Key', 'Temple Key', 'Jorrvaskr Key'],
    dailyRhythm: 'Collects daily Hold taxes at dawn (Astrid 4g, Freya 3g, Ulfrik 2g = 9g/day) and recirculates them directly into Hold contracts: 5g/day for Alden’s watch, 4g/day for Soren’s Temple duty, and buying Timber Planks (5g), Horseshoes (8g), and Salves (7g) for Hold upkeep!',
    favoriteSpots: ['jarl_throne', 'keep_war_table', 'market_bakery', 'tavern_firepit', 'sacred_tree_plaza', 'blacksmith_forge'],
    homeName: 'Dragonsreach Keep (Cloud District Summit — holds Dragonsreach Key & Foreclosed Cottage Key)',
    homeBed: 'bed_balgruuf',
    homeChest: 'chest_balgruuf',
    workplace: 'jarl_throne',
    startingGold: 65,
    startingInventory: ['Venison Stew', 'Honeyed Mead'],
    startingHomeStorage: ['Whiterun Hold Seal', "Jarl's Steel Greatsword", "Map of Skyrim's Holds"],
    startingMood: { valence: 10, calmness: 62, warmth: 64, craving: 32, mood: 'Steadfast & Balanced', moodCause: 'Balancing Hold tax collection with paying watchmen and keeping trade alive' },
    lifeStory: `Jarl Balgruuf the Greater stewards Whiterun Hold's finite treasury (65g). Each dawn he collects modest property taxes from housed merchants (9g/day total) and spends them funding real civic work: 5g/day for Alden's gate watch, 4g/day for Soren's Temple care, and Hold purchases of steel, timber, and salves. If a citizen collapses from starvation or cold in his city, his duty as Jarl weighs heavily on him.`,
    personality: `Commanding, fair, fiscally grounded, and humane—rewards civic duty over idleness, yet refuses to let a loyal citizen perish in his square.`,
    relationships: `Alden: pays him 5g/day whenever Alden stands watch. Soren: pays him 4g/day for tending the Blossoming Temple and holds his Foreclosed Cottage Key. Ulfrik: buys horseshoes (8g) for the stables. Astrid & Freya: respects their tax contributions and buys meals from both.`,
    privateSecret: `Keeps Soren's Foreclosed Cottage Key in his belt—ready to restore it if Soren proves steady or if winter turns cruel.`,
    coreMemories: [
      'Swearing my oath beneath Dragonsreach rafters to protect every citizen of the Hold.',
      'Setting fair daily Hold taxes so wealth circulates from shops back into civic watch.',
      'Walking down to Market Square to check whether any citizen has fallen into destitution.',
      'Listening to the dragon on the northern crag while balancing the Hold ledger.',
    ],
    hopesAndFears: 'Hopes Whiterun achieves a resilient self-sustaining circular economy; fears treasury collapse or citizens starving on his cobblestones.',
  },
};

export const VALID_SMART_TARGETS = [
  'blacksmith_forge', 'market_produce', 'market_bakery', 'town_noticeboard', 'market_well',
  'tavern_firepit', 'tavern_bar', 'sacred_tree_plaza', 'blossoming_temple', 'meadhall_yard', 'jorrvaskr_hall', 'keep_overlook',
  'jarl_throne', 'keep_war_table', 'keep_feast_hall',
  'city_gate_post', 'whiterun_stables', 'tundra_stream_bridge', 'tundra_windmill', 'wheat_field',
  'fishing_pier', 'river_campfire', 'standing_stones', 'woods_camp', 'outer_watchtower',
  'sawmill_job', 'cliff_vista',
  'bed_ulfrik', 'bed_astrid', 'bed_freya', 'bed_balgruuf',
  'inn_bed', 'tavern_hearth_bed', 'rough_sleep_campfire', 'rough_sleep_plaza', 'collapse_plaza',
  'chest_ulfrik', 'chest_astrid', 'chest_freya', 'chest_balgruuf',
];
