import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import fs from 'fs';
import path from 'path';
import { VertexAI, HarmCategory, HarmBlockThreshold } from '@google-cloud/vertexai';
import {
  TOWNSFOLK_PROFILES, ITEM_PRICES, EDIBLE_ITEMS, WORK_PRODUCTION,
  OWNER_WORKPLACES, OPEN_TOWN_JOBS, CUSTOMER_FOOD_SPOTS, VALID_SMART_TARGETS,
  INN_NIGHTLY_PRICE, TAVERN_HEARTH_PRICE, INN_OWNER_ID, INN_BED_TARGET, HEARTH_BED_TARGET, INN_KEY_NAME,
  DOOR_LOCK_RULES, doorAllowsEntry,
  RESOURCE_POOL_CONFIG, CRAFT_RECIPES, STANDING_BUY_ORDERS, DAILY_HOLD_TAXES, HOLD_SERVICE_CONTRACTS,
} from './server/personas.js';
import {
  OBJECT_TYPE_META, createInitialWorldObjects, itemNameToObjectType,
} from './server/objects.js';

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

function relationshipStage(affinity) {
  if (affinity >= 83) return 'Close Confidant';
  if (affinity >= 65) return 'Trusted Friend';
  if (affinity >= 45) return 'Familiar Neighbor';
  if (affinity >= 25) return 'Acquaintance';
  return 'New Acquaintance';
}

function defaultRelationshipsFor(agentId) {
  const rels = {};
  const seedAffinity = {
    'ulfrik__freya': 54, 'astrid__freya': 56, 'ulfrik__astrid': 46, 'alden__astrid': 42,
    'alden__soren': 40, 'balgruuf__alden': 48, 'balgruuf__ulfrik': 44, 'soren__ulfrik': 38,
    'balgruuf__freya': 42, 'balgruuf__soren': 36, 'balgruuf__astrid': 28,
    'alden__freya': 44, 'alden__ulfrik': 38, 'astrid__soren': 34, 'freya__soren': 46,
  };
  for (const otherId of Object.keys(TOWNSFOLK_PROFILES)) {
    if (otherId === agentId) continue;
    const k = [agentId, otherId].sort().join('__');
    const aff = seedAffinity[k] ?? 26;
    rels[otherId] = {
      affinity: aff,
      stage: relationshipStage(aff),
      chatsCount: 0,
      lastTopic: '',
      sharedIdeas: [],
    };
  }
  return rels;
}

function bumpRelationship(aId, bId, deltaAffinity, topic = '', sharedIdea = '') {
  const stA = worldState.agents[aId];
  const stB = worldState.agents[bId];
  if (!stA || !stB) return null;
  if (!stA.relationships) stA.relationships = defaultRelationshipsFor(aId);
  if (!stB.relationships) stB.relationships = defaultRelationshipsFor(bId);
  for (const [me, other] of [[stA, bId], [stB, aId]]) {
    if (!me.relationships[other]) {
      me.relationships[other] = { affinity: 24, stage: relationshipStage(24), chatsCount: 0, lastTopic: '', sharedIdeas: [] };
    }
    const r = me.relationships[other];
    const oldStage = r.stage;
    r.affinity = clampNum((r.affinity ?? 28) + deltaAffinity, 0, 100);
    r.stage = relationshipStage(r.affinity);
    r.chatsCount = (r.chatsCount || 0) + 1;
    if (topic) r.lastTopic = topic.slice(0, 90);
    if (sharedIdea && !r.sharedIdeas.includes(sharedIdea)) {
      r.sharedIdeas.push(sharedIdea.slice(0, 100));
      if (r.sharedIdeas.length > 6) r.sharedIdeas.shift();
    }
    if (r.stage !== oldStage) {
      me.shortTermMemories.push(`Our bond with ${TOWNSFOLK_PROFILES[other]?.name} deepened from ${oldStage} to ${r.stage}!`);
    }
  }
  return stA.relationships[bId];
}

function getOrStartConversation(agentId, partnerId, existingConvId = null) {
  if (!partnerId || partnerId === agentId) return null;
  const isPlayerConv = agentId === 'player' || partnerId === 'player';
  if (existingConvId && activeConversations.has(existingConvId)) {
    const existing = activeConversations.get(existingConvId);
    if (!existing.ended) return existing;
    if (!isPlayerConv) return null;
  }
  const pairKey = getPairKey(agentId, partnerId);
  for (const conv of activeConversations.values()) {
    if (conv.pairKey === pairKey && !conv.ended && Date.now() - conv.updatedAt < 180000) {
      return conv;
    }
  }
  if (!isPlayerConv) {
    const lastEnd = pairCooldowns.get(pairKey) || 0;
    if (Date.now() - lastEnd < 45000) return null;
  }

  const id = `conv_${pairKey}_${Date.now()}`;
  const conv = {
    id,
    pairKey,
    participants: [agentId, partnerId],
    round: 1,
    maxRounds: isPlayerConv ? 16 : (4 + Math.floor(Math.random() * 2)),
    transcript: [],
    tradedItems: new Set(),
    pendingProposal: null, // { fromId, idea, meeting_target }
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
      if (jaccard >= 0.55) return true;
    }
  }
  return false;
}

function clampNum(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function defaultWorkingMemory(profile) {
  const homeShort = profile?.homeName ? profile.homeName.split('(')[0].trim() : 'Whiterun';
  return {
    activeThread: `Settling into today's rhythm around ${homeShort}`,
    expectation: 'The familiar pace of Whiterun Hold',
    unresolvedTension: '',
    lastPredictionError: '',
    threadAge: 0,
    recentImprints: [],
  };
}

const DISORIENTATION_RE = /where (in the nine hells )?am i|figure out where i am|find a way (out|back to whiterun)|not the (whiterun|market|sawmill|stables|guard post) i know|strange (place|stone room|chamber|little village)|what is this place|\btablet\b/i;

function isNearDuplicateText(candidate, recentList = []) {
  if (!candidate || !candidate.trim()) return false;
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  const a = norm(candidate);
  if (!a) return false;
  const aWords = new Set(a.split(/\s+/).filter((w) => w.length > 2));
  for (const prev of recentList) {
    const b = norm(prev);
    if (!b) continue;
    if (a === b || (a.length >= 28 && a.slice(0, 34) === b.slice(0, 34))) return true;
    const bWords = new Set(b.split(/\s+/).filter((w) => w.length > 2));
    if (aWords.size >= 4 && bWords.size >= 4) {
      let inter = 0;
      for (const w of aWords) if (bWords.has(w)) inter++;
      const jaccard = inter / (aWords.size + bWords.size - inter);
      if (jaccard >= 0.50) return true;
    }
  }
  return false;
}

/**
 * Hippocampal Associative & Mood-Congruent Episodic Recall (Tulving + Bower):
 * Scores long-term memories, lived short-term events, and home keepsakes by
 * semantic cue overlap (place, people, active thread, trigger) AND mood-congruence!
 */
function retrieveCuedMemories(st, prof, { locationLabel = '', nearbyPeople = [], trigger = '', workingMemory = null } = {}, limit = 5) {
  const cueText = [
    locationLabel,
    ...(nearbyPeople || []),
    trigger,
    workingMemory?.activeThread || '',
    workingMemory?.unresolvedTension || '',
  ].join(' ').toLowerCase();

  const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'just', 'near', 'into', 'have', 'been', 'away', 'right', 'now', 'around', 'whiterun', 'town', 'carrying', 'currently', 'idle', 'walk']);
  const cueTokens = new Set(
    cueText.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !stopWords.has(w))
  );

  const valence = st.emotionalState?.valence ?? 10;
  const heavyMood = valence < -5 || (st.emotionalState?.calmness ?? 60) < 42;
  const warmMood = valence >= 22;
  const heavyLex = /grief|loss|cold|frost|ache|stiff|alone|dragon|dread|wolf|vanish|ship|debt|scar|fear|heavy|worry|tax|burden|starve|weary|tired/;
  const warmLex = /warm|hearth|stew|bread|apple|blossom|laugh|smile|nod|gratitude|proud|friend|kind|sun|firelight|flute|shawl|song/;

  const candidates = [];
  (st.longTermMemories || []).forEach((text, idx) => {
    candidates.push({ text, source: 'long_term', recency: idx / Math.max(1, st.longTermMemories.length) });
  });
  (st.shortTermMemories || [])
    .filter((m) => !m.includes('DMN 想') && !m.includes('Recalled "'))
    .slice(-10)
    .forEach((text, idx) => {
      candidates.push({ text, source: 'recent', recency: 0.4 + idx * 0.06 });
    });
  if (st.homeStorage?.length) {
    candidates.push({
      text: `My personal keepsake "${st.homeStorage[0]}" tucked away in my chest at ${prof.homeName}`,
      source: 'keepsake',
      recency: 0.35,
    });
  }

  const scored = candidates.map((c) => {
    const low = c.text.toLowerCase();
    let score = c.recency * 0.8 + Math.random() * 0.45;
    for (const tok of cueTokens) {
      if (low.includes(tok)) score += 1.6;
    }
    if (heavyMood && heavyLex.test(low)) score += 1.4;
    if (warmMood && warmLex.test(low)) score += 1.1;
    if (c.source === 'long_term') score += 0.35;
    return { ...c, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  const seen = new Set();
  for (const item of scored) {
    const key = item.text.toLowerCase().slice(0, 48);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(item.text);
    if (picked.length >= limit) break;
  }
  return picked;
}

/**
 * Damasio Somatic Markers + Circadian Neurochemistry (Cortisol / Parasympathetic / Melatonin):
 * Translates raw bodily drives, affective weather, and time-of-day into concrete felt interoception.
 */
function buildSomaticInteroception(drives = {}, emo = {}, hour = 12) {
  const sensations = [];
  const h = drives.hunger ?? 25;
  const s = drives.sleepiness ?? 20;
  const b = drives.boredom ?? 15;
  const soc = drives.social ?? 25;

  // Circadian bodily tone
  if (hour >= 5.5 && hour < 9.5) sensations.push('crisp morning cortisol alertness in your breath and joints');
  else if (hour >= 12.0 && hour < 15.0) sensations.push('warm midday heaviness in the sun-baked air');
  else if (hour >= 17.5 && hour < 21.0) sensations.push('a soft golden-dusk slowing in your pulse as evening cools');
  else if (hour >= 21.0 || hour < 5.5) sensations.push('melatonin heaviness behind your eyes and cool night air on your cheeks');

  if (h >= 70) sensations.push('a sharp hollow knot gnawing in your belly');
  else if (h >= 48) sensations.push('a subtle emptiness in your stomach thinking of warm food');
  else if (h <= 18) sensations.push('a comfortable parasympathetic warmth in your belly from having eaten');

  if (s >= 72) sensations.push('heavy eyelids and a dull drag in your knees');
  else if (s >= 48 && hour < 21.0) sensations.push('a lingering afternoon fatigue in your shoulders');

  if ((emo.calmness ?? 60) < 38) sensations.push('a tight, restless flutter in your chest');
  else if ((emo.calmness ?? 60) >= 72) sensations.push('slow, unhurried breathing');

  if ((emo.craving ?? 35) >= 58) sensations.push('an itchy restlessness wanting something more than this moment');
  if (b >= 58) sensations.push('a stiff impatience in your hands from repetition');
  if (soc >= 60) sensations.push('a quiet craving for human voices and company');
  return sensations.join('; ');
}

/**
 * Epistemic Source-Monitoring (Johnson et al., 1993):
 * Checks whether a person/name asked about in conversation actually exists in this citizen's
 * lived memories, life story, or Whiterun roster—preventing LLM confabulation of fictional people!
 */
function checkEpistemicMemoryGrounding(heardText, prof, st) {
  if (!heardText || typeof heardText !== 'string') return { unknownNames: [], knownPeopleList: [] };

  const knownSet = new Set([
    'balgruuf', 'jarl', 'ulfrik', 'astrid', 'alden', 'soren', 'freya', 'traveler', 'dragon', 'whiterun', 'windhelm', 'skyrim', 'shor', 'kyne', 'talos', 'nine',
  ]);
  const corpus = [
    prof.lifeStory || '',
    prof.relationships || '',
    prof.privateSecret || '',
    ...(prof.coreMemories || []),
    ...(st.longTermMemories || []),
    // Exclude incoming player/neighbor question quotes from source corpus so asking about an unknown name doesn't self-validate it!
    ...(st.shortTermMemories || []).filter((m) => !/said:\s*"/i.test(m)),
    ...(st.homeStorage || []),
    ...Object.values(st.impressions || {}),
  ].join(' ').toLowerCase();

  // Extract explicit personal names from this citizen's life story (e.g. Torstein, Henrik)
  const knownPeopleList = ['Jarl Balgruuf', 'Ulfrik', 'Astrid', 'Alden', 'Soren', 'Freya', 'The Traveler'];
  for (const extra of ['Torstein', 'Henrik']) {
    if (corpus.includes(extra.toLowerCase())) {
      knownSet.add(extra.toLowerCase());
      knownPeopleList.push(extra);
    }
  }

  const commonWords = new Set([
    'the', 'this', 'that', 'these', 'those', 'what', 'who', 'where', 'when', 'why', 'how', 'your', 'you', 'me', 'my', 'our', 'their', 'him', 'her', 'them', 'it', 'its',
    'town', 'city', 'hold', 'here', 'there', 'today', 'tonight', 'morning', 'afternoon', 'evening', 'night', 'dawn', 'dusk', 'weather', 'life', 'work', 'trade', 'gold', 'coin',
    'bread', 'stew', 'mead', 'apple', 'apples', 'dagger', 'iron', 'steel', 'horseshoe', 'herbs', 'salve', 'healing', 'firewood', 'wood', 'timber', 'planks', 'fish', 'trout', 'lantern', 'lute', 'flute',
    'book', 'codex', 'ledger', 'compass', 'whetstone', 'forge', 'market', 'square', 'tavern', 'bakery', 'temple', 'keep', 'dragonsreach', 'jorrvaskr', 'stables', 'sawmill', 'stones',
    'standing', 'gildergreen', 'dragon', 'something', 'anything', 'nothing', 'everyone', 'someone', 'anyone', 'nobody', 'people', 'folks', 'news', 'sleep', 'bed', 'home', 'inn', 'wayside', 'bannered', 'mare',
    'food', 'drink', 'price', 'prices', 'going', 'doing', 'feeling', 'thinking', 'being', 'having', 'making', 'coming', 'leaving', 'staying', 'all', 'some', 'any', 'more',
    'good', 'bad', 'well', 'fine', 'new', 'old', 'real', 'true', 'sure', 'just', 'like', 'about', 'with', 'from', 'into', 'over', 'back', 'down', 'very', 'much',
    'aye', 'yes', 'no', 'not', 'but', 'and', 'for', 'yet', 'nor', 'still', 'though', 'although', 'however', 'indeed', 'usually', 'perhaps', 'maybe', 'truly', 'honestly', 'actually', 'simply', 'quietly',
    'got', 'get', 'have', 'had', 'has', 'are', 'was', 'were', 'will', 'would', 'could', 'should', 'can', 'may', 'might', 'must', 'let', 'take', 'give', 'tell', 'ask', 'see', 'look', 'hear', 'feel', 'know', 'think', 'need', 'want', 'thank', 'thanks', 'sorry', 'please', 'hello', 'farewell',
    'grace', 'lord', 'lady', 'sir', 'friend', 'neighbor', 'brother', 'sister', 'guard', 'smith', 'baker', 'scholar', 'merchant', 'innkeeper', 'mountain', 'hearth', 'venison', 'honeyed', 'river', 'wheat', 'bundle', 'sacred', 'tree', 'wind', 'plains', 'cloud', 'district', 'key', 'door', 'purse', 'loaf', 'crust', 'pot', 'bowl',
    'hell', 'hells', 'gods', 'divines', 'kynareth', 'mara', 'stendarr', 'arkay', 'akatosh', 'oblivion', 'sovngarde', 'nord', 'nords', 'caravan', 'gate', 'watch', 'watchtower', 'grove', 'blossoming', 'white', 'high', 'eastern', 'pine', 'woods', 'camp', 'pier', 'field', 'tundra', 'windmill', 'cliff', 'vista', 'stall', 'produce', 'straw', 'mat', 'tab', 'room', 'royal', 'feast', 'hall', 'war', 'table', 'throne', 'firepit', 'brazier',
  ]);

  const candidates = new Set();
  // Pattern 1: explicit relational/person questions
  const patterns = [
    /\b(?:think of|heard of|remember|who is|who's|where is|where's|named|called)\s+([A-Za-z]{3,18})\b/gi,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(heardText)) !== null) {
      const w = m[1];
      const low = w.toLowerCase();
      if (!commonWords.has(low)) candidates.add(w);
    }
  }
  // Pattern 2: strictly mid-clause capitalized proper nouns (NEVER right after sentence-ending . ! ? or quotes!)
  const capRe = /(?<![.!?"“'\n]\s)(?<=[\s,])([A-Z][a-z]{2,16})\b/g;
  let cm;
  while ((cm = capRe.exec(heardText)) !== null) {
    const low = cm[1].toLowerCase();
    if (!commonWords.has(low)) candidates.add(cm[1]);
  }

  const unknownNames = [];
  for (const cand of candidates) {
    const low = cand.toLowerCase();
    if (knownSet.has(low)) continue;
    // Check whole-word presence inside this citizen's actual memory corpus
    const wordRe = new RegExp(`\\b${low.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (!wordRe.test(corpus)) {
      unknownNames.push(cand);
    }
  }

  return { unknownNames, knownPeopleList };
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
  const prof = profile || TOWNSFOLK_PROFILES[st.id];
  if (!st.emotionalState) st.emotionalState = defaultEmotionalState(prof);
  const base = defaultEmotionalState(prof);
  const e = st.emotionalState;

  // Soft homeostatic elasticity toward each individual's dispositional Vāsanā temperament:
  // prevents ordinary humans from saturating at synthetic 100/100/0 extremes!
  e.valence = clampNum(e.valence + (base.valence - e.valence) * 0.10, -88, 86);
  e.calmness = clampNum(e.calmness + (base.calmness - e.calmness) * 0.12, 12, 88);
  e.warmth = clampNum(e.warmth + (base.warmth - e.warmth) * 0.10, 14, 90);
  e.craving = clampNum(e.craving + (base.craving - e.craving) * 0.12, 12, 88);

  if (shift && typeof shift === 'object') {
    const dv = Math.max(-20, Math.min(20, Number(shift.valence_delta) || 0));
    const dc = Math.max(-20, Math.min(20, Number(shift.calmness_delta) || 0));
    const dw = Math.max(-20, Math.min(20, Number(shift.warmth_delta) || 0));
    const dcr = Math.max(-20, Math.min(20, Number(shift.craving_delta) || 0));
    // Damp positive pushes near ceiling and negative pushes near floor (Weber-Fechner emotional diminishing returns)
    const damp = (cur, d, lo, hi) => {
      if (d > 0 && cur > hi - 18) return d * Math.max(0.15, (hi - cur) / 18);
      if (d < 0 && cur < lo + 18) return d * Math.max(0.15, (cur - lo) / 18);
      return d;
    };
    e.valence = clampNum(e.valence + damp(e.valence, dv, -88, 86), -88, 86);
    e.calmness = clampNum(e.calmness + damp(e.calmness, dc, 12, 88), 12, 88);
    e.warmth = clampNum(e.warmth + damp(e.warmth, dw, 14, 90), 14, 90);
    e.craving = clampNum(e.craving + damp(e.craving, dcr, 12, 88), 12, 88);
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

const PLAYER_PROFILE = {
  id: 'player',
  name: 'The Traveler',
  role: 'Visiting Adventurer',
};

function defaultPlayerState() {
  return {
    id: 'player',
    name: 'The Traveler',
    role: 'Visiting Adventurer',
    gold: 25,
    inventory: ['Hearth Bread', 'Iron Dagger', 'Mountain Herbs'],
    keys: [],
    innPaidDay: null,
    position: null,
    yaw: null,
    currentDistrict: 'Western Ridge',
  };
}

function createInitialResources() {
  const res = {};
  for (const [k, cfg] of Object.entries(RESOURCE_POOL_CONFIG)) {
    res[k] = {
      id: k,
      label: cfg.label,
      item: cfg.item,
      count: cfg.start,
      max: cfg.max,
      regenHours: cfg.regenHours,
      accumHours: 0,
    };
  }
  return res;
}

function tickResourceRegen(newDay, newHour) {
  if (!worldState) return;
  if (!worldState.resources) worldState.resources = createInitialResources();
  const prevTotal = ((worldState.lastResourceDay || worldState.day || 1) - 1) * 24 + (worldState.lastResourceHour ?? worldState.hour ?? 7.5);
  const curTotal = ((newDay || worldState.day || 1) - 1) * 24 + (typeof newHour === 'number' ? newHour : (worldState.hour ?? 7.5));
  const dtH = curTotal - prevTotal;
  if (dtH > 0.05 && dtH < 48) {
    for (const pool of Object.values(worldState.resources)) {
      if (pool.count < pool.max) {
        pool.accumHours = (pool.accumHours || 0) + dtH;
        while (pool.accumHours >= pool.regenHours && pool.count < pool.max) {
          pool.accumHours -= pool.regenHours;
          pool.count += 1;
        }
      } else {
        pool.accumHours = 0;
      }
    }
  }
  worldState.lastResourceDay = newDay || worldState.day || 1;
  worldState.lastResourceHour = typeof newHour === 'number' ? newHour : (worldState.hour ?? 7.5);
}

function settleDebtsIfAble(agentId, timeLabel = '') {
  const st = worldState?.agents?.[agentId];
  const prof = TOWNSFOLK_PROFILES[agentId];
  if (!st || !prof || !st.debts) return [];
  const logs = [];
  for (const [credId, owed] of Object.entries(st.debts)) {
    if (!owed || owed <= 0) continue;
    const credSt = worldState.agents[credId];
    if (!credSt) continue;
    // Keep at least 4g for immediate survival food before auto-repaying tab!
    const spare = Math.max(0, st.gold - 4);
    const pay = Math.min(owed, spare);
    if (pay > 0) {
      st.gold -= pay;
      credSt.gold += pay;
      st.debts[credId] = owed - pay;
      if (st.debts[credId] <= 0) delete st.debts[credId];
      const msg = `${prof.name} repaid ${pay}g tab debt to ${TOWNSFOLK_PROFILES[credId]?.name}`;
      logs.push(msg);
      worldState.economyLog.unshift({ time: timeLabel, text: msg });
      st.shortTermMemories.push(`[${timeLabel}] ${msg}. (Purse: ${st.gold}g)`);
      credSt.shortTermMemories.push(`[${timeLabel}] ${prof.name} faithfully repaid ${pay}g owed on their tab.`);
      appendBeingLog(agentId, 'debt_repaid', { timeLabel, creditorId: credId, amount: pay, gold: st.gold, msg });
    }
  }
  return logs;
}

function processDawnEconomy(day) {
  if (!worldState || (worldState.lastTaxDay || 0) >= day) return [];
  worldState.lastTaxDay = day;
  const logs = [];

  // Reset daily public-contract caps & hearth mat passes
  for (const [id, st] of Object.entries(worldState.agents || {})) {
    st.holdContractPaidToday = false;
    if (st.hearthPaidDay !== null && st.hearthPaidDay < day) st.hearthPaidDay = null;
    if (id !== INN_OWNER_ID && Array.isArray(st.keys) && st.keys.includes(INN_KEY_NAME) && st.innPaidDay !== null && st.innPaidDay < day) {
      st.keys = st.keys.filter((k) => k !== INN_KEY_NAME);
      st.innPaidDay = null;
      st.shortTermMemories.push(`[Day ${day} Dawn] Returned the Wayside Inn Room Key to Freya.`);
    }
  }

  // Day 2+ Dawn: Collect modest daily Hold taxes strictly into Jarl Balgruuf's finite purse (zero-sum!)
  if (day >= 2) {
    const jarl = worldState.agents.balgruuf;
    if (jarl) {
      for (const [payerId, cfg] of Object.entries(DAILY_HOLD_TAXES)) {
        const pst = worldState.agents[payerId];
        if (!pst) continue;
        if (pst.gold >= cfg.minReserve + cfg.amount) {
          pst.gold -= cfg.amount;
          jarl.gold += cfg.amount;
          const msg = `${TOWNSFOLK_PROFILES[payerId]?.name} paid ${cfg.amount}g daily Hold tax to Jarl Balgruuf`;
          logs.push(msg);
          worldState.economyLog.unshift({ time: `Day ${day} · 07:30`, text: msg });
          pst.shortTermMemories.push(`[Day ${day} Dawn] Paid ${cfg.amount}g daily Hold tax to Jarl Balgruuf. (Purse: ${pst.gold}g)`);
          jarl.shortTermMemories.push(`[Day ${day} Dawn] Collected ${cfg.amount}g Hold tax from ${TOWNSFOLK_PROFILES[payerId]?.name}. (Treasury: ${jarl.gold}g)`);
          appendBeingLog(payerId, 'hold_tax_paid', { day, amount: cfg.amount, gold: pst.gold, jarlGold: jarl.gold, msg });
        }
      }
    }
  }

  // Periodic External Merchant Caravan every 3rd day (Day 3, Day 6...) at City Gate!
  if (day % 3 === 0) {
    worldState.caravan = {
      active: true,
      day,
      gold: 24,
      buying: { 'Iron Dagger': 12, 'Steel Horseshoe': 8, 'Healing Salve': 7, 'Timber Planks': 6 },
    };
    const cmsg = `🐪 Day ${day} Traveling Merchant Caravan arrived at City Gate with 24g buying finished crafts (Daggers 12g, Horseshoes 8g, Salves 7g, Planks 6g)!`;
    logs.push(cmsg);
    worldState.economyLog.unshift({ time: `Day ${day} · 08:00`, text: cmsg });
    for (const st of Object.values(worldState.agents)) {
      st.shortTermMemories.push(`[Day ${day} News] ${cmsg}`);
    }
  } else {
    worldState.caravan = { active: false, day, gold: 0, buying: {} };
  }
  saveState();
  return logs;
}

function expireTempInnKeysIfMorning(hour, day) {
  tickResourceRegen(day, hour);
  if (hour >= 7.0 && hour < 19.0) {
    processDawnEconomy(day);
    if (worldState?.player && Array.isArray(worldState.player.keys) && worldState.player.keys.includes(INN_KEY_NAME) && worldState.player.innPaidDay !== null && worldState.player.innPaidDay < day) {
      worldState.player.keys = worldState.player.keys.filter((k) => k !== INN_KEY_NAME);
      worldState.player.innPaidDay = null;
    }
  }
}

function getEffectiveHomeBed(agentId, st) {
  const p = TOWNSFOLK_PROFILES[agentId];
  if (!p) return null;
  if (p.homeBed) return p.homeBed;
  if (agentId === 'soren' && Array.isArray(st?.keys) && st.keys.includes('Foreclosed Cottage Key')) {
    return 'bed_soren';
  }
  if (Array.isArray(st?.keys)) {
    if (st.keys.includes(INN_KEY_NAME) || st.keys.includes('Wayside Inn Master Key')) return INN_BED_TARGET;
    if (st.keys.includes("Ulfrik's Cottage Key")) return 'bed_ulfrik';
    if (st.keys.includes("Astrid's Cottage Key")) return 'bed_astrid';
    if (st.keys.includes('Dragonsreach Key')) return 'bed_balgruuf';
  }
  return null;
}

function createFreshState() {
  const agents = {};
  for (const [id, p] of Object.entries(TOWNSFOLK_PROFILES)) {
    agents[id] = {
      turn: 0,
      dayCount: 1,
      workShiftsToday: 0,
      housed: Boolean(p.housed),
      keys: [...(p.ownedKeys || [])],
      innPaidDay: null,
      hearthPaidDay: null,
      debts: {},
      collapsed: false,
      holdContractPaidToday: false,
      nightsSleptRough: 0,
      nightsAtInn: 0,
      nightsAtHearth: 0,
      mealsMissed: 0,
      timesCollapsed: 0,
      gold: p.startingGold,
      inventory: [...p.startingInventory],
      homeStorage: [...(p.startingHomeStorage || [])],
      emotionalState: defaultEmotionalState(p),
      workingMemory: defaultWorkingMemory(p),
      drives: { hunger: 24, sleepiness: 16, social: 28, duty: 56, curiosity: 34, boredom: 12 },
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
      shortTermMemories: [
        p.housed
          ? `Day 1 morning: Woke inside ${p.homeName} with ${p.startingGold}g in my purse.`
          : `Day 1 morning: Woke cold and homeless in Whiterun with only ${p.startingGold}g in my purse and no house key.`,
      ],
      longTermMemories: [...p.coreMemories],
      dreams: [],
      ruminations: [],
      impressions: {},
      relationships: defaultRelationshipsFor(id),
      activeCollaboration: null,
    };
  }
  return {
    day: 1,
    hour: 7.5,
    lastTaxDay: 1,
    lastResourceDay: 1,
    lastResourceHour: 7.5,
    resources: createInitialResources(),
    caravan: { active: false, day: 1, gold: 0, buying: {} },
    lastSavedAt: new Date().toISOString(),
    doors: {},
    braziers: {},
    dragon: null,
    player: defaultPlayerState(),
    objects: createInitialWorldObjects(),
    noticeboardNotes: [
      { author: 'Jarl Balgruuf', text: 'Hold contracts active: 5g/day for Alden on Gate/Watchtower duty, 4g/day for Soren tending Temple! Buying Timber Planks (5g) & Horseshoes (8g).' },
      { author: 'Freya', text: 'Wayside Inn Private Room 8g/night · Tavern Hearth Straw Mat 3g/night! Buying River Trout (5g), Venison (6g), Firewood (3g), Herbs (4g).' },
      { author: 'Astrid', text: 'Hearth Bread 4g, Apples 3g! Bakery needs inputs: buying Wheat Bundles (4g) & Firewood (3g) directly at my stall!' },
    ],
    economyLog: [
      { time: '07:30', text: 'Whiterun circular scarcity economy opened (162g circulating; input-gated baking/stew/smithing; regenerating fish/wood/wheat/game/herbs; 3g Hearth Mats & 8g Inn).' },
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
              relationships: defaultRelationshipsFor(id), activeCollaboration: null,
            };
          } else {
            if (!Array.isArray(parsed.agents[id].homeStorage)) parsed.agents[id].homeStorage = [...(p.startingHomeStorage || [])];
            if (!Array.isArray(parsed.agents[id].keys)) parsed.agents[id].keys = [...(p.ownedKeys || [])];
            if (typeof parsed.agents[id].housed !== 'boolean') parsed.agents[id].housed = Boolean(p.housed);
            if (parsed.agents[id].innPaidDay === undefined) parsed.agents[id].innPaidDay = null;
            if (typeof parsed.agents[id].nightsSleptRough !== 'number') parsed.agents[id].nightsSleptRough = 0;
            if (typeof parsed.agents[id].nightsAtInn !== 'number') parsed.agents[id].nightsAtInn = 0;
            if (typeof parsed.agents[id].nightsAtHearth !== 'number') parsed.agents[id].nightsAtHearth = 0;
            if (typeof parsed.agents[id].mealsMissed !== 'number') parsed.agents[id].mealsMissed = 0;
            if (typeof parsed.agents[id].timesCollapsed !== 'number') parsed.agents[id].timesCollapsed = 0;
            if (!parsed.agents[id].debts || typeof parsed.agents[id].debts !== 'object') parsed.agents[id].debts = {};
            if (typeof parsed.agents[id].collapsed !== 'boolean') parsed.agents[id].collapsed = false;
            if (typeof parsed.agents[id].holdContractPaidToday !== 'boolean') parsed.agents[id].holdContractPaidToday = false;
            if (parsed.agents[id].hearthPaidDay === undefined) parsed.agents[id].hearthPaidDay = null;
            if (!parsed.agents[id].emotionalState) parsed.agents[id].emotionalState = defaultEmotionalState(p);
            if (!parsed.agents[id].workingMemory) parsed.agents[id].workingMemory = defaultWorkingMemory(p);
            // Reality-Testing Hygiene: scrub any legacy top-down disorientation prior from working memory
            const lwm = parsed.agents[id].workingMemory;
            if (DISORIENTATION_RE.test(lwm.activeThread || '')) lwm.activeThread = `Going about life in Whiterun`;
            if (DISORIENTATION_RE.test(lwm.unresolvedTension || '')) lwm.unresolvedTension = '';
            if (DISORIENTATION_RE.test(lwm.expectation || '')) lwm.expectation = 'The familiar pace of Whiterun Hold';
            if (typeof lwm.threadAge !== 'number') lwm.threadAge = 0;
            // Gently de-saturate any legacy pegged 100/0 values back into realistic human bands on load
            const em = parsed.agents[id].emotionalState;
            em.calmness = clampNum(em.calmness ?? 62, 14, 86);
            em.warmth = clampNum(em.warmth ?? 64, 16, 88);
            em.craving = clampNum(em.craving ?? 34, 14, 86);
            em.valence = clampNum(em.valence ?? 15, -86, 84);
            if (!parsed.agents[id].relationships) parsed.agents[id].relationships = defaultRelationshipsFor(id);
            if (parsed.agents[id].activeCollaboration === undefined) parsed.agents[id].activeCollaboration = null;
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
        if (!parsed.player || typeof parsed.player !== 'object') {
          parsed.player = defaultPlayerState();
        } else {
          if (typeof parsed.player.gold !== 'number') parsed.player.gold = 55;
          if (!Array.isArray(parsed.player.inventory)) parsed.player.inventory = ['Hearth Bread', 'Iron Dagger', 'Mountain Herbs'];
          if (!parsed.player.name) parsed.player.name = 'The Traveler';
          if (!parsed.player.role) parsed.player.role = 'Visiting Adventurer';
        }
        if (!Array.isArray(parsed.objects) || parsed.objects.length === 0) {
          parsed.objects = createInitialWorldObjects();
        }
        if (!parsed.resources || typeof parsed.resources !== 'object') {
          parsed.resources = createInitialResources();
        }
        if (!parsed.caravan || typeof parsed.caravan !== 'object') {
          parsed.caravan = { active: false, day: parsed.day || 1, gold: 0, buying: {} };
        }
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
  let text = String(raw || '{}').replace(/```json/gi, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(text);
  } catch {
    // Balanced-brace extractor handles trailing commentary or second JSON objects cleanly!
    const start = text.indexOf('{');
    if (start !== -1) {
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (esc) { esc = false; continue; }
        if (ch === '\\' && inStr) { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (!inStr) {
          if (ch === '{') depth++;
          else if (ch === '}') {
            depth--;
            if (depth === 0) {
              const candidate = text.slice(start, i + 1).replace(/,\s*([}\]])/g, '$1');
              return JSON.parse(candidate);
            }
          }
        }
      }
    }
    throw new Error('Malformed JSON: ' + text.slice(0, 180));
  }
}

async function generateJsonWithRetry(parts, timeoutMs = 15000, requiredKey = null) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await Promise.race([
        model.generateContent({ contents: [{ role: 'user', parts }] }),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`LLM timeout after ${timeoutMs}ms`)), timeoutMs)),
      ]);
      const raw = result.response?.candidates?.[0]?.content?.parts?.[0]?.text;
      const parsed = parseJsonResponse(raw);
      if (!parsed || typeof parsed !== 'object' || (requiredKey && !parsed[requiredKey])) {
        throw new Error(`Incomplete JSON missing ${requiredKey || 'fields'}`);
      }
      return parsed;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// Real Medieval Economy Engine (Strict Edible Eating, Directional Trade, Exact Chest!)
