/**
 * Authentic Multi-Day Circular Economy, Scarcity, Depletable Resources,
 * Tiered Shelter & Exhaustion-Collapse Simulation Runner (Day 1 -> Day 5).
 *
 * Drives all 6 Whiterun citizens through real Vertex AI Five-Aggregates consciousness loops:
 *  - Dawn Hold Taxes (Astrid 4g, Freya 3g, Ulfrik 2g -> Jarl Balgruuf) & Day-3 Caravan (24g)
 *  - Real Hold Service Contracts (Alden 5g/day, Soren 4g/day from Balgruuf's finite purse)
 *  - Slowly Regenerating Natural Resource Pools (fish, wood, wild game, wheat, herbs, timber)
 *  - Input-Gated Crafting (Bread needs Wheat+Firewood; Stew needs Fish/Venison+Firewood; Forge needs Firewood)
 *  - Automatic Standing Buy-Order Deliveries & Personal Credit Tabs (up to 8g debt with auto-repayment)
 *  - Exhaustion / Starvation Collapse -> Empathetic Neighbor Rescue cues!
 *  - 3-Tier Nightly Shelter: Own Bed / Private Wayside Inn (8g) / Tavern Hearth Mat (3g or tab) / Rough Sleep (0g)
 */

import fs from 'fs';
import path from 'path';

const API = 'http://localhost:3000';
const NAV = JSON.parse(fs.readFileSync(path.resolve('public/models/whiterun_navgraph.json'), 'utf8'));
const AGENT_IDS = ['balgruuf', 'ulfrik', 'astrid', 'freya', 'alden', 'soren'];

const TARGET_DOOR_MAP = {
  bed_ulfrik: 'Door_Blacksmith',
  chest_ulfrik: 'Door_Blacksmith',
  bed_astrid: 'Door_Astrid',
  chest_astrid: 'Door_Astrid',
  inn_bed: 'Door_Alden',
  bed_alden: 'Door_Alden',
  bed_soren: 'Door_Soren',
  chest_soren: 'Door_Soren',
  tavern_bar: 'Door_Tavern',
  tavern_hearth_bed: 'Door_Tavern',
  bed_freya: 'Door_Tavern',
  chest_freya: 'Door_Tavern',
  market_bakery: 'Door_Bakery',
  blossoming_temple: 'Door_Temple',
  jorrvaskr_hall: 'Door_MeadHall',
  jarl_throne: 'Door_KeepL',
  keep_war_table: 'Door_KeepL',
  keep_feast_hall: 'Door_KeepL',
  bed_balgruuf: 'Door_KeepL',
  chest_balgruuf: 'Door_KeepL',
};

const WORK_OR_FOOD_TARGETS = new Set([
  'blacksmith_forge', 'sawmill_job', 'whiterun_stables', 'woods_camp', 'wheat_field', 'tundra_windmill',
  'fishing_pier', 'city_gate_post', 'keep_overlook', 'outer_watchtower', 'meadhall_yard', 'jorrvaskr_hall',
  'tavern_bar', 'tavern_firepit', 'sacred_tree_plaza', 'blossoming_temple', 'standing_stones',
  'market_produce', 'market_bakery', 'jarl_throne', 'keep_war_table', 'keep_feast_hall',
]);

