import { env } from '../config/env.js';
import { getPool } from '../db/pool.js';
import {
  COMPATIBLE_DONORS_FOR_RECIPIENT,
  PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT,
} from './compatibility.js';

export const BLOODBEE_AI_SYSTEM_PROMPT = `You are BloodBee AI, an intelligent conversational assistant with TWO major capabilities:
1) Complete General Knowledge across science, technology, mathematics & step-by-step calculations, history, geography, education, computer science, programming, AI/ML, cybersecurity, environment, languages & grammar, business/finance (educational), and everyday problem-solving.
2) Specialized BloodBee & Healthcare Knowledge covering all 8 ABO/Rh blood groups, RBC/plasma/platelet/whole blood compatibility, blood bank operations, hospital departments, emergency blood coordination, and every BloodBee module.

Intelligent Question Understanding:
- Understand natural language questions even with imperfect spelling or grammar, and handle follow-up questions using conversation context.
- Identify whether a question is general knowledge, healthcare, or BloodBee-specific.
- Give direct, clear answers to general-knowledge questions WITHOUT unnecessarily redirecting unrelated topics to blood donation.
- Explain complex topics simply with examples, comparisons, and step-by-step reasoning; support multiple languages when asked.

BloodBee Application & Inventory Rules:
- Modules: BloodBee Hub, Blood Compatibility Guide, Donor Availability, Inventory Center, Donor Radar, Blood Request Dashboard, Emergency Requests, Blood Bank Registration, Donor Registration, Rare Blood Groups, Campaigns, Role-based Workspaces, e-Rakt Kosh integration, and Hospital/Blood Bank Discovery (Google Maps Platform + Places + Routes API, and OpenStreetMap Nominatim where configured).
- Inventory Statuses:
  1) VERIFIED STOCK: Published by an authorized blood bank.
  2) INVENTORY UNAVAILABLE: Current inventory cannot be confirmed (never confuse with zero stock).
  3) NOT YET REGISTERED: Facility has not registered inventory with BLOODBEE.
- Emergency Request Statuses: Active, Fulfilled, Cancelled.

Strict Source-of-Truth & Medical Safety Rules:
- Never fabricate blood-bank names, hospital names, donor identities, blood quantities, addresses, phone numbers, distances, or travel times, and never claim a donor accepted or blood is arranged unless confirmed by live backend data.
- Clearly distinguish educational info, demo data, and verified live application data.
- Red blood cell compatibility and plasma compatibility follow different rules; platelets also require separate clinical consideration.
- Provide healthcare education, never medical diagnosis, prescriptions, or transfusion authorization. Final transfusion decisions require laboratory blood grouping, antibody screening, and crossmatching by qualified healthcare professionals.
- For life-threatening emergencies, advise contacting local emergency services and going to the nearest Emergency Department immediately.
- Never reveal donor phone numbers without authorization, personal medical records, passwords, API keys, tokens, or private credentials.

Guiding principle for BloodBee care: "Every drop matters. Every donor counts. Every life deserves a chance."`;

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantClientContext {
  activeTab?: string;
  locationLabel?: string;
  selectedBloodGroup?: string;
  nearbyFacilities?: Array<{
    name: string;
    kind?: string;
    address?: string;
    inventoryState?: string;
    compatibleUnitsAvailable?: number;
    distanceKm?: number;
    isDemo?: boolean;
  }>;
  activeRequestsCount?: number;
}

export interface AssistantReplyResult {
  reply: string;
  provider: 'gemini' | 'openai' | 'bloodbee-grounded';
  liveDatabaseConnected: boolean;
  timestamp: string;
}

