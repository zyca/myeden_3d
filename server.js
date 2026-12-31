import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import fs from 'fs';
import path from 'path';
import { VertexAI, HarmCategory, HarmBlockThreshold } from '@google-cloud/vertexai';
import {
  TOWNSFOLK_PROFILES, ITEM_PRICES, EDIBLE_ITEMS, WORK_PRODUCTION,
  OWNER_WORKPLACES, OPEN_TOWN_JOBS, CUSTOMER_FOOD_SPOTS, VALID_SMART_TARGETS,
} from './server/personas.js';

const app = express();
const port = 3000;

app.use(cors());
app.use(bodyParser.json({ limit: '6mb' }));
app.use(express.static('public'));

// --- Vertex AI Configuration (Global endpoint for lower cost & high availability!) ---
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || 'upheld-quasar-273418';
const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'global';
const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';

const vertexOptions = { project: PROJECT_ID, location: LOCATION };
if (LOCATION === 'global') {
  vertexOptions.apiEndpoint = 'aiplatform.googleapis.com';
}
const vertexAI = new VertexAI(vertexOptions);

const model = vertexAI.preview.getGenerativeModel({
  model: MODEL_NAME,
  safetySettings: [
    { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
  ],
  generationConfig: {
    responseMimeType: 'application/json',
    temperature: 0.85,
  },
});

// ---------------------------------------------------------------------------
// Persistent World State & Append-Only Per-Being Evaluation Logs
// ---------------------------------------------------------------------------
const DATA_DIR = path.resolve('data');
const STATE_FILE = path.join(DATA_DIR, 'whiterun_state.json');
const LOGS_DIR = path.join(DATA_DIR, 'logs');
const WORLD_TIMELINE_LOG = path.join(LOGS_DIR, 'world_timeline.jsonl');
fs.mkdirSync(LOGS_DIR, { recursive: true });

function appendBeingLog(agentId, eventType, payload = {}) {
  const record = {
    ts: new Date().toISOString(),
    day: worldState?.day || 1,
    agentId,
    agentName: TOWNSFOLK_PROFILES[agentId]?.name || agentId,
    eventType,
    ...payload,
  };
  const line = JSON.stringify(record) + '\n';
  try {
    if (agentId && TOWNSFOLK_PROFILES[agentId]) {
      fs.appendFileSync(path.join(LOGS_DIR, `${agentId}.jsonl`), line, 'utf8');
    }
    fs.appendFileSync(WORLD_TIMELINE_LOG, line, 'utf8');
  } catch (err) {
    console.warn('[Log write warning]:', err.message);
  }
  return record;
}

function readJsonlTail(filePath, limit = 100) {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  return lines.slice(-limit).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Multi-Round Conversation Tracker + Anti-Ping-Pong Trade Guard
// ---------------------------------------------------------------------------
const activeConversations = new Map();
const pairCooldowns = new Map();

function getPairKey(a, b) {
  return [a, b].sort().join('__');
}

function getOrStartConversation(agentId, partnerId, existingConvId = null) {
  if (!partnerId || partnerId === agentId) return null;
  if (existingConvId && activeConversations.has(existingConvId)) {
    const existing = activeConversations.get(existingConvId);
    if (!existing.ended) return existing;
    return null;
  }
  const pairKey = getPairKey(agentId, partnerId);
  for (const conv of activeConversations.values()) {
    if (conv.pairKey === pairKey && !conv.ended && Date.now() - conv.updatedAt < 180000) {
      return conv;
    }
  }
  const lastEnd = pairCooldowns.get(pairKey) || 0;
  if (Date.now() - lastEnd < 75000) return null;

  const id = `conv_${pairKey}_${Date.now()}`;
  const conv = {
    id,
    pairKey,
    participants: [agentId, partnerId],
    round: 1,
    maxRounds: 4 + Math.floor(Math.random() * 2),
    transcript: [],
    tradedItems: new Set(), // prevents selling the exact same item right back in the next turn!
    ended: false,
    updatedAt: Date.now(),
  };
  activeConversations.set(id, conv);
  return conv;
}

function isNearDuplicateSpeech(newSpeech, recentSpeeches = []) {
  if (!newSpeech || !newSpeech.trim()) return false;
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  const a = norm(newSpeech);
  if (!a) return false;
  const aWords = new Set(a.split(/\s+/).filter((w) => w.length > 2));
  for (const prev of recentSpeeches) {
    const b = norm(prev);
    if (!b) continue;
    if (a === b || a.slice(0, 40) === b.slice(0, 40)) return true;
    const bWords = new Set(b.split(/\s+/).filter((w) => w.length > 2));
    if (aWords.size >= 4 && bWords.size >= 4) {
      let inter = 0;
      for (const w of aWords) if (bWords.has(w)) inter++;
      const jaccard = inter / (aWords.size + bWords.size - inter);
      if (jaccard >= 0.72) return true;
    }
  }
  return false;
}

function clampNum(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function defaultEmotionalState(profile) {
  const m = profile?.startingMood || {};
  return {
    valence: m.valence ?? 15,   // -100 (heavy/sorrowful) .. 0 (equanimous) .. +100 (joyful)
    calmness: m.calmness ?? 62, // 0 (agitated/restless) .. 100 (serene/passaddhi)
    warmth: m.warmth ?? 64,     // 0 (guarded/lonely) .. 100 (open-hearted/metta)
    craving: m.craving ?? 34,   // 0 (content/unattached) .. 100 (grasping/tanha)
    mood: m.mood || 'Equanimous',
    moodCause: m.moodCause || 'Settled in the rhythm of Whiterun',
  };
}

function applyMoodShift(st, shift, fallbackMood = null, fallbackCause = null, profile = null) {
  if (!st.emotionalState) st.emotionalState = defaultEmotionalState(profile || TOWNSFOLK_PROFILES[st.id]);
  const e = st.emotionalState;
  if (shift && typeof shift === 'object') {
    const dv = Math.max(-22, Math.min(22, Number(shift.valence_delta) || 0));
    const dc = Math.max(-22, Math.min(22, Number(shift.calmness_delta) || 0));
    const dw = Math.max(-22, Math.min(22, Number(shift.warmth_delta) || 0));
    const dcr = Math.max(-22, Math.min(22, Number(shift.craving_delta) || 0));
    e.valence = clampNum(e.valence + dv, -100, 100);
    e.calmness = clampNum(e.calmness + dc, 0, 100);
    e.warmth = clampNum(e.warmth + dw, 0, 100);
    e.craving = clampNum(e.craving + dcr, 0, 100);
    if (shift.mood_label && String(shift.mood_label).trim()) e.mood = String(shift.mood_label).trim().slice(0, 42);
    if (shift.mood_reason && String(shift.mood_reason).trim()) e.moodCause = String(shift.mood_reason).trim().slice(0, 100);
  }
  if (!e.mood && fallbackMood) e.mood = fallbackMood;
  if (!e.moodCause && fallbackCause) e.moodCause = fallbackCause;
  return e;
}

function describeEmotionalState(e) {
  if (!e) return 'Equanimous (Valence +10, Calmness 60, Warmth 60, Craving 30)';
  const valWord = e.valence >= 45 ? 'Joyful/Uplifted' : e.valence >= 12 ? 'Warm/Content' : e.valence >= -15 ? 'Equanimous/Quiet' : e.valence >= -45 ? 'Heavy/Wistful' : 'Sorrowful/Troubled';
  const calmWord = e.calmness >= 70 ? 'Serene' : e.calmness >= 40 ? 'Steady' : 'Restless/Agitated';
  const warmWord = e.warmth >= 70 ? 'Open-hearted (Mettā)' : e.warmth >= 40 ? 'Cordial' : 'Guarded/Lonely';
  const cravWord = e.craving >= 65 ? 'Strong Yearning/Clinging (Taṇhā)' : e.craving >= 35 ? 'Mild Longing' : 'Unattached/Content';
  return `${e.mood} — "${e.moodCause}" | Valence: ${e.valence >= 0 ? '+' : ''}${e.valence} (${valWord}), Calmness: ${e.calmness}/100 (${calmWord}), Warmth/Mettā: ${e.warmth}/100 (${warmWord}), Yearning/Taṇhā: ${e.craving}/100 (${cravWord})`;
}

function createFreshState() {
  const agents = {};
  for (const [id, p] of Object.entries(TOWNSFOLK_PROFILES)) {
    agents[id] = {
      turn: 0,
      dayCount: 1,
      workShiftsToday: 0,
      gold: p.startingGold,
      inventory: [...p.startingInventory],
      homeStorage: [...(p.startingHomeStorage || [])],
      emotionalState: defaultEmotionalState(p),
      drives: { hunger: 22, sleepiness: 14, social: 28, duty: 56, curiosity: 34, boredom: 12 },
      position: null,
      yaw: null,
      currentDistrict: null,
      currentAnim: 'Idle',
      primaryGoal: null,
      interruptGoal: null,
      activeStep: null,
      stepPhase: 'idle',
      performTimer: 0,
      hasDreamedThisSleep: false,
      recentThoughts: [],
      recentTargets: [],
      recentSpeeches: [],
      shortTermMemories: [`Day 1 morning: Woke inside ${p.homeName}, ready for the day.`],
      longTermMemories: [...p.coreMemories],
      dreams: [],
      ruminations: [],
      impressions: {},
    };
  }
  return {
    day: 1,
    hour: 9.0,
    lastSavedAt: new Date().toISOString(),
    doors: {},
    braziers: {},
    dragon: null,
    noticeboardNotes: [
      { author: 'Jarl Balgruuf', text: 'Autumn grain taxes remain light this season. Keep the Stables and Southern Wheat Fields well tended.' },
      { author: 'Freya', text: 'Hot Venison Stew (7g) & Honeyed Mead (5g) simmering by the Bannered Tavern firepit all afternoon & evening!' },
      { author: 'Ulfrik', text: 'Forging fresh horseshoes & daggers this morning. Looking to trade steel for timber planks or mountain herbs.' },
    ],
    economyLog: [
      { time: '08:00', text: 'Whiterun Market & East Valley Sawmill opened for Day 1.' },
    ],
    worldEvents: [],
    agents,
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (parsed && parsed.agents && parsed.agents.ulfrik) {
        for (const [id, p] of Object.entries(TOWNSFOLK_PROFILES)) {
          if (!parsed.agents[id]) {
            parsed.agents[id] = {
              turn: 0, dayCount: parsed.day || 1, workShiftsToday: 0,
              gold: p.startingGold, inventory: [...p.startingInventory],
              homeStorage: [...(p.startingHomeStorage || [])],
              emotionalState: defaultEmotionalState(p),
              drives: { hunger: 22, sleepiness: 14, social: 28, duty: 56, curiosity: 34, boredom: 12 },
              position: null, yaw: null, currentDistrict: null, currentAnim: 'Idle',
              primaryGoal: null, interruptGoal: null, activeStep: null, stepPhase: 'idle',
              performTimer: 0, hasDreamedThisSleep: false, recentThoughts: [],
              recentTargets: [], recentSpeeches: [],
              shortTermMemories: [`Woke inside ${p.homeName}, ready for the day.`],
              longTermMemories: [...p.coreMemories],
              dreams: [], ruminations: [], impressions: {},
            };
          } else {
            if (!Array.isArray(parsed.agents[id].homeStorage)) parsed.agents[id].homeStorage = [...(p.startingHomeStorage || [])];
            if (!parsed.agents[id].emotionalState) parsed.agents[id].emotionalState = defaultEmotionalState(p);
            if (!parsed.agents[id].drives) parsed.agents[id].drives = { hunger: 22, sleepiness: 14, social: 28, duty: 56, curiosity: 34, boredom: 12 };
            if (!Array.isArray(parsed.agents[id].recentThoughts)) parsed.agents[id].recentThoughts = [];
            if (typeof parsed.agents[id].workShiftsToday !== 'number') parsed.agents[id].workShiftsToday = 0;
            if (!Array.isArray(parsed.agents[id].recentTargets)) parsed.agents[id].recentTargets = [];
            if (!Array.isArray(parsed.agents[id].recentSpeeches)) parsed.agents[id].recentSpeeches = [];
          }
        }
        if (typeof parsed.hour !== 'number' || Number.isNaN(parsed.hour)) parsed.hour = 9.0;
        if (!parsed.doors || typeof parsed.doors !== 'object') parsed.doors = {};
        if (!parsed.braziers || typeof parsed.braziers !== 'object') parsed.braziers = {};
        console.log(`Loaded persisted Whiterun state from ${STATE_FILE} (Day ${parsed.day || 1}, ${String(Math.floor(parsed.hour)).padStart(2, '0')}:${String(Math.floor((parsed.hour % 1) * 60)).padStart(2, '0')})`);
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Could not load persisted state, starting fresh:', err.message);
  }
  return createFreshState();
}

function saveState() {
  try {
    worldState.lastSavedAt = new Date().toISOString();
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(worldState, null, 2), 'utf8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.warn('Failed to persist state:', err.message);
  }
}

let worldState = loadState();

function parseJsonResponse(raw) {
  let text = (raw || '{}').replace(/```json/g, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('Malformed JSON: ' + text.slice(0, 180));
  }
}

// ---------------------------------------------------------------------------
// Real Medieval Economy Engine (Strict Edible Eating, Directional Trade, Exact Chest!)
// ---------------------------------------------------------------------------
function executeEconomyAction(agentId, econAction, timeLabel, locationLabel = '', conv = null) {
  if (!econAction || !econAction.type || econAction.type === 'none') return { logMsg: null, hungerRestored: 0 };
  const st = worldState.agents[agentId];
  const prof = TOWNSFOLK_PROFILES[agentId];
  if (!st || !prof) return { logMsg: null, hungerRestored: 0 };

  const type = econAction.type;
  const item = (econAction.item || '').trim();
  const direction = (econAction.direction || '').trim().toLowerCase(); // 'buy' | 'sell'
  const partnerId = (econAction.partnerId || '').trim().toLowerCase();
  const price = ITEM_PRICES[item] || 6;
  let logMsg = null;
  let hungerRestored = 0;

  const atHome = locationLabel.toLowerCase().includes(`${agentId}_home`)
    || locationLabel.toLowerCase().includes(`${agentId}_bed`)
    || locationLabel.toLowerCase().includes(`${prof.name.toLowerCase()}'s home`)
    || (agentId === 'freya' && locationLabel.toLowerCase().includes('tavern'))
    || (agentId === 'balgruuf' && (locationLabel.toLowerCase().includes('dragonsreach') || locationLabel.toLowerCase().includes('keep')));

  if (type === 'trade_with' && partnerId && partnerId !== agentId && worldState.agents[partnerId] && item) {
    // Prevent ping-ponging the exact same item back and forth in the same conversation!
    if (conv && conv.tradedItems.has(item.toLowerCase())) {
      return { logMsg: null, hungerRestored: 0 };
    }
    const partnerSt = worldState.agents[partnerId];
    const partnerProf = TOWNSFOLK_PROFILES[partnerId];
    const myIdx = st.inventory.indexOf(item);
    const partnerIdx = partnerSt.inventory.indexOf(item);

    // Respect explicit direction ('buy' vs 'sell') so buyers never accidentally sell back!
    const wantSell = direction === 'sell' || (!direction && myIdx !== -1 && partnerIdx === -1);
    const wantBuy = direction === 'buy' || (!direction && partnerIdx !== -1 && myIdx === -1);

    if (wantSell && myIdx !== -1 && partnerSt.gold >= price) {
      st.inventory.splice(myIdx, 1);
      if (partnerSt.inventory.length < 9) partnerSt.inventory.push(item);
      st.gold += price;
      partnerSt.gold -= price;
      if (conv) conv.tradedItems.add(item.toLowerCase());
      logMsg = `${prof.name} sold ${item} to ${partnerProf.name} for ${price}g`;
      partnerSt.shortTermMemories.push(`[${timeLabel}] Bought ${item} from ${prof.name} for ${price}g. (Purse: ${partnerSt.gold}g)`);
    } else if (wantBuy && partnerIdx !== -1 && st.gold >= price) {
      partnerSt.inventory.splice(partnerIdx, 1);
      if (st.inventory.length < 9) st.inventory.push(item);
      st.gold -= price;
      partnerSt.gold += price;
      if (conv) conv.tradedItems.add(item.toLowerCase());
      logMsg = `${prof.name} bought ${item} from ${partnerProf.name} for ${price}g`;
      partnerSt.shortTermMemories.push(`[${timeLabel}] Sold ${item} to ${prof.name} for +${price}g. (Purse: ${partnerSt.gold}g)`);
    }
  } else if (type === 'store_at_home' && atHome) {
    // Exact item match if requested; never silently move random keepsakes!
    let idx = item ? st.inventory.findIndex((x) => x.toLowerCase() === item.toLowerCase()) : -1;
    if (!item && st.inventory.length > 0) idx = st.inventory.length - 1;
    if (idx !== -1) {
      const moved = st.inventory.splice(idx, 1)[0];
      st.homeStorage.push(moved);
      logMsg = `${prof.name} stored ${moved} inside their home chest`;
    }
  } else if (type === 'retrieve_from_home' && atHome) {
    // Strict exact item match so requesting an already-retrieved keepsake NEVER pulls out random food!
    const idx = item ? st.homeStorage.findIndex((x) => x.toLowerCase() === item.toLowerCase()) : -1;
    if (idx !== -1 && st.inventory.length < 9) {
      const taken = st.homeStorage.splice(idx, 1)[0];
      st.inventory.push(taken);
      logMsg = `${prof.name} retrieved ${taken} from their home chest`;
    }
  } else if (type === 'craft' && item) {
    const crafted = ITEM_PRICES[item] ? item : 'Iron Dagger';
    if (st.inventory.length < 9) st.inventory.push(crafted);
    logMsg = `${prof.name} crafted ${crafted}`;
  } else if (type === 'gather' || type === 'fish' || type === 'chop_wood') {
    const yielded = type === 'fish' ? 'River Trout' : (type === 'chop_wood' ? 'Firewood' : (ITEM_PRICES[item] ? item : 'Mountain Herbs'));
    if (st.inventory.length < 9) st.inventory.push(yielded);
    logMsg = `${prof.name} gathered ${yielded}`;
  } else if (type === 'earn_wage') {
    const wage = 7;
    st.gold += wage;
    logMsg = `${prof.name} earned ${wage}g work wage`;
  } else if (type === 'buy' && item && ITEM_PRICES[item]) {
    if (st.gold >= price) {
      st.gold -= price;
      if (st.inventory.length < 9) st.inventory.push(item);
      const sellerId = (item === 'Venison Stew' || item === 'Honeyed Mead') ? 'freya'
        : (item === 'Iron Dagger' || item === 'Steel Horseshoe' || item === 'Iron Ingot') ? 'ulfrik'
        : (item === 'Healing Salve' || item === 'Mountain Herbs') ? 'soren' : 'astrid';
      if (sellerId !== agentId && worldState.agents[sellerId]) {
        worldState.agents[sellerId].gold += price;
        worldState.agents[sellerId].shortTermMemories.push(`[${timeLabel}] ${prof.name} paid me ${price}g for ${item}.`);
      }
      logMsg = `${prof.name} bought ${item} for ${price}g`;
    }
  } else if (type === 'sell' && item) {
    const idx = st.inventory.indexOf(item);
    if (idx !== -1) {
      st.inventory.splice(idx, 1);
      st.gold += price;
      logMsg = `${prof.name} sold ${item} at Market Square for +${price}g`;
    }
  } else if (type === 'eat_item') {
    // STRICTLY EDIBLE ITEMS ONLY — nobody eats Mountain Herbs, Healing Salve, or Timber Planks!
    let idx = -1;
    if (item && EDIBLE_ITEMS[item]) {
      idx = st.inventory.indexOf(item);
    }
    if (idx === -1) {
      // Pick the most filling edible item they are carrying
      let bestRestore = -1;
      st.inventory.forEach((invItem, i) => {
        if (EDIBLE_ITEMS[invItem] && EDIBLE_ITEMS[invItem] > bestRestore) {
          bestRestore = EDIBLE_ITEMS[invItem];
          idx = i;
        }
      });
    }
    if (idx !== -1) {
      const eaten = st.inventory.splice(idx, 1)[0];
      hungerRestored = EDIBLE_ITEMS[eaten] || 38;
      logMsg = `${prof.name} ate ${eaten} (-${hungerRestored} hunger)`;
    }
  }

  if (logMsg) {
    worldState.economyLog.unshift({ time: timeLabel, text: logMsg });
    if (worldState.economyLog.length > 30) worldState.economyLog.pop();
    st.shortTermMemories.push(`[${timeLabel}] ${logMsg}. (Purse: ${st.gold}g)`);
    appendBeingLog(agentId, 'economy_action', {
      timeLabel, type, item, direction: direction || null, partnerId: partnerId || null,
      hungerRestored, logMsg, gold: st.gold, inventory: [...st.inventory], homeStorage: [...st.homeStorage],
    });
  }
  return { logMsg, hungerRestored };
}

// ---------------------------------------------------------------------------
// API Routes
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, model: MODEL_NAME, project: PROJECT_ID, location: LOCATION });
});

app.get('/api/whiterun/state', (_req, res) => {
  const summaries = {};
  for (const [id, st] of Object.entries(worldState.agents)) {
    const p = TOWNSFOLK_PROFILES[id];
    summaries[id] = {
      gold: st.gold,
      inventory: st.inventory,
      homeName: p.homeName,
      homeChest: p.homeChest,
      homeStorage: st.homeStorage,
      emotionalState: st.emotionalState || defaultEmotionalState(p),
      drives: st.drives || null,
      position: st.position || null,
      yaw: typeof st.yaw === 'number' ? st.yaw : null,
      currentDistrict: st.currentDistrict || null,
      currentAnim: st.currentAnim || 'Idle',
      primaryGoal: st.primaryGoal || null,
      interruptGoal: st.interruptGoal || null,
      activeStep: st.activeStep || null,
      stepPhase: st.stepPhase || 'idle',
      performTimer: typeof st.performTimer === 'number' ? st.performTimer : 0,
      hasDreamedThisSleep: Boolean(st.hasDreamedThisSleep),
      thoughts: Array.isArray(st.recentThoughts) ? st.recentThoughts : [],
      workShiftsToday: st.workShiftsToday || 0,
      longTermMemories: st.longTermMemories,
      shortTermMemories: st.shortTermMemories,
      dreams: st.dreams,
      ruminations: st.ruminations,
      impressions: st.impressions,
      lifeStory: p.lifeStory,
      personality: p.personality,
      age: p.age,
    };
  }
  res.json({
    day: worldState.day,
    hour: typeof worldState.hour === 'number' ? worldState.hour : 9.0,
    lastSavedAt: worldState.lastSavedAt || null,
    doors: worldState.doors || {},
    braziers: worldState.braziers || {},
    dragon: worldState.dragon || null,
    noticeboardNotes: worldState.noticeboardNotes,
    economyLog: worldState.economyLog,
    worldEvents: worldState.worldEvents,
    agents: summaries,
  });
});

// Continuous World Snapshot Persistence (Universal Clock, Exact 3D Locations, Drives, Goals, Doors, Braziers, Dragon!)
app.post('/api/whiterun/snapshot', express.text({ type: '*/*', limit: '2mb' }), (req, res) => {
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (typeof body.day === 'number' && Number.isFinite(body.day) && body.day >= 1) {
      worldState.day = Math.floor(body.day);
    }
    if (typeof body.hour === 'number' && Number.isFinite(body.hour)) {
      worldState.hour = ((body.hour % 24) + 24) % 24;
    }
    if (body.doors && typeof body.doors === 'object') {
      worldState.doors = { ...worldState.doors, ...body.doors };
    }
    if (body.braziers && typeof body.braziers === 'object') {
      worldState.braziers = { ...worldState.braziers, ...body.braziers };
    }
    if (body.dragon && typeof body.dragon === 'object') {
      worldState.dragon = body.dragon;
    }
    if (body.agents && typeof body.agents === 'object') {
      for (const [id, snap] of Object.entries(body.agents)) {
        const st = worldState.agents[id];
        if (!st || !snap || typeof snap !== 'object') continue;
        if (Array.isArray(snap.position) && snap.position.length === 3 && snap.position.every(Number.isFinite)) {
          st.position = snap.position.map((v) => Math.round(v * 1000) / 1000);
        }
        if (typeof snap.yaw === 'number' && Number.isFinite(snap.yaw)) {
          st.yaw = Math.round(snap.yaw * 1000) / 1000;
        }
        if (typeof snap.currentDistrict === 'string') st.currentDistrict = snap.currentDistrict;
        if (typeof snap.currentAnim === 'string') st.currentAnim = snap.currentAnim;
        if (snap.drives && typeof snap.drives === 'object') {
          st.drives = {
            hunger: clampNum(snap.drives.hunger ?? 25, 0, 100),
            sleepiness: clampNum(snap.drives.sleepiness ?? 15, 0, 100),
            social: clampNum(snap.drives.social ?? 25, 0, 100),
            duty: clampNum(snap.drives.duty ?? 50, 0, 100),
            curiosity: clampNum(snap.drives.curiosity ?? 30, 0, 100),
            boredom: clampNum(snap.drives.boredom ?? 15, 0, 100),
          };
        }
        if (snap.emotionalState && typeof snap.emotionalState === 'object') {
          if (!st.emotionalState) st.emotionalState = defaultEmotionalState(TOWNSFOLK_PROFILES[id]);
          if (typeof snap.emotionalState.valence === 'number') st.emotionalState.valence = clampNum(snap.emotionalState.valence, -100, 100);
          if (typeof snap.emotionalState.calmness === 'number') st.emotionalState.calmness = clampNum(snap.emotionalState.calmness, 0, 100);
          if (typeof snap.emotionalState.warmth === 'number') st.emotionalState.warmth = clampNum(snap.emotionalState.warmth, 0, 100);
          if (typeof snap.emotionalState.craving === 'number') st.emotionalState.craving = clampNum(snap.emotionalState.craving, 0, 100);
          if (snap.emotionalState.mood) st.emotionalState.mood = String(snap.emotionalState.mood).slice(0, 48);
          if (snap.emotionalState.moodCause) st.emotionalState.moodCause = String(snap.emotionalState.moodCause).slice(0, 110);
        }
        if (snap.primaryGoal !== undefined) st.primaryGoal = snap.primaryGoal;
        if (snap.interruptGoal !== undefined) st.interruptGoal = snap.interruptGoal;
        if (snap.activeStep !== undefined) st.activeStep = snap.activeStep;
        if (typeof snap.stepPhase === 'string') st.stepPhase = snap.stepPhase;
        if (typeof snap.performTimer === 'number' && Number.isFinite(snap.performTimer)) {
          st.performTimer = Math.max(0, Math.round(snap.performTimer * 10) / 10);
        }
        if (typeof snap.hasDreamedThisSleep === 'boolean') st.hasDreamedThisSleep = snap.hasDreamedThisSleep;
      }
    }
    saveState();
    res.json({ ok: true, day: worldState.day, hour: worldState.hour, lastSavedAt: worldState.lastSavedAt });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/whiterun/reset', (req, res) => {
  worldState = createFreshState();
  activeConversations.clear();
  pairCooldowns.clear();
  saveState();
  if (req.body?.clearLogs) {
    for (const id of [...Object.keys(TOWNSFOLK_PROFILES), 'world_timeline']) {
      const f = path.join(LOGS_DIR, `${id}.jsonl`);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
  res.json({ ok: true, noticeboardNotes: worldState.noticeboardNotes, economyLog: worldState.economyLog });
});

app.post('/api/whiterun/note', (req, res) => {
  const { author = 'Traveler', text = '' } = req.body || {};
  if (text.trim()) {
    const clean = text.trim().slice(0, 140);
    worldState.noticeboardNotes.unshift({ author, text: clean });
    if (worldState.noticeboardNotes.length > 10) worldState.noticeboardNotes.pop();
    appendBeingLog('world', 'noticeboard_post', { author, text: clean });
    saveState();
  }
  res.json({ ok: true, noticeboardNotes: worldState.noticeboardNotes });
});

app.post('/api/whiterun/event', (req, res) => {
  const { text = '' } = req.body || {};
  if (text.trim()) {
    const clean = text.trim();
    worldState.worldEvents.push({ time: new Date().toLocaleTimeString(), text: clean });
    if (worldState.worldEvents.length > 8) worldState.worldEvents.shift();
    for (const id of Object.keys(worldState.agents)) {
      worldState.agents[id].shortTermMemories.push(`[World Event] ${clean}`);
    }
    appendBeingLog('world', 'world_event', { text: clean });
    saveState();
  }
  res.json({ ok: true, worldEvents: worldState.worldEvents });
});

// ---------------------------------------------------------------------------
// Tangible Paid Work OR Customer Meal Endpoint (Distinguishes Worker vs Patron!)
// ---------------------------------------------------------------------------
app.post('/api/whiterun/work_complete', (req, res) => {
  const { agentId, target, timeLabel, hunger = 30 } = req.body || {};
  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: 'Unknown agentId' });

  const isOwnerWorkplace = OWNER_WORKPLACES[target] === agentId;
  const isOpenJob = OPEN_TOWN_JOBS.has(target);
  const foodSpot = CUSTOMER_FOOD_SPOTS[target];

  // CASE 1: Non-owner visiting a tavern or market stall -> ACT AS A CUSTOMER (eat & pay owner)!
  if (!isOwnerWorkplace && !isOpenJob && foodSpot) {
    let logMsg = null;
    let hungerRestored = 0;
    // First check if they can buy a fresh meal from the owner
    if (st.gold >= foodSpot.price) {
      st.gold -= foodSpot.price;
      const ownerSt = worldState.agents[foodSpot.owner];
      if (ownerSt && foodSpot.owner !== agentId) {
        ownerSt.gold += foodSpot.price;
        ownerSt.shortTermMemories.push(`[${timeLabel || ''}] Served ${foodSpot.meal} to ${prof.name} for +${foodSpot.price}g.`);
      }
      hungerRestored = foodSpot.hungerRestore;
      logMsg = `${prof.name} enjoyed ${foodSpot.meal} at ${foodSpot.place} (paid ${TOWNSFOLK_PROFILES[foodSpot.owner]?.name} ${foodSpot.price}g)`;
    } else {
      // Fallback: eat packed food if low on coin
      const edibleIdx = st.inventory.findIndex((it) => EDIBLE_ITEMS[it]);
      if (edibleIdx !== -1) {
        const eaten = st.inventory.splice(edibleIdx, 1)[0];
        hungerRestored = EDIBLE_ITEMS[eaten];
        logMsg = `${prof.name} sat at ${foodSpot.place} and ate packed ${eaten}`;
      }
    }

    if (logMsg) {
      worldState.economyLog.unshift({ time: timeLabel || '', text: logMsg });
      if (worldState.economyLog.length > 30) worldState.economyLog.pop();
      st.shortTermMemories.push(`[${timeLabel || ''}] ${logMsg}. (Purse: ${st.gold}g, feeling full and refreshed)`);
      if (st.shortTermMemories.length > 20) st.shortTermMemories.shift();
      saveState();
      appendBeingLog(agentId, 'economy_action', {
        timeLabel, type: 'customer_meal', target, hungerRestored, logMsg, gold: st.gold, inventory: [...st.inventory],
      });
      console.log(`[🍲 Meal · ${prof.name}] ${logMsg}`);
    }
    return res.json({
      ok: true,
      mode: 'customer_meal',
      logMsg,
      hungerRestored,
      gold: st.gold,
      inventory: st.inventory,
      homeStorage: st.homeStorage,
      emotionalState: st.emotionalState,
      workShiftsToday: st.workShiftsToday,
      economyLog: worldState.economyLog,
    });
  }

  // CASE 2: Real Paid Work Shift (Owner at own workplace OR any citizen at an open town job!)
  const job = WORK_PRODUCTION[target];
  if (!job || (!isOwnerWorkplace && !isOpenJob)) {
    return res.json({ ok: true, mode: 'none', produced: null, hungerRestored: 0, gold: st.gold, inventory: st.inventory });
  }

  st.workShiftsToday = (st.workShiftsToday || 0) + 1;
  let producedItem = null;
  let soldItem = null;
  let earnedGold = job.wage || 0;

  if (job.sellSurplus) {
    const tradables = ['Iron Dagger', 'Steel Horseshoe', 'Timber Planks', 'Firewood', 'Wheat Bundle', 'River Trout', 'Mountain Herbs', 'Healing Salve'];
    const sellIdx = st.inventory.findIndex((it) => tradables.includes(it));
    if (sellIdx !== -1) {
      soldItem = st.inventory.splice(sellIdx, 1)[0];
      earnedGold += (ITEM_PRICES[soldItem] || 6);
    }
  }

  if (job.items && job.items.length > 0 && st.inventory.length < 9) {
    producedItem = job.items[st.workShiftsToday % job.items.length];
    st.inventory.push(producedItem);
  }
  st.gold += earnedGold;

  // Owner eating a quick bite while tending their own food business if hungry
  let hungerRestored = 0;
  if (foodSpot && hunger >= 50) {
    hungerRestored = 42;
  }

  const parts = [];
  if (producedItem) parts.push(`${job.verb} ${producedItem}`);
  if (soldItem) parts.push(`sold ${soldItem}`);
  if (earnedGold > 0) parts.push(`earned +${earnedGold}g`);
  const logMsg = `${prof.name} finished shift at ${job.jobLabel}: ${parts.join(', ')}`;

  worldState.economyLog.unshift({ time: timeLabel || '', text: logMsg });
  if (worldState.economyLog.length > 30) worldState.economyLog.pop();
  st.shortTermMemories.push(`[${timeLabel || ''}] ${logMsg}. (Purse: ${st.gold}g, Carrying: ${st.inventory.join(', ')})`);
  if (st.shortTermMemories.length > 20) st.shortTermMemories.shift();

  saveState();
  appendBeingLog(agentId, 'work_output', {
    timeLabel, target, jobLabel: job.jobLabel, producedItem, soldItem, earnedGold,
    workShiftsToday: st.workShiftsToday, gold: st.gold, inventory: [...st.inventory], logMsg,
  });
  console.log(`[⚒ Work · ${prof.name}] ${logMsg}`);

  res.json({
    ok: true,
    mode: 'work_shift',
    logMsg,
    producedItem,
    soldItem,
    earnedGold,
    hungerRestored,
    workShiftsToday: st.workShiftsToday,
    gold: st.gold,
    inventory: st.inventory,
    homeStorage: st.homeStorage,
    economyLog: worldState.economyLog,
  });
});

// Physical Home Chest Interaction Endpoint (when Layer-1 arrives at chest_<id>)
app.post('/api/whiterun/chest_interact', (req, res) => {
  const { agentId, timeLabel } = req.body || {};
  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: 'Unknown agentId' });

  const pron = prof.pronoun || 'their';
  let logMsg = null;
  const storable = ['Timber Planks', 'River Trout', 'Steel Horseshoe', 'Iron Dagger', 'Firewood', 'Wheat Bundle', 'Mountain Herbs', 'Healing Salve'];
  if (st.inventory.length > 3) {
    const idx = st.inventory.findIndex((it) => storable.includes(it));
    if (idx !== -1) {
      const moved = st.inventory.splice(idx, 1)[0];
      st.homeStorage.push(moved);
      logMsg = `${prof.name} safely stowed ${moved} in ${pron} home chest`;
    }
  }
  if (!logMsg) {
    const keepsake = st.homeStorage[0] || 'personal belongings';
    logMsg = `${prof.name} checked on ${keepsake} inside ${pron} home chest`;
  }

  worldState.economyLog.unshift({ time: timeLabel || '', text: logMsg });
  if (worldState.economyLog.length > 30) worldState.economyLog.pop();
  st.shortTermMemories.push(`[${timeLabel || ''}] ${logMsg}.`);
  if (st.shortTermMemories.length > 20) st.shortTermMemories.shift();

  saveState();
  appendBeingLog(agentId, 'economy_action', {
    timeLabel, type: 'chest_interact', logMsg, gold: st.gold, inventory: [...st.inventory], homeStorage: [...st.homeStorage],
  });
  console.log(`[📦 Home Chest · ${prof.name}] ${logMsg}`);
  res.json({ ok: true, logMsg, gold: st.gold, inventory: st.inventory, homeStorage: st.homeStorage, economyLog: worldState.economyLog });
});

