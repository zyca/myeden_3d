import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import fs from 'fs';
import path from 'path';
import { VertexAI, HarmCategory, HarmBlockThreshold } from '@google-cloud/vertexai';
import { TOWNSFOLK_PROFILES, ITEM_PRICES, VALID_SMART_TARGETS } from './server/personas.js';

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
// Persistent World State & Economy Ledger (Saved to data/whiterun_state.json)
// ---------------------------------------------------------------------------
const DATA_DIR = path.resolve('data');
const STATE_FILE = path.join(DATA_DIR, 'whiterun_state.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

function createFreshState() {
  const agents = {};
  for (const [id, p] of Object.entries(TOWNSFOLK_PROFILES)) {
    agents[id] = {
      turn: 0,
      dayCount: 1,
      gold: p.startingGold,
      inventory: [...p.startingInventory],
      shortTermMemories: [`Day 1 morning: Woke in Whiterun ready for the day as ${p.role}.`],
      longTermMemories: [...p.coreMemories],
      dreams: [],
      ruminations: [],
      impressions: {},
    };
  }
  return {
    day: 1,
    noticeboardNotes: [
      { author: 'Astrid', text: 'Fresh Hearth Bread (4g) & Mountain Apples (3g) at Market Square! Buying herbs & wheat.' },
      { author: 'Alden', text: 'Clear skies over the northern peaks today. Watch the river bridge after dusk.' },
      { author: 'Soren', text: 'If anyone finds rare moss near the Western Standing Stones, bring it to my sanctuary.' },
    ],
    economyLog: [
      { time: '08:00', text: 'Whiterun Market opened for Day 1 trade.' },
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
        console.log(`Loaded persisted Whiterun state from ${STATE_FILE} (Day ${parsed.day || 1})`);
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
    fs.writeFileSync(STATE_FILE, JSON.stringify(worldState, null, 2), 'utf8');
  } catch (err) {
    console.warn('Failed to persist state:', err.message);
  }
}

let worldState = loadState();

// Helper: Safely parse JSON returned by Gemini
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
// Real Medieval Economy Engine (Craft, Gather, Fish, Buy, Sell, Wages, Eat!)
// ---------------------------------------------------------------------------
function executeEconomyAction(agentId, econAction, timeLabel) {
  if (!econAction || !econAction.type || econAction.type === 'none') return null;
  const st = worldState.agents[agentId];
  const prof = TOWNSFOLK_PROFILES[agentId];
  if (!st || !prof) return null;

  const type = econAction.type;
  const item = econAction.item || '';
  const price = ITEM_PRICES[item] || 5;
  let logMsg = null;

  if (type === 'craft' && item) {
    const crafted = ITEM_PRICES[item] ? item : 'Iron Dagger';
    if (st.inventory.length < 8) st.inventory.push(crafted);
    logMsg = `${prof.name} crafted ${crafted} at the forge`;
  } else if (type === 'gather' || type === 'fish' || type === 'chop_wood') {
    const yielded = type === 'fish' ? 'River Trout' : (type === 'chop_wood' ? 'Firewood' : (ITEM_PRICES[item] ? item : 'Mountain Herbs'));
    if (st.inventory.length < 8) st.inventory.push(yielded);
    logMsg = `${prof.name} gathered ${yielded} from the valley`;
  } else if (type === 'earn_wage') {
    const wage = 6;
    st.gold += wage;
    logMsg = `${prof.name} earned ${wage}g duty stipend`;
  } else if (type === 'buy' && item && ITEM_PRICES[item]) {
    if (st.gold >= price) {
      st.gold -= price;
      if (st.inventory.length < 8) st.inventory.push(item);
      // Credit relevant local merchant if applicable!
      const sellerId = (item === 'Venison Stew' || item === 'Honeyed Mead') ? 'freya'
        : (item === 'Iron Dagger' || item === 'Steel Horseshoe') ? 'ulfrik'
        : (item === 'Healing Salve' || item === 'Mountain Herbs') ? 'soren' : 'astrid';
      if (sellerId !== agentId && worldState.agents[sellerId]) {
        worldState.agents[sellerId].gold += price;
      }
      logMsg = `${prof.name} bought ${item} for ${price}g`;
    }
  } else if (type === 'sell' && item) {
    const idx = st.inventory.indexOf(item);
    if (idx !== -1) {
      st.inventory.splice(idx, 1);
      st.gold += price;
      logMsg = `${prof.name} sold ${item} for +${price}g`;
    }
  } else if (type === 'eat_item') {
    const foods = ['Venison Stew', 'Hearth Bread', 'Mountain Apples', 'River Trout', 'Honeyed Mead'];
    const idx = st.inventory.findIndex((x) => foods.includes(x) || x === item);
    if (idx !== -1) {
      const eaten = st.inventory.splice(idx, 1)[0];
      logMsg = `${prof.name} enjoyed ${eaten}`;
    }
  }

  if (logMsg) {
    worldState.economyLog.unshift({ time: timeLabel, text: logMsg });
    if (worldState.economyLog.length > 24) worldState.economyLog.pop();
    st.shortTermMemories.push(`[${timeLabel}] ${logMsg}. (Purse: ${st.gold}g)`);
  }
  return logMsg;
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
    summaries[id] = {
      gold: st.gold,
      inventory: st.inventory,
      longTermMemories: st.longTermMemories,
      dreams: st.dreams,
      ruminations: st.ruminations,
      impressions: st.impressions,
      lifeStory: TOWNSFOLK_PROFILES[id].lifeStory,
      personality: TOWNSFOLK_PROFILES[id].personality,
      age: TOWNSFOLK_PROFILES[id].age,
    };
  }
  res.json({
    day: worldState.day,
    noticeboardNotes: worldState.noticeboardNotes,
    economyLog: worldState.economyLog,
    worldEvents: worldState.worldEvents,
    agents: summaries,
  });
});