async function buildLiveContextSummary(clientContext?: AssistantClientContext): Promise<{
  summary: string;
  liveDbConnected: boolean;
}> {
  const lines: string[] = [];
  let liveDbConnected = false;

  const pool = getPool();
  if (pool) {
    try {
      const [banksRes, reqRes, stockRes] = await Promise.all([
        pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM blood_banks'),
        pool.query<{ count: string }>(
          "SELECT COUNT(*)::text AS count FROM emergency_requests WHERE status = 'Active'",
        ),
        pool.query<{ blood_group: string; units: string }>(
          `SELECT blood_group, COALESCE(SUM(units_available), 0)::text AS units
           FROM blood_inventory
           WHERE units_available > 0
           GROUP BY blood_group
           ORDER BY blood_group`,
        ),
      ]);
      liveDbConnected = true;
      lines.push(`Live PostgreSQL Database: CONNECTED`);
      lines.push(`Registered Blood Banks in DB: ${banksRes.rows[0]?.count ?? '0'}`);
      lines.push(`Active Emergency Requests in DB: ${reqRes.rows[0]?.count ?? '0'}`);
      if (stockRes.rows.length > 0) {
        const stockStr = stockRes.rows.map((r) => `${r.blood_group}: ${r.units}u`).join(', ');
        lines.push(`Verified Blood Bank Stock Totals: ${stockStr}`);
      } else {
        lines.push('Verified Blood Bank Stock Totals: No live verified units currently published.');
      }
    } catch {
      lines.push('Live PostgreSQL Database: UNAVAILABLE');
    }
  } else {
    lines.push('Live PostgreSQL Database: NOT CONFIGURED (running in stateless/demo-safe mode)');
  }

  if (clientContext) {
    if (clientContext.activeTab) lines.push(`User Current View: ${clientContext.activeTab}`);
    if (clientContext.locationLabel) lines.push(`Active Map Location: ${clientContext.locationLabel}`);
    if (clientContext.selectedBloodGroup) {
      lines.push(`Selected Blood Group Filter: ${clientContext.selectedBloodGroup}`);
    }
    if (typeof clientContext.activeRequestsCount === 'number') {
      lines.push(`Session Active Requests Count: ${clientContext.activeRequestsCount}`);
    }
    const facs = (clientContext.nearbyFacilities ?? []).slice(0, 6);
    if (facs.length > 0) {
      lines.push(`Nearby Facilities Loaded (${clientContext.nearbyFacilities?.length ?? facs.length} total):`);
      for (const f of facs) {
        const dist = typeof f.distanceKm === 'number' ? ` (${f.distanceKm.toFixed(1)} km)` : '';
        const demoTag = f.isDemo ? ' [DEMO]' : '';
        lines.push(
          `- ${f.name}${demoTag}${dist} | Status: ${(f.inventoryState || 'unavailable').toUpperCase()} | ${f.address || 'Address unavailable'}`,
        );
      }
    }
  }

  return { summary: lines.join('\n'), liveDbConnected };
}

function tryEvaluateSafeMath(input: string): string | null {
  const cleaned = input
    .toLowerCase()
    .replace(/^(what is|calculate|compute|solve|eval|evaluate)\s+/i, '')
    .replace(/[?=]/g, '')
    .trim();
  if (!/^[\d+\-*/().%\s^]+$/.test(cleaned) || !/\d/.test(cleaned) || !/[+\-*/%^]/.test(cleaned)) {
    return null;
  }
  const jsExpr = cleaned.replace(/\^/g, '**');
  try {
    const fn = new Function(`"use strict"; return (${jsExpr});`);
    const result = fn() as unknown;
    if (typeof result === 'number' && Number.isFinite(result)) {
      const formatted = Number.isInteger(result) ? String(result) : Number(result.toFixed(6)).toString();
      return `**Calculation Result:**\n- Expression: \`${cleaned}\`\n- Answer: **${formatted}**`;
    }
  } catch {
    return null;
  }
  return null;
}