// Lightweight Layer-1 Subconscious physical activity logger
app.post('/api/whiterun/log_activity', (req, res) => {
  const { agentId, phase, action, target, district, timeLabel, drives } = req.body || {};
  if (!TOWNSFOLK_PROFILES[agentId]) return res.status(400).json({ error: 'Unknown agentId' });
  const st = worldState.agents[agentId];
  if (phase === 'arrived_and_performing' && target) {
    st.recentTargets = [...(st.recentTargets || []), target].slice(-6);
  }
  appendBeingLog(agentId, 'subconscious_activity', {
    timeLabel, phase, action, target, district, gold: st?.gold,
    drives: drives ? Object.fromEntries(Object.entries(drives).map(([k, v]) => [k, Math.round(v)])) : undefined,
  });
  res.json({ ok: true });
});

// Evaluation & Inspection Endpoints for Per-Being & World Logs
app.get('/api/whiterun/logs/summary', (_req, res) => {
  const summary = {};
  for (const id of Object.keys(TOWNSFOLK_PROFILES)) {
    const entries = readJsonlTail(path.join(LOGS_DIR, `${id}.jsonl`), 5000);
    const conscious = entries.filter((e) => e.eventType === 'conscious_thought');
    const dmn = entries.filter((e) => e.eventType === 'dmn_rumination');
    const dreams = entries.filter((e) => e.eventType === 'rem_dream');
    const sub = entries.filter((e) => e.eventType === 'subconscious_activity');
    const work = entries.filter((e) => e.eventType === 'work_output');
    const econ = entries.filter((e) => e.eventType === 'economy_action');
    const speeches = conscious.filter((e) => e.speech && e.speech.trim());
    const normalizedSpoken = speeches.map((s) => s.speech.trim().toLowerCase().slice(0, 48));
    const repeatedSpeeches = normalizedSpoken.length - new Set(normalizedSpoken).size;
    const targetsVisited = [...new Set(sub.filter((s) => s.phase === 'arrived_and_performing' && s.target).map((s) => s.target))];
    const goalModes = { KEEP: 0, PAUSE_FOR_CHAT: 0, NEW_GOAL: 0 };
    for (const c of conscious) if (goalModes[c.goal_mode] !== undefined) goalModes[c.goal_mode]++;
    const latencies = entries.map((e) => e.latencyMs).filter((n) => typeof n === 'number');
    const avgLatencyMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;

    summary[id] = {
      name: TOWNSFOLK_PROFILES[id].name,
      gold: worldState.agents[id]?.gold,
      inventory: worldState.agents[id]?.inventory,
      homeStorage: worldState.agents[id]?.homeStorage,
      totalLoggedEvents: entries.length,
      consciousWakes: conscious.length,
      dmnRuminations: dmn.length,
      remDreams: dreams.length,
      workOutputs: work.length,
      economyActions: econ.length,
      spokenLines: speeches.length,
      repeatedSpeeches,
      uniqueTargetsVisited: targetsVisited,
      goalModes,
      avgLlmLatencyMs: avgLatencyMs,
      logFile: path.join(LOGS_DIR, `${id}.jsonl`),
    };
  }
  res.json({ logsDir: LOGS_DIR, worldTimeline: WORLD_TIMELINE_LOG, summary });
});