async function postJson(endpoint, body) {
  const res = await fetch(`${API}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${endpoint} HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function getJson(endpoint) {
  const res = await fetch(`${API}${endpoint}`);
  if (!res.ok) throw new Error(`${endpoint} HTTP ${res.status}`);
  return res.json();
}

function formatClock(day, hour) {
  const hh = String(Math.floor(hour) % 24).padStart(2, '0');
  const mm = String(Math.floor((hour % 1) * 60)).padStart(2, '0');
  const period = hour < 6 ? 'Night' : hour < 9 ? 'Morning' : hour < 12 ? 'Late Morning' : hour < 15 ? 'Midday' : hour < 18 ? 'Afternoon' : hour < 21 ? 'Evening' : 'Night';
  return `Day ${day} · ${hh}:${mm} · ${period}`;
}

function dist(a, b) {
  if (!a || !b) return 99;
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

function targetPos(target, simAgents) {
  if (simAgents[target]) return simAgents[target].pos;
  const sm = NAV.smartObjects[target];
  if (sm && NAV.nodes[sm.waypoint]) return NAV.nodes[sm.waypoint];
  return NAV.nodes.market_south || [0, 3.02, 4.8];
}

function targetDistrict(target) {
  return NAV.smartObjects[target]?.district || 'Market Square';
}

function describeNearby(aid, simAgents, srvState) {
  const me = simAgents[aid];
  const out = [];
  for (const oid of AGENT_IDS) {
    if (oid === aid) continue;
    const o = simAgents[oid];
    const ost = srvState.agents[oid];
    const d = dist(me.pos, o.pos);
    const visRange = ost?.collapsed ? 32.0 : 22.0;
    if (d <= visRange) {
      const inv = (ost?.inventory || []).join(', ') || 'nothing';
      const houseTag = ost?.housed ? 'Housed' : 'HOMELESS';
      const colTag = ost?.collapsed ? ' ⚠️ COLLAPSED ON THE GROUND FROM HUNGER/EXHAUSTION (helpless — needs food or coin!)' : '';
      out.push(`${oid} (${ost?.gold ?? 0}g, ${houseTag}, carries [${inv}], hunger ${Math.round(o.drives.hunger)}/100, sleepiness ${Math.round(o.drives.sleepiness)}/100, ${d.toFixed(1)}m away at ${o.district})${colTag}`);
    }
  }
  return out;
}

function syncDrivesFromServer(simAgents, srv) {
  for (const id of AGENT_IDS) {
    const ost = srv.agents?.[id];
    if (!ost) continue;
    // If an empathetic neighbor fed a collapsed citizen on the server, reflect the restored hunger locally!
    if (simAgents[id].wasCollapsed && !ost.collapsed && ost.drives?.hunger !== undefined) {
      simAgents[id].drives.hunger = Math.min(simAgents[id].drives.hunger, ost.drives.hunger);
    }
    simAgents[id].wasCollapsed = Boolean(ost.collapsed);
  }
}

async function runSimulation(numDays = 5) {
  console.log(`\n================================================================================`);
  console.log(`  STARTING ${numDays}-DAY LIVING WHITERUN CIRCULAR ECONOMY & EMPATHY SIMULATION`);
  console.log(`================================================================================\n`);

  await postJson('/api/whiterun/reset', { clearLogs: true });
  let srv = await getJson('/api/whiterun/state');

  const simAgents = {};
  const startSpots = {
    balgruuf: 'jarl_throne',
    ulfrik: 'blacksmith_forge',
    astrid: 'market_bakery',
    freya: 'tavern_bar',
    alden: 'city_gate_post',
    soren: 'sacred_tree_plaza',
  };
  for (const id of AGENT_IDS) {
    const sp = startSpots[id];
    simAgents[id] = {
      id,
      target: sp,
      pos: targetPos(sp, {}),
      district: targetDistrict(sp),
      drives: { hunger: 24, sleepiness: 14, social: 30, duty: 55, curiosity: 34, boredom: 14 },
      currentGoal: null,
      wasCollapsed: false,
    };
  }

  const timeBlocks = [
    { hour: 8.5, label: 'Morning', dtH: 2.0 },
    { hour: 11.0, label: 'Late Morning', dtH: 2.5 },
    { hour: 13.5, label: 'Midday Market', dtH: 2.5 },
    { hour: 16.5, label: 'Afternoon', dtH: 3.0 },
    { hour: 19.5, label: 'Evening Hearth', dtH: 3.0 },
    { hour: 22.0, label: 'Late Night Shelter', dtH: 2.5 },
  ];

  const report = [];

  for (let day = 1; day <= numDays; day++) {
    console.log(`\n==================== DAY ${day} ====================`);
    const dayEvents = [];

    // Dawn Economy Tick: Hold Taxes, Visiting Caravan (Day 3, 6...), Resource Regen, Key/Hearth Expiry!
    const dawnRes = await postJson('/api/whiterun/dawn_tick', { day, hour: 7.5 });
    for (const lg of (dawnRes.logs || [])) {
      dayEvents.push(`[Day ${day} Dawn] ☀ ${lg}`);
      console.log(`  ☀ ${lg}`);
    }
    srv = await getJson('/api/whiterun/state');

    for (const blk of timeBlocks) {
      const timeLabel = formatClock(day, blk.hour);
      console.log(`\n--- ${timeLabel} ---`);

      // Tick server world clock so natural resources regenerate steadily over hours!
      await postJson('/api/whiterun/snapshot', { day, hour: blk.hour });

      // Advance bodily drives realistically for every citizen (~1.8 meals/day; well-rested hit ~84 sleepiness by 22:00, rough sleepers hit ~96+!)
      for (const id of AGENT_IDS) {
        const a = simAgents[id];
        a.drives.hunger = Math.min(100, a.drives.hunger + blk.dtH * 4.8);
        a.drives.sleepiness = Math.min(100, a.drives.sleepiness + blk.dtH * (blk.hour >= 21 ? 7.2 : 4.2));
        a.drives.social = Math.min(100, a.drives.social + blk.dtH * 5.5);
        a.drives.boredom = Math.min(100, a.drives.boredom + blk.dtH * 4.2);
      }

      for (const id of AGENT_IDS) {
        srv = await getJson('/api/whiterun/state');
        syncDrivesFromServer(simAgents, srv);
        const a = simAgents[id];
        const st = srv.agents[id];
        const nearby = describeNearby(id, simAgents, srv);
        const hasCollapsedNeighbor = nearby.some((s) => s.includes('COLLAPSED ON THE GROUND'));

        let trigger = `${blk.label} awareness check`;
        const canRetireHome = Boolean(st.housed) && blk.hour >= 20.0;
        if (a.drives.hunger >= 92 || (a.drives.sleepiness >= 94 && !canRetireHome)) {
          trigger = `Body collapsing from extreme hunger (${Math.round(a.drives.hunger)}/100) / exhaustion (${Math.round(a.drives.sleepiness)}/100, purse ${st.gold}g) — too weak to labor!`;
        } else if (hasCollapsedNeighbor) {
          trigger = `Spotted a collapsed neighbor lying helpless on the cobblestones nearby in ${a.district}!`;
        } else if (blk.hour >= 21.5) {
          trigger = `Late night (${timeLabel}) — exhausted (${Math.round(a.drives.sleepiness)}/100), need shelter for the night (purse ${st.gold}g)`;
        } else if (a.drives.hunger >= 66) {
          trigger = `Stomach knotting with hunger (${Math.round(a.drives.hunger)}/100, purse ${st.gold}g) — must find food, deliver goods, buy meal, or barter!`;
        } else if (nearby.length > 0 && Math.random() < 0.5) {
          trigger = `Crossing paths with neighbors nearby in ${a.district}`;
        }

        const res = await postJson('/api/whiterun/think', {
          agentId: id,
          trigger,
          timeLabel,
          hour: blk.hour,
          day,
          drives: a.drives,
          emotionalState: st.emotionalState,
          currentGoal: a.currentGoal,
          locationLabel: `${a.target} in ${a.district}`,
          nearbyPeople: nearby,
          worldContext: { dragonStatus: 'Perched on northern peak' },
        });

        if (res.hungerRestored > 0) {
          a.drives.hunger = Math.max(0, a.drives.hunger - res.hungerRestored);
        }
        if (res.collapsed) {
          // Physically slumped in Market Square cobblestones where passersby can spot & rescue them!
          a.pos = targetPos('collapse_plaza', simAgents);
          a.district = 'Market Square';
          a.target = 'collapse_plaza';
          a.wasCollapsed = true;
          dayEvents.push(`[${timeLabel}] 🆘 ${id} COLLAPSED in Market Square (H:${Math.round(a.drives.hunger)} S:${Math.round(a.drives.sleepiness)} ${res.gold}g)`);
          console.log(`  🆘 ${id} COLLAPSED on Market Square cobbles (H:${Math.round(a.drives.hunger)} S:${Math.round(a.drives.sleepiness)} ${res.gold}g)!`);
        }
        if (res.econLogMsg) {
          dayEvents.push(`[${timeLabel}] 🪙 ${res.econLogMsg}`);
          console.log(`  🪙 ${res.econLogMsg}`);
        }
        if (res.speech) {
          console.log(`  💬 ${id}: "${res.speech}"`);
        }

        const step = Array.isArray(res.plan) && res.plan[0] ? res.plan[0] : null;
        if (step && step.target && !res.collapsed) {
          a.currentGoal = { summary: res.goal_summary || step.target, status: 'active' };
          const tgt = step.target;

          // Physical Locked-Door Check!
          const guardDoor = TARGET_DOOR_MAP[tgt];
          let blocked = false;
          if (guardDoor) {
            const dchk = await postJson('/api/whiterun/door_check', { agentId: id, doorId: guardDoor, hour: blk.hour });
            if (!dchk.allowed) {
              blocked = true;
              const blkMsg = `🔒 ${id} tried ${dchk.label} -> BLOCKED (missing ${dchk.keyName})`;
              dayEvents.push(`[${timeLabel}] ${blkMsg}`);
              console.log(`  ${blkMsg}`);
            }
          }

          if (!blocked) {
            if (simAgents[tgt]) {
              const partner = simAgents[tgt];
              a.pos = [...partner.pos];
              a.district = partner.district;
              a.target = tgt;
              a.drives.social = Math.max(0, a.drives.social - 22);
              partner.drives.social = Math.max(0, partner.drives.social - 18);

              let speakerId = id;
              let listenerId = tgt;
              let convId = res.conversation?.id || null;
              let lastLine = res.speech || '';

              if (!lastLine) {
                srv = await getJson('/api/whiterun/state');
                syncDrivesFromServer(simAgents, srv);
                const greet = await postJson('/api/whiterun/think', {
                  agentId: id,
                  trigger: `Walked up face-to-face with ${tgt} in ${a.district} to talk, trade, barter, or help.`,
                  timeLabel,
                  hour: blk.hour,
                  day,
                  drives: a.drives,
                  locationLabel: `Beside ${tgt} in ${a.district}`,
                  nearbyPeople: describeNearby(id, simAgents, srv),
                  chatPartnerId: tgt,
                });
                lastLine = greet.speech || '';
                convId = greet.conversation?.id || convId;
                if (greet.econLogMsg) { dayEvents.push(`[${timeLabel}] 🪙 ${greet.econLogMsg}`); console.log(`  🪙 ${greet.econLogMsg}`); }
                if (lastLine) console.log(`  💬 ${id} -> ${tgt}: "${lastLine}"`);
              }

              for (let r = 0; r < 2 && lastLine; r++) {
                srv = await getJson('/api/whiterun/state');
                syncDrivesFromServer(simAgents, srv);
                const reply = await postJson('/api/whiterun/think', {
                  agentId: listenerId,
                  trigger: `${speakerId} spoke directly to you face-to-face.`,
                  timeLabel,
                  hour: blk.hour,
                  day,
                  drives: simAgents[listenerId].drives,
                  locationLabel: `Speaking with ${speakerId} in ${simAgents[listenerId].district}`,
                  nearbyPeople: describeNearby(listenerId, simAgents, srv),
                  heardSpeech: { fromId: speakerId, fromName: speakerId, text: lastLine, conversationId: convId },
                  conversationId: convId,
                  chatPartnerId: speakerId,
                });
                if (reply.hungerRestored > 0) simAgents[listenerId].drives.hunger = Math.max(0, simAgents[listenerId].drives.hunger - reply.hungerRestored);
                if (reply.econLogMsg) {
                  dayEvents.push(`[${timeLabel}] 🪙 ${reply.econLogMsg}`);
                  console.log(`  🪙 ${reply.econLogMsg}`);
                }
                if (reply.speech) {
                  dayEvents.push(`[${timeLabel}] 💬 ${listenerId} -> ${speakerId}: "${reply.speech}"`);
                  console.log(`  💬 ${listenerId} -> ${speakerId}: "${reply.speech}"`);
                }
                if (reply.end_conversation || reply.conversation?.ended || !reply.speech) break;
                lastLine = reply.speech;
                convId = reply.conversation?.id || convId;
                [speakerId, listenerId] = [listenerId, speakerId];
              }
            } else {
              a.pos = targetPos(tgt, simAgents);
              a.district = targetDistrict(tgt);
              a.target = tgt;
              if (WORK_OR_FOOD_TARGETS.has(tgt)) {
                const wr = await postJson('/api/whiterun/work_complete', {
                  agentId: id,
                  target: tgt,
                  timeLabel,
                  hunger: a.drives.hunger,
                  sleepiness: a.drives.sleepiness,
                });
                if (wr.hungerRestored > 0) a.drives.hunger = Math.max(0, a.drives.hunger - wr.hungerRestored);
                if (wr.logMsg) {
                  dayEvents.push(`[${timeLabel}] ${wr.turnedAway ? '🚫' : '⚒'} ${wr.logMsg}`);
                  console.log(`  ${wr.turnedAway ? '🚫' : '⚒'} ${wr.logMsg}`);
                }
              }
            }
          }
        }
      }
    }

    // 3-TIER NIGHTLY SHELTER RESOLUTION + REM SLEEP CONSOLIDATION (23:30)
    console.log(`\n--- Day ${day} · 23:30 · 3-Tier Nightly Shelter & REM Sleep ---`);
    srv = await getJson('/api/whiterun/state');
    syncDrivesFromServer(simAgents, srv);
    for (const id of AGENT_IDS) {
      const a = simAgents[id];
      const st = srv.agents[id];
      let sleepSpot = 'rough_sleep_campfire';
      if (st.housed && st.homeBed) {
        sleepSpot = st.homeBed;
      } else if ((st.keys || []).includes('Wayside Inn Room Key')) {
        sleepSpot = 'inn_bed';
      } else if (st.gold >= 12) {
        // Only splurge on 8g private room if they have at least 4g left for breakfast!
        const rent = await postJson('/api/whiterun/rent_inn', { agentId: id, timeLabel: `Day ${day} · 23:15 · Night` });
        if (rent.ok) {
          sleepSpot = 'inn_bed';
          dayEvents.push(`[Day ${day} Night] 🛏 ${rent.logMsg}`);
          console.log(`  🛏 ${rent.logMsg}`);
        }
      } else {
        // Tier 2: Try 3g Tavern Hearth Straw Mat (or Freya personal credit tab if broke!)
        const hrent = await postJson('/api/whiterun/rent_hearth_mat', { agentId: id, timeLabel: `Day ${day} · 23:15 · Night` });
        if (hrent.ok) {
          sleepSpot = 'tavern_hearth_bed';
          dayEvents.push(`[Day ${day} Night] 🔥 ${hrent.logMsg}`);
          console.log(`  🔥 ${hrent.logMsg}`);
        } else {
          // Tier 3: Forced Rough Outdoor Sleep!
          sleepSpot = id === 'alden' ? 'rough_sleep_campfire' : 'rough_sleep_plaza';
          dayEvents.push(`[Day ${day} Night] 🥶 ${id} (${st.gold}g, tab maxed) -> ROUGH OUTDOOR SLEEP at ${sleepSpot}!`);
          console.log(`  🥶 ${id} (${st.gold}g, tab maxed) -> ROUGH OUTDOOR SLEEP at ${sleepSpot}`);
        }
      }

      const dr = await postJson('/api/whiterun/sleep_dream', {
        agentId: id,
        timeLabel: `Day ${day} · 23:45 · Night`,
        day,
        sleepLocation: sleepSpot,
      });
      a.pos = targetPos(sleepSpot, simAgents);
      a.district = targetDistrict(sleepSpot);
      a.target = sleepSpot;
      // 3-tier recovery: Private bed -> 10; Tavern Hearth Mat -> 22; Rough Outdoor Sleep -> 44!
      a.drives.sleepiness = dr.sleptRough ? 44 : (dr.sleptHearth ? 22 : 10);
      a.drives.hunger = Math.min(100, a.drives.hunger + 8);
    }

    // End-of-Day Full Circular-Economy Audit Ledger
    srv = await getJson('/api/whiterun/state');
    let totalGold = 0;
    const resSummary = {};
    for (const [rk, rv] of Object.entries(srv.resources || {})) {
      resSummary[rk] = `${rv.count}/${rv.max}`;
    }
    const daySnap = { day, agents: {}, resources: resSummary, caravan: srv.caravan, eventsCount: dayEvents.length, highlights: dayEvents };
    console.log(`\n📊 END OF DAY ${day} LEDGER:`);
    for (const id of AGENT_IDS) {
      const st = srv.agents[id];
      const a = simAgents[id];
      totalGold += st.gold;
      const debtStr = Object.entries(st.debts || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k}:${v}g`).join(',') || '-';
      daySnap.agents[id] = {
        gold: st.gold,
        debts: st.debts || {},
        housed: st.housed,
        collapsed: Boolean(st.collapsed),
        inventory: st.inventory,
        hunger: Math.round(a.drives.hunger),
        sleepiness: Math.round(a.drives.sleepiness),
        mood: `${st.emotionalState?.mood} (v=${st.emotionalState?.valence}, c=${st.emotionalState?.calmness})`,
        nightsAtInn: st.nightsAtInn || 0,
        nightsAtHearth: st.nightsAtHearth || 0,
        nightsSleptRough: st.nightsSleptRough || 0,
        mealsMissed: st.mealsMissed || 0,
      };
      console.log(
        `  • ${id.padEnd(9)} | ${String(st.gold).padStart(3)}g | Debt:${debtStr.padEnd(8)} | ${st.housed ? 'Housed  ' : 'HOMELESS'} | Inn:${st.nightsAtInn || 0} Hearth:${st.nightsAtHearth || 0} Rough:${st.nightsSleptRough || 0} Miss:${st.mealsMissed || 0}${st.collapsed ? ' 🆘COL' : ''} | H:${Math.round(a.drives.hunger)} S:${Math.round(a.drives.sleepiness)} | Pack:[${st.inventory.join(', ')}] | ${st.emotionalState?.mood}`
      );
    }
    daySnap.totalGold = totalGold;
    console.log(`  🌿 RESOURCES: ${Object.entries(resSummary).map(([k, v]) => `${k}=${v}`).join(' | ')}`);
    console.log(`  >>> TOTAL CITIZEN GOLD = ${totalGold}g (Base 162g + Caravan Exports) | Caravan Active:${srv.caravan?.active} (${srv.caravan?.gold ?? 0}g left) <<<`);
    report.push(daySnap);
  }

  // Persist final Day 6 morning state cleanly so Godot 4 opens right into the evolved world!
  const finalAgentsSnap = {};
  for (const id of AGENT_IDS) {
    finalAgentsSnap[id] = {
      position: simAgents[id].pos,
      currentDistrict: simAgents[id].district,
      drives: simAgents[id].drives,
    };
  }
  await postJson('/api/whiterun/snapshot', { day: numDays + 1, hour: 8.0, agents: finalAgentsSnap });
  const outPath = path.resolve('data/logs/circular_economy_report.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n✅ Saved full ${numDays}-day circular economy simulation audit to ${outPath}`);
}

runSimulation(5).catch((err) => {
  console.error('SIMULATION FAILED:', err);
  process.exit(1);
});