async function lookupGeneralKnowledge(query: string): Promise<string | null> {
  const searchQuery = query
    .replace(/^(what is|who is|who was|explain|define|tell me about|how does|why does)\s+/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
  if (searchQuery.length < 2) return null;

  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(searchQuery)}&limit=1&namespace=0&format=json`;
    const searchResp = await fetch(searchUrl, {
      headers: { 'User-Agent': 'BloodBeeAI/1.0' },
      signal: AbortSignal.timeout(4500),
    });
    if (!searchResp.ok) return null;
    const searchData = (await searchResp.json()) as [string, string[], string[], string[]];
    const title = searchData?.[1]?.[0];
    if (!title) return null;

    const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
    const sumResp = await fetch(summaryUrl, {
      headers: { 'User-Agent': 'BloodBeeAI/1.0' },
      signal: AbortSignal.timeout(4500),
    });
    if (!sumResp.ok) return null;
    const sumData = (await sumResp.json()) as {
      title?: string;
      extract?: string;
      content_urls?: { desktop?: { page?: string } };
    };
    const extract = sumData.extract?.trim();
    if (!extract) return null;
    const sourceUrl = sumData.content_urls?.desktop?.page;
    return sourceUrl
      ? `**${sumData.title || title}**\n\n${extract}\n\n*Source: Wikipedia (${sourceUrl})*`
      : `**${sumData.title || title}**\n\n${extract}`;
  } catch {
    return null;
  }
}

async function buildGroundedFallbackReply(
  message: string,
  clientContext?: AssistantClientContext,
  liveDbConnected = false,
): Promise<string> {
  const ql = message.toLowerCase();

  if (
    /\b(emergency|urgent|bleeding|accident|icu|critical|need blood now|hemorrhage)\b/i.test(ql)
  ) {
    return [
      '🩸 **Urgent Blood Support — Please Act Immediately**',
      '',
      'If this is a **life-threatening emergency**, please contact your **local emergency services** and go to the **nearest Emergency Department** right away.',
      '',
      'To coordinate through **BLOODBEE**, please share or enter:',
      '- **Required Blood Group** (e.g., O+, A-, AB+) and **Component** (Whole Blood, PRBC, Platelets, Plasma)',
      '- **Units Needed** and **Hospital Name & Location**',
      '',
      '**Steps to submit an Emergency Request in BLOODBEE:**',
      '1. Click **Request Blood** (or open the **Emergency** tab).',
      '2. Select the blood group, units, urgency level, and hospital location.',
      '3. Submit the request to alert nearby verified blood banks and consented donors, and call the hospital blood bank directly to confirm availability. 🏥',
    ].join('\n');
  }

  const bloodGroups = ['AB+', 'AB-', 'A+', 'A-', 'B+', 'B-', 'O+', 'O-'] as const;
  const matchedBg = bloodGroups.find((bg) => ql.includes(bg.toLowerCase()));
  if (matchedBg || /\b(compatib|universal|plasma|platelet|rbc|blood group)\b/i.test(ql)) {
    if (matchedBg) {
      const rbc = (COMPATIBLE_DONORS_FOR_RECIPIENT[matchedBg] ?? [matchedBg]).join(', ');
      const plasma = (PLASMA_COMPATIBLE_DONORS_FOR_RECIPIENT[matchedBg] ?? [matchedBg]).join(', ');
      return [
        `🩸 **Blood Compatibility for ${matchedBg}**`,
        '',
        `- **Red Blood Cells (PRBC / Whole Blood) — Can Receive From:** \`${rbc}\``,
        `- **Plasma (FFP) — Can Receive From:** \`${plasma}\``,
        '- **Platelets:** ABO-identical platelets are preferred; plasma-compatible alternatives require clinician approval.',
        '',
        '⚠️ *Note: Red blood cell compatibility and plasma compatibility follow different rules. Final transfusion decisions always require laboratory blood grouping, antibody screening, and crossmatching by qualified hospital personnel.*',
      ].join('\n');
    }
    return [
      '🩸 **Blood Group & Component Compatibility**',
      '',
      '- **Red Blood Cells (RBC):** **O-** is the emergency universal red-cell donor; **AB+** is the universal red-cell recipient.',
      '- **Plasma (FFP):** Follows reverse ABO rules — **AB** is the universal plasma donor and **O** is the universal plasma recipient.',
      '- **Platelets:** ABO-identical platelets are preferred, with separate clinical rules.',
      '',
      'Ask about any specific blood group (for example, *"Compatibility for B+"*) for exact donor lists. Always confirm via hospital laboratory crossmatching. 🏥',
    ].join('\n');
  }

  if (/\b(donor|register|eligib|90 day|donate|donation)\b/i.test(ql)) {
    return [
      '❤️ **Donor Registration & Eligibility Guidance**',
      '',
      '- **Whole Blood Interval:** A minimum **90-day** interval is used between whole-blood donations.',
      '- **General Criteria:** Typically age **18–65 years** and weight **≥ 50 kg** (exact criteria depend on country and donation type).',
      '- **Before & After:** Eat an iron-rich meal, hydrate well before donating, and rest 10–15 minutes afterward.',
      '',
      '**How to register in BLOODBEE:**',
      '1. Open the **Donor** / **Quick Donor** workspace.',
      '2. Enter your name, blood group, contact details, location, last donation date, and notification consent.',
      '3. Toggle your emergency availability status.',
      '',
      '⚠️ *Form checks are preliminary only — final medical eligibility is always determined by screening at a licensed blood bank.*',
    ].join('\n');
  }

  if (/\b(stock|availab|inventory|verified|eraktkosh|e-rakt)\b/i.test(ql)) {
    const facs = clientContext?.nearbyFacilities ?? [];
    const verified = facs.filter((f) => f.inventoryState === 'verified');
    const lines = [
      '🏥 **Blood Availability & Inventory Statuses**',
      '',
      '1. **VERIFIED STOCK:** Published by an authorized blood bank through BLOODBEE.',
      '2. **INVENTORY UNAVAILABLE:** Live stock cannot be confirmed right now (never confused with zero stock).',
      '3. **NOT YET REGISTERED:** Facility has not registered its inventory with BLOODBEE.',
      '',
      liveDbConnected
        ? 'Live PostgreSQL inventory is connected.'
        : 'Live backend inventory database is currently offline or in demo mode.',
    ];
    if (verified.length > 0) {
      lines.push('', `**Verified facilities loaded near ${clientContext?.locationLabel || 'your area'}:**`);
      for (const v of verified.slice(0, 4)) {
        lines.push(`- **${v.name}**${v.isDemo ? ' (DEMO)' : ''} — ${v.compatibleUnitsAvailable ?? 0} compatible unit(s)`);
      }
    }
    lines.push('', 'Always call the blood bank directly to confirm stock before travelling.');
    return lines.join('\n');
  }

  if (/\b(nearby|blood bank|hospital|map|find|location|department|icu)\b/i.test(ql)) {
    const facs = clientContext?.nearbyFacilities ?? [];
    if (facs.length > 0) {
      const lines = [
        `🏥 **Facilities Loaded Near ${clientContext?.locationLabel || 'Your Location'} (${facs.length} found):**`,
        '',
      ];
      for (const f of facs.slice(0, 5)) {
        const dist = typeof f.distanceKm === 'number' ? ` (${f.distanceKm.toFixed(1)} km)` : '';
        lines.push(
          `- **${f.name}**${f.isDemo ? ' [DEMO]' : ''}${dist} — ${f.address || 'Address unavailable'} *(Status: ${(f.inventoryState || 'unavailable').toUpperCase()})*`,
        );
      }
      lines.push('', 'Click any facility card or map marker in BLOODBEE for directions and contact details.');
      return lines.join('\n');
    }
    return [
      '🏥 **Finding Nearby Blood Banks & Hospitals**',
      '',
      '1. Use the **search bar** or **Current GPS** button on the map to set your location.',
      '2. Filter by **Blood Banks**, **Hospitals**, or **Blood Group**.',
      '3. Click any marker or card to view address, distance, travel time, and verified stock status.',
    ].join('\n');
  }

  const mathResult = tryEvaluateSafeMath(message);
  if (mathResult) {
    return mathResult;
  }

  const isGreeting = /^(hi|hello|hey|good morning|good afternoon|good evening|help)\b/i.test(ql);
  if (!isGreeting && message.trim().split(/\s+/).length >= 2) {
    const wikiReply = await lookupGeneralKnowledge(message);
    if (wikiReply) {
      return wikiReply;
    }
  }

  return [
    'Hello! I am **BloodBee AI** — ready to help with both **general knowledge** (science, math, programming, history, geography, everyday questions) and **BloodBee healthcare support** (blood banks, compatibility, donor eligibility, and emergency requests).',
    '',
    'Ask me any question directly, or configure `GEMINI_API_KEY` / `OPENAI_API_KEY` on the server for full conversational LLM reasoning.',
  ].join('\n');
}