app.get('/api/whiterun/logs/:agentId', (req, res) => {
  const { agentId } = req.params;
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit || '50', 10)));
  const filePath = agentId === 'world' ? WORLD_TIMELINE_LOG : path.join(LOGS_DIR, `${agentId}.jsonl`);
  res.json({ agentId, filePath, count: readJsonlTail(filePath, 10000).length, entries: readJsonlTail(filePath, limit) });
});

// ---------------------------------------------------------------------------
// 1. FIVE AGGREGATES CONSCIOUSNESS LOOP (色 · 受 · 想 · 行 · 识)
// ---------------------------------------------------------------------------
app.post('/api/whiterun/think', async (req, res) => {
  const {
    agentId, eyeImageBase64, trigger, timeLabel, hour, day,
    drives, emotionalState: clientEmo, currentGoal, locationLabel, nearbyPeople, heardSpeech,
    conversationId, chatPartnerId,
  } = req.body || {};

  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: `Unknown being: ${agentId}` });

  try {
    // Sync continuous 60-FPS environmental drift from client while preserving mood labels
    if (clientEmo && typeof clientEmo === 'object') {
      if (!st.emotionalState) st.emotionalState = defaultEmotionalState(prof);
      if (typeof clientEmo.valence === 'number') st.emotionalState.valence = clampNum(clientEmo.valence, -100, 100);
      if (typeof clientEmo.calmness === 'number') st.emotionalState.calmness = clampNum(clientEmo.calmness, 0, 100);
      if (typeof clientEmo.warmth === 'number') st.emotionalState.warmth = clampNum(clientEmo.warmth, 0, 100);
      if (typeof clientEmo.craving === 'number') st.emotionalState.craving = clampNum(clientEmo.craving, 0, 100);
    }
    if (typeof hour === 'number' && Number.isFinite(hour)) worldState.hour = ((hour % 24) + 24) % 24;
    if (day && day > worldState.day) {
      worldState.day = day;
      for (const aSt of Object.values(worldState.agents)) aSt.workShiftsToday = 0;
    }
    st.turn += 1;

    const activePartnerId = heardSpeech?.fromId || chatPartnerId || null;
    let conv = null;
    if (activePartnerId && TOWNSFOLK_PROFILES[activePartnerId]) {
      conv = getOrStartConversation(agentId, activePartnerId, conversationId || heardSpeech?.conversationId);
    }

    if (heardSpeech?.text) {
      st.shortTermMemories.push(`[${timeLabel}] ${heardSpeech.fromName} said: "${heardSpeech.text}"`);
      if (conv && !conv.transcript.some((t) => t.speakerId === heardSpeech.fromId && t.text === heardSpeech.text)) {
        conv.transcript.push({ round: conv.round, speakerId: heardSpeech.fromId, speakerName: heardSpeech.fromName, text: heardSpeech.text });
        conv.updatedAt = Date.now();
      }
    }

    const recentMems = st.shortTermMemories.slice(-8);
    const longMems = st.longTermMemories.slice(-6);
    const lastDream = st.dreams[0] ? `"${st.dreams[0].summary}"` : 'None yet.';
    const impressionsText = Object.entries(st.impressions)
      .map(([k, v]) => `- ${TOWNSFOLK_PROFILES[k]?.name || k}: ${v}`)
      .join('\n') || '(Still observing everyone’s mood today.)';

    const notesText = worldState.noticeboardNotes.slice(0, 4).map((n, i) => `${i + 1}. [${n.author}] ${n.text}`).join('\n');
    const priceList = Object.entries(ITEM_PRICES).map(([k, v]) => `${k} (${v}g)`).join(', ');
    const nearbyPurses = (nearbyPeople || []).join('; ') || 'Nobody close right now.';
    const edibleCarried = st.inventory.filter((it) => EDIBLE_ITEMS[it]);

    const hungerVal = Math.round(drives?.hunger ?? 25);
    const sleepVal = Math.round(drives?.sleepiness ?? 20);
    const isNight = hour >= 22.0 || hour < 5.5;
    const isUrgentlyHungry = hungerVal >= 65;
    const isUrgentlySleepy = sleepVal >= 72 || (isNight && sleepVal >= 45);

    let survivalImperative = '';
    if (isUrgentlySleepy) {
      survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (SLEEP): It is late (${timeLabel}) and your sleepiness is ${sleepVal}/100. You MUST drop non-urgent tasks, choose goal_mode="NEW_GOAL", and go straight to your bed (${prof.homeBed}) to sleep until dawn!`;
    } else if (isUrgentlyHungry) {
      survivalImperative = edibleCarried.length > 0
        ? `⚠️ IMMEDIATE BODILY IMPERATIVE (HUNGER ${hungerVal}/100): Your stomach is knotting! You are carrying real food [${edibleCarried.join(', ')}] — IMMEDIATELY use economy_action {"type":"eat_item","item":"${edibleCarried[0]}"} right now to restore your energy!`
        : `⚠️ IMMEDIATE BODILY IMPERATIVE (HUNGER ${hungerVal}/100): Your stomach is knotting and you carry NO edible food! You MUST immediately choose goal_mode="NEW_GOAL" and walk to tavern_firepit, tavern_bar, or market_bakery to eat a proper meal (do NOT keep wandering!).`;
    }

    let conversationBlock = '';
    if (conv && !conv.ended) {
      const partnerName = TOWNSFOLK_PROFILES[activePartnerId]?.name || activePartnerId;
      const partnerInv = worldState.agents[activePartnerId]?.inventory?.join(', ') || 'nothing visible';
      const transcriptLines = conv.transcript.length
        ? conv.transcript.map((t, idx) => `  Round ${idx + 1} · ${t.speakerName}: "${t.text}"`).join('\n')
        : '  (Opening round — start naturally with something fresh from your day, work, or curiosity!)';
      const shouldWrapSoon = conv.round >= conv.maxRounds - 1;
      conversationBlock = `
--- ACTIVE CONVERSATION WITH ${partnerName.toUpperCase()} (Round ${conv.round} of ${conv.maxRounds}) ---
Partner carries: [${partnerInv}] | Partner purse: ${worldState.agents[activePartnerId]?.gold ?? 0}g
Already traded this chat: [${[...conv.tradedItems].join(', ') || 'none'}]
Transcript so far:
${transcriptLines}
STRICT DIALOGUE RULES:
- NEVER repeat or paraphrase greetings, questions, or points already said in earlier rounds!
- Advance the conversation with ONE fresh concrete detail, question, trade offer, or warm farewell matching the exact current time of day (${timeLabel}).
- If trading an item with ${partnerName}, specify direction ("buy" or "sell") in economy_action — NEVER trade back an item already traded in this chat!
${shouldWrapSoon
  ? `- THIS IS ROUND ${conv.round}/${conv.maxRounds}: Wrap up warmly, set "end_conversation": true, and pick a fresh independent "NEW_GOAL"!`
  : `- If hungry, tired, bored, or ready to move on after Round 2, wrap up warmly and set "end_conversation": true with a fresh "NEW_GOAL".`}`;
    }

    const timeOfDayPhase = hour < 6.0 ? 'Pre-Dawn Night (sleeping)'
      : hour < 11.75 ? 'Morning Work & Craft Hours (anchor around your primary craft/duties in town; do NOT abandon your post early for distant cliffs!)'
      : hour < 14.5 ? 'Midday Meal, Errands & Market Trade (good time to grab warm bread/stew, trade goods, or chat with neighbors)'
      : hour < 17.75 ? 'Afternoon Variety & Exploration (great time for secondary errands, sawmill/fields/temple/pier/standing stones/vista walks, or visiting home)'
      : hour < 21.5 ? 'Golden Evening & Socializing (wind down from work — gather around the Bannered Tavern firepit, Sacred Tree, or quiet sunset spots)'
      : 'Late Night (head home to your own bed and sleep until dawn)';

    const recentSet = new Set((st.recentTargets || []).slice(-3));
    const freshSpots = (prof.favoriteSpots || []).filter((t) => !recentSet.has(t));
    const workFatigueHint = (st.workShiftsToday || 0) >= 2
      ? `You have already completed ${st.workShiftsToday} solid shifts today — step away from ${prof.workplace} to enjoy life: dine at tavern_firepit or market_bakery, trade with a neighbor, visit ${prof.homeChest}, or explore [${freshSpots.join(', ') || 'sacred_tree_plaza, blossoming_temple, fishing_pier'}].`
      : hour < 11.75
        ? `It is still Morning (${timeLabel}) and you have done ${st.workShiftsToday || 0} shift(s). Stay grounded in your role (${prof.dailyRhythm}) before wandering far outside Whiterun!`
        : `Completed ${st.workShiftsToday || 0} shift(s) today. Follow your natural rhythm (${prof.dailyRhythm}). Fresh places you haven't just visited: [${freshSpots.join(', ')}].`;

    const prompt = `You are ${prof.name} (age ${prof.age}, ${prof.role}), a real flesh-and-blood citizen who has lived in Whiterun for years.
Operate through the authentic Buddhist FIVE AGGREGATES (色 · 受 · 想 · 行 · 识) & Persistent Emotional State (心境 / Cetasika):
  1. 色 (Rūpa — Real Lived Sensory Contact): What your eyes, skin, and ears perceive in this real medieval Nordic town.
     CRITICAL IMMERSION RULE: You live inside a REAL physical world of rough timber, crackling hearth fire, cool stone masonry, oak bar counters, pine wind, and snow-dusted peaks. NEVER break immersion by describing the scene as "stylized", "low-poly", "unfinished", "rectangular objects", "flat platforms", "brick-like pillars", or "mysterious glowing orbs"! If you are inside your own home, tavern, or Dragonsreach Keep, recognize it naturally as YOUR familiar home/hall and warm hearth fire!
  2. 受 (Vedanā — Immediate Hedonic Tone): Classify your immediate felt sensation authentically — do NOT default everything to "neutral"!
     - Use "pleasant" (乐受) whenever you feel warmth of fire/sun, satisfaction of good work, aroma of bread/stew, comfort of a friend's company, pride, or beauty of blossoms/peaks.
     - Use "unpleasant" (苦受) whenever you feel hunger pangs, aching shoulders, fatigue, chill wind, loneliness, worry, burden of duty, or boredom.
     - Use "neutral" (舍受) ONLY for genuinely calm, matter-of-fact, unperturbed observation.
  3. 想 (Saññā — Recognition & Human Thought): Think like a REAL person in ${prof.name}'s own distinct voice — concrete, earthy, specific, emotional, occasionally wry or stubborn.
     ANTI-CLICHÉ RULE: NEVER use generic AI-poetic filler like "mirrors the passage of time", "quiet beauty of Whiterun", "a testament to enduring strength", "quiet contemplation settles over me", or meta-planner phrases like "Consider next steps". Think about real things: sore muscles, silver coins, tonight's stew, a neighbor's gossip, your past memories, or the cold coming down from the peaks!
  4. 行 (Saṅkhāra — Volition & Action): A natural, in-world intention and concrete action arising from 受 + 想 + your lingering emotional weather.
  5. 识 (Viññāṇa — Conscious Imprint): One vivid, grounded memory line worth remembering later today.

HOME: ${prof.homeName} (Bed: ${prof.homeBed} | Personal Chest: ${prof.homeChest})
DAILY RHYTHM: ${prof.dailyRhythm || ''}
LIFE STORY: ${prof.lifeStory}
PERSONALITY & VOICE: ${prof.personality}
DEEP HOPES & FEARS: ${prof.hopesAndFears}

--- PERSISTENT EMOTIONAL WEATHER (心境 · CETASIKA STATE) ---
${describeEmotionalState(st.emotionalState)}
(Let this lingering emotional state genuinely color your thoughts, tone of voice, and choices—emotions persist across hours and shift gradually with lived experience!)

--- LONG-TERM CONDENSED MEMORIES ---
${longMems.map((m, i) => `${i + 1}. ${m}`).join('\n')}

--- LAST NIGHT'S DREAM ---
${lastDream}

--- TODAY'S SHORT-TERM MEMORIES (识 IMPRINTS) ---
${recentMems.map((m, i) => `${i + 1}. ${m}`).join('\n')}

--- IMPRESSIONS OF NEIGHBORS ---
${impressionsText}

--- CURRENT REALITY (色 · Day ${worldState.day}, ${timeLabel}) ---
- EXACT CLOCK RIGHT NOW: ${timeLabel} (STRICT: Match your time-of-day wording & greetings to this exact clock — NEVER say "afternoon sun" in Morning or "Morning!" in Afternoon/Night!)
- Time-of-Day Rhythm: ${timeOfDayPhase}
- Where You Are Right Now: ${locationLabel}
- Recently Visited (avoid repeating immediately!): [${(st.recentTargets || []).slice(-4).join(' → ') || 'just started the day'}]
- Trigger: ${trigger || 'continuous awareness check'}
- Purse: ${st.gold}g | Carrying: [${st.inventory.join(', ') || 'empty'}] | Edible Food on Hand: [${edibleCarried.join(', ') || 'NONE'}]
- Home Chest (${prof.homeChest}): [${st.homeStorage.join(', ') || 'empty'}]
- Town Prices: ${priceList}
- Bodily Drives (0=satisfied, 100=urgent):
  • Hunger: ${hungerVal}/100
  • Sleepiness: ${sleepVal}/100
  • Social Need: ${Math.round(drives?.social ?? 30)}/100
  • Work/Duty: ${Math.round(drives?.duty ?? 50)}/100 (Your Workplace: ${prof.workplace} | Open Town Jobs: sawmill_job, wheat_field, woods_camp, fishing_pier, whiterun_stables)
  • Curiosity/Wanderlust: ${Math.round(drives?.curiosity ?? 30)}/100 (Your Preferred Places: [${(prof.favoriteSpots || []).join(', ')}])
  • Boredom: ${Math.round(drives?.boredom ?? 15)}/100
${survivalImperative ? `\n${survivalImperative}\n` : ''}- Daily Balance: ${workFatigueHint}
- Active Goal: ${currentGoal ? `"${currentGoal.summary}" (${currentGoal.status})` : 'None'}
- Nearby Townsfolk: ${nearbyPurses}
${conversationBlock}
- Noticeboard (background town info — only visit town_noticeboard if you actually want to post a note!): ${notesText}

--- GROUNDED LIVING RULES ---
1. RESPECT BODILY NEEDS IMMEDIATELY: When hungry (>=65), eat edible food you carry (ONLY Venison Stew, Hearth Bread, Mountain Apples, River Trout, Honeyed Mead — NEVER herbs or salves!) OR immediately go to tavern_firepit / tavern_bar / market_bakery for a meal! When sleepy at night, go straight to ${prof.homeBed}.
2. CUSTOMER VS WORKER: Visiting someone else's tavern_bar, tavern_firepit, or market_bakery buys a meal/drink as a customer—great for relaxing & eating!
3. REAL CONVERSATIONS: Only speak if someone is actually near you (<6m) or in an ACTIVE CONVERSATION. Speak in short, natural, everyday spoken dialogue (1–2 sentences) matching ${prof.name}'s personality — talk about concrete news, trade, food, weather, or personal stories, NEVER abstract philosophy lectures or repeated greetings!
4. VALID TARGETS: Use [${VALID_SMART_TARGETS.join(', ')}] with action "goto_and_use", OR another person [ulfrik, astrid, alden, soren, freya, balgruuf] (not yourself) with action "chat_with". Never visit another person's bed or chest. Keep duration_sec between 16 and 28 for work/meals/resting.

OUTPUT STRICTLY VALID JSON:
{
  "rupa_sense": "1 vivid in-world sentence: what your eyes literally see (real wood, stone, hearth, faces, sky—NEVER 3D/game artifacts) & what your body feels right now (色).",
  "vedana_tone": "pleasant OR unpleasant OR neutral (pick ONE single word — use pleasant/unpleasant freely when genuinely felt!)",
  "vedana_feeling": "1 short natural sentence: your immediate pleasant, unpleasant, or steady bodily/emotional reaction (受).",
  "mood_shift": { "valence_delta": 0, "calmness_delta": 0, "warmth_delta": 0, "craving_delta": 0, "mood_label": "2-3 word lingering mood (e.g. 'Warm & Content', 'Weary & Hungry', 'Proud & Steady')", "mood_reason": "concise reason (4-9 words)" },
  "sanna_thought": "1-2 deeply human, concrete sentences in ${prof.name}'s authentic voice—NO AI clichés! (想).",
  "vinnana_imprint": "1 crisp NEW lived-experience memory sentence from THIS moment (never repeat an earlier 识 imprint) (识).",
  "emotion": "one single word: content, focused, hungry, weary, warm, curious, reflective, wistful, cheerful, restless, proud, or serene",
  "goal_mode": "KEEP | PAUSE_FOR_CHAT | NEW_GOAL",
  "goal_summary": "Natural in-world intention (4-8 words, e.g. 'Hammer out horseshoes for the stables') (行)",
  "speech": "Natural everyday spoken line ONLY if conversing with someone right next to you, else \"\"",
  "end_conversation": false,
  "economy_action": { "type": "none | buy | sell | trade_with | store_at_home | retrieve_from_home | craft | gather | fish | chop_wood | earn_wage | eat_item", "item": "exact item name or empty", "direction": "buy | sell | empty", "partnerId": "partner id if trade_with" },
  "note_to_post": "Optional short note ONLY if at town_noticeboard, else \"\"",
  "plan": [
    { "action": "goto_and_use | chat_with", "target": "valid_target_id", "duration_sec": 22 }
  ],
  "impression_update": { "personId": "", "note": "" }
}`;

    const parts = [];
    if (eyeImageBase64 && typeof eyeImageBase64 === 'string') {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: eyeImageBase64.replace(/^data:image\/\w+;base64,/, '') } });
    }
    parts.push({ text: prompt });

    const t0 = Date.now();
    const result = await model.generateContent({ contents: [{ role: 'user', parts }] });
    const latencyMs = Date.now() - t0;
    const decision = parseJsonResponse(result.response?.candidates?.[0]?.content?.parts?.[0]?.text);

    // Map Five Aggregates cleanly + maintain legacy aliases for UI/log compatibility
    decision.visual_observation = decision.rupa_sense || decision.visual_observation || '';
    decision.inner_thought = decision.sanna_thought || decision.inner_thought || '';
    const rawTone = String(decision.vedana_tone || '').toLowerCase();
    decision.vedana_tone = rawTone.includes('unpleasant') ? 'unpleasant' : rawTone.includes('pleasant') ? 'pleasant' : 'neutral';
    if (decision.emotion && decision.emotion.includes('|')) {
      decision.emotion = decision.emotion.split('|')[0].trim();
    }

    // Filter targets, auto-fix goto_and_use on a person -> chat_with, and clamp durations!
    const validPeople = Object.keys(TOWNSFOLK_PROFILES).filter((id) => id !== agentId);
    decision.plan = Array.isArray(decision.plan)
      ? decision.plan
          .filter((s) => {
            if (!s || !s.target) return false;
            if (s.target.startsWith('bed_') && s.target !== prof.homeBed) return false;
            if (s.target.startsWith('chest_') && s.target !== prof.homeChest) return false;
            return VALID_SMART_TARGETS.includes(s.target) || validPeople.includes(s.target);
          })
          .map((s) => {
            const isPerson = validPeople.includes(s.target);
            const action = isPerson ? 'chat_with' : 'goto_and_use';
            const rawDur = Number(s.duration_sec) || 20;
            const isBed = s.target.startsWith('bed_');
            const clamped = isBed ? Math.min(36, Math.max(24, rawDur)) : Math.min(28, Math.max(14, rawDur));
            return { ...s, action, duration_sec: clamped };
          })
          .slice(0, 3)
      : [];

    // Execute economy action BEFORE checking urgent hunger fallback
    const { logMsg: econLogMsg, hungerRestored } = executeEconomyAction(agentId, decision.economy_action, timeLabel, locationLabel, conv);

    // HARD BIOLOGICAL SURVIVAL GUARD (受 → 行):
    // Prioritize immediate eating if hungry & NOT already asleep, or straight to bed when exhausted!
    const effectiveHunger = Math.max(0, hungerVal - hungerRestored);
    const foodTargets = ['tavern_firepit', 'tavern_bar', 'market_bakery', 'market_produce'];
    const headingToFood = decision.plan.some((s) => foodTargets.includes(s.target));
    const headingToBed = decision.plan.some((s) => s.target === prof.homeBed);

    if (effectiveHunger >= 70 && !headingToFood && (!isNight || sleepVal < 85)) {
      const mealTarget = agentId === 'freya' ? 'tavern_bar' : (Math.random() < 0.6 ? 'tavern_firepit' : 'market_bakery');
      decision.goal_mode = 'NEW_GOAL';
      decision.goal_summary = `Stop for a proper meal at ${mealTarget.replace(/_/g, ' ')}`;
      decision.plan = [{ action: 'goto_and_use', target: mealTarget, duration_sec: 12 }];
      decision.end_conversation = true;
    } else if (isUrgentlySleepy && !headingToBed && !headingToFood) {
      decision.goal_mode = 'NEW_GOAL';
      decision.goal_summary = `Head home to ${prof.homeBed} and sleep until dawn`;
      decision.plan = [{ action: 'goto_and_use', target: prof.homeBed, duration_sec: 28 }];
      decision.end_conversation = true;
    }

    // Server-side anti-repetition speech filter
    if (decision.speech && isNearDuplicateSpeech(decision.speech, st.recentSpeeches)) {
      decision.speech = '';
      if (conv) decision.end_conversation = true;
    }

    // Update conversation state if speaking
    let convMeta = null;
    if (conv) {
      if (decision.speech && decision.speech.trim()) {
        conv.transcript.push({ round: conv.round, speakerId: agentId, speakerName: prof.name, text: decision.speech.trim() });
        conv.round += 1;
        conv.updatedAt = Date.now();
      }
      if (decision.end_conversation === true || conv.round > conv.maxRounds || !decision.speech?.trim()) {
        conv.ended = true;
        pairCooldowns.set(conv.pairKey, Date.now());
      }
      convMeta = {
        id: conv.id,
        partnerId: activePartnerId,
        round: conv.round,
        maxRounds: conv.maxRounds,
        ended: conv.ended,
      };
    }

    if (decision.speech && decision.speech.trim()) {
      st.recentSpeeches.push(decision.speech.trim());
      if (st.recentSpeeches.length > 6) st.recentSpeeches.shift();
    }

    // Update persistent Cetasika emotional state from Vedanā mood_shift + biological feedback!
    const updatedEmo = applyMoodShift(st, decision.mood_shift, decision.emotion, decision.vedana_feeling);
    if (hungerRestored > 0) {
      updatedEmo.valence = clampNum(updatedEmo.valence + 10, -100, 100);
      updatedEmo.calmness = clampNum(updatedEmo.calmness + 6, 0, 100);
    }
    if (decision.speech && decision.speech.trim()) {
      updatedEmo.warmth = clampNum(updatedEmo.warmth + 6, 0, 100);
    }

    // 识 (Viññāṇa): Encode crisp lived memory imprint into episodic stream!
    const imprint = (decision.vinnana_imprint || decision.inner_thought || '').trim();
    st.shortTermMemories.push(
      `[${timeLabel} · 识] ${imprint}` +
      (decision.speech ? ` (Said: "${decision.speech}")` : '')
    );
    if (st.shortTermMemories.length > 20) st.shortTermMemories.shift();

    if (decision.impression_update?.personId && TOWNSFOLK_PROFILES[decision.impression_update.personId] && decision.impression_update.note) {
      st.impressions[decision.impression_update.personId] = decision.impression_update.note.slice(0, 140);
    }
    if (decision.note_to_post && decision.note_to_post.trim()) {
      worldState.noticeboardNotes.unshift({ author: prof.name, text: decision.note_to_post.trim().slice(0, 130) });
      if (worldState.noticeboardNotes.length > 10) worldState.noticeboardNotes.pop();
    }

    // Persist recent Stream thought card across sessions
    if (!Array.isArray(st.recentThoughts)) st.recentThoughts = [];
    st.recentThoughts.unshift({
      mode: 'conscious',
      step: st.turn,
      timeLabel,
      emotion: decision.emotion,
      emotionalState: { ...st.emotionalState },
      rupa_sense: decision.rupa_sense,
      vedana_tone: decision.vedana_tone,
      vedana_feeling: decision.vedana_feeling,
      sanna_thought: decision.sanna_thought,
      vinnana_imprint: decision.vinnana_imprint,
      visual_observation: decision.visual_observation,
      inner_thought: decision.inner_thought,
      goal_mode: decision.goal_mode,
      goal_summary: decision.goal_summary,
      econLogMsg: econLogMsg || null,
      speech: decision.speech || '',
    });
    if (st.recentThoughts.length > 18) st.recentThoughts.pop();

    saveState();
    appendBeingLog(agentId, 'conscious_thought', {
      step: st.turn,
      timeLabel,
      hour,
      location: locationLabel,
      trigger,
      heardSpeech: heardSpeech || null,
      conversation: convMeta,
      drives: drives ? Object.fromEntries(Object.entries(drives).map(([k, v]) => [k, Math.round(v)])) : undefined,
      gold: st.gold,
      inventory: [...st.inventory],
      homeStorage: [...st.homeStorage],
      workShiftsToday: st.workShiftsToday,
      rupa_sense: decision.rupa_sense,
      vedana_tone: decision.vedana_tone || 'neutral',
      vedana_feeling: decision.vedana_feeling,
      emotionalState: { ...st.emotionalState },
      sanna_thought: decision.sanna_thought,
      vinnana_imprint: decision.vinnana_imprint,
      visual_observation: decision.visual_observation,
      inner_thought: decision.inner_thought,
      emotion: decision.emotion,
      goal_mode: decision.goal_mode,
      goal_summary: decision.goal_summary,
      speech: decision.speech || '',
      end_conversation: Boolean(decision.end_conversation),
      hungerRestored,
      econLogMsg: econLogMsg || null,
      plan: decision.plan,
      impression_update: decision.impression_update || null,
      latencyMs,
    });
    console.log(`[色受想行识 · ${prof.name} (${timeLabel})] (${decision.goal_mode}) 受:${decision.vedana_feeling || decision.emotion} | 行:${decision.goal_summary}`);
    if (econLogMsg) console.log(`   🪙 ${econLogMsg}`);
    if (decision.speech) console.log(`   💬 ${convMeta ? `[R${convMeta.round - 1}/${convMeta.maxRounds}${convMeta.ended ? ' END' : ''}] ` : ''}"${decision.speech}"`);

    res.json({
      mode: 'conscious',
      agentId,
      name: prof.name,
      step: st.turn,
      timeLabel,
      gold: st.gold,
      inventory: st.inventory,
      homeStorage: st.homeStorage,
      emotionalState: st.emotionalState,
      workShiftsToday: st.workShiftsToday,
      hungerRestored,
      conversation: convMeta,
      econLogMsg,
      economyLog: worldState.economyLog,
      longTermMemories: st.longTermMemories,
      dreams: st.dreams,
      ruminations: st.ruminations,
      impressions: st.impressions,
      noticeboardNotes: worldState.noticeboardNotes,
      ...decision,
    });
  } catch (err) {
    console.error(`[Think ${agentId} Error]:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 2. DEFAULT MODE NETWORK (DMN) — Idle Rumination (想) & Curiosity Urges (行)
// ---------------------------------------------------------------------------
app.post('/api/whiterun/dmn', async (req, res) => {
  const { agentId, timeLabel, locationLabel, drives } = req.body || {};
  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: `Unknown being: ${agentId}` });

  try {
    // Filter out prior DMN echoes so minds NEVER recursively ruminate on their own DMN logs!
    const livedShortTerm = st.shortTermMemories.filter((m) => !m.includes('DMN 想') && !m.includes('Recalled "')).slice(-5);
    const memoryPool = [
      ...st.longTermMemories,
      ...livedShortTerm,
      ...(st.dreams[0] ? [`My dream last night: ${st.dreams[0].summary}`] : []),
      ...(st.homeStorage[0] ? [`My keepsake "${st.homeStorage[0]}" resting in my chest at ${prof.homeName}`] : []),
    ];
    const sparkedMemory = memoryPool[Math.floor(Math.random() * memoryPool.length)] || prof.coreMemories[0];

    const recentVisited = new Set((st.recentTargets || []).slice(-3));
    const personaPool = (prof.favoriteSpots || ['sacred_tree_plaza', 'blossoming_temple', 'tavern_firepit', 'fishing_pier', 'standing_stones', prof.homeChest])
      .filter((t) => !recentVisited.has(t));
    const otherPeople = Object.keys(TOWNSFOLK_PROFILES).filter((id) => id !== agentId);
    const candidateTargets = [...new Set([...personaPool, 'blossoming_temple', 'tavern_firepit', 'market_bakery', 'whiterun_stables', ...otherPeople])];

    const prompt = `You are the DEFAULT MODE NETWORK (quiet mind-wandering & associative memory recall — 想) of ${prof.name} (${prof.role}, age ${prof.age}) in Whiterun.
HOME: ${prof.homeName} (Chest keepsakes: [${st.homeStorage.join(', ')}])
DAILY RHYTHM: ${prof.dailyRhythm || ''}
LIFE STORY: ${prof.lifeStory}
HOPES & FEARS: ${prof.hopesAndFears}

Right now (${timeLabel}), ${prof.name} has a quiet moment at ${locationLabel} (Purse: ${st.gold}g, Hunger: ${Math.round(drives?.hunger ?? 30)}/100, Curiosity: ${Math.round(drives?.curiosity ?? 45)}/100).
CURRENT EMOTIONAL WEATHER (心境): ${describeEmotionalState(st.emotionalState)}
An associative memory spontaneously surfaced in ${prof.pronoun || 'their'} mind:
  → "${sparkedMemory}"

Generate a deeply human, concrete inner rumination (2 sentences) in ${prof.name}'s authentic voice—NO generic AI poetry!
About 60% of the time, this sparks a genuine desire matching ${prof.name}'s personality and the time of day—choose a fresh target from [${candidateTargets.join(', ')}] (avoiding [${[...recentVisited].join(', ') || 'none'}]), or "" if simply letting the thought pass while staying put.

OUTPUT STRICTLY VALID JSON:
{
  "recalled_memory": "${sparkedMemory.replace(/"/g, "'")}",
  "rumination": "2-sentence quiet, deeply personal stream-of-consciousness rumination in ${prof.name}'s voice.",
  "emotion": "ONE single word (e.g. wistful, nostalgic, warm, curious, proud, uneasy, or serene)",
  "mood_shift": { "valence_delta": 0, "calmness_delta": 0, "warmth_delta": 0, "craving_delta": 0, "mood_label": "2-3 word lingering mood", "mood_reason": "concise reason (4-8 words)" },
  "spontaneous_urge": { "summary": "Natural human urge (4-8 words)", "target": "valid target or empty string" }
}`;

    const t0 = Date.now();
    const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: prompt }] }] });
    const latencyMs = Date.now() - t0;
    const dmn = parseJsonResponse(result.response?.candidates?.[0]?.content?.parts?.[0]?.text);
    if (dmn.emotion && dmn.emotion.includes('|')) dmn.emotion = dmn.emotion.split('|')[0].trim();
    applyMoodShift(st, dmn.mood_shift, dmn.emotion, dmn.rumination?.slice(0, 80), prof);

    const entry = {
      time: timeLabel,
      location: locationLabel,
      recalled: dmn.recalled_memory || sparkedMemory,
      text: dmn.rumination,
      emotion: dmn.emotion || 'reflective',
    };
    st.ruminations.unshift(entry);
    if (st.ruminations.length > 10) st.ruminations.pop();
    if (!Array.isArray(st.recentThoughts)) st.recentThoughts = [];
    st.recentThoughts.unshift({
      mode: 'dmn',
      step: 'DMN',
      timeLabel,
      emotion: st.emotionalState?.mood || entry.emotion,
      emotionalState: { ...st.emotionalState },
      visual_observation: `Recalled memory: “${entry.recalled}”`,
      inner_thought: entry.text,
      goal_mode: dmn.spontaneous_urge?.target ? 'DMN URGE' : 'RUMINATING',
    });
    if (st.recentThoughts.length > 18) st.recentThoughts.pop();
    st.shortTermMemories.push(`[${timeLabel} · DMN 想] Recalled "${entry.recalled.slice(0, 60)}..." -> "${entry.text}"`);
    saveState();
    appendBeingLog(agentId, 'dmn_rumination', {
      timeLabel, location: locationLabel, recalled_memory: entry.recalled,
      rumination: entry.text, emotion: entry.emotion, emotionalState: { ...st.emotionalState },
      spontaneous_urge: dmn.spontaneous_urge || null,
      gold: st.gold, latencyMs,
    });

    console.log(`[🧠 DMN · ${prof.name} (${timeLabel})] ${entry.text}${dmn.spontaneous_urge?.target ? ` -> Urge: ${dmn.spontaneous_urge.target}` : ''}`);
    res.json({ mode: 'dmn', agentId, timeLabel, emotionalState: st.emotionalState, ruminations: st.ruminations, ...dmn });
  } catch (err) {
    console.error(`[DMN ${agentId} Error]:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 3. REM SLEEP DREAMING & MEMORY CONSOLIDATION!