app.post('/api/whiterun/reset', (_req, res) => {
  worldState = createFreshState();
  saveState();
  res.json({ ok: true, noticeboardNotes: worldState.noticeboardNotes, economyLog: worldState.economyLog });
});

app.post('/api/whiterun/note', (req, res) => {
  const { author = 'Traveler', text = '' } = req.body || {};
  if (text.trim()) {
    worldState.noticeboardNotes.unshift({ author, text: text.trim().slice(0, 140) });
    if (worldState.noticeboardNotes.length > 10) worldState.noticeboardNotes.pop();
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
    saveState();
  }
  res.json({ ok: true, worldEvents: worldState.worldEvents });
});

// ---------------------------------------------------------------------------
// 1. LAYER 2: CONSCIOUS MIND (Vision + Life Story + Economy + Dialog)
// ---------------------------------------------------------------------------
app.post('/api/whiterun/think', async (req, res) => {
  const {
    agentId, eyeImageBase64, trigger, timeLabel, hour, day,
    drives, currentGoal, locationLabel, nearbyPeople, heardSpeech,
  } = req.body || {};

  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: `Unknown being: ${agentId}` });

  try {
    if (day && day > worldState.day) worldState.day = day;
    st.turn += 1;
    if (heardSpeech?.text) {
      st.shortTermMemories.push(`[${timeLabel}] ${heardSpeech.fromName} said to me: "${heardSpeech.text}"`);
    }

    const recentMems = st.shortTermMemories.slice(-8);
    const longMems = st.longTermMemories.slice(-6);
    const lastDream = st.dreams[0] ? `"${st.dreams[0].summary}"` : 'None yet.';
    const impressionsText = Object.entries(st.impressions)
      .map(([k, v]) => `- ${TOWNSFOLK_PROFILES[k]?.name || k}: ${v}`)
      .join('\n') || '(Still getting to know everyone’s current mood today.)';

    const notesText = worldState.noticeboardNotes.slice(0, 4).map((n, i) => `${i + 1}. [${n.author}] ${n.text}`).join('\n');
    const priceList = Object.entries(ITEM_PRICES).map(([k, v]) => `${k} (${v}g)`).join(', ');

    const prompt = `You are ${prof.name} (age ${prof.age}, ${prof.role}), a living conscious person in Whiterun.
LIFE STORY: ${prof.lifeStory}
PERSONALITY & VOICE: ${prof.personality}
DEEP HOPES & FEARS: ${prof.hopesAndFears}

--- LONG-TERM CONDENSED MEMORIES ---
${longMems.map((m, i) => `${i + 1}. ${m}`).join('\n')}

--- LAST NIGHT'S DREAM ---
${lastDream}

--- TODAY'S SHORT-TERM MEMORIES ---
${recentMems.map((m, i) => `${i + 1}. ${m}`).join('\n')}

--- IMPRESSIONS OF NEIGHBORS ---
${impressionsText}

--- CURRENT REALITY (Day ${worldState.day}, ${timeLabel}) ---
- Location: ${locationLabel}
- What woke your conscious mind: ${trigger || 'routine check'}
- Purse & Inventory: ${st.gold} gold septims | Carrying: [${st.inventory.join(', ') || 'empty'}]
- Town Prices: ${priceList}
- Internal Drives (0=satisfied, 100=urgent):
  • Hunger: ${Math.round(drives?.hunger ?? 25)}/100 ${(drives?.hunger ?? 0) > 65 ? '(HUNGRY — eat from inventory or buy food at market_bakery/tavern_firepit/tavern_bar)' : ''}
  • Sleepiness: ${Math.round(drives?.sleepiness ?? 20)}/100 ${(drives?.sleepiness ?? 0) > 70 || hour >= 22 || hour < 5.5 ? `(TIRED/NIGHT — head home to sleep in ${prof.homeBed}!)` : ''}
  • Social Need: ${Math.round(drives?.social ?? 30)}/100
  • Work/Duty: ${Math.round(drives?.duty ?? 50)}/100 (Workplace: ${prof.workplace})
  • Curiosity/Wanderlust: ${Math.round(drives?.curiosity ?? 30)}/100 (You can explore standing_stones, fishing_pier, river_campfire, woods_camp, wheat_field, keep_overlook, outer_watchtower!)
- Active Goal: ${currentGoal ? `"${currentGoal.summary}" (${currentGoal.status})` : 'None'}
- Nearby Townsfolk: ${(nearbyPeople || []).length ? nearbyPeople.join('; ') : 'Nobody close right now.'}
${heardSpeech?.text ? `- ${heardSpeech.fromName} JUST SAID TO YOU: "${heardSpeech.text}"` : ''}
- Noticeboard: ${notesText}

--- GUIDELINES ---
1. GENUINE DIALOGUE: When speaking to another townsfolk, draw naturally from your real life story, memories, trade, dreams, or worries—never sound robotic or generic!
2. COMMITMENT INERTIA: If your Active Goal is unfinished and nothing urgent overrides it, choose goal_mode="KEEP". Use "PAUSE_FOR_CHAT" if replying to someone nearby so you resume afterward.
3. REAL ECONOMY: If you are at a stall/tavern/forge/river/woods or hungry, you may include an "economy_action" to buy, sell, craft, gather, fish, chop_wood, earn_wage, or eat_item!
4. VALID PLAN TARGETS: Every plan target MUST be one of [${VALID_SMART_TARGETS.join(', ')}] OR another person [ulfrik, astrid, alden, soren, freya] (not yourself).

OUTPUT STRICTLY VALID JSON:
{
  "visual_observation": "1 short sentence describing what you literally see in your attached eye view.",
  "inner_thought": "Authentic, emotionally rich internal thought (1-2 sentences).",
  "emotion": "one of: content | focused | hungry | weary | warm | curious | reflective | wistful | cheerful",
  "goal_mode": "KEEP | PAUSE_FOR_CHAT | NEW_GOAL",
  "goal_summary": "Short clear goal (4-9 words)",
  "speech": "Natural spoken dialogue referencing your life/memories/trade if talking to someone nearby, else \"\"",
  "economy_action": { "type": "none | buy | sell | craft | gather | fish | chop_wood | earn_wage | eat_item", "item": "item name or empty" },
  "note_to_post": "Optional short note ONLY if at town_noticeboard, else \"\"",
  "plan": [
    { "action": "goto_and_use | chat_with", "target": "valid_target_id", "duration_sec": 14 }
  ],
  "impression_update": { "personId": "", "note": "" }
}`;

    const parts = [];
    if (eyeImageBase64 && typeof eyeImageBase64 === 'string') {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: eyeImageBase64.replace(/^data:image\/\w+;base64,/, '') } });
    }
    parts.push({ text: prompt });

    const result = await model.generateContent({ contents: [{ role: 'user', parts }] });
    const decision = parseJsonResponse(result.response?.candidates?.[0]?.content?.parts?.[0]?.text);

    const validPeople = Object.keys(TOWNSFOLK_PROFILES).filter((id) => id !== agentId);
    decision.plan = Array.isArray(decision.plan)
      ? decision.plan.filter((s) => s && (VALID_SMART_TARGETS.includes(s.target) || validPeople.includes(s.target))).slice(0, 3)
      : [];

    const econLogMsg = executeEconomyAction(agentId, decision.economy_action, timeLabel);

    st.shortTermMemories.push(
      `[${timeLabel}] Thought: "${decision.inner_thought}"` +
      (decision.speech ? ` Said: "${decision.speech}"` : '') +
      ` Goal: ${decision.goal_summary || 'continuing'}.`
    );
    if (st.shortTermMemories.length > 18) st.shortTermMemories.shift();

    if (decision.impression_update?.personId && TOWNSFOLK_PROFILES[decision.impression_update.personId] && decision.impression_update.note) {
      st.impressions[decision.impression_update.personId] = decision.impression_update.note.slice(0, 140);
    }
    if (decision.note_to_post && decision.note_to_post.trim()) {
      worldState.noticeboardNotes.unshift({ author: prof.name, text: decision.note_to_post.trim().slice(0, 130) });
      if (worldState.noticeboardNotes.length > 10) worldState.noticeboardNotes.pop();
    }

    saveState();
    console.log(`[Conscious · ${prof.name} (${timeLabel})] (${decision.goal_mode}) ${decision.inner_thought}`);
    if (econLogMsg) console.log(`   🪙 ${econLogMsg}`);
    if (decision.speech) console.log(`   💬 "${decision.speech}"`);

    res.json({
      mode: 'conscious',
      agentId,
      name: prof.name,
      step: st.turn,
      timeLabel,
      gold: st.gold,
      inventory: st.inventory,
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
// 2. DEFAULT MODE NETWORK (DMN) — Idle Rumination & Associative Memory Recall!
// ---------------------------------------------------------------------------
app.post('/api/whiterun/dmn', async (req, res) => {
  const { agentId, timeLabel, locationLabel, drives } = req.body || {};
  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: `Unknown being: ${agentId}` });

  try {
    // Pick an associative memory spark from their long-term biography, recent experiences, or last dream!
    const memoryPool = [
      ...st.longTermMemories,
      ...st.shortTermMemories.slice(-5),
      ...(st.dreams[0] ? [`My dream last night: ${st.dreams[0].summary}`] : []),
    ];
    const sparkedMemory = memoryPool[Math.floor(Math.random() * memoryPool.length)] || prof.coreMemories[0];

    const prompt = `You are the DEFAULT MODE NETWORK (mind-wandering & rumination system) of ${prof.name} (${prof.role}, age ${prof.age}) in Whiterun.
LIFE STORY: ${prof.lifeStory}
HOPES & FEARS: ${prof.hopesAndFears}

Right now (${timeLabel}), ${prof.name} has a quiet, idle moment at ${locationLabel} (Purse: ${st.gold}g, Curiosity: ${Math.round(drives?.curiosity ?? 40)}/100).
An associative memory spontaneously surfaced in their mind:
  → "${sparkedMemory}"

Generate a deeply human, meandering inner rumination (2 sentences) where ${prof.name} connects this recalled memory to their present life, relationships, or what lies beyond Whiterun.
Optionally (about 40% of the time), this rumination sparks a spontaneous gentle urge to explore a place or visit someone (choose a target from [${VALID_SMART_TARGETS.join(', ')}, ulfrik, astrid, alden, soren, freya] excluding ${agentId}, or leave empty "").

OUTPUT STRICTLY VALID JSON:
{
  "recalled_memory": "${sparkedMemory.replace(/"/g, "'")}",
  "rumination": "2-sentence quiet, deeply personal stream-of-consciousness rumination.",
  "emotion": "wistful | reflective | curious | warm | nostalgic | hopeful",
  "spontaneous_urge": { "summary": "Optional short urge if sparked, else empty string", "target": "optional valid target or empty string" }
}`;

    const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: prompt }] }] });
    const dmn = parseJsonResponse(result.response?.candidates?.[0]?.content?.parts?.[0]?.text);

    const entry = {
      time: timeLabel,
      location: locationLabel,
      recalled: dmn.recalled_memory || sparkedMemory,
      text: dmn.rumination,
      emotion: dmn.emotion || 'reflective',
    };
    st.ruminations.unshift(entry);
    if (st.ruminations.length > 10) st.ruminations.pop();
    st.shortTermMemories.push(`[${timeLabel} · DMN Rumination] Recalled "${entry.recalled.slice(0, 60)}..." -> "${entry.text}"`);
    saveState();

    console.log(`[🧠 DMN · ${prof.name} (${timeLabel})] ${entry.text}`);
    res.json({
      mode: 'dmn',
      agentId,
      timeLabel,
      ruminations: st.ruminations,
      ...dmn,
    });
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
    const prompt = `${prof.name} (age ${prof.age}, ${prof.role}) is fast asleep in their Whiterun bed during the night (Day ${day || worldState.day}, ${timeLabel}).
LIFE STORY: ${prof.lifeStory}
HOPES & FEARS: ${prof.hopesAndFears}
EXISTING LONG-TERM MEMORIES:
${st.longTermMemories.slice(-5).map((m, i) => `${i + 1}. ${m}`).join('\n')}

RAW EXPERIENCES FROM TODAY TO CONSOLIDATE:
${todaysEvents.map((m, i) => `${i + 1}. ${m}`).join('\n')}

Perform REM SLEEP DREAMING & HIPPOCAMPAL MEMORY CONSOLIDATION:
1. Weave a vivid, symbolic, emotionally resonant DREAM (2-3 sentences) that blends fragments of today's people/places with ${prof.name}'s deeper life story and subconscious hopes/fears.
2. Condense today's raw experiences into 1-2 crisp, durable LONG-TERM MEMORIES (things worth remembering days from now).

OUTPUT STRICTLY VALID JSON:
{
  "dream_title": "Poetic 3-6 word dream title",
  "dream_narrative": "2-3 sentence surreal, deeply personal dream blending today's memories with their past.",
  "condensed_memories": ["Durable condensed memory #1", "Optional durable condensed memory #2"],
  "morning_mood": "rested | pensive | inspired | wistful | determined"
}`;

    const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: prompt }] }] });
    const dreamData = parseJsonResponse(result.response?.candidates?.[0]?.content?.parts?.[0]?.text);

    const dreamEntry = {
      day: day || worldState.day,
      time: timeLabel,
      title: dreamData.dream_title || 'Whiterun Midnight Dream',
      summary: dreamData.dream_narrative || 'Dreamt of snowy peaks and warm hearth fire.',
      mood: dreamData.morning_mood || 'rested',
    };
    st.dreams.unshift(dreamEntry);
    if (st.dreams.length > 8) st.dreams.pop();

    // Consolidate memories: append condensed semantic memories & prune raw short-term clutter!
    if (Array.isArray(dreamData.condensed_memories)) {
      for (const cm of dreamData.condensed_memories) {
        if (cm && cm.trim()) st.longTermMemories.push(`[Day ${dreamEntry.day}] ${cm.trim()}`);
      }
      if (st.longTermMemories.length > 14) {
        // Keep core 3 childhood memories + most recent 11 consolidated life memories!
        st.longTermMemories = [...st.longTermMemories.slice(0, 3), ...st.longTermMemories.slice(-11)];
      }
    }
    st.shortTermMemories = [`[Woke from REM Sleep] Remembered dream "${dreamEntry.title}": ${dreamEntry.summary}`];
    saveState();

    console.log(`[💤 REM Dream · ${prof.name}] "${dreamEntry.title}": ${dreamEntry.summary}`);
    res.json({
      mode: 'dream',
      agentId,
      dream: dreamEntry,
      dreams: st.dreams,
      longTermMemories: st.longTermMemories,
    });
  } catch (err) {
    console.error(`[Dream ${agentId} Error]:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

app.listen(port, () => {
  console.log(`Living Whiterun Cognitive Server running at http://localhost:${port}`);
  console.log(`Vertex AI: project=${PROJECT_ID}, location=${LOCATION}, model=${MODEL_NAME}`);
});