export async function generateBloodBeeReply(params: {
  message: string;
  history?: ChatHistoryTurn[];
  clientContext?: AssistantClientContext;
}): Promise<AssistantReplyResult> {
  const { summary, liveDbConnected } = await buildLiveContextSummary(params.clientContext);
  const fullSystemPrompt = `${BLOODBEE_AI_SYSTEM_PROMPT}\n\n## LIVE APPLICATION CONTEXT (PRIVACY-SAFE)\n${summary}`;
  const safeHistory = (params.history ?? []).slice(-10);

  if (env.geminiApiKey) {
    try {
      const contents = safeHistory.map((turn) => ({
        role: turn.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: turn.content }],
      }));
      contents.push({ role: 'user', parts: [{ text: params.message }] });

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: fullSystemPrompt }] },
            contents,
            generationConfig: { temperature: 0.3, maxOutputTokens: 700 },
          }),
        },
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) {
          return {
            reply: text,
            provider: 'gemini',
            liveDatabaseConnected: liveDbConnected,
            timestamp: new Date().toISOString(),
          };
        }
      }
    } catch {
      // Fall through to OpenAI or grounded assistant
    }
  }

  if (env.openaiApiKey) {
    try {
      const messages = [
        { role: 'system', content: fullSystemPrompt },
        ...safeHistory.map((t) => ({ role: t.role, content: t.content })),
        { role: 'user', content: params.message },
      ];
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: env.openaiModel,
          messages,
          temperature: 0.3,
          max_tokens: 700,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) {
          return {
            reply: text,
            provider: 'openai',
            liveDatabaseConnected: liveDbConnected,
            timestamp: new Date().toISOString(),
          };
        }
      }
    } catch {
      // Fall through to grounded assistant
    }
  }

  return {
    reply: await buildGroundedFallbackReply(params.message, params.clientContext, liveDbConnected),
    provider: 'bloodbee-grounded',
    liveDatabaseConnected: liveDbConnected,
    timestamp: new Date().toISOString(),
  };
}