// ---------------------------------------------------------------------------
app.post('/api/whiterun/sleep_dream', async (req, res) => {
  const { agentId, timeLabel, day } = req.body || {};
  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: `Unknown being: ${agentId}` });

  try {
    const todaysEvents = st.shortTermMemories.slice(-12);
    const prompt = `${prof.name} (age ${prof.age}, ${prof.role}) is fast asleep in their bed inside ${prof.homeName} during the night (Day ${day || worldState.day}, ${timeLabel}).
LIFE STORY: ${prof.lifeStory}
HOPES & FEARS: ${prof.hopesAndFears}
KEEPSAKES IN HOME CHEST: [${st.homeStorage.join(', ')}]
EXISTING LONG-TERM MEMORIES:
${st.longTermMemories.slice(-5).map((m, i) => `${i + 1}. ${m}`).join('\n')}

RAW EXPERIENCES FROM TODAY TO CONSOLIDATE:
${todaysEvents.map((m, i) => `${i + 1}. ${m}`).join('\n')}

Perform REM SLEEP DREAMING & HIPPOCAMPAL MEMORY CONSOLIDATION:
1. Weave a vivid, symbolic, emotionally resonant DREAM (2-3 sentences) written strictly in intimate FIRST-PERSON ("I stand...", "My hands...") that blends fragments of today's people/places with ${prof.name}'s deeper life story and subconscious hopes/fears.
2. Condense today's raw experiences into 1-2 crisp, durable LONG-TERM MEMORIES (also in first-person, worth remembering days from now).

OUTPUT STRICTLY VALID JSON:
{
  "dream_title": "Poetic 3-6 word dream title",
  "dream_narrative": "2-3 sentence surreal, deeply personal FIRST-PERSON ('I...') dream blending today's memories with their past.",
  "condensed_memories": ["Durable first-person memory #1", "Optional durable first-person memory #2"],
  "morning_mood": "ONE single word: rested, pensive, inspired, wistful, or determined"
}`;

    const t0 = Date.now();
    const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: prompt }] }] });
    const latencyMs = Date.now() - t0;
    const dreamData = parseJsonResponse(result.response?.candidates?.[0]?.content?.parts?.[0]?.text);
    const cleanMood = String(dreamData.morning_mood || 'rested').split('|')[0].trim();

    const dreamEntry = {
      day: day || worldState.day,
      time: timeLabel,
      title: dreamData.dream_title || 'Whiterun Midnight Dream',
      summary: dreamData.dream_narrative || 'I dreamt of snowy peaks and warm hearth fire.',
      mood: cleanMood,
    };
    st.dreams.unshift(dreamEntry);
    if (st.dreams.length > 8) st.dreams.pop();
    st.workShiftsToday = 0;

    // Sleep gently restores calmness/equanimity without flattening into robotic 100/0 extremes!
    if (!st.emotionalState) st.emotionalState = defaultEmotionalState(prof);
    st.emotionalState.calmness = clampNum(st.emotionalState.calmness + 14, 0, 92);
    st.emotionalState.craving = clampNum(st.emotionalState.craving - 10, 10, 100);
    if (dreamEntry.mood === 'inspired' || dreamEntry.mood === 'rested') {
      st.emotionalState.valence = clampNum(st.emotionalState.valence + 10, -100, 90);
    } else if (dreamEntry.mood === 'wistful' || dreamEntry.mood === 'pensive') {
      st.emotionalState.valence = clampNum(st.emotionalState.valence - 6, -100, 90);
    }
    st.emotionalState.mood = `Dreaming · ${dreamEntry.mood}`;
    st.emotionalState.moodCause = `Asleep, dreaming "${dreamEntry.title}"`;

    if (Array.isArray(dreamData.condensed_memories)) {
      for (const cm of dreamData.condensed_memories) {
        if (cm && cm.trim()) st.longTermMemories.push(`[Day ${dreamEntry.day}] ${cm.trim()}`);
      }
      if (st.longTermMemories.length > 14) {
        st.longTermMemories = [...st.longTermMemories.slice(0, 3), ...st.longTermMemories.slice(-11)];
      }
    }
    st.shortTermMemories = [`[Woke from REM Sleep in ${prof.homeName}] Remembered dream "${dreamEntry.title}": ${dreamEntry.summary}`];
    if (!Array.isArray(st.recentThoughts)) st.recentThoughts = [];
    st.recentThoughts.unshift({
      mode: 'dream',
      step: 'REM',
      timeLabel,
      emotion: st.emotionalState?.mood || 'dreaming',
      emotionalState: { ...st.emotionalState },
      visual_observation: `REM Sleep Dream: “${dreamEntry.title}”`,
      inner_thought: dreamEntry.summary,
      goal_mode: 'CONSOLIDATED',
    });
    if (st.recentThoughts.length > 18) st.recentThoughts.pop();
    saveState();
    appendBeingLog(agentId, 'rem_dream', {
      timeLabel, dream_title: dreamEntry.title, dream_narrative: dreamEntry.summary,
      condensed_memories: dreamData.condensed_memories || [], morning_mood: dreamEntry.mood,
      totalLongTermMemories: st.longTermMemories.length, latencyMs,
    });

    console.log(`[💤 REM Dream · ${prof.name}] "${dreamEntry.title}": ${dreamEntry.summary}`);
    res.json({ mode: 'dream', agentId, dream: dreamEntry, dreams: st.dreams, emotionalState: st.emotionalState, longTermMemories: st.longTermMemories });
  } catch (err) {
    console.error(`[Dream ${agentId} Error]:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

app.listen(port, () => {
  console.log(`Living Whiterun Five-Aggregates Cognitive Server running at http://localhost:${port}`);
  console.log(`Vertex AI: project=${PROJECT_ID}, location=${LOCATION}, model=${MODEL_NAME}`);
});