// ---------------------------------------------------------------------------
function executeEconomyAction(agentId, econAction, timeLabel, locationLabel = '', conv = null, currentHunger = 50) {
  if (!econAction || !econAction.type || econAction.type === 'none') return { logMsg: null, hungerRestored: 0 };
  const st = worldState.agents[agentId];
  const prof = TOWNSFOLK_PROFILES[agentId];
  if (!st || !prof) return { logMsg: null, hungerRestored: 0 };

  const type = econAction.type;
  const item = (econAction.item || '').trim();
  const wantedItem = (econAction.wanted_item || econAction.wantedItem || '').trim();
  const direction = (econAction.direction || '').trim().toLowerCase(); // 'buy' | 'sell'
  const partnerId = (econAction.partnerId || '').trim().toLowerCase();
  const requestedAmount = Math.max(1, Math.min(25, Math.round(Number(econAction.amount) || 5)));
  const price = ITEM_PRICES[item] || 6;
  let logMsg = null;
  let hungerRestored = 0;

  const atHome = Boolean(prof.housed) && (locationLabel.toLowerCase().includes(`${agentId}_home`)
    || locationLabel.toLowerCase().includes(`${agentId}_bed`)
    || locationLabel.toLowerCase().includes(`${prof.name.toLowerCase()}'s home`)
    || (agentId === 'freya' && locationLabel.toLowerCase().includes('tavern'))
    || (agentId === 'balgruuf' && (locationLabel.toLowerCase().includes('dragonsreach') || locationLabel.toLowerCase().includes('keep'))));

  const getTradePartner = (pid) => {
    if (!pid || pid === agentId) return null;
    if (pid === 'player') {
      if (!worldState.player) worldState.player = defaultPlayerState();
      return { st: worldState.player, prof: PLAYER_PROFILE, isPlayer: true };
    }
    if (worldState.agents[pid] && TOWNSFOLK_PROFILES[pid]) {
      return { st: worldState.agents[pid], prof: TOWNSFOLK_PROFILES[pid], isPlayer: false };
    }
    return null;
  };

  if (type === 'trade_with' && partnerId && item) {
    const partnerObj = getTradePartner(partnerId);
    if (!partnerObj) return { logMsg: null, hungerRestored: 0 };
    if (conv && !partnerObj.isPlayer && conv.tradedItems.has(item.toLowerCase())) {
      return { logMsg: null, hungerRestored: 0 };
    }
    const partnerSt = partnerObj.st;
    const partnerProf = partnerObj.prof;
    const myIdx = st.inventory.findIndex((x) => x.toLowerCase() === item.toLowerCase());
    const partnerIdx = partnerSt.inventory.findIndex((x) => x.toLowerCase() === item.toLowerCase());

    const wantSell = direction === 'sell' || (!direction && myIdx !== -1 && partnerIdx === -1);
    const wantBuy = direction === 'buy' || (!direction && partnerIdx !== -1 && myIdx === -1);

    if (wantSell && myIdx !== -1 && partnerSt.gold >= price) {
      const exactItem = st.inventory.splice(myIdx, 1)[0];
      if (partnerSt.inventory.length < 10) partnerSt.inventory.push(exactItem);
      st.gold += price;
      partnerSt.gold -= price;
      if (conv) conv.tradedItems.add(exactItem.toLowerCase());
      logMsg = `${prof.name} sold ${exactItem} to ${partnerProf.name} for ${price}g`;
      settleDebtsIfAble(agentId, timeLabel);
      if (!partnerObj.isPlayer) {
        partnerSt.shortTermMemories.push(`[${timeLabel}] Bought ${exactItem} from ${prof.name} for ${price}g. (Purse: ${partnerSt.gold}g)`);
      }
    } else if (wantBuy && partnerIdx !== -1 && st.gold >= price) {
      const exactItem = partnerSt.inventory.splice(partnerIdx, 1)[0];
      if (st.inventory.length < 9) st.inventory.push(exactItem);
      st.gold -= price;
      partnerSt.gold += price;
      if (conv) conv.tradedItems.add(exactItem.toLowerCase());
      logMsg = `${prof.name} bought ${exactItem} from ${partnerProf.name} for ${price}g`;
      if (!partnerObj.isPlayer) {
        settleDebtsIfAble(partnerId, timeLabel);
        partnerSt.shortTermMemories.push(`[${timeLabel}] Sold ${exactItem} to ${prof.name} for +${price}g. (Purse: ${partnerSt.gold}g)`);
      }
    }
  } else if (type === 'barter_with' && partnerId && item) {
    // Direct item-for-item barter (works even when both citizens have 0g!)
    const partnerObj = getTradePartner(partnerId);
    if (partnerObj) {
      const partnerSt = partnerObj.st;
      const partnerProf = partnerObj.prof;
      const myIdx = st.inventory.findIndex((x) => x.toLowerCase() === item.toLowerCase());
      if (myIdx !== -1) {
        const myItemLow = st.inventory[myIdx].toLowerCase();
        let pIdx = wantedItem ? partnerSt.inventory.findIndex((x) => x.toLowerCase() === wantedItem.toLowerCase() && x.toLowerCase() !== myItemLow) : -1;
        if (pIdx === -1) {
          pIdx = partnerSt.inventory.findIndex((x) => EDIBLE_ITEMS[x] && x.toLowerCase() !== myItemLow);
        }
        if (pIdx === -1) {
          pIdx = partnerSt.inventory.findIndex((x) => x.toLowerCase() !== myItemLow);
        }
        if (pIdx !== -1) {
          const gave = st.inventory.splice(myIdx, 1)[0];
          const received = partnerSt.inventory.splice(pIdx, 1)[0];
          st.inventory.push(received);
          partnerSt.inventory.push(gave);
          logMsg = `${prof.name} bartered ${gave} with ${partnerProf.name} for ${received}`;
          if (!partnerObj.isPlayer) {
            partnerSt.shortTermMemories.push(`[${timeLabel}] Bartered ${received} to ${prof.name} in exchange for ${gave}.`);
          }
        }
      }
    }
  } else if (type === 'give_gold' && partnerId) {
    // Direct peer-to-peer gold transfer (guard stipend, charity, empathetic rescue — strictly zero-sum!)
    const partnerObj = getTradePartner(partnerId);
    const amt = Math.min(requestedAmount, st.gold);
    if (partnerObj && amt > 0) {
      st.gold -= amt;
      partnerObj.st.gold += amt;
      const wasCollapsed = Boolean(partnerObj.st.collapsed);
      logMsg = wasCollapsed
        ? `🆘 EMPATHY RESCUE: ${prof.name} compassionately gave ${amt}g to collapsed ${partnerObj.prof.name}!`
        : `${prof.name} paid/gave ${amt}g directly to ${partnerObj.prof.name}`;
      if (!partnerObj.isPlayer) {
        if (wasCollapsed) {
          partnerObj.st.collapsed = false;
          applyMoodShift(partnerObj.st, { valence_delta: 14, calmness_delta: 8, warmth_delta: 14, craving_delta: -6, mood_label: 'Deeply Grateful', mood_reason: `${prof.name} rescued me with ${amt}g while collapsed` }, null, null, partnerObj.prof);
          appendBeingLog(partnerId, 'rescued_from_collapse', { timeLabel, rescuerId: agentId, kind: 'gold', amount: amt, logMsg });
        }
        partnerObj.st.shortTermMemories.push(`[${timeLabel}] ${prof.name} handed me ${amt}g directly! (Purse: ${partnerObj.st.gold}g)`);
      }
    }
  } else if (type === 'give_key' && partnerId) {
    // Transfer or lend a real key (e.g. Freya gifting a Wayside Inn Room Key, or Balgruuf restoring Foreclosed Cottage Key!)
    const partnerObj = getTradePartner(partnerId);
    if (partnerObj) {
      if (!Array.isArray(st.keys)) st.keys = [];
      if (!Array.isArray(partnerObj.st.keys)) partnerObj.st.keys = [];
      let keyToGive = item;
      if (agentId === INN_OWNER_ID && (!keyToGive || /inn/i.test(keyToGive))) {
        // Freya as Innkeeper can issue a 1-night Wayside Inn Room Key out of compassion
        if (!partnerObj.st.keys.includes(INN_KEY_NAME)) {
          partnerObj.st.keys.push(INN_KEY_NAME);
          partnerObj.st.innPaidDay = worldState.day || 1;
          logMsg = `${prof.name} compassionately gave ${partnerObj.prof.name} a 1-night ${INN_KEY_NAME}`;
          if (!partnerObj.isPlayer) {
            partnerObj.st.shortTermMemories.push(`[${timeLabel}] ${prof.name} kindly gave me the ${INN_KEY_NAME} for tonight!`);
          }
        }
      } else {
        const kIdx = st.keys.findIndex((k) => k.toLowerCase() === keyToGive.toLowerCase());
        if (kIdx !== -1) {
          const exactKey = st.keys[kIdx];
          if (exactKey === 'Foreclosed Cottage Key') {
            st.keys.splice(kIdx, 1);
            if (!partnerObj.st.keys.includes(exactKey)) partnerObj.st.keys.push(exactKey);
            if (partnerId === 'soren') partnerObj.st.housed = true;
            logMsg = `${prof.name} restored ${exactKey} to ${partnerObj.prof.name}!`;
            if (!partnerObj.isPlayer) {
              partnerObj.st.shortTermMemories.push(`[${timeLabel}] ${prof.name} handed me ${exactKey}—I have a roof over my head again!`);
            }
          } else if (!partnerObj.st.keys.includes(exactKey)) {
            partnerObj.st.keys.push(exactKey);
            logMsg = `${prof.name} shared a spare ${exactKey} with ${partnerObj.prof.name}`;
            if (!partnerObj.isPlayer) {
              partnerObj.st.shortTermMemories.push(`[${timeLabel}] ${prof.name} trusted me with a spare ${exactKey}!`);
            }
          }
        }
      }
    }
  } else if (type === 'rent_inn') {
    // Pay Freya 10g for a 1-night Wayside Inn Room Key!
    if (!Array.isArray(st.keys)) st.keys = [];
    if (st.keys.includes(INN_KEY_NAME) || st.keys.includes('Wayside Inn Master Key')) {
      logMsg = `${prof.name} already holds a key to The Wayside Inn tonight`;
    } else if (st.gold >= INN_NIGHTLY_PRICE) {
      st.gold -= INN_NIGHTLY_PRICE;
      const innSt = worldState.agents[INN_OWNER_ID];
      if (innSt && agentId !== INN_OWNER_ID) {
        innSt.gold += INN_NIGHTLY_PRICE;
        innSt.shortTermMemories.push(`[${timeLabel}] Rented The Wayside Inn room to ${prof.name} for +${INN_NIGHTLY_PRICE}g.`);
      }
      st.keys.push(INN_KEY_NAME);
      st.innPaidDay = worldState.day || 1;
      logMsg = `${prof.name} paid Freya ${INN_NIGHTLY_PRICE}g for tonight's ${INN_KEY_NAME}`;
    } else {
      st.shortTermMemories.push(`[${timeLabel}] Tried to rent The Wayside Inn (${INN_NIGHTLY_PRICE}g), but with only ${st.gold}g I could not afford a room key.`);
      logMsg = `${prof.name} could not afford The Wayside Inn (${INN_NIGHTLY_PRICE}g needed, purse ${st.gold}g)`;
    }
  } else if (type === 'store_at_home' && atHome) {
    let idx = item ? st.inventory.findIndex((x) => x.toLowerCase() === item.toLowerCase()) : -1;
    if (!item && st.inventory.length > 0) idx = st.inventory.length - 1;
    if (idx !== -1) {
      const moved = st.inventory.splice(idx, 1)[0];
      st.homeStorage.push(moved);
      logMsg = `${prof.name} stored ${moved} inside their home chest`;
    }
  } else if (type === 'retrieve_from_home' && atHome) {
    const idx = item ? st.homeStorage.findIndex((x) => x.toLowerCase() === item.toLowerCase()) : -1;
    if (idx !== -1 && st.inventory.length < 9) {
      const taken = st.homeStorage.splice(idx, 1)[0];
      st.inventory.push(taken);
      logMsg = `${prof.name} retrieved ${taken} from their home chest`;
    }
  } else if (type === 'craft' || type === 'gather' || type === 'fish' || type === 'chop_wood' || type === 'earn_wage' || type === 'sell') {
    // STRICT SUPPLY-CHAIN & RESOURCE POOL RULE: All gathering & input-gated crafting must happen physically at the world station!
    logMsg = null;
  } else if (type === 'buy' && item && ITEM_PRICES[item]) {
    if (st.gold >= price) {
      const sellerId = (item === 'Venison Stew' || item === 'Honeyed Mead') ? 'freya'
        : (item === 'Iron Dagger' || item === 'Steel Horseshoe' || item === 'Iron Ingot') ? 'ulfrik'
        : (item === 'Healing Salve' || item === 'Mountain Herbs') ? 'soren' : 'astrid';
      const sellerSt = worldState.agents[sellerId];
      const sIdx = sellerSt ? sellerSt.inventory.findIndex((x) => x.toLowerCase() === item.toLowerCase()) : -1;
      if (sellerId !== agentId && sellerSt && sIdx !== -1) {
        const soldItem = sellerSt.inventory.splice(sIdx, 1)[0];
        st.gold -= price;
        if (st.inventory.length < 9) st.inventory.push(soldItem);
        sellerSt.gold += price;
        sellerSt.shortTermMemories.push(`[${timeLabel}] ${prof.name} paid me ${price}g for ${soldItem}.`);
        logMsg = `${prof.name} bought ${soldItem} from ${TOWNSFOLK_PROFILES[sellerId].name} for ${price}g`;
      }
    }
  } else if (type === 'give_item' && partnerId && item) {
    const partnerObj = getTradePartner(partnerId);
    if (!partnerObj) return { logMsg: null, hungerRestored: 0 };
    if (conv && !partnerObj.isPlayer && conv.tradedItems.has(item.toLowerCase())) {
      return { logMsg: null, hungerRestored: 0 };
    }
    const partnerSt = partnerObj.st;
    const partnerProf = partnerObj.prof;
    const idx = st.inventory.findIndex((x) => x.toLowerCase() === item.toLowerCase());
    if (idx !== -1 && partnerSt.inventory.length < 10) {
      const gifted = st.inventory.splice(idx, 1)[0];
      if (conv) conv.tradedItems.add(gifted.toLowerCase());
      const wasCollapsed = Boolean(partnerSt.collapsed);
      if (wasCollapsed && EDIBLE_ITEMS[gifted] && !partnerObj.isPlayer) {
        // Collapsed starving citizen immediately eats the gifted food and recovers from collapse!
        const restore = EDIBLE_ITEMS[gifted];
        partnerSt.collapsed = false;
        if (partnerSt.drives) partnerSt.drives.hunger = Math.max(0, (partnerSt.drives.hunger || 90) - restore);
        logMsg = `🆘 EMPATHY RESCUE: ${prof.name} fed ${gifted} directly to collapsed ${partnerProf.name} (-${restore} hunger, revived!)`;
        applyMoodShift(partnerSt, { valence_delta: 18, calmness_delta: 10, warmth_delta: 16, craving_delta: -12, mood_label: 'Revived & Grateful', mood_reason: `${prof.name} fed me ${gifted} when I collapsed` }, null, null, partnerProf);
        applyMoodShift(st, { valence_delta: 8, calmness_delta: 5, warmth_delta: 10, craving_delta: -4, mood_label: 'Compassionate', mood_reason: `Helped collapsed ${partnerProf.name} with ${gifted}` }, null, null, prof);
        partnerSt.shortTermMemories.push(`[${timeLabel}] ${prof.name} found me collapsed and fed me ${gifted} — saving my strength!`);
        appendBeingLog(partnerId, 'rescued_from_collapse', { timeLabel, rescuerId: agentId, kind: 'food', item: gifted, hungerRestored: restore, logMsg });
      } else {
        partnerSt.inventory.push(gifted);
        logMsg = wasCollapsed
          ? `🆘 EMPATHY RESCUE: ${prof.name} gave ${gifted} to collapsed ${partnerProf.name}!`
          : `${prof.name} shared ${gifted} with ${partnerProf.name}`;
        if (!partnerObj.isPlayer) {
          partnerSt.shortTermMemories.push(`[${timeLabel}] ${prof.name} kindly shared ${gifted} with me.`);
        }
      }
    }
  } else if (type === 'eat_item') {
    // Only eat when actually at least mildly hungry (prevents eating your own stew while offering it to a friend!)
    if (currentHunger < 30) return { logMsg: null, hungerRestored: 0 };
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
      keys: st.keys || [...(p.ownedKeys || [])],
      housed: typeof st.housed === 'boolean' ? st.housed : Boolean(p.housed),
      innPaidDay: st.innPaidDay ?? null,
      hearthPaidDay: st.hearthPaidDay ?? null,
      debts: st.debts || {},
      collapsed: Boolean(st.collapsed),
      nightsSleptRough: st.nightsSleptRough || 0,
      nightsAtInn: st.nightsAtInn || 0,
      nightsAtHearth: st.nightsAtHearth || 0,
      mealsMissed: st.mealsMissed || 0,
      timesCollapsed: st.timesCollapsed || 0,
      homeName: p.homeName,
      homeBed: getEffectiveHomeBed(id, st),
      homeChest: p.homeChest,
      homeStorage: st.homeStorage,
      emotionalState: st.emotionalState || defaultEmotionalState(p),
      baselineEmo: defaultEmotionalState(p),
      workingMemory: st.workingMemory || defaultWorkingMemory(p),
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
      relationships: st.relationships || defaultRelationshipsFor(id),
      activeCollaboration: st.activeCollaboration || null,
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
    player: worldState.player || defaultPlayerState(),
    objects: worldState.objects || createInitialWorldObjects(),
    resources: worldState.resources || createInitialResources(),
    caravan: worldState.caravan || { active: false, gold: 0 },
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
    // Monotonic Day Guard: never let a stale/unhydrated browser tab roll worldState.day backwards!
    // (Only /api/whiterun/reset resets the universal calendar back to Day 1.)
    const incomingDay = (typeof body.day === 'number' && Number.isFinite(body.day) && body.day >= 1)
      ? Math.floor(body.day) : null;
    if (incomingDay !== null && incomingDay < worldState.day) {
      return res.json({ ok: true, ignoredStale: true, day: worldState.day, hour: worldState.hour, lastSavedAt: worldState.lastSavedAt });
    }
    if (incomingDay !== null && incomingDay >= worldState.day) {
      worldState.day = incomingDay;
    }
    if (typeof body.hour === 'number' && Number.isFinite(body.hour)) {
      worldState.hour = ((body.hour % 24) + 24) % 24;
      expireTempInnKeysIfMorning(worldState.hour, worldState.day);
      tickResourceRegen(worldState.day, worldState.hour);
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
    if (body.player && typeof body.player === 'object') {
      if (!worldState.player) worldState.player = defaultPlayerState();
      if (Array.isArray(body.player.position) && body.player.position.length === 3 && body.player.position.every(Number.isFinite)) {
        worldState.player.position = body.player.position.map((v) => Math.round(v * 1000) / 1000);
      }
      if (typeof body.player.yaw === 'number' && Number.isFinite(body.player.yaw)) {
        worldState.player.yaw = Math.round(body.player.yaw * 1000) / 1000;
      }
      if (typeof body.player.currentDistrict === 'string') {
        worldState.player.currentDistrict = body.player.currentDistrict;
      }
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
// Locked Door Key Validation & Paid Wayside Inn Rental Endpoints
// ---------------------------------------------------------------------------
app.post('/api/whiterun/door_check', (req, res) => {
  const { agentId = 'player', doorId = '', hour } = req.body || {};
  const isPlayer = agentId === 'player';
  const st = isPlayer ? (worldState.player || (worldState.player = defaultPlayerState())) : worldState.agents[agentId];
  if (!st) return res.status(400).json({ ok: false, error: 'Unknown agentId' });
  const h = typeof hour === 'number' ? hour : (worldState.hour || 12.0);
  const check = doorAllowsEntry(doorId, st.keys || [], h);
  if (!check.allowed && !isPlayer) {
    const prof = TOWNSFOLK_PROFILES[agentId];
    const msg = `${prof.name} tried ${check.label}, but it is locked (${check.keyName} required).`;
    st.shortTermMemories.push(`[Locked Door] ${msg}`);
    if (st.shortTermMemories.length > 22) st.shortTermMemories.shift();
    appendBeingLog(agentId, 'locked_door_blocked', { doorId, keyName: check.keyName, label: check.label, hour: h, gold: st.gold });
  }
  res.json({ ok: true, ...check, keys: st.keys || [] });
});

app.post('/api/whiterun/rent_inn', (req, res) => {
  const { agentId = 'player', timeLabel = '' } = req.body || {};
  const isPlayer = agentId === 'player';
  const st = isPlayer ? (worldState.player || (worldState.player = defaultPlayerState())) : worldState.agents[agentId];
  const actorName = isPlayer ? PLAYER_PROFILE.name : (TOWNSFOLK_PROFILES[agentId]?.name || agentId);
  if (!st) return res.status(400).json({ ok: false, error: 'Unknown agentId' });
  if (!Array.isArray(st.keys)) st.keys = [];

  if (st.keys.includes(INN_KEY_NAME) || st.keys.includes('Wayside Inn Master Key')) {
    return res.json({ ok: true, alreadyHasKey: true, message: `Already holding ${INN_KEY_NAME} for tonight.`, gold: st.gold, keys: st.keys });
  }
  if (st.gold < INN_NIGHTLY_PRICE) {
    const msg = `${actorName} tried to rent a bed at The Wayside Inn (${INN_NIGHTLY_PRICE}g), but only had ${st.gold}g and was turned away.`;
    if (!isPlayer) {
      st.shortTermMemories.push(`[${timeLabel}] ${msg}`);
      applyMoodShift(st, { valence_delta: -9, calmness_delta: -6, warmth_delta: -2, craving_delta: 8, mood_label: 'Humiliated & Stranded', mood_reason: 'Cannot afford the 10g Wayside Inn bed' }, null, null, TOWNSFOLK_PROFILES[agentId]);
      appendBeingLog(agentId, 'inn_refused', { timeLabel, gold: st.gold, required: INN_NIGHTLY_PRICE, msg });
      saveState();
    }
    return res.json({ ok: false, message: `Need ${INN_NIGHTLY_PRICE}g for The Wayside Inn (you have ${st.gold}g).`, gold: st.gold, keys: st.keys });
  }

  st.gold -= INN_NIGHTLY_PRICE;
  const innSt = worldState.agents[INN_OWNER_ID];
  if (innSt && agentId !== INN_OWNER_ID) {
    innSt.gold += INN_NIGHTLY_PRICE;
    innSt.shortTermMemories.push(`[${timeLabel}] Rented The Wayside Inn room to ${actorName} for +${INN_NIGHTLY_PRICE}g.`);
  }
  st.keys.push(INN_KEY_NAME);
  st.innPaidDay = worldState.day || 1;
  const logMsg = `${actorName} paid Freya ${INN_NIGHTLY_PRICE}g for a 1-night ${INN_KEY_NAME}`;
  worldState.economyLog.unshift({ time: timeLabel, text: logMsg });
  if (worldState.economyLog.length > 35) worldState.economyLog.pop();
  if (!isPlayer) {
    st.shortTermMemories.push(`[${timeLabel}] ${logMsg}. (Purse: ${st.gold}g)`);
    appendBeingLog(agentId, 'inn_rented', { timeLabel, price: INN_NIGHTLY_PRICE, gold: st.gold, innkeeperGold: innSt?.gold, logMsg });
  }
  saveState();
  console.log(`[🛏 Wayside Inn] ${logMsg} (Purse: ${st.gold}g | Freya: ${innSt?.gold}g)`);
  res.json({ ok: true, message: `Paid Freya ${INN_NIGHTLY_PRICE}g — received ${INN_KEY_NAME} until dawn!`, logMsg, gold: st.gold, keys: st.keys, economyLog: worldState.economyLog });
});

app.post('/api/whiterun/rent_hearth_mat', (req, res) => {
  const { agentId = 'player', timeLabel = '' } = req.body || {};
  const isPlayer = agentId === 'player';
  const st = isPlayer ? (worldState.player || (worldState.player = defaultPlayerState())) : worldState.agents[agentId];
  const actorName = isPlayer ? PLAYER_PROFILE.name : (TOWNSFOLK_PROFILES[agentId]?.name || agentId);
  if (!st) return res.status(400).json({ ok: false, error: 'Unknown agentId' });

  const innSt = worldState.agents[INN_OWNER_ID];
  if (st.hearthPaidDay === (worldState.day || 1)) {
    return res.json({ ok: true, alreadyPaid: true, message: 'Already paid for a Tavern Hearth Straw Mat tonight.', gold: st.gold });
  }
  if (st.gold >= TAVERN_HEARTH_PRICE) {
    st.gold -= TAVERN_HEARTH_PRICE;
    if (innSt && agentId !== INN_OWNER_ID) {
      innSt.gold += TAVERN_HEARTH_PRICE;
      innSt.shortTermMemories.push(`[${timeLabel}] ${actorName} paid +${TAVERN_HEARTH_PRICE}g for a warm Tavern Hearth Straw Mat.`);
    }
    st.hearthPaidDay = worldState.day || 1;
    const logMsg = `${actorName} paid Freya ${TAVERN_HEARTH_PRICE}g for a warm Tavern Hearth Straw Mat`;
    worldState.economyLog.unshift({ time: timeLabel, text: logMsg });
    if (!isPlayer) {
      st.shortTermMemories.push(`[${timeLabel}] ${logMsg}. (Purse: ${st.gold}g)`);
      appendBeingLog(agentId, 'hearth_mat_rented', { timeLabel, price: TAVERN_HEARTH_PRICE, gold: st.gold, logMsg });
    }
    saveState();
    console.log(`[🔥 Hearth Mat] ${logMsg} (Purse: ${st.gold}g)`);
    return res.json({ ok: true, onTab: false, logMsg, gold: st.gold });
  }
  // Check if Freya extends a personal credit tab (affinity >= 45 & existing debt < 8g)!
  const aff = !isPlayer ? (innSt?.relationships?.[agentId]?.affinity ?? 45) : 50;
  const curDebt = Number(st.debts?.[INN_OWNER_ID] || 0);
  if (!isPlayer && aff >= 45 && curDebt + TAVERN_HEARTH_PRICE <= 8) {
    if (!st.debts) st.debts = {};
    st.debts[INN_OWNER_ID] = curDebt + TAVERN_HEARTH_PRICE;
    st.hearthPaidDay = worldState.day || 1;
    const logMsg = `Freya let penniless ${actorName} sleep on a Tavern Hearth Mat ON TAB (+${TAVERN_HEARTH_PRICE}g debt, owes ${st.debts[INN_OWNER_ID]}g)`;
    worldState.economyLog.unshift({ time: timeLabel, text: logMsg });
    st.shortTermMemories.push(`[${timeLabel}] ${logMsg}.`);
    innSt.shortTermMemories.push(`[${timeLabel}] Let ${actorName} sleep by my hearth on a ${TAVERN_HEARTH_PRICE}g tab (now owes ${st.debts[INN_OWNER_ID]}g).`);
    appendBeingLog(agentId, 'hearth_mat_on_tab', { timeLabel, amount: TAVERN_HEARTH_PRICE, totalDebt: st.debts[INN_OWNER_ID], logMsg });
    saveState();
    console.log(`[🧾 Hearth Tab] ${logMsg}`);
    return res.json({ ok: true, onTab: true, logMsg, gold: st.gold, debts: st.debts });
  }
  return res.json({ ok: false, message: `Need ${TAVERN_HEARTH_PRICE}g for a Hearth Mat (you have ${st.gold}g, tab maxed).`, gold: st.gold });
});

app.post('/api/whiterun/dawn_tick', (req, res) => {
  const { day = worldState.day, hour = 7.5 } = req.body || {};
  worldState.day = day;
  worldState.hour = hour;
  tickResourceRegen(day, hour);
  const logs = processDawnEconomy(day);
  res.json({ ok: true, day: worldState.day, logs, resources: worldState.resources, caravan: worldState.caravan });
});

// ---------------------------------------------------------------------------
// Circular Supply-Chain Work, Buy-Order Deliveries, Hold Contracts & Credit Tabs!
// ---------------------------------------------------------------------------
app.post('/api/whiterun/work_complete', (req, res) => {
  const { agentId, target, timeLabel, hunger = 30, sleepiness = 30 } = req.body || {};
  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: 'Unknown agentId' });

  const actionLogs = [];
  let earnedGold = 0;

  // STEP A: Automatic Standing Buy-Order Delivery (sell raw goods/crafts directly to buyer's real purse!)
  for (const order of STANDING_BUY_ORDERS) {
    if (order.target !== target || order.buyerId === agentId) continue;
    const buyerSt = worldState.agents[order.buyerId];
    if (!buyerSt || buyerSt.gold < order.price) continue;
    const buyerHas = buyerSt.inventory.filter((x) => x === order.item).length;
    if (buyerHas >= order.maxStock) continue;
    const myIdx = st.inventory.indexOf(order.item);
    if (myIdx !== -1 && buyerSt.inventory.length < 10) {
      const delivered = st.inventory.splice(myIdx, 1)[0];
      buyerSt.inventory.push(delivered);
      buyerSt.gold -= order.price;
      st.gold += order.price;
      earnedGold += order.price;
      const dmsg = `${prof.name} delivered ${delivered} to ${TOWNSFOLK_PROFILES[order.buyerId]?.name} for +${order.price}g`;
      actionLogs.push(dmsg);
      worldState.economyLog.unshift({ time: timeLabel || '', text: dmsg });
      st.shortTermMemories.push(`[${timeLabel || ''}] ${dmsg}. (Purse: ${st.gold}g)`);
      buyerSt.shortTermMemories.push(`[${timeLabel || ''}] Bought ${delivered} delivered by ${prof.name} for ${order.price}g. (Purse: ${buyerSt.gold}g)`);
      appendBeingLog(agentId, 'buy_order_delivered', { timeLabel, buyerId: order.buyerId, item: delivered, price: order.price, gold: st.gold, msg: dmsg });
      console.log(`[📦 Delivery] ${dmsg} (Seller: ${st.gold}g | Buyer: ${buyerSt.gold}g)`);
    }
  }

  // STEP B: Periodic External Merchant Caravan Sale at City Gate (every 3rd day!)
  if (target === 'city_gate_post' && worldState.caravan?.active && worldState.caravan.gold > 0) {
    for (const [cItem, cPrice] of Object.entries(worldState.caravan.buying || {})) {
      if (worldState.caravan.gold < cPrice) continue;
      const idx = st.inventory.indexOf(cItem);
      if (idx !== -1) {
        st.inventory.splice(idx, 1);
        st.gold += cPrice;
        worldState.caravan.gold -= cPrice;
        earnedGold += cPrice;
        const cmsg = `${prof.name} exported ${cItem} to the Visiting Caravan for +${cPrice}g (Caravan left: ${worldState.caravan.gold}g)`;
        actionLogs.push(cmsg);
        worldState.economyLog.unshift({ time: timeLabel || '', text: cmsg });
        st.shortTermMemories.push(`[${timeLabel || ''}] ${cmsg}. (Purse: ${st.gold}g)`);
        appendBeingLog(agentId, 'caravan_export', { timeLabel, item: cItem, price: cPrice, gold: st.gold, msg: cmsg });
        console.log(`[🐪 Caravan] ${cmsg}`);
        break;
      }
    }
  }

  // STEP C: Real Hold Service Contract (Alden Gate/Watchtower 5g/day, Soren Temple 4g/day — paid from Jarl Balgruuf's REAL purse!)
  const contract = HOLD_SERVICE_CONTRACTS[agentId];
  if (contract && contract.targets.includes(target) && !st.holdContractPaidToday) {
    const jarl = worldState.agents.balgruuf;
    if (jarl && jarl.gold >= contract.minJarlPurse + contract.pay) {
      jarl.gold -= contract.pay;
      st.gold += contract.pay;
      st.holdContractPaidToday = true;
      earnedGold += contract.pay;
      const hmsg = `Jarl Balgruuf paid ${prof.name} +${contract.pay}g from Hold Treasury for ${contract.label}`;
      actionLogs.push(hmsg);
      worldState.economyLog.unshift({ time: timeLabel || '', text: hmsg });
      st.shortTermMemories.push(`[${timeLabel || ''}] ${hmsg}. (Purse: ${st.gold}g)`);
      jarl.shortTermMemories.push(`[${timeLabel || ''}] Paid ${prof.name} ${contract.pay}g for civic duty. (Treasury: ${jarl.gold}g)`);
      appendBeingLog(agentId, 'hold_contract_paid', { timeLabel, target, pay: contract.pay, gold: st.gold, jarlGold: jarl.gold, msg: hmsg });
      console.log(`[🏛 Hold Pay] ${hmsg} (${prof.name}: ${st.gold}g | Jarl: ${jarl.gold}g)`);
    }
  }

  // Auto-repay any open tab debts if citizen just earned coin!
  if (earnedGold > 0) {
    const repaid = settleDebtsIfAble(agentId, timeLabel);
    actionLogs.push(...repaid);
  }

  const isOwnerWorkplace = OWNER_WORKPLACES[target] === agentId;
  const isOpenJob = OPEN_TOWN_JOBS.has(target);
  const foodSpot = CUSTOMER_FOOD_SPOTS[target];

  // STEP D: Non-owner Customer Meal (requires REAL stock + gold OR trusted credit tab, else turned away!)
  if (!isOwnerWorkplace && !isOpenJob && foodSpot) {
    let logMsg = null;
    let hungerRestored = 0;
    let turnedAway = false;
    const ownerSt = worldState.agents[foodSpot.owner];
    const reqStock = foodSpot.requiredStock;
    const stockIdx = (reqStock && ownerSt) ? ownerSt.inventory.indexOf(reqStock) : -1;
    const outOfStock = Boolean(reqStock && ownerSt && stockIdx === -1 && foodSpot.owner !== agentId);

    if (foodSpot.owner === agentId) {
      hungerRestored = foodSpot.hungerRestore;
      logMsg = `${prof.name} ate a serving of ${foodSpot.meal} at ${foodSpot.place}`;
    } else if (outOfStock) {
      turnedAway = true;
      logMsg = `${prof.name} arrived hungry at ${foodSpot.place}, but ${TOWNSFOLK_PROFILES[foodSpot.owner]?.name} is SOLD OUT of ${reqStock} (waiting on raw supplies!)`;
    } else if (st.gold >= foodSpot.price) {
      st.gold -= foodSpot.price;
      if (ownerSt && foodSpot.owner !== agentId) {
        ownerSt.gold += foodSpot.price;
        if (stockIdx !== -1) ownerSt.inventory.splice(stockIdx, 1);
        ownerSt.shortTermMemories.push(`[${timeLabel || ''}] Sold ${foodSpot.meal} to ${prof.name} for +${foodSpot.price}g. (Purse: ${ownerSt.gold}g)`);
      }
      hungerRestored = foodSpot.hungerRestore;
      logMsg = `${prof.name} bought ${foodSpot.meal} at ${foodSpot.place} (paid ${TOWNSFOLK_PROFILES[foodSpot.owner]?.name} ${foodSpot.price}g)`;
    } else {
      // Try packed edible food first
      const edibleIdx = st.inventory.findIndex((it) => EDIBLE_ITEMS[it]);
      if (edibleIdx !== -1) {
        const eaten = st.inventory.splice(edibleIdx, 1)[0];
        hungerRestored = EDIBLE_ITEMS[eaten];
        logMsg = `${prof.name} ate packed ${eaten} at ${foodSpot.place}`;
      } else {
        // Check personal credit tab if trusted neighbor (affinity >= 45 & debt <= 8g)!
        const aff = ownerSt?.relationships?.[agentId]?.affinity ?? 45;
        const curDebt = Number(st.debts?.[foodSpot.owner] || 0);
        if (ownerSt && aff >= 45 && curDebt + foodSpot.price <= 8 && !outOfStock) {
          if (!st.debts) st.debts = {};
          st.debts[foodSpot.owner] = curDebt + foodSpot.price;
          if (stockIdx !== -1) ownerSt.inventory.splice(stockIdx, 1);
          hungerRestored = foodSpot.hungerRestore;
          logMsg = `${TOWNSFOLK_PROFILES[foodSpot.owner]?.name} served ${foodSpot.meal} to broke ${prof.name} ON TAB (+${foodSpot.price}g debt, owes ${st.debts[foodSpot.owner]}g)`;
          ownerSt.shortTermMemories.push(`[${timeLabel || ''}] Let ${prof.name} eat ${foodSpot.meal} on credit (+${foodSpot.price}g tab).`);
          console.log(`[🧾 Meal Tab] ${logMsg}`);
        } else {
          turnedAway = true;
          st.mealsMissed = (st.mealsMissed || 0) + 1;
          logMsg = `${prof.name} stood hungry at ${foodSpot.place} — turned away with ${st.gold}g (needs ${foodSpot.price}g, tab maxed)`;
          applyMoodShift(st, { valence_delta: -9, calmness_delta: -6, warmth_delta: -2, craving_delta: 10, mood_label: 'Hungry & Penniless', mood_reason: `Turned away from ${foodSpot.place}` }, null, null, prof);
        }
      }
    }

    const fullLog = [...actionLogs, ...(logMsg ? [logMsg] : [])].join(' | ');
    if (fullLog) {
      worldState.economyLog.unshift({ time: timeLabel || '', text: fullLog });
      if (worldState.economyLog.length > 40) worldState.economyLog.pop();
      st.shortTermMemories.push(`[${timeLabel || ''}] ${fullLog}. (Purse: ${st.gold}g)`);
      if (st.shortTermMemories.length > 22) st.shortTermMemories.shift();
      saveState();
      appendBeingLog(agentId, turnedAway ? 'meal_refused_no_gold' : 'economy_action', {
        timeLabel, type: turnedAway ? 'turned_away_hungry' : 'customer_meal', target, hungerRestored, turnedAway, logMsg: fullLog, gold: st.gold, debts: st.debts, inventory: [...st.inventory],
      });
      if (logMsg) console.log(`[${turnedAway ? '🚫 Turned Away' : '🍲 Meal'} · ${prof.name}] ${logMsg}`);
    }
    return res.json({
      ok: true, mode: turnedAway ? 'turned_away' : 'customer_meal', turnedAway, logMsg: fullLog,
      hungerRestored, earnedGold, gold: st.gold, keys: st.keys || [], debts: st.debts || {},
      inventory: st.inventory, homeStorage: st.homeStorage, emotionalState: st.emotionalState,
      resources: worldState.resources, economyLog: worldState.economyLog,
    });
  }

  // STEP E & F: Physical Labor (Blocked if physically collapsed! Input-Gated Crafting OR Finite Resource Pool!)
  if (st.collapsed || hunger >= 92 || sleepiness >= 94) {
    const cmsg = `${prof.name} tried to labor at ${target}, but collapsed from sheer hunger/exhaustion (H:${Math.round(hunger)}, S:${Math.round(sleepiness)})!`;
    st.collapsed = true;
    saveState();
    return res.json({ ok: true, mode: 'collapsed', logMsg: cmsg, hungerRestored: 0, earnedGold, gold: st.gold, inventory: st.inventory, collapsed: true });
  }

  const job = WORK_PRODUCTION[target];
  if (!job || (!isOwnerWorkplace && !isOpenJob)) {
    const fullLog = actionLogs.join(' | ') || null;
    if (fullLog) saveState();
    return res.json({ ok: true, mode: actionLogs.length ? 'delivery' : 'none', logMsg: fullLog, produced: null, hungerRestored: 0, earnedGold, gold: st.gold, inventory: st.inventory });
  }

  st.workShiftsToday = (st.workShiftsToday || 0) + 1;
  let producedItem = null;
  let workMsg = '';
  let hungerRestored = 0;

  // E1: Input-Gated Supply-Chain Crafting (Bakery, Tavern Stew, Blacksmith Forge, Herbalist Salve!)
  if (job.recipeKey && CRAFT_RECIPES[job.recipeKey] && isOwnerWorkplace) {
    const rec = CRAFT_RECIPES[job.recipeKey];
    let canCraft = true;
    const toConsume = [];
    if (rec.inputs) {
      for (const reqIn of rec.inputs) {
        const idx = st.inventory.indexOf(reqIn);
        if (idx === -1) { canCraft = false; break; }
        toConsume.push(reqIn);
      }
    } else if (rec.inputsAnyOf) {
      for (const group of rec.inputsAnyOf) {
        const found = group.find((cand) => st.inventory.includes(cand));
        if (!found) { canCraft = false; break; }
        toConsume.push(found);
      }
    }
    if (canCraft) {
      for (const c of toConsume) {
        const idx = st.inventory.indexOf(c);
        if (idx !== -1) st.inventory.splice(idx, 1);
      }
      const outItem = (rec.altOutput && st.workShiftsToday % 2 === 0) ? rec.altOutput : rec.outputItem;
      const cnt = rec.outputCount || 1;
      for (let k = 0; k < cnt && st.inventory.length < 10; k++) {
        st.inventory.push(outItem);
      }
      producedItem = `${cnt}x ${outItem}`;
      workMsg = `${prof.name} used [${toConsume.join(' + ')}] at ${job.jobLabel} -> ${rec.verb} (${producedItem})`;
    } else {
      const neededDesc = rec.inputs ? rec.inputs.join(' + ') : rec.inputsAnyOf.map((g) => g.join('/')).join(' + ');
      workMsg = `${prof.name} could NOT craft at ${job.jobLabel} — missing inputs [${neededDesc}] (must buy from laborers!)`;
    }
  }
  // E2: Depletable Slow-Regenerating Natural Resource Pool!
  else if (job.resourcePool && worldState.resources?.[job.resourcePool]) {
    const pool = worldState.resources[job.resourcePool];
    if (pool.count <= 0) {
      workMsg = `${prof.name} went to ${job.jobLabel}, but ${pool.label} is DEPLETED (0/${pool.max}) — must wait ${pool.regenHours}h for nature to recover!`;
    } else {
      const chance = typeof job.catchChance === 'number' ? job.catchChance : 1.0;
      if (Math.random() <= chance && st.inventory.length < 10) {
        pool.count -= 1;
        producedItem = pool.item;
        if (producedItem === 'River Trout' && hunger >= 72) {
          // Starving fisher roasts and eats the fresh trout right by the riverbank!
          hungerRestored = EDIBLE_ITEMS['River Trout'] || 38;
          st.collapsed = false;
          workMsg = `${prof.name} caught & roasted a fresh River Trout at ${job.jobLabel} (-${hungerRestored} hunger; ${pool.label}: ${pool.count}/${pool.max} left)`;
        } else {
          st.inventory.push(producedItem);
          workMsg = `${prof.name} ${job.verb} ${producedItem} at ${job.jobLabel} (${pool.label}: ${pool.count}/${pool.max} left)`;
        }
      } else {
        workMsg = `${prof.name} tried at ${job.jobLabel}, but came up empty-handed (${pool.label}: ${pool.count}/${pool.max} left)`;
      }
    }
  }
  // E3: Non-recipe civic duty / produce stall sorting
  else if (job.items && job.items.length > 0 && st.inventory.length < 10) {
    producedItem = job.items[st.workShiftsToday % job.items.length];
    const qty = (target === 'market_produce' && agentId === 'astrid') ? 2 : 1;
    for (let k = 0; k < qty && st.inventory.length < 10; k++) st.inventory.push(producedItem);
    workMsg = `${prof.name} ${job.verb} ${qty > 1 ? `${qty}x ` : ''}${producedItem} at ${job.jobLabel}`;
  } else {
    workMsg = `${prof.name} ${job.verb} ${job.jobLabel}`;
  }

  if (foodSpot && foodSpot.owner === agentId && hunger >= 50 && hungerRestored === 0) {
    const edibleIdx = st.inventory.findIndex((it) => EDIBLE_ITEMS[it]);
    if (edibleIdx !== -1) {
      const eaten = st.inventory.splice(edibleIdx, 1)[0];
      hungerRestored = EDIBLE_ITEMS[eaten] || 38;
    }
  }

  const fullLog = [...actionLogs, workMsg].filter(Boolean).join(' | ');
  worldState.economyLog.unshift({ time: timeLabel || '', text: fullLog });
  if (worldState.economyLog.length > 40) worldState.economyLog.pop();
  st.shortTermMemories.push(`[${timeLabel || ''}] ${fullLog}. (Purse: ${st.gold}g, Carrying: ${st.inventory.join(', ') || 'nothing'})`);
  if (st.shortTermMemories.length > 22) st.shortTermMemories.shift();

  saveState();
  appendBeingLog(agentId, 'work_output', {
    timeLabel, target, jobLabel: job.jobLabel, producedItem, earnedGold,
    workShiftsToday: st.workShiftsToday, gold: st.gold, inventory: [...st.inventory], logMsg: fullLog,
  });
  console.log(`[⚒ Work · ${prof.name}] ${fullLog}`);

  res.json({
    ok: true, mode: 'work_shift', logMsg: fullLog, producedItem, earnedGold, hungerRestored,
    workShiftsToday: st.workShiftsToday, gold: st.gold, keys: st.keys || [], debts: st.debts || {},
    inventory: st.inventory, homeStorage: st.homeStorage, resources: worldState.resources, economyLog: worldState.economyLog,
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

// Playable Traveler World Interaction Endpoint (Work, Gather, Buy Meals, Inspect Landmarks!)
app.post('/api/whiterun/player_interact', (req, res) => {
  const { target = '', label = '', timeLabel = '' } = req.body || {};
  if (!worldState.player) worldState.player = defaultPlayerState();
  const p = worldState.player;

  const foodSpot = CUSTOMER_FOOD_SPOTS[target];
  const job = WORK_PRODUCTION[target];
  let message = '';
  let logMsg = null;

  if (foodSpot && foodSpot.price > 0) {
    if (p.gold >= foodSpot.price) {
      p.gold -= foodSpot.price;
      const ownerSt = worldState.agents[foodSpot.owner];
      const ownerName = TOWNSFOLK_PROFILES[foodSpot.owner]?.name || foodSpot.owner;
      if (ownerSt) {
        ownerSt.gold += foodSpot.price;
        ownerSt.shortTermMemories.push(`[${timeLabel}] Served ${foodSpot.meal} to The Traveler for +${foodSpot.price}g.`);
      }
      if (p.inventory.length < 10) p.inventory.push(foodSpot.meal);
      logMsg = `The Traveler bought ${foodSpot.meal} at ${foodSpot.place} (paid ${ownerName} ${foodSpot.price}g)`;
      message = `Bought ${foodSpot.meal} (-${foodSpot.price}g, paid ${ownerName})`;
    } else {
      message = `Not enough gold for ${foodSpot.meal} (${foodSpot.price}g needed, you have ${p.gold}g)`;
    }
  } else if (job) {
    let produced = null;
    if (job.items && job.items.length > 0 && p.inventory.length < 10) {
      produced = job.items[Math.floor(Math.random() * job.items.length)];
      p.inventory.push(produced);
    }
    const wage = job.wage || 0;
    p.gold += wage;
    const parts = [];
    if (produced) parts.push(`${job.verb} ${produced}`);
    else parts.push(`${job.verb} ${job.jobLabel}`);
    if (wage > 0) parts.push(`+${wage}g`);
    logMsg = `The Traveler at ${job.jobLabel}: ${parts.join(', ')}`;
    message = `${job.jobLabel}: ${parts.join(' · ')}`;
  } else if (target === 'cliff_vista' || target === 'keep_overlook') {
    message = `You pause at ${label || target} and take in the sweeping view of Whiterun Hold and the snowy peaks.`;
  } else if (target === 'market_well') {
    message = 'You draw a cool cup of mountain spring water from the Market Square Stone Well.';
  } else if (target === 'river_campfire' || target === 'tundra_stream_bridge') {
    message = `You warm your hands and listen to the rushing mountain river near ${label || target}.`;
  } else if (foodSpot && foodSpot.price === 0) {
    message = `You sample warm hearth fare at ${foodSpot.place} with the Jarl's hospitality.`;
  } else {
    message = `Interacted with ${label || target}.`;
  }

  if (logMsg) {
    worldState.economyLog.unshift({ time: timeLabel, text: logMsg });
    if (worldState.economyLog.length > 30) worldState.economyLog.pop();
    appendBeingLog('player', 'player_interact', { timeLabel, target, logMsg, gold: p.gold, inventory: [...p.inventory] });
    saveState();
    console.log(`[🧭 Traveler] ${logMsg}`);
  }

  res.json({
    ok: true,
    message,
    logMsg,
    player: p,
    economyLog: worldState.economyLog,
  });
});

// ---------------------------------------------------------------------------
// Dynamic Stateful World Object Interaction API (Both Player & Citizens!)
// Actions: toggle_light | pick_up | use | play_music | write_entry | place_item
// ---------------------------------------------------------------------------
function executeWorldObjectAction({ actorId = 'player', objectId = '', action = 'use', payload = {}, timeLabel = '' }) {
  if (!Array.isArray(worldState.objects)) worldState.objects = createInitialWorldObjects();
  const isPlayer = actorId === 'player';
  const actorSt = isPlayer ? (worldState.player || (worldState.player = defaultPlayerState())) : worldState.agents[actorId];
  const actorName = isPlayer ? PLAYER_PROFILE.name : (TOWNSFOLK_PROFILES[actorId]?.name || actorId);
  if (!actorSt) return { ok: false, error: `Unknown actor ${actorId}` };

  let message = '';
  let logMsg = null;
  let hungerRestored = 0;
  let soundEffect = null;
  let witnessEvent = null;

  // ACTION A: Place an inventory item physically into the 3D world!
  if (action === 'place_item') {
    const itemName = String(payload.itemName || actorSt.inventory[0] || '').trim();
    const idx = actorSt.inventory.findIndex((x) => x.toLowerCase() === itemName.toLowerCase());
    if (idx === -1) return { ok: false, message: 'You have nothing in your pack to place.' };
    const exactItem = actorSt.inventory.splice(idx, 1)[0];
    const objType = itemNameToObjectType(exactItem);
    const meta = OBJECT_TYPE_META[objType] || OBJECT_TYPE_META.bread_loaf;
    const pos = Array.isArray(payload.position) && payload.position.length === 3
      ? payload.position.map((v) => Math.round(Number(v) * 1000) / 1000)
      : null;
    const newObj = {
      id: `obj_placed_${Date.now()}_${Math.floor(Math.random() * 999)}`,
      type: objType,
      name: exactItem,
      ownerId: isPlayer ? 'player' : actorId,
      where: 'world',
      anchor: payload.anchor || null,
      position: pos,
      rotY: Number(payload.rotY) || 0,
      state: { ...(meta.defaultState || {}) },
    };
    worldState.objects.push(newObj);
    if (worldState.objects.length > 48) {
      const dropIdx = worldState.objects.findIndex((o) => o.id.startsWith('obj_placed_'));
      if (dropIdx !== -1) worldState.objects.splice(dropIdx, 1);
    }
    logMsg = `${actorName} placed ${exactItem} down in the world`;
    message = `Placed ${exactItem} onto ${payload.surfaceLabel || 'the ground'}`;
    witnessEvent = `${actorName} just set ${exactItem} down nearby.`;
    worldState.economyLog.unshift({ time: timeLabel, text: logMsg });
    if (worldState.economyLog.length > 30) worldState.economyLog.pop();
    saveState();
    return {
      ok: true, message, logMsg, hungerRestored, soundEffect, witnessEvent,
      object: newObj, objects: worldState.objects,
      player: worldState.player, economyLog: worldState.economyLog,
    };
  }

  const obj = worldState.objects.find((o) => o.id === objectId);
  if (!obj) return { ok: false, message: 'Object not found.' };
  const meta = OBJECT_TYPE_META[obj.type] || {};
  if (!obj.state) obj.state = { ...(meta.defaultState || {}) };

  if (action === 'toggle_light' && obj.type === 'lantern') {
    obj.state.lit = !obj.state.lit;
    message = `${obj.name}: ${obj.state.lit ? 'Lit warmly 🔥' : 'Extinguished'}`;
    witnessEvent = `${actorName} just ${obj.state.lit ? 'lit' : 'extinguished'} ${obj.name} nearby.`;
  } else if (action === 'play_music' && (obj.type === 'lute' || obj.type === 'flute')) {
    obj.state.lastPlayedBy = actorName;
    soundEffect = obj.type;
    message = `You play a gentle Nordic melody on ${obj.name} 🎵`;
    logMsg = `${actorName} played a soothing melody on ${obj.name}`;
    witnessEvent = `${actorName} just played a warm, haunting Nordic melody on ${obj.name}!`;
  } else if (action === 'write_entry' && obj.type === 'book') {
    const text = String(payload.text || '').trim().slice(0, 260);
    if (text) {
      if (!Array.isArray(obj.state.entries)) obj.state.entries = [];
      obj.state.entries.push({ author: actorName, day: worldState.day || 1, text });
      if (obj.state.entries.length > 16) obj.state.entries.shift();
      message = `Inscribed your entry into ${obj.name}`;
      logMsg = `${actorName} wrote a new entry in ${obj.name}`;
      witnessEvent = `${actorName} just wrote a new entry inside ${obj.name}.`;
    }
  } else if (obj.type === 'stew_pot' && (action === 'use' || action === 'ladle_stew')) {
    if ((obj.state.servings || 0) > 0) {
      const price = (obj.ownerId && obj.ownerId !== actorId) ? (meta.price || 6) : 0;
      if (price > 0 && actorSt.gold < price) {
        return { ok: false, message: `Need ${price}g for a bowl of stew (you have ${actorSt.gold}g).`, objects: worldState.objects, player: worldState.player };
      }
      if (price > 0) {
        actorSt.gold -= price;
        const ownerSt = worldState.agents[obj.ownerId];
        if (ownerSt) {
          ownerSt.gold += price;
          ownerSt.shortTermMemories.push(`[${timeLabel}] ${actorName} ladled hot Venison Stew from my pot and left ${price}g.`);
        }
      }
      obj.state.servings -= 1;
      hungerRestored = 42;
      if (isPlayer && actorSt.inventory.length < 10) actorSt.inventory.push('Venison Stew');
      logMsg = `${actorName} ladled a steaming bowl from ${obj.name}${price ? ` (paid ${price}g)` : ''}`;
      message = `Ladled hot Venison Stew (${obj.state.servings} left)${price ? ` · -${price}g` : ''}`;
      witnessEvent = `${actorName} ladled a steaming bowl of venison stew from ${obj.name}.`;
    } else {
      // Pot is empty -> Brew fresh stew!
      obj.state.servings = 4;
      obj.state.temp = 'hot';
      logMsg = `${actorName} brewed a fresh cauldron of hot Venison Stew`;
      message = `Brewed a fresh bubbling pot of Venison Stew (4 servings)!`;
      witnessEvent = `${actorName} just brewed a fresh bubbling pot of venison stew over the hearth!`;
    }
  } else if (obj.type === 'apple_basket' && (action === 'use' || action === 'pick_up')) {
    if ((obj.state.servings || 0) > 0) {
      const price = (obj.ownerId && obj.ownerId !== actorId) ? (meta.price || 3) : 0;
      if (price > 0 && actorSt.gold < price) {
        return { ok: false, message: `Need ${price}g for Mountain Apples.`, objects: worldState.objects, player: worldState.player };
      }
      if (price > 0) {
        actorSt.gold -= price;
        const ownerSt = worldState.agents[obj.ownerId];
        if (ownerSt) {
          ownerSt.gold += price;
          ownerSt.shortTermMemories.push(`[${timeLabel}] ${actorName} bought crisp Mountain Apples from my stall (+${price}g).`);
        }
      }
      obj.state.servings -= 1;
      if (actorSt.inventory.length < 10) actorSt.inventory.push('Mountain Apples');
      logMsg = `${actorName} took crisp Mountain Apples from ${obj.name}${price ? ` (${price}g)` : ''}`;
      message = `Picked up Mountain Apples (${obj.state.servings} left in basket)${price ? ` · -${price}g` : ''}`;
    } else {
      obj.state.servings = 4;
      message = `Restocked ${obj.name} with 4 fresh Mountain Apples!`;
    }
  } else if (obj.type === 'whetstone') {
    message = `You draw steel across ${obj.name} — sparks hiss and the edge gleams razor-sharp!`;
    witnessEvent = `${actorName} honed steel on ${obj.name} by the forge.`;
  } else if (obj.type === 'compass') {
    obj.state.inspectedCount = (obj.state.inspectedCount || 0) + 1;
    message = `You inspect ${obj.name} — etched "For Torstein, Windhelm". Its brass needle steadies north.`;
    witnessEvent = `${actorName} carefully examined Ulfrik's keepsake, ${obj.name}.`;
  } else if (action === 'pick_up' || (action === 'use' && meta.carryable)) {
    const price = (obj.ownerId && obj.ownerId !== actorId && obj.ownerId !== 'player') ? (meta.price || 0) : 0;
    if (price > 0 && actorSt.gold < price) {
      return { ok: false, message: `Need ${price}g to buy ${obj.name} (you have ${actorSt.gold}g).`, objects: worldState.objects, player: worldState.player };
    }
    if (price > 0) {
      actorSt.gold -= price;
      const ownerSt = worldState.agents[obj.ownerId];
      if (ownerSt) {
        ownerSt.gold += price;
        ownerSt.shortTermMemories.push(`[${timeLabel}] ${actorName} bought ${obj.name} for +${price}g.`);
      }
    }
    const itemToAdd = meta.itemName || obj.name;
    if (actorSt.inventory.length < 10) actorSt.inventory.push(itemToAdd);
    // Remove picked-up physical object from world (keep unique lanterns/mugs/bread in pack until placed again!)
    worldState.objects = worldState.objects.filter((o) => o.id !== obj.id);
    logMsg = `${actorName} ${price > 0 ? `bought & picked up` : 'picked up'} ${obj.name}${price ? ` (${price}g)` : ''}`;
    message = `${price > 0 ? `Bought` : 'Picked up'} ${itemToAdd}${price ? ` (-${price}g)` : ''} — press [G] anytime to place it!`;
    witnessEvent = `${actorName} picked up ${obj.name}.`;
  } else {
    message = `Examined ${obj.name}.`;
  }

  if (logMsg) {
    worldState.economyLog.unshift({ time: timeLabel, text: logMsg });
    if (worldState.economyLog.length > 30) worldState.economyLog.pop();
    if (!isPlayer && actorSt.shortTermMemories) {
      actorSt.shortTermMemories.push(`[${timeLabel}] ${logMsg}.`);
    }
    appendBeingLog(actorId, 'object_action', { timeLabel, objectId, action, logMsg, gold: actorSt.gold });
  }
  saveState();
  return {
    ok: true,
    message,
    logMsg,
    hungerRestored,
    soundEffect,
    witnessEvent,
    object: obj,
    objects: worldState.objects,
    player: worldState.player,
    economyLog: worldState.economyLog,
  };
}

app.post('/api/whiterun/object_action', (req, res) => {
  const result = executeWorldObjectAction(req.body || {});
  res.json(result);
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
async function handleThinkRequest(req, res) {
  const {
    agentId, eyeImageBase64, trigger, timeLabel, hour, day,
    drives, emotionalState: clientEmo, embodied, currentGoal, locationLabel, nearbyPeople, nearbyObjects, worldContext, heardSpeech,
    conversationId, chatPartnerId,
  } = req.body || {};

  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: `Unknown being: ${agentId}` });
  if (!st.workingMemory) st.workingMemory = defaultWorkingMemory(prof);
  const wm = st.workingMemory;

  try {
    // Sync continuous 60-FPS environmental drift from client while preserving mood labels & human bounds
    if (clientEmo && typeof clientEmo === 'object') {
      if (!st.emotionalState) st.emotionalState = defaultEmotionalState(prof);
      if (typeof clientEmo.valence === 'number') st.emotionalState.valence = clampNum(clientEmo.valence, -88, 86);
      if (typeof clientEmo.calmness === 'number') st.emotionalState.calmness = clampNum(clientEmo.calmness, 12, 88);
      if (typeof clientEmo.warmth === 'number') st.emotionalState.warmth = clampNum(clientEmo.warmth, 14, 90);
      if (typeof clientEmo.craving === 'number') st.emotionalState.craving = clampNum(clientEmo.craving, 12, 88);
    }
    if (typeof hour === 'number' && Number.isFinite(hour)) {
      worldState.hour = ((hour % 24) + 24) % 24;
      expireTempInnKeysIfMorning(worldState.hour, worldState.day);
    }
    if (day && day > worldState.day) {
      worldState.day = day;
      for (const aSt of Object.values(worldState.agents)) aSt.workShiftsToday = 0;
      expireTempInnKeysIfMorning(worldState.hour || 7.5, worldState.day);
    }
    st.turn += 1;

    const activePartnerId = heardSpeech?.fromId || chatPartnerId || null;
    const isTalkingToPlayer = activePartnerId === 'player';
    let conv = null;
    if (activePartnerId && (TOWNSFOLK_PROFILES[activePartnerId] || isTalkingToPlayer)) {
      conv = getOrStartConversation(agentId, activePartnerId, conversationId || heardSpeech?.conversationId);
    }

    if (heardSpeech?.text) {
      st.shortTermMemories.push(`[${timeLabel}] ${heardSpeech.fromName} said: "${heardSpeech.text}"`);
      if (conv && !conv.transcript.some((t) => t.speakerId === heardSpeech.fromId && t.text === heardSpeech.text)) {
        conv.transcript.push({ round: conv.round, speakerId: heardSpeech.fromId, speakerName: heardSpeech.fromName, text: heardSpeech.text });
        conv.updatedAt = Date.now();
      }
    }

    const recentMems = st.shortTermMemories.slice(-6);
    const cuedMems = retrieveCuedMemories(st, prof, { locationLabel, nearbyPeople, trigger, workingMemory: wm }, 5);
    const somaticCue = embodied?.somaticCue || buildSomaticInteroception(drives, st.emotionalState, hour);
    const locLow = String(locationLabel || '').toLowerCase();
    const inOwnHome = Boolean(embodied?.inOwnHome)
      || locLow.includes(`${agentId}'s home`) || locLow.includes(`${agentId}_home`) || locLow.includes(prof.homeBed)
      || (agentId === 'balgruuf' && (locLow.includes('dragonsreach') || locLow.includes('royal') || locLow.includes('keep')))
      || (agentId === 'freya' && locLow.includes('tavern'));
    const inOwnWorkplace = Boolean(embodied?.inOwnWorkplace) || locLow.includes(prof.workplace);
    const embodiedAnchor = inOwnHome
      ? `YOUR OWN HOME (${prof.homeName}) — your body knows every timber beam, stone wall, hearth, and wool blanket here by heart. NEVER mistake your own familiar room/bedchamber for a strange or unfamiliar place!`
      : inOwnWorkplace
        ? `YOUR OWN WORKPLACE (${locationLabel}) — deeply familiar to your hands, eyes, and posture after years in Whiterun.`
        : `FAMILIAR WHITERUN TERRITORY (${locationLabel}) — you have lived in Whiterun Hold for years; you know these roads, cottages, piers, and hills as home, NEVER as a "strange village"!`;
    const recentImprints = (wm.recentImprints || []).slice(-4);
    const lastDream = st.lastRecalledDream ? `"${st.lastRecalledDream.summary}"` : 'None — slept soundly and no dream lingered on waking.';
    const impressionsText = Object.entries(st.impressions || {})
      .map(([k, v]) => `- ${k === 'player' ? PLAYER_PROFILE.name : (TOWNSFOLK_PROFILES[k]?.name || k)} (${k}): ${v}`)
      .join('\n') || '(No recent personal notes yet—form genuine impressions as you meet and talk with people!)';

    const notesText = worldState.noticeboardNotes.slice(0, 4).map((n, i) => `${i + 1}. [${n.author}] ${n.text}`).join('\n');
    const priceList = Object.entries(ITEM_PRICES).map(([k, v]) => `${k} (${v}g)`).join(', ');
    const nearbyPurses = (nearbyPeople || []).join('; ') || 'Nobody close right now.';
    const edibleCarried = st.inventory.filter((it) => EDIBLE_ITEMS[it]);

    const hungerVal = Math.round(drives?.hunger ?? 25);
    const sleepVal = Math.round(drives?.sleepiness ?? 20);
    const isNight = hour >= 22.0 || hour < 5.5;
    const isUrgentlyHungry = hungerVal >= 65;
    // During daytime, hungry citizens eat first before returning to bed unless utterly exhausted (>=88)!
    const isUrgentlySleepy = (isNight && sleepVal >= 45) || (sleepVal >= 72 && (!isUrgentlyHungry || sleepVal >= 88));

    const triggerStr = String(trigger || '');
    const isDragonAlert = /dragon/i.test(triggerStr) || Boolean(worldContext?.dragonAirborne);
    const isVisitorArrived = /just opened .* and walked right inside/i.test(triggerStr);
    const isUnusualScene = /cold night air|gone dark and cold|unusual/i.test(triggerStr);
    const isNeighborDistress = /visibly gaunt|drooping with exhaustion|heavy-hearted/i.test(triggerStr);

    let situationalDirective = '';
    if (isDragonAlert) {
      situationalDirective = `🐉 CRITICAL DRAGON OVERHEAD REACTION: A massive fire-breathing dragon just roared/swept over Whiterun!
- You MUST NOT brush this off or choose "neutral" (舍受)! Classify vedana_tone as "unpleasant" (alarm/dread/tension) or "pleasant" (fierce awe), shift mood_shift strongly (calmness_delta <= -12), and react like a REAL Nord facing a living dragon!
- If anyone is nearby, shout a short alarmed remark or warning in "speech".
- Choose goal_mode="NEW_GOAL" with a realistic reaction: guards/Jarl hurry to keep_overlook, city_gate_post, or keep_war_table to assess defense; townsfolk duck into tavern_bar, blossoming_temple, jorrvaskr_hall, or check home/warn neighbors!`;
    } else if (isVisitorArrived) {
      situationalDirective = `🚪 VISITOR JUST WALKED THROUGH THE DOOR: Someone just physically opened the door and entered! Acknowledge them directly by name & role in your thought and speak a natural greeting (especially if Jarl Balgruuf himself walked in!). Never ignore someone entering your hall/shop!`;
    } else if (isUnusualScene) {
      situationalDirective = `⚠️ UNUSUAL PHYSICAL SCENE NOTICED: ${triggerStr} React naturally to this draft/darkness in your thought and emotional shift (unpleasant chill/annoyance -> relief after fixing it).`;
    } else if (isNeighborDistress) {
      situationalDirective = `❤️ NEIGHBOR IN VISIBLE DISTRESS: ${triggerStr} Notice their condition immediately, feel genuine empathy (warmth_delta > 0), speak warmly to them right now, and offer food/rest or a kind word!`;
    }

    const recentRupa = (st.recentThoughts || [])
      .map((t) => t.rupa_sense)
      .filter(Boolean)
      .slice(0, 2);
    const rupaAntiRepeat = recentRupa.length
      ? `AVOID REPEATING YOUR PREVIOUS VISUAL OPENINGS: [${recentRupa.map((r) => `"${r.slice(0, 65)}"`).join(' | ')}] — start with a fresh sensory detail (sound, smell, temperature, lighting, hands, faces, or architecture)!`
      : '';

    const myHomeBed = getEffectiveHomeBed(agentId, st);
    const hasInnKey = Array.isArray(st.keys) && (st.keys.includes(INN_KEY_NAME) || st.keys.includes('Wayside Inn Master Key'));
    const hasHearthPass = st.hearthPaidDay === (worldState.day || 1);
    const isHomelessNow = !prof.housed && !(agentId === 'soren' && Array.isArray(st.keys) && st.keys.includes('Foreclosed Cottage Key'));

    // Physical Exhaustion / Starvation Collapse Detection!
    // Housed citizens who are merely sleepy at bedtime (>=20:00) go home to bed; they do NOT collapse on the cobbles!
    const wasCollapsed = Boolean(st.collapsed);
    const canRetireToOwnBed = !isHomelessNow && Boolean(myHomeBed) && (hour >= 20.0 || hour < 6.0);
    const isStarvationCollapse = hungerVal >= 92 && edibleCarried.length === 0;
    const isExhaustionCollapse = sleepVal >= 94 && !canRetireToOwnBed;
    const isCollapsedNow = isStarvationCollapse || isExhaustionCollapse;
    st.collapsed = isCollapsedNow;
    if (isCollapsedNow && !wasCollapsed) {
      st.timesCollapsed = (st.timesCollapsed || 0) + 1;
      appendBeingLog(agentId, 'physical_collapse', { timeLabel, hunger: hungerVal, sleepiness: sleepVal, gold: st.gold });
    }

    const seesCollapsedNeighbor = (nearbyPeople || []).some((p) => /COLLAPSED/i.test(p));
    if (seesCollapsedNeighbor && !situationalDirective) {
      situationalDirective = `🆘 COLLAPSED NEIGHBOR IN FRONT OF YOU: Someone nearby has physically collapsed on the stones from severe hunger or exhaustion and CANNOT work! Notice their plight immediately! As ${prof.name}, feel authentic empathy or inner conflict — if you carry food ("give_item"), coin ("give_gold"), or a key ("give_key"), decide honestly whether to help revive them right now!`;
    }

    // Dynamic Supply-Chain & Live Buy-Order Awareness!
    const supplyLines = [];
    // 1. Check if this citizen is carrying an item wanted by an open Standing Buy-Order right now
    for (const ord of STANDING_BUY_ORDERS) {
      if (ord.buyerId === agentId) continue;
      const bSt = worldState.agents[ord.buyerId];
      if (!bSt || bSt.gold < ord.price) continue;
      const bHas = bSt.inventory.filter((x) => x === ord.item).length;
      if (bHas < ord.maxStock && st.inventory.includes(ord.item)) {
        supplyLines.push(`💰 DELIVER NOW: You carry [${ord.item}]! Go to ${ord.target} to sell automatically to ${TOWNSFOLK_PROFILES[ord.buyerId]?.name} for +${ord.price}g!`);
      }
    }
    // 2. Check if this citizen's own shop recipe is missing raw inputs right now
    const myRecipeEntry = Object.entries(CRAFT_RECIPES).find(([, r]) => r.owner === agentId);
    if (myRecipeEntry) {
      const [recTarget, rec] = myRecipeEntry;
      const missing = [];
      if (Array.isArray(rec.inputs)) {
        for (const req of rec.inputs) {
          if (!st.inventory.includes(req)) missing.push(req);
        }
      } else if (Array.isArray(rec.inputsAnyOf)) {
        for (const group of rec.inputsAnyOf) {
          if (!group.some((opt) => st.inventory.includes(opt))) missing.push(group.join(' or '));
        }
      }
      if (missing.length > 0) {
        const gatherHints = [];
        if (missing.some((m) => /Firewood/i.test(m))) gatherHints.push(`woods_camp (Firewood: ${worldState.resources?.eastern_wood?.count ?? 0}/${worldState.resources?.eastern_wood?.max ?? 4})`);
        if (missing.some((m) => /Wheat/i.test(m))) gatherHints.push(`wheat_field (Wheat: ${worldState.resources?.wheat_harvest?.count ?? 0}/${worldState.resources?.wheat_harvest?.max ?? 4})`);
        if (missing.some((m) => /Trout|Venison/i.test(m))) gatherHints.push(`fishing_pier (Trout: ${worldState.resources?.river_fish?.count ?? 0}/${worldState.resources?.river_fish?.max ?? 3}) or outer_watchtower (Venison: ${worldState.resources?.wild_game?.count ?? 0}/${worldState.resources?.wild_game?.max ?? 2})`);
        if (missing.some((m) => /Herbs/i.test(m))) gatherHints.push(`standing_stones (Herbs: ${worldState.resources?.wild_herbs?.count ?? 0}/${worldState.resources?.wild_herbs?.max ?? 4})`);
        supplyLines.push(`⚠️ SHOP SUPPLY SHORTAGE (${recTarget}): Cannot craft until you get [${missing.join(' + ')}]! Go gather them yourself at [${gatherHints.join(', ')}] OR buy them from neighbors!`);
      } else {
        supplyLines.push(`✅ SHOP READY (${recTarget}): You hold all raw inputs to craft ${rec.outputCount}x ${rec.outputItem} right now!`);
      }
    }
    // 3. Open gathering cash bounties (for homeless, low-coin, or anyone wanting income!)
    if (isHomelessNow || st.gold <= 14) {
      const bounties = [];
      if ((worldState.resources?.eastern_wood?.count ?? 0) > 0) bounties.push(`woods_camp -> Firewood (+3g at market_bakery/tavern_bar/blacksmith_forge)`);
      if ((worldState.resources?.wheat_harvest?.count ?? 0) > 0) bounties.push(`wheat_field -> Wheat Bundle (+4g at market_bakery)`);
      if ((worldState.resources?.river_fish?.count ?? 0) > 0) bounties.push(`fishing_pier -> River Trout (+5g at tavern_bar, or roast & eat!)`);
      if ((worldState.resources?.wild_herbs?.count ?? 0) > 0) bounties.push(`standing_stones -> Mountain Herbs (+4g at tavern_bar)`);
      if (bounties.length > 0) {
        supplyLines.push(`🪓 LIVE CASH GATHERING BOUNTIES: ${bounties.slice(0, 3).join(' | ')}`);
      }
    }
    // 4. Caravan export hint if carrying craftable exports on Caravan day
    if (worldState.caravan?.active && worldState.caravan.gold > 0) {
      const exportable = st.inventory.filter((it) => worldState.caravan.buying?.[it]);
      if (exportable.length > 0) {
        supplyLines.push(`🐪 CARAVAN EXPORT READY: Go to city_gate_post to sell [${exportable[0]}] to the Visiting Caravan for +${worldState.caravan.buying[exportable[0]]}g!`);
      }
    }

    const resourceSummary = Object.values(worldState.resources || {})
      .map((r) => `${r.label}: ${r.count}/${r.max}`)
      .join(' · ');
    const myDebtsText = Object.entries(st.debts || {})
      .filter(([, v]) => v > 0)
      .map(([cid, v]) => `${TOWNSFOLK_PROFILES[cid]?.name || cid}: ${v}g`)
      .join(', ') || 'none';
    const caravanBanner = [
      ...(worldState.caravan?.active && worldState.caravan.gold > 0
        ? [`🐪 CARAVAN AT CITY GATE TODAY (city_gate_post): Buying Iron Dagger (12g), Steel Horseshoe (8g), Healing Salve (7g), Timber Planks (6g) — ${worldState.caravan.gold}g left!`]
        : []),
      ...supplyLines,
    ].join('\n');

    let survivalImperative = '';
    if (isCollapsedNow) {
      survivalImperative = `🆘 PHYSICALLY COLLAPSED (Hunger ${hungerVal}/100, Sleepiness ${sleepVal}/100, Purse ${st.gold}g): Your body has given out! You CANNOT work, chop wood, or fish right now. You must slump/lie down at collapse_plaza (or where you are) and weakly appeal to any empathetic neighbor nearby for a crust of food or coin!`;
    } else if (isUrgentlySleepy) {
      if (!isHomelessNow && myHomeBed) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (SLEEP): It is late (${timeLabel}) and sleepiness is ${sleepVal}/100. Unlock your own home and go straight to ${myHomeBed}!`;
      } else if (hasInnKey) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (SLEEP — INN KEY HELD): Unlock The Wayside Inn (inn_bed) and sleep warmly until dawn!`;
      } else if (hasHearthPass) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (SLEEP — HEARTH MAT PAID): Go to tavern_hearth_bed inside Bannered Tavern for warm indoor sleep!`;
      } else if (st.gold >= INN_NIGHTLY_PRICE) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (HOMELESS SLEEP — ${st.gold}g): You can rent a private locked Wayside Inn room (${INN_NIGHTLY_PRICE}g -> {"type":"rent_inn"} + inn_bed) OR save coin with Freya's warm Tavern Hearth Straw Mat (${TAVERN_HEARTH_PRICE}g -> tavern_hearth_bed)!`;
      } else if (st.gold >= TAVERN_HEARTH_PRICE) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (HOMELESS SLEEP — ${st.gold}g): You cannot afford the ${INN_NIGHTLY_PRICE}g Wayside Inn, but you CAN afford Freya's warm ${TAVERN_HEARTH_PRICE}g Tavern Hearth Straw Mat (tavern_hearth_bed)!`;
      } else {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (HOMELESS & BROKE — ${st.gold}g): Cannot pay ${TAVERN_HEARTH_PRICE}g Hearth Mat or ${INN_NIGHTLY_PRICE}g Inn! Try asking Freya for a tab at tavern_hearth_bed, or endure cold rough outdoor sleep at rough_sleep_campfire / rough_sleep_plaza!`;
      }
    } else if (isUrgentlyHungry) {
      const astridInv = worldState.agents.astrid?.inventory || [];
      const freyaInv = worldState.agents.freya?.inventory || [];
      const inStockFood = [];
      if (agentId === 'balgruuf') inStockFood.push('keep_feast_hall (own royal kitchen)');
      if (astridInv.includes('Mountain Apples') && agentId !== 'astrid') inStockFood.push('market_produce (3g Apples IN STOCK)');
      if (astridInv.includes('Hearth Bread') && agentId !== 'astrid') inStockFood.push('market_bakery (4g Bread IN STOCK)');
      if (freyaInv.includes('Venison Stew') && agentId !== 'freya') inStockFood.push('tavern_firepit (5g Stew IN STOCK) or tavern_bar (6g Stew IN STOCK)');
      const fishLeft = worldState.resources?.river_fish?.count ?? 0;

      if (edibleCarried.length > 0) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (HUNGER ${hungerVal}/100): You carry real food [${edibleCarried.join(', ')}] — IMMEDIATELY use economy_action {"type":"eat_item","item":"${edibleCarried[0]}"}!`;
      } else if (agentId === 'astrid' && !astridInv.includes('Hearth Bread') && !astridInv.includes('Mountain Apples')) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (HUNGER ${hungerVal}/100 — YOUR STALLS ARE EMPTY!): Restock fresh apples at market_produce (2x Apples right away!) OR gather wheat_field + woods_camp to bake 3x Hearth Bread, OR buy Stew at tavern_bar if Freya has stock!`;
      } else if (agentId === 'freya' && !freyaInv.includes('Venison Stew')) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (HUNGER ${hungerVal}/100 — YOUR TAVERN POT IS EMPTY!): Go to fishing_pier (White River Trout: ${fishLeft}/3 left — catch & roast immediately OR cook 2x Stew with Firewood!), OR buy Bread/Apples at market_bakery / market_produce if in stock!`;
      } else if (st.gold >= 3 && inStockFood.length > 0) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (HUNGER ${hungerVal}/100, Purse ${st.gold}g): Go buy IN-STOCK food right now: ${inStockFood.join(' | ')}! (Do NOT visit sold-out stalls!)`;
      } else if (inStockFood.length === 0) {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (HUNGER ${hungerVal}/100 — ALL TOWN SHOPS SOLD OUT!): Do NOT walk into empty bakery/tavern! Go to fishing_pier (Trout: ${fishLeft}/3 left — catch & roast a fresh trout right by the river!) OR gather wheat_field / woods_camp to resupply Astrid & Freya!`;
      } else {
        survivalImperative = `⚠️ IMMEDIATE BODILY IMPERATIVE (STARVING & PENNILESS — ${st.gold}g): Go to fishing_pier (Trout: ${fishLeft}/3 left — catch & roast food for FREE!), OR deliver carried supplies [${st.inventory.join(', ') || 'none'}], OR ask Astrid/Freya for a meal on credit tab (${inStockFood.join(', ')})!`;
      }
    }

    let conversationBlock = '';
    if (conv && !conv.ended) {
      const partnerName = isTalkingToPlayer ? PLAYER_PROFILE.name : (TOWNSFOLK_PROFILES[activePartnerId]?.name || activePartnerId);
      const partnerRole = isTalkingToPlayer ? PLAYER_PROFILE.role : (TOWNSFOLK_PROFILES[activePartnerId]?.role || 'Citizen');
      const partnerState = isTalkingToPlayer ? (worldState.player || defaultPlayerState()) : worldState.agents[activePartnerId];
      const partnerInv = partnerState?.inventory?.join(', ') || 'nothing visible';
      const transcriptLines = conv.transcript.length
        ? conv.transcript.map((t, idx) => `  Round ${idx + 1} · ${t.speakerName}: "${t.text}"`).join('\n')
        : '  (Opening round — greet them naturally, get to know them, share an idea, dream, trade, or question from your day!)';
      const shouldWrapSoon = !isTalkingToPlayer && conv.round >= conv.maxRounds - 1;
      conversationBlock = `
--- ACTIVE CONVERSATION WITH ${partnerName.toUpperCase()} (${partnerRole}) · Round ${conv.round}${isTalkingToPlayer ? '' : ` of ${conv.maxRounds}`} ---
Partner carries: [${partnerInv}] | Partner purse: ${partnerState?.gold ?? 0}g
Already traded this chat: [${[...conv.tradedItems].join(', ') || 'none'}]
Transcript so far:
${transcriptLines}
NATURAL HUMAN CONVERSATION RULES:
- NEVER repeat or paraphrase greetings, food offers, or points already said in earlier rounds!
${isTalkingToPlayer
  ? `- You are speaking face-to-face with The Traveler (partnerId: "player"), a cloaked visiting adventurer who came down from the Ancient Standing Stones!
- You MUST reply directly, naturally, and in character to what The Traveler just said or asked in "speech" (NEVER leave "speech" blank when they speak directly to you!).
- If they ask to buy, sell, or trade an item you or they carry, execute economy_action {"type":"trade_with","item":"<Exact Item>","direction":"sell" or "buy","partnerId":"player"} (or {"type":"give_item","item":"<Exact Item>","partnerId":"player"} if gifting).
- Update "impression_update" with {"personId":"player","note":"..."} to remember who The Traveler is and how they struck you!
- Keep "end_conversation": false unless The Traveler explicitly says farewell.`
  : `- Talk like real people getting to know each other: share ideas, ask about their work or life, react to what they just said, trade or generously share food ("give_item") if you want, or suggest meeting/working together somewhere (and if you genuinely agree to someone's idea, put that place into your own "plan"!).
- Update "impression_update" whenever you learn something new or feel your acquaintance with ${partnerName} grow!
${shouldWrapSoon
  ? `- THIS IS ROUND ${conv.round}/${conv.maxRounds}: Wrap up warmly, set "end_conversation": true, and choose your own next "NEW_GOAL"!`
  : `- Keep the exchange natural for 2–4 rounds; wrap up with "end_conversation": true once the chat reaches a natural close.`}`}`;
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

    const epistemicCheck = checkEpistemicMemoryGrounding(heardSpeech?.text || '', prof, st);
    const epistemicWarning = epistemicCheck.unknownNames.length > 0
      ? `🧠 SOURCE-MONITORING MEMORY MISS (DO NOT CONFABULATE!):
- The speaker just mentioned [${epistemicCheck.unknownNames.join(', ')}], who DOES NOT EXIST anywhere in your memory, life story, or Whiterun!
- STRICT RULE: You MUST NOT invent a fake person, apprentice, acquaintance, or backstory for "${epistemicCheck.unknownNames[0]}"!
- React like a real grounded human: register genuine surprise/confusion in "prediction_error" (异), think honestly in "sanna_thought" that the name rings no bell, and tell them plainly in "speech" that you do not know anyone named "${epistemicCheck.unknownNames[0]}" in Whiterun (asking who they mean or whether they mistook them for someone you actually know).`
      : '';

    const prompt = `You are ${prof.name} (age ${prof.age}, ${prof.role}), a real flesh-and-blood human being who has lived in Whiterun for years.
Your living mind operates as a unified **Global Workspace** weaving **Buddhist Psychology (色·受·想·行·识 & 触→受→爱/念)**, **Predictive Neuroscience (Expectation → Prediction Error)**, **Phenomenology (Husserl's Retention → Present → Protention & Merleau-Ponty's Embodied Self)**, and **Constructed Emotion & Theory of Mind**:
  1. **色 (Rūpa — Embodied Sensory & Interoceptive Contact / Phassa):** What your eyes, ears, skin, and body literally feel right now inside this real medieval Nordic world (stone, timber, smoke, wind, faces, muscle ache, pulse).
     - GROUNDED REALITY TESTING: You are ALWAYS physically inside Whiterun Hold, Skyrim—your familiar medieval hometown. NEVER break immersion with modern/3D words ("tablet", "stylized", "low-poly", "rectangular") and NEVER hallucinate disorientation ("Where am I?", "this isn't Whiterun", "strange room/village", "figure out where I am")! If looking closely at a wall, beam, or doorway, recognize it naturally as your familiar home, tavern, stables, or town stone!
  2. **Predictive Salience & Anicca (Expectation vs. Reality):** Compare what is happening right now against what your mind was just anticipating (*Protention*). Notice what *changed*, surprised you, stung, or subtly differed—your brain habituates to repeated lanterns/stones and only updates on what is alive and fresh!
  3. **受 (Vedanā — Authentic Hedonic Pulse & Constructed Emotion):** Classify \`vedana_tone\` HONESTLY—do NOT default comfortable or painful bodily feelings to "neutral"!
     - Use **"pleasant"** (乐受) whenever there is warmth, relief, easing tension, aroma of bread/stew, comfort of a friend arriving, satisfaction, sun on your skin, or quiet joy!
     - Use **"unpleasant"** (苦受) whenever there is shoulder/joint ache, biting chill, weariness, hunger, loneliness, worry, impatience, burden, or frustration!
     - Use **"neutral"** (舍受) ONLY when truly neither pleasant nor unpleasant (plain matter-of-fact observation).
  4. **想 & 觉 (Saññā + Paṭicca-samuppāda Fork — Taṇhā vs. Sati + Theory of Mind):**
     - \`sanna_thought\` is SILENT INNER THINKING in ${prof.name}'s unmistakable earthy voice—NEVER copy your spoken \`speech\` verbatim into \`sanna_thought\`, and NEVER use AI clichés!
     - Notice the fork after feeling (Vedanā): sometimes you get tugged by **Taṇhā / Upādāna** (stubborn pride, impatience, longing, cognitive dissonance between duty and exhaustion), and sometimes a flicker of **Sati (lucid self-awareness)** lets you catch your own habit or read what someone nearby is secretly feeling (**Theory of Mind**).
  5. **行 (Saṅkhāra — Volition & Protention):** A grounded in-world action (never use snake_case code IDs like "bed_alden" in \`goal_summary\`!) + what your mind subtly anticipates next.
  6. **识 (Viññāṇa — Fresh Conscious Imprint):** ONE brand-new memory imprint capturing what shifted or mattered *this* moment—STRICTLY FORBIDDEN to repeat or paraphrase your previous imprints!

HOUSING STATUS: ${isHomelessNow ? `⚠️ HOMELESS — NO HOUSE, NO HOME CHEST! (Wayside Inn costs ${INN_NIGHTLY_PRICE}g/night from Freya for a 1-night room key; otherwise you must sleep rough outdoors at rough_sleep_campfire or rough_sleep_plaza!)` : `HOUSED — ${prof.homeName} (Bed: ${myHomeBed} | Chest: ${prof.homeChest || 'none'})`}
KEYS ON YOUR BELT: [${(st.keys || []).join(', ') || 'NONE — you CANNOT unlock any private door or the Wayside Inn!'}]
REAL SCARCITY & LOCKED-DOOR RULES:
- LOCKED DOORS: Private cottages (Ulfrik's, Astrid's, the Foreclosed Cottage) and The Wayside Inn are ALWAYS LOCKED. Shops/Keep/Temple lock at night. You CANNOT enter a locked door without holding its exact key!
- ZERO EASY MONEY: Working at the forge, sawmill, woods, wheat fields, stables, or fishing pier pays 0g! Labor produces PHYSICAL GOODS ONLY. Gold NEVER appears from thin air—the ONLY way to gain gold is selling goods to a real citizen who has coin ("trade_with"), swapping items directly ("barter_with"), or receiving direct pay/charity ("give_gold") from another citizen's finite purse!
- PAID INN LODGING: Freya rents The Wayside Inn (inn_bed) for ${INN_NIGHTLY_PRICE}g/night via {"type":"rent_inn"} (or Freya can compassionately grant a key via {"type":"give_key","partnerId":"...","item":"Wayside Inn Room Key"}).
- PERSONALITY & ECONOMIC CHOICES: If you have coin/food and see a broke, hungry, or homeless neighbor, you may trade fairly, barter goods for food, pay them for real work ("give_gold"), gift food ("give_item"), share a key ("give_key"), OR guard your own purse—act naturally as ${prof.name}!
DAILY RHYTHM: ${prof.dailyRhythm || ''}
LIFE STORY: ${prof.lifeStory}
PERSONALITY & VOICE: ${prof.personality}
RELATIONSHIPS IN WHITERUN: ${prof.relationships || ''}
PRIVATE SECRET / UNSPOKEN WEIGHT: ${prof.privateSecret || ''}
DEEP HOPES & FEARS: ${prof.hopesAndFears}

--- GLOBAL WORKSPACE: STREAM OF CONTINUITY (HUSSERL RETENTION → PRESENT → PROTENTION) ---
- Embodied Spatial Ownership (Merleau-Ponty Core Self): ${embodiedAnchor}
- Bodily Interoception & Circadian Tone (Damasio Somatic Markers): ${somaticCue}
- Lingering Emotional Weather (心境 · Cetasika): ${describeEmotionalState(st.emotionalState)}
- Active Mental Thread (Retention — what was just on your mind): "${wm.activeThread || 'Starting the day'}"${(wm.threadAge || 0) >= 3 ? ' (Note: you have dwelled on this same thread for a while—either act decisively now or let it go and shift focus!)' : ''}
- Prior Subconscious Expectation (Protention — what you anticipated): "${wm.expectation || 'The usual rhythm of Whiterun'}"${wm.unresolvedTension ? `\n- Unresolved Inner Tension / Cognitive Dissonance: "${wm.unresolvedTension}"` : ''}${st.gold <= 12 ? `\n- Financial Scarcity Pressure: Your purse is dangerously low (${st.gold}g${isHomelessNow ? `, and you are HOMELESS needing ${INN_NIGHTLY_PRICE}g for the Inn!` : ''}) — remember work pays 0g directly, so you MUST trade/barter goods with neighbors who have gold or negotiate pay!` : ''}

--- HIPPOCAMPAL ASSOCIATIVE RECALL (CUED BY THIS PLACE, PEOPLE & MOOD) ---
${cuedMems.map((m, i) => `${i + 1}. ${m}`).join('\n')}

--- LAST NIGHT'S SLEEP / DREAM RESIDUE ---
${lastDream}

--- RECENT EPISODIC STREAM (TODAY) ---
${recentMems.map((m, i) => `${i + 1}. ${m}`).join('\n')}

--- PERSONAL IMPRESSIONS OF NEIGHBORS & ACQUAINTANCES (识) ---
${impressionsText}

--- CURRENT REALITY (色 · Day ${worldState.day}, ${timeLabel}) ---
- EXACT CLOCK RIGHT NOW: ${timeLabel} (Day ${worldState.day} — match greetings to this exact clock; never invent multi-day counts!)
- Time-of-Day Rhythm: ${timeOfDayPhase}
- Where You Are Right Now: ${locationLabel}
- Recently Visited (avoid repeating immediately!): [${(st.recentTargets || []).slice(-4).join(' → ') || 'just started the day'}]
- Trigger (Salience Network): ${trigger || 'continuous awareness check'}
- Purse: ${st.gold}g | Personal Debts Owed: [${myDebtsText}] | Keys: [${(st.keys || []).join(', ') || 'NONE'}] | Carrying: [${st.inventory.join(', ') || 'empty'}] | Edible Food: [${edibleCarried.join(', ') || 'NONE'}]
- Home Chest (${prof.homeChest || 'NONE — homeless'}): [${st.homeStorage.join(', ') || 'empty'}]
- Shelter History: Inn(${INN_NIGHTLY_PRICE}g): ${st.nightsAtInn || 0} | Hearth Mat(${TAVERN_HEARTH_PRICE}g): ${st.nightsAtHearth || 0} | Rough Outdoors: ${st.nightsSleptRough || 0} | Collapses: ${st.timesCollapsed || 0}
- Live Nature Resource Pools (finite & slow to regrow!): ${resourceSummary}
- Standing Town Buy-Orders (instant coin on delivery!): market_bakery buys Wheat Bundle (4g) & Firewood (3g) | tavern_bar buys River Trout (5g), Raw Venison (6g), Firewood (3g), Mountain Herbs (4g) | blacksmith_forge buys Firewood (3g) & Healing Salve (7g) | jarl_throne buys Timber Planks (5g) & Steel Horseshoe (8g) | Hold Contracts: Alden Gate/Watchtower (5g/day), Soren Blossoming Temple (4g/day)${caravanBanner ? `\n- ${caravanBanner}` : ''}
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
- Live World Conditions: Dragon=${worldContext?.dragonStatus || 'Perched on northern peak'}${worldContext?.openDoorsNearby?.length ? ` | Open Doors Nearby: ${worldContext.openDoorsNearby.join(', ')}` : ''}${worldContext?.darkBraziersNearby?.length ? ` | Dark Braziers Nearby: ${worldContext.darkBraziersNearby.join(', ')}` : ''}
- Nearby People: ${nearbyPurses}
- Nearby Physical Objects (you can perceive, react to, or interact with via "object_action"): ${(nearbyObjects || []).join(' | ') || 'None close at hand.'}
${epistemicWarning ? `\n${epistemicWarning}\n` : ''}${situationalDirective ? `\n${situationalDirective}\n` : ''}${rupaAntiRepeat ? `- Fresh Sensory Variety: ${rupaAntiRepeat}\n` : ''}${recentImprints.length ? `- FORBIDDEN REPEATED 识 IMPRINTS (Sensory Habituation — DO NOT reuse or paraphrase these!): [${recentImprints.map((x) => `"${x.slice(0, 68)}"`).join(' | ')}]\n` : ''}${conversationBlock}
- Noticeboard (background town info — only visit town_noticeboard if you actually want to post a note!): ${notesText}

--- GROUNDED LIVING RULES ---
1. RESPECT BODILY NEEDS IMMEDIATELY: When hungry (>=65), eat edible food you carry (ONLY Venison Stew, Hearth Bread, Mountain Apples, River Trout, Honeyed Mead — NEVER herbs or salves!) OR immediately go to tavern_firepit / tavern_bar / market_bakery for a meal! When sleepy at night, go straight to ${prof.homeBed}.
2. CUSTOMER VS WORKER: Visiting someone else's tavern_bar, tavern_firepit, or market_bakery buys a meal/drink as a customer—great for relaxing & eating!
3. REAL HUMAN CONVERSATIONS & THEORY OF MIND: Only speak if someone is actually near you (<8m) or in an ACTIVE CONVERSATION. Don't just echo agreement—react to what they *didn't* say, bring up your own active thread, gently disagree or tease, share food ("give_item") or trade ("trade_with") when natural, or suggest meeting/working together!
4. STRICT MEMORY GROUNDING (Source Monitoring — NEVER Confabulate!): The ONLY living people in Whiterun are Jarl Balgruuf, Ulfrik, Astrid, Alden, Soren, Freya, and The Traveler (plus anyone explicitly named in YOUR own Life Story or Memories above). NEVER invent fictional people, apprentices, neighbors, or fake past events! If someone asks about a name or event absent from your memories above, be honestly puzzled and say you don't know them.
5. VALID TARGETS: Use [${VALID_SMART_TARGETS.join(', ')}] with action "goto_and_use", OR another person [ulfrik, astrid, alden, soren, freya, balgruuf] (not yourself) with action "chat_with". Never visit another person's bed or chest. Keep duration_sec between 16 and 28 for work/meals/resting.

OUTPUT STRICTLY VALID JSON:
{
  "rupa_sense": "1 vivid in-world sentence: what your eyes, ears, and body literally perceive right now (NEVER 3D artifacts, NEVER mistake your own home/town for an unfamiliar place) (色).",
  "prediction_error": "Short crisp phrase (5-14 words): what surprised you, shifted, or differed from your prior expectation—or 'Steady and as expected' if quiet.",
  "vedana_tone": "pleasant OR unpleasant OR neutral (pick ONE single word — use pleasant/unpleasant freely when genuinely felt!)",
  "vedana_feeling": "1 short embodied sentence: your immediate felt sensation & hedonic tone arising in the body (受).",
  "mood_shift": { "valence_delta": 0, "calmness_delta": 0, "warmth_delta": 0, "craving_delta": 0, "mood_label": "2-3 word nuanced mood (e.g. 'Wry & Guarded', 'Weary yet Proud', 'Restless & Hungry')", "mood_reason": "concise reason (4-9 words)" },
  "sati_awareness": "1 brief candid metacognitive note (8-18 words): catching your own craving/habit/dissonance (Sati vs Taṇhā) OR inferring a nearby person's unspoken state (Theory of Mind).",
  "sanna_thought": "1-2 deeply human, concrete sentences in ${prof.name}'s authentic voice—carrying your active thread forward with zero AI clichés! (想).",
  "active_thread": "Short phrase (5-12 words): the living thought or subtle question now lingering in your working memory.",
  "next_expectation": "Short phrase (5-12 words): what your mind now anticipates or braces for next (Protention).",
  "vinnana_imprint": "1 crisp BRAND-NEW lived-experience memory sentence capturing what changed or mattered THIS moment (MUST differ completely from prior imprints!) (识).",
  "emotion": "one single word: content, focused, hungry, weary, warm, curious, reflective, wistful, cheerful, restless, proud, or serene",
  "goal_mode": "KEEP | PAUSE_FOR_CHAT | NEW_GOAL",
  "goal_summary": "Natural in-world intention (4-8 words, e.g. 'Hammer out horseshoes for the stables') (行)",
  "speech": "Natural everyday spoken line ONLY if conversing with someone right next to you, else \"\"",
  "end_conversation": false,
  "economy_action": { "type": "none | buy | trade_with | barter_with | give_item | give_gold | give_key | rent_inn | store_at_home | retrieve_from_home | craft | gather | fish | chop_wood | eat_item", "item": "exact item or key name or empty", "wanted_item": "optional item wanted in barter_with", "direction": "buy | sell | empty", "amount": 5, "partnerId": "partner id if trade_with, barter_with, give_item, give_gold, or give_key" },
  "object_action": { "objectId": "optional nearby physical object id (or empty)", "action": "none | toggle_light | play_music | use | pick_up | write_entry", "text": "optional short journal entry if write_entry" },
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
    let decision;
    try {
      decision = await generateJsonWithRetry(parts, 15000, 'sanna_thought');
    } catch (llmErr) {
      console.warn(`[Think ${agentId} fallback]: ${llmErr.message}`);
      const fallbackTarget = isDragonAlert
        ? (agentId === 'balgruuf' || agentId === 'alden' ? 'keep_overlook' : 'tavern_bar')
        : (isUrgentlySleepy
          ? (myHomeBed || (st.gold >= INN_NIGHTLY_PRICE ? INN_BED_TARGET : 'rough_sleep_campfire'))
          : prof.workplace);
      decision = {
        rupa_sense: `The crisp Whiterun air surrounds me near ${locationLabel}.`,
        vedana_tone: isDragonAlert ? 'unpleasant' : 'neutral',
        vedana_feeling: isDragonAlert ? 'My heart pounds at the dragon’s shadow over Whiterun.' : 'A quiet, steady focus settles in my chest.',
        mood_shift: { valence_delta: isDragonAlert ? -12 : 0, calmness_delta: isDragonAlert ? -14 : 2, warmth_delta: 0, craving_delta: 0, mood_label: isDragonAlert ? 'Alert & Shaken' : (st.emotionalState?.mood || 'Steady'), mood_reason: isDragonAlert ? 'Dragon overhead' : 'Settling back into routine' },
        sanna_thought: isDragonAlert ? 'That dragon is far too close—I need to get somewhere safe or help keep watch!' : 'Best keep my feet moving and tend to what matters today.',
        vinnana_imprint: isDragonAlert ? 'Caught my breath as the dragon passed over Whiterun.' : `Paused a moment near ${locationLabel} to gather my thoughts.`,
        emotion: isDragonAlert ? 'uneasy' : 'focused',
        goal_mode: 'NEW_GOAL',
        goal_summary: isDragonAlert ? 'Take cover and watch the skies' : `Tend to ${fallbackTarget.replace(/_/g, ' ')}`,
        speech: isDragonAlert ? 'Dragon in the sky—take cover!' : '',
        end_conversation: true,
        economy_action: { type: 'none', item: '', direction: '', partnerId: '' },
        note_to_post: '',
        plan: [{ action: 'goto_and_use', target: fallbackTarget, duration_sec: 18 }],
        impression_update: { personId: '', note: '' },
      };
    }
    const latencyMs = Date.now() - t0;

    // Map Five Aggregates cleanly + maintain legacy aliases for UI/log compatibility
    decision.visual_observation = decision.rupa_sense || decision.visual_observation || '';
    decision.inner_thought = decision.sanna_thought || decision.inner_thought || '';
    const rawTone = String(decision.vedana_tone || '').toLowerCase();
    decision.vedana_tone = rawTone.includes('unpleasant') ? 'unpleasant' : rawTone.includes('pleasant') ? 'pleasant' : 'neutral';
    // Vedanā somatic alignment: don't mislabel clear bodily ache/chill/hunger or clear warmth/comfort/relief as "neutral"!
    if (decision.vedana_tone === 'neutral' && decision.vedana_feeling) {
      const vf = decision.vedana_feeling.toLowerCase();
      const unpMatch = /\b(ache|aches|aching|weariness|weary|exhaust|chill|biting|cold creeps|knot|growl|stiff|pain|heavy|dread|unease|tense|sharp|hungry|tired|strain)\b/.test(vf);
      const plsMatch = /\b(warmth|warm glow|comfort|relief|loosens|welcome|pleasant|ease|savory|refresh|delight|content|satisfaction|joy|reassur)\b/.test(vf);
      if (unpMatch && !plsMatch) decision.vedana_tone = 'unpleasant';
      else if (plsMatch && !unpMatch) decision.vedana_tone = 'pleasant';
    }
    if (decision.emotion && decision.emotion.includes('|')) {
      decision.emotion = decision.emotion.split('|')[0].trim();
    }
    // Reality-Testing Guard: never let a visual glitch trap a citizen in a multi-hour "Where am I?" delusion spiral!
    if (DISORIENTATION_RE.test(decision.goal_summary || '')) {
      decision.goal_summary = `Gather bearings and continue rounds in ${locationLabel.split(' in ')[1] || 'Whiterun'}`;
    }

    const validPeople = Object.keys(TOWNSFOLK_PROFILES).filter((id) => id !== agentId);
    decision.plan = Array.isArray(decision.plan)
      ? decision.plan
          .filter((s) => {
            if (!s || !s.target) return false;
            if (s.target.startsWith('bed_') && s.target !== myHomeBed) return false;
            if (s.target.startsWith('chest_') && s.target !== prof.homeChest) return false;
            return VALID_SMART_TARGETS.includes(s.target) || validPeople.includes(s.target);
          })
          .map((s) => {
            const isPerson = validPeople.includes(s.target);
            const action = isPerson ? 'chat_with' : 'goto_and_use';
            const rawDur = Number(s.duration_sec) || 20;
            const isBed = s.target.startsWith('bed_') || s.target === INN_BED_TARGET || s.target.startsWith('rough_sleep_');
            const clamped = isBed ? Math.min(36, Math.max(24, rawDur)) : Math.min(28, Math.max(14, rawDur));
            return { ...s, action, duration_sec: clamped };
          })
          .slice(0, 3)
      : [];

    // Execute economy action BEFORE checking urgent hunger/sleep survival guards
    const { logMsg: econLogMsg, hungerRestored: econHunger } = executeEconomyAction(agentId, decision.economy_action, timeLabel, locationLabel, conv, hungerVal);
    let objActionRes = null;
    if (decision.object_action?.objectId && decision.object_action?.action && decision.object_action.action !== 'none') {
      objActionRes = executeWorldObjectAction({
        actorId: agentId,
        objectId: decision.object_action.objectId,
        action: decision.object_action.action,
        payload: { text: decision.object_action.text || '' },
        timeLabel,
      });
    }
    const hungerRestored = econHunger + (objActionRes?.hungerRestored || 0);

    // HARD BIOLOGICAL SURVIVAL & COLLAPSE GUARD (受 → 行):
    const effectiveHunger = Math.max(0, hungerVal - hungerRestored);
    const edibleAfter = st.inventory.filter((it) => EDIBLE_ITEMS[it]);
    const stillCollapsed = (effectiveHunger >= 92 && edibleAfter.length === 0) || (sleepVal >= 94 && !canRetireToOwnBed);
    st.collapsed = stillCollapsed;
    const foodTargets = ['tavern_firepit', 'tavern_bar', 'market_bakery', 'market_produce', 'keep_feast_hall'];
    const headingToFood = decision.plan.some((s) => foodTargets.includes(s.target));
    const headingToTradeOrFish = decision.plan.some((s) => validPeople.includes(s.target) || s.target === 'fishing_pier' || s.target === 'woods_camp' || s.target === 'standing_stones' || s.target === 'wheat_field');
    const refreshedHomeBed = getEffectiveHomeBed(agentId, st);
    const refreshedInnKey = Array.isArray(st.keys) && (st.keys.includes(INN_KEY_NAME) || st.keys.includes('Wayside Inn Master Key'));
    const headingToSleep = decision.plan.some((s) => s.target === refreshedHomeBed || s.target === INN_BED_TARGET || s.target === HEARTH_BED_TARGET || s.target.startsWith('rough_sleep_') || s.target === 'collapse_plaza');

    if (stillCollapsed && !isNight && !headingToFood && !headingToSleep) {
      // PHYSICALLY INCAPACITATED: Cannot chop wood or patrol — slumps in Market Square hoping for empathy!
      decision.goal_mode = 'NEW_GOAL';
      decision.goal_summary = 'Collapsed on the stones from exhaustion and hunger, hoping a neighbor helps';
      decision.plan = [{ action: 'goto_and_use', target: 'collapse_plaza', duration_sec: 22 }];
      decision.end_conversation = false;
    } else if (!isDragonAlert && effectiveHunger >= 70 && !headingToFood && !headingToTradeOrFish && (!isNight || sleepVal < 85)) {
      const astridInvNow = worldState.agents.astrid?.inventory || [];
      const freyaInvNow = worldState.agents.freya?.inventory || [];
      const fishAvail = (worldState.resources?.river_fish?.count ?? 0) > 0;
      const wheatAvail = (worldState.resources?.wheat_harvest?.count ?? 0) > 0;
      const woodAvail = (worldState.resources?.eastern_wood?.count ?? 0) > 0;

      // Only steer citizens to shops that ACTUALLY have food in stock right now!
      const inStockAffordable = [];
      if (agentId === 'balgruuf') inStockAffordable.push('keep_feast_hall');
      if (st.gold >= 6 && freyaInvNow.includes('Venison Stew') && agentId !== 'freya') inStockAffordable.push('tavern_bar');
      if (st.gold >= 5 && freyaInvNow.includes('Venison Stew') && agentId !== 'freya') inStockAffordable.push('tavern_firepit');
      if (st.gold >= 4 && astridInvNow.includes('Hearth Bread') && agentId !== 'astrid') inStockAffordable.push('market_bakery');
      if (st.gold >= 3 && astridInvNow.includes('Mountain Apples') && agentId !== 'astrid') inStockAffordable.push('market_produce');

      if (agentId === 'astrid' && !astridInvNow.includes('Hearth Bread') && !astridInvNow.includes('Mountain Apples')) {
        const restockTgt = (astridInvNow.includes('Firewood') && wheatAvail) ? 'wheat_field' : 'market_produce';
        decision.goal_mode = 'NEW_GOAL';
        decision.goal_summary = restockTgt === 'wheat_field' ? 'Harvest Wheat Bundle to bake fresh Hearth Bread' : 'Restock Mountain Apples at Produce Stall';
        decision.plan = [{ action: 'goto_and_use', target: restockTgt, duration_sec: 16 }];
        decision.end_conversation = true;
      } else if (agentId === 'freya' && !freyaInvNow.includes('Venison Stew')) {
        const restockTgt = fishAvail ? 'fishing_pier' : (inStockAffordable[0] || (woodAvail ? 'woods_camp' : 'fishing_pier'));
        decision.goal_mode = 'NEW_GOAL';
        decision.goal_summary = restockTgt === 'fishing_pier' ? 'Catch fresh River Trout for stew and supper' : `Seek food at ${restockTgt.replace(/_/g, ' ')}`;
        decision.plan = [{ action: 'goto_and_use', target: restockTgt, duration_sec: 16 }];
        decision.end_conversation = true;
      } else if (inStockAffordable.length > 0) {
        const pick = inStockAffordable[Math.floor(Math.random() * Math.min(2, inStockAffordable.length))];
        decision.goal_mode = 'NEW_GOAL';
        decision.goal_summary = `Buy in-stock food at ${pick.replace(/_/g, ' ')}`;
        decision.plan = [{ action: 'goto_and_use', target: pick, duration_sec: 14 }];
        decision.end_conversation = true;
      } else {
        // Shops are SOLD OUT or citizen has <3g -> deliver raw goods, catch & roast River Trout, or harvest Wheat/Wood!
        const deliverable = STANDING_BUY_ORDERS.find((o) => o.buyerId !== agentId && st.inventory.includes(o.item) && (worldState.agents[o.buyerId]?.gold ?? 0) >= o.price);
        if (deliverable && st.gold < 4) {
          decision.goal_mode = 'NEW_GOAL';
          decision.goal_summary = `Deliver ${deliverable.item} to ${TOWNSFOLK_PROFILES[deliverable.buyerId]?.name} for ${deliverable.price}g`;
          decision.plan = [{ action: 'goto_and_use', target: deliverable.target, duration_sec: 14 }];
        } else {
          const fallbackWork = fishAvail ? 'fishing_pier' : (wheatAvail ? 'wheat_field' : (woodAvail ? 'woods_camp' : (agentId === 'astrid' ? 'freya' : 'astrid')));
          decision.goal_mode = 'NEW_GOAL';
          decision.goal_summary = fallbackWork === 'fishing_pier' ? 'Fish and roast River Trout by the river'
            : fallbackWork === 'wheat_field' ? 'Harvest Wheat Bundle to supply the bakery'
            : fallbackWork === 'woods_camp' ? 'Chop Firewood to sell for 3g'
            : `Ask ${TOWNSFOLK_PROFILES[fallbackWork]?.name} for food or help`;
          decision.plan = [{ action: validPeople.includes(fallbackWork) ? 'chat_with' : 'goto_and_use', target: fallbackWork, duration_sec: 18 }];
        }
        decision.end_conversation = true;
      }
    } else if (!isDragonAlert && isUrgentlySleepy && !headingToSleep && !headingToFood && (!isUrgentlyHungry || isNight || sleepVal >= 88)) {
      if (refreshedHomeBed && !isHomelessNow) {
        const homeShort = prof.homeName.split('(')[0].trim();
        decision.goal_mode = 'NEW_GOAL';
        decision.goal_summary = `Unlock ${homeShort} and sleep until dawn`;
        decision.plan = [{ action: 'goto_and_use', target: refreshedHomeBed, duration_sec: 28 }];
        decision.end_conversation = true;
      } else if (refreshedInnKey) {
        decision.goal_mode = 'NEW_GOAL';
        decision.goal_summary = 'Unlock The Wayside Inn and sleep warmly until dawn';
        decision.plan = [{ action: 'goto_and_use', target: INN_BED_TARGET, duration_sec: 28 }];
        decision.end_conversation = true;
      } else if (st.gold >= INN_NIGHTLY_PRICE + 4) {
        // Comfortable enough to splurge on the 8g Private Locked Wayside Inn Room (keeping >=4g for breakfast!)
        st.gold -= INN_NIGHTLY_PRICE;
        const innSt = worldState.agents[INN_OWNER_ID];
        if (innSt && agentId !== INN_OWNER_ID) innSt.gold += INN_NIGHTLY_PRICE;
        if (!Array.isArray(st.keys)) st.keys = [];
        if (!st.keys.includes(INN_KEY_NAME)) st.keys.push(INN_KEY_NAME);
        st.innPaidDay = worldState.day || 1;
        const rentLog = `${prof.name} paid Freya ${INN_NIGHTLY_PRICE}g for tonight's ${INN_KEY_NAME}`;
        worldState.economyLog.unshift({ time: timeLabel, text: rentLog });
        st.shortTermMemories.push(`[${timeLabel}] ${rentLog}. (Purse: ${st.gold}g)`);
        appendBeingLog(agentId, 'inn_rented', { timeLabel, price: INN_NIGHTLY_PRICE, gold: st.gold, logMsg: rentLog });
        console.log(`[🛏 Wayside Inn] ${rentLog} (Purse: ${st.gold}g)`);
        decision.goal_mode = 'NEW_GOAL';
        decision.goal_summary = 'Rent private Wayside Inn room (8g) and sleep warmly';
        decision.plan = [{ action: 'goto_and_use', target: INN_BED_TARGET, duration_sec: 28 }];
        decision.end_conversation = true;
      } else if (st.gold >= TAVERN_HEARTH_PRICE) {
        // Practical shelter choice: rent Freya's warm 3g Tavern Hearth Straw Mat!
        decision.goal_mode = 'NEW_GOAL';
        decision.goal_summary = 'Pay 3g for a warm Tavern Hearth Straw Mat at Bannered Tavern';
        decision.plan = [{ action: 'goto_and_use', target: HEARTH_BED_TARGET, duration_sec: 28 }];
        decision.end_conversation = true;
      } else {
        const roughSpot = agentId === 'alden' ? 'rough_sleep_campfire' : 'rough_sleep_plaza';
        decision.goal_mode = 'NEW_GOAL';
        decision.goal_summary = 'Sleep rough outdoors (cannot afford 3g Hearth Mat)';
        decision.plan = [{ action: 'goto_and_use', target: roughSpot, duration_sec: 28 }];
        decision.end_conversation = true;
      }
    }

    // Enforce authentic non-neutral reactivity during Dragon Alerts!
    if (isDragonAlert && decision.vedana_tone === 'neutral') {
      decision.vedana_tone = 'unpleasant';
    }

    // Server-side anti-repetition speech filter (never silence a direct reply to The Traveler!)
    if (!isTalkingToPlayer && decision.speech && isNearDuplicateSpeech(decision.speech, st.recentSpeeches)) {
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
    const updatedEmo = applyMoodShift(st, decision.mood_shift, decision.emotion, decision.vedana_feeling, prof);
    if (hungerRestored > 0) {
      updatedEmo.valence = clampNum(updatedEmo.valence + 8, -88, 86);
      updatedEmo.calmness = clampNum(updatedEmo.calmness + 4, 12, 88);
    }
    if (decision.speech && decision.speech.trim()) {
      updatedEmo.warmth = clampNum(updatedEmo.warmth + 3, 14, 90);
    }

    // Update Working Memory (Husserl Retention–Protention + Predictive Processing + Attentional Decay + Reality-Testing Hygiene!)
    if (decision.active_thread && String(decision.active_thread).trim() && !DISORIENTATION_RE.test(decision.active_thread)) {
      const nextThread = String(decision.active_thread).trim().slice(0, 110);
      if (isNearDuplicateText(nextThread, [wm.activeThread || ''])) {
        wm.threadAge = (wm.threadAge || 0) + 1;
      } else {
        wm.activeThread = nextThread;
        wm.threadAge = 0;
      }
    }
    if (decision.next_expectation && String(decision.next_expectation).trim() && !DISORIENTATION_RE.test(decision.next_expectation)) {
      wm.expectation = String(decision.next_expectation).trim().slice(0, 110);
    }
    if (decision.prediction_error && String(decision.prediction_error).trim() && !DISORIENTATION_RE.test(decision.prediction_error)) {
      wm.lastPredictionError = String(decision.prediction_error).trim().slice(0, 120);
    }
    if (decision.vedana_tone === 'unpleasant' && decision.sati_awareness && !DISORIENTATION_RE.test(decision.sati_awareness)) {
      wm.unresolvedTension = String(decision.sati_awareness).trim().slice(0, 120);
    } else if (decision.vedana_tone === 'pleasant' && hungerRestored > 0) {
      wm.unresolvedTension = '';
    }

    // 识 (Viññāṇa): Enforce Anicca (impermanence/novelty) — never store verbatim copy-pasted static imprints!
    let imprint = (decision.vinnana_imprint || decision.inner_thought || '').trim();
    if (isNearDuplicateText(imprint, wm.recentImprints || [])) {
      const freshBasis = (decision.prediction_error && !/matched|as expected|steady/i.test(decision.prediction_error))
        ? `${decision.prediction_error} near ${locationLabel}.`
        : `${(decision.sanna_thought || '').split(/[.!?]/)[0].trim()} (${locationLabel}).`;
      imprint = freshBasis.slice(0, 140);
      decision.vinnana_imprint = imprint;
    }
    if (!Array.isArray(wm.recentImprints)) wm.recentImprints = [];
    wm.recentImprints.push(imprint);
    if (wm.recentImprints.length > 6) wm.recentImprints.shift();

    st.shortTermMemories.push(
      `[${timeLabel} · 识] ${imprint}` +
      (decision.speech ? ` (Said: "${decision.speech}")` : '')
    );
    if (st.shortTermMemories.length > 20) st.shortTermMemories.shift();

    if (decision.impression_update?.personId && (TOWNSFOLK_PROFILES[decision.impression_update.personId] || decision.impression_update.personId === 'player') && decision.impression_update.note) {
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
      prediction_error: decision.prediction_error || '',
      vedana_tone: decision.vedana_tone,
      vedana_feeling: decision.vedana_feeling,
      sati_awareness: decision.sati_awareness || '',
      sanna_thought: decision.sanna_thought,
      active_thread: wm.activeThread,
      next_expectation: wm.expectation,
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
      prediction_error: decision.prediction_error || '',
      vedana_tone: decision.vedana_tone || 'neutral',
      vedana_feeling: decision.vedana_feeling,
      sati_awareness: decision.sati_awareness || '',
      emotionalState: { ...st.emotionalState },
      workingMemory: { activeThread: wm.activeThread, expectation: wm.expectation, unresolvedTension: wm.unresolvedTension },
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
      keys: st.keys || [],
      debts: st.debts || {},
      collapsed: Boolean(st.collapsed),
      housed: typeof st.housed === 'boolean' ? st.housed : Boolean(prof.housed),
      inventory: st.inventory,
      homeStorage: st.homeStorage,
      emotionalState: st.emotionalState,
      workingMemory: st.workingMemory || null,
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
      objects: worldState.objects,
      objectActionResult: objActionRes ? { message: objActionRes.message, soundEffect: objActionRes.soundEffect } : null,
      player: worldState.player || defaultPlayerState(),
      ...decision,
    });
  } catch (err) {
    console.error(`[Think ${agentId} Error]:`, err.message);
    res.status(500).json({ error: err.message });
  }
}

app.post('/api/whiterun/think', handleThinkRequest);

// Direct Traveler -> Citizen face-to-face dialogue endpoint (used by Godot 4 Play Mode [E] & Mind Inspector Say!)
app.post('/api/whiterun/player_speak', async (req, res) => {
  const {
    targetAgentId, playerText = '', timeLabel = '', district = 'Whiterun',
    hour, day, drives, emotionalState, nearbyPeople, eyeImageBase64,
    playerGold, playerInventory,
  } = req.body || {};
  const cleanText = String(playerText || '').trim();
  if (!targetAgentId || !TOWNSFOLK_PROFILES[targetAgentId]) {
    return res.status(400).json({ error: `Unknown citizen: ${targetAgentId}` });
  }
  if (!worldState.player) worldState.player = defaultPlayerState();
  if (typeof playerGold === 'number') worldState.player.gold = playerGold;
  if (Array.isArray(playerInventory)) worldState.player.inventory = [...playerInventory];

  const st = worldState.agents[targetAgentId];
  req.body = {
    agentId: targetAgentId,
    eyeImageBase64: eyeImageBase64 || null,
    trigger: `The Traveler walked right up face-to-face and said directly to you: "${cleanText}"`,
    timeLabel: timeLabel || `Day ${worldState.day || 1}`,
    hour: typeof hour === 'number' ? hour : (worldState.hour ?? 12.0),
    day: typeof day === 'number' ? day : (worldState.day || 1),
    drives: drives || st?.drives || { hunger: 30, sleepiness: 20, social: 40, duty: 50, curiosity: 40, boredom: 20 },
    emotionalState: emotionalState || st?.emotionalState,
    locationLabel: district,
    nearbyPeople: Array.isArray(nearbyPeople) ? nearbyPeople : [`The Traveler (player, Visiting Adventurer): 1.6m away, purse ${worldState.player.gold}g, speaking directly to you`],
    heardSpeech: { fromId: 'player', fromName: 'The Traveler', text: cleanText },
    chatPartnerId: 'player',
  };
  return handleThinkRequest(req, res);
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
    if (!st.workingMemory) st.workingMemory = defaultWorkingMemory(prof);
    const wm = st.workingMemory;
    // Associative Hippocampal & Mood-Congruent Recall for Default Mode Network (Menon Triple-Network Model)
    const cuedPool = retrieveCuedMemories(st, prof, { locationLabel, trigger: 'quiet idle rumination', workingMemory: wm }, 4);
    const sparkedMemory = cuedPool[Math.floor(Math.random() * Math.min(3, cuedPool.length))] || prof.coreMemories[0];

    const recentVisited = new Set((st.recentTargets || []).slice(-3));
    const personaPool = (prof.favoriteSpots || ['sacred_tree_plaza', 'blossoming_temple', 'tavern_firepit', 'fishing_pier', 'standing_stones', prof.homeChest])
      .filter((t) => !recentVisited.has(t));
    const otherPeople = Object.keys(TOWNSFOLK_PROFILES).filter((id) => id !== agentId);
    const candidateTargets = [...new Set([...personaPool, 'blossoming_temple', 'tavern_firepit', 'market_bakery', 'whiterun_stables', ...otherPeople])];

    const prompt = `You are the DEFAULT MODE NETWORK (spontaneous autobiographical mind-wandering, mentalizing/Theory-of-Mind, and future simulation — 想) of ${prof.name} (${prof.role}, age ${prof.age}) in Whiterun.
HOME: ${prof.homeName} (Chest keepsakes: [${st.homeStorage.join(', ')}])
DAILY RHYTHM: ${prof.dailyRhythm || ''}
LIFE STORY: ${prof.lifeStory}
PRIVATE SECRET / UNSPOKEN WEIGHT: ${prof.privateSecret || ''}
HOPES & FEARS: ${prof.hopesAndFears}

Right now (${timeLabel}), ${prof.name} has a quiet moment at ${locationLabel} (Purse: ${st.gold}g, Hunger: ${Math.round(drives?.hunger ?? 30)}/100, Curiosity: ${Math.round(drives?.curiosity ?? 45)}/100).
CURRENT EMOTIONAL WEATHER (心境): ${describeEmotionalState(st.emotionalState)}
ACTIVE MENTAL THREAD: "${wm.activeThread || 'Quiet pause'}"${wm.unresolvedTension ? `\nUNRESOLVED TENSION: "${wm.unresolvedTension}"` : ''}
A mood- and context-cued memory spontaneously surfaced in ${prof.pronoun || 'their'} mind:
  → "${sparkedMemory}"

Generate a deeply human, concrete inner rumination (2 sentences) in ${prof.name}'s authentic voice—NO generic AI poetry! Let it either revisit an unfinished tension, wonder about what a neighbor is really going through (Theory of Mind), or imagine a small concrete wish for later today.
About 60% of the time, this sparks a genuine desire matching ${prof.name}'s personality and the time of day—choose a fresh target from [${candidateTargets.join(', ')}] (avoiding [${[...recentVisited].join(', ') || 'none'}]), or "" if simply letting the thought pass while staying put.

OUTPUT STRICTLY VALID JSON:
{
  "recalled_memory": "${sparkedMemory.replace(/"/g, "'")}",
  "rumination": "2-sentence quiet, deeply personal stream-of-consciousness rumination in ${prof.name}'s voice.",
  "active_thread": "Short lingering thread (5-12 words) carried forward into working memory.",
  "emotion": "ONE single word (e.g. wistful, nostalgic, warm, curious, proud, uneasy, or serene)",
  "mood_shift": { "valence_delta": 0, "calmness_delta": 0, "warmth_delta": 0, "craving_delta": 0, "mood_label": "2-3 word lingering mood", "mood_reason": "concise reason (4-8 words)" },
  "spontaneous_urge": { "summary": "Natural human urge (4-8 words)", "target": "valid target or empty string" }
}`;

    const t0 = Date.now();
    const dmn = await generateJsonWithRetry([{ text: prompt }]);
    const latencyMs = Date.now() - t0;
    if (dmn.emotion && dmn.emotion.includes('|')) dmn.emotion = dmn.emotion.split('|')[0].trim();
    applyMoodShift(st, dmn.mood_shift, dmn.emotion, dmn.rumination?.slice(0, 80), prof);
    if (dmn.active_thread && String(dmn.active_thread).trim()) {
      wm.activeThread = String(dmn.active_thread).trim().slice(0, 110);
    }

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
    res.json({ mode: 'dmn', agentId, timeLabel, emotionalState: st.emotionalState, workingMemory: wm, ruminations: st.ruminations, ...dmn });
  } catch (err) {
    console.error(`[DMN ${agentId} Error]:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// 3. REM SLEEP DREAMING & MEMORY CONSOLIDATION!
// ---------------------------------------------------------------------------
async function handleSleepDream(req, res) {
  const { agentId, timeLabel, day, sleepLocation = '' } = req.body || {};
  const prof = TOWNSFOLK_PROFILES[agentId];
  const st = worldState.agents[agentId];
  if (!prof || !st) return res.status(400).json({ error: `Unknown being: ${agentId}` });

  const isHearthStay = sleepLocation === HEARTH_BED_TARGET || st.hearthPaidDay === (day || worldState.day);
  const isInnStay = sleepLocation === INN_BED_TARGET || (Array.isArray(st.keys) && st.keys.includes(INN_KEY_NAME));
  const isRoughSleep = !isHearthStay && !isInnStay && (
    /rough|campfire|plaza|outdoors|bench|collapse/i.test(sleepLocation)
    || (!prof.housed && !(Array.isArray(st.keys) && st.keys.includes('Foreclosed Cottage Key')))
  );

  if (isRoughSleep) st.nightsSleptRough = (st.nightsSleptRough || 0) + 1;
  else if (isInnStay) st.nightsAtInn = (st.nightsAtInn || 0) + 1;
  else if (isHearthStay) st.nightsAtHearth = (st.nightsAtHearth || 0) + 1;

  const whereText = isRoughSleep
    ? `outdoors in the cold night air (homeless — could not afford even the ${TAVERN_HEARTH_PRICE}g Tavern Hearth Mat)`
    : isInnStay
      ? `inside a private locked room at The Wayside Inn (paid ${INN_NIGHTLY_PRICE}g to Freya)`
      : isHearthStay
        ? `on a warm straw mat beside Freya's Bannered Tavern hearth (${TAVERN_HEARTH_PRICE}g/night)`
        : `in their own bed inside ${prof.homeName}`;

  try {
    const todaysEvents = st.shortTermMemories.filter((m) => !DISORIENTATION_RE.test(m)).slice(-12);
    const prevDreamTitles = (st.dreams || []).map((d) => d.title).filter(Boolean).slice(0, 5);
    const prompt = `${prof.name} (age ${prof.age}, ${prof.role}, Purse: ${st.gold}g) is asleep ${whereText} during the night (Day ${day || worldState.day}, ${timeLabel}).
LIFE STORY: ${prof.lifeStory}
HOPES & FEARS: ${prof.hopesAndFears}
FORBIDDEN REPEATED DREAM TITLES & MOTIFS (DO NOT reuse these titles OR repeat their main signature nouns like Compass/Lute/Fading Ink if already used recently!): [${prevDreamTitles.join(' | ') || 'none'}]
EXISTING LONG-TERM MEMORIES:
${st.longTermMemories.slice(-5).map((m, i) => `${i + 1}. ${m}`).join('\n')}

RAW EXPERIENCES FROM TODAY TO COMPACT & INTEGRATE:
${todaysEvents.map((m, i) => `${i + 1}. ${m}`).join('\n')}

Perform REM SLEEP HIPPOCAMPAL CONSOLIDATION & DREAMING (Hobson Activation-Synthesis + Stickgold NEXTUP):
1. PRIMARY PURPOSE: Condense today's actual lived events, economic struggles/trades, people met, conversations, and emotions into 1-2 crisp, durable first-person LONG-TERM MEMORIES worth keeping days from now.
2. Weave a fresh, vivid, symbolic FIRST-PERSON DREAM (2-3 sentences) rooted primarily in TODAY'S real people, places, and bodily state (${isRoughSleep ? 'shivering outdoors without shelter' : isInnStay ? 'warm relief inside the rented Inn room' : 'resting indoors'}).

OUTPUT STRICTLY VALID JSON:
{
  "dream_title": "Completely fresh 3-6 word dream title with NO reused nouns from forbidden titles",
  "dream_narrative": "2-3 sentence surreal, deeply personal FIRST-PERSON ('I...') dream integrating today's lived memories.",
  "condensed_memories": ["Durable first-person memory #1 from today", "Optional durable first-person memory #2"],
  "morning_mood": "ONE single word: rested, pensive, inspired, wistful, stiff, chilled, or determined"
}`;

    const t0 = Date.now();
    const dreamData = await generateJsonWithRetry([{ text: prompt }]);
    const latencyMs = Date.now() - t0;
    const cleanMood = String(dreamData.morning_mood || (isRoughSleep ? 'chilled' : 'rested')).split('|')[0].trim();

    const dreamEntry = {
      day: day || worldState.day,
      time: timeLabel,
      title: dreamData.dream_title || 'Whiterun Midnight Dream',
      summary: dreamData.dream_narrative || 'I dreamt of snowy peaks and warm hearth fire.',
      mood: cleanMood,
      sleptRough: isRoughSleep,
      sleptAtInn: isInnStay,
    };
    const intenseDay = isRoughSleep || todaysEvents.some((m) => /dragon|dread|terrified|roar|turned away|locked/i.test(m));
    const dreamRecalled = intenseDay || Math.random() < 0.35;
    dreamEntry.recalledOnWaking = dreamRecalled;
    st.lastRecalledDream = dreamRecalled ? dreamEntry : null;

    st.dreams.unshift(dreamEntry);
    if (st.dreams.length > 8) st.dreams.pop();
    st.workShiftsToday = 0;
    if (!isRoughSleep) st.collapsed = false;

    if (!st.emotionalState) st.emotionalState = defaultEmotionalState(prof);
    if (!st.workingMemory) st.workingMemory = defaultWorkingMemory(prof);
    const baseSleep = defaultEmotionalState(prof);
    if (isRoughSleep) {
      st.emotionalState.valence = clampNum(st.emotionalState.valence - 12, -84, 78);
      st.emotionalState.calmness = clampNum(st.emotionalState.calmness - 8, 16, 78);
      st.emotionalState.craving = clampNum(st.emotionalState.craving + 10, 18, 86);
    } else {
      st.emotionalState.calmness = clampNum(st.emotionalState.calmness + (baseSleep.calmness + 10 - st.emotionalState.calmness) * 0.45, 22, 84);
      st.emotionalState.craving = clampNum(st.emotionalState.craving + (baseSleep.craving - st.emotionalState.craving) * 0.45, 16, 82);
      st.emotionalState.warmth = clampNum(st.emotionalState.warmth + (baseSleep.warmth - st.emotionalState.warmth) * 0.30, 20, 86);
      if (dreamEntry.mood === 'inspired' || dreamEntry.mood === 'rested') {
        st.emotionalState.valence = clampNum(st.emotionalState.valence + (baseSleep.valence + 10 - st.emotionalState.valence) * 0.4, -75, 82);
      }
    }
    st.workingMemory.unresolvedTension = isRoughSleep ? 'Aching from sleeping cold outdoors—desperately need coin for food and shelter' : '';
    st.workingMemory.recentImprints = [];
    st.workingMemory.activeThread = isRoughSleep
      ? `Waking stiff and chilled outdoors with ${st.gold}g on Day ${(day || worldState.day) + 1}`
      : (dreamRecalled
        ? `Waking with fading echoes of "${dreamEntry.title}"`
        : `Waking rested for Day ${(day || worldState.day) + 1}`);
    st.workingMemory.expectation = isRoughSleep ? 'Must find trade, food, or work immediately' : 'Fresh morning light and town trade';
    st.emotionalState.mood = isRoughSleep ? `Chilled · ${dreamEntry.mood}` : `Rested · ${dreamEntry.mood}`;
    st.emotionalState.moodCause = isRoughSleep
      ? 'Spent a freezing night sleeping rough outdoors'
      : (isInnStay ? 'Slept warmly inside The Wayside Inn (10g)' : 'Restful sleep inside own locked home');

    if (Array.isArray(dreamData.condensed_memories)) {
      for (const cm of dreamData.condensed_memories) {
        if (cm && cm.trim()) st.longTermMemories.push(`[Day ${dreamEntry.day}] ${cm.trim()}`);
      }
      if (st.longTermMemories.length > 16) {
        st.longTermMemories = [...st.longTermMemories.slice(0, 3), ...st.longTermMemories.slice(-13)];
      }
    }
    st.shortTermMemories = [
      isRoughSleep
        ? `[Woke Outdoors · Day ${(day || worldState.day) + 1}] Slept rough in the freezing cold (purse ${st.gold}g) — stiff, hungry, and aching.${dreamRecalled ? ` Dream lingered: "${dreamEntry.title}".` : ''}`
        : `[Woke ${isInnStay ? 'at The Wayside Inn' : `in ${prof.homeName.split('(')[0].trim()}`} · Day ${(day || worldState.day) + 1}] Slept warmly through the night (${cleanMood}, purse ${st.gold}g).${dreamRecalled ? ` Dream: "${dreamEntry.title}".` : ''}`,
    ];
    if (!Array.isArray(st.recentThoughts)) st.recentThoughts = [];
    st.recentThoughts.unshift({
      mode: 'dream',
      step: 'REM',
      timeLabel,
      emotion: st.emotionalState?.mood || 'dreaming',
      emotionalState: { ...st.emotionalState },
      visual_observation: `${isRoughSleep ? 'Cold Rough Sleep' : isInnStay ? 'Wayside Inn Sleep' : 'Home Sleep'} Dream: “${dreamEntry.title}”`,
      inner_thought: dreamEntry.summary,
      goal_mode: 'CONSOLIDATED',
    });
    if (st.recentThoughts.length > 18) st.recentThoughts.pop();
    saveState();
    appendBeingLog(agentId, 'rem_dream', {
      timeLabel, dream_title: dreamEntry.title, dream_narrative: dreamEntry.summary,
      sleptRough: isRoughSleep, sleptAtInn: isInnStay, gold: st.gold,
      condensed_memories: dreamData.condensed_memories || [], morning_mood: dreamEntry.mood,
      totalLongTermMemories: st.longTermMemories.length, latencyMs,
    });

    console.log(`[💤 ${isRoughSleep ? 'ROUGH SLEEP' : isInnStay ? 'INN SLEEP' : 'HOME SLEEP'} · ${prof.name}] "${dreamEntry.title}" (Purse: ${st.gold}g)`);
    res.json({ mode: 'dream', agentId, sleptRough: isRoughSleep, sleptAtInn: isInnStay, sleptAtHearth: isHearthStay, dream: dreamEntry, dreams: st.dreams, emotionalState: st.emotionalState, longTermMemories: st.longTermMemories });
  } catch (err) {
    console.error(`[Dream ${agentId} Error]:`, err.message);
    res.status(500).json({ error: err.message });
  }
}

app.post('/api/whiterun/sleep_dream', handleSleepDream);
app.post('/api/whiterun/dream', handleSleepDream);

app.listen(port, () => {
  console.log(`Living Whiterun Five-Aggregates Cognitive Server running at http://localhost:${port}`);
  console.log(`Vertex AI: project=${PROJECT_ID}, location=${LOCATION}, model=${MODEL_NAME}`);
});
