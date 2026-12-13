export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  GEMINI_API_KEY: string;
  ANCHOR_ACCESS_TOKEN: string;
  GEMINI_MODEL?: string;
}

interface EntryPayload {
  id: string;
  timestamp: string;
  dateStr: string;
  mode: 'thought' | 'quarantine';
  moodId: number;
  moodLabel: string;
  mood: number;
  suds: number;
  triggers: string[];
  text: string;
  isSample?: boolean;
  aiFeedback?: Record<string, unknown> | null;
  updatedAt?: string;
  deletedAt?: string | null;
}

interface RealityCheckResponse {
  distortions: string[];
  reflection: string;
  crisisAlert?: boolean;
  source: 'gemini' | 'fallback';
}

const CRISIS_REGEX =
  /\b(kill myself|end my life|suicid(e|al)|want to die|hurt myself|self[- ]harm|overdose)\b/i;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function isAuthorized(request: Request, env: Env): Promise<boolean> {
  if (!env.ANCHOR_ACCESS_TOKEN) return false;
  const provided = request.headers.get('X-Anchor-Token') || '';
  if (!provided) return false;

  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(provided)),
    crypto.subtle.digest('SHA-256', enc.encode(env.ANCHOR_ACCESS_TOKEN)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function validateEntry(e: unknown): e is EntryPayload {
  if (!e || typeof e !== 'object') return false;
  const obj = e as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.length > 0 &&
    typeof obj.timestamp === 'string' &&
    typeof obj.dateStr === 'string' &&
    (obj.mode === 'thought' || obj.mode === 'quarantine') &&
    typeof obj.moodId === 'number' &&
    Number.isFinite(obj.moodId) &&
    typeof obj.moodLabel === 'string' &&
    typeof obj.mood === 'number' &&
    Number.isFinite(obj.mood) &&
    typeof obj.suds === 'number' &&
    Number.isFinite(obj.suds) &&
    typeof obj.text === 'string'
  );
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      if (!(await isAuthorized(request, env))) {
        return jsonResponse({ error: 'Invalid or missing X-Anchor-Token' }, 401);
      }

      try {
        if (url.pathname === '/api/reality-check' && request.method === 'POST') {
          const body = (await request.json()) as Partial<EntryPayload>;
          const analysis = await runRealityCheckWithFallback(
            body,
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
          );
          return jsonResponse(analysis);
        }

        if (url.pathname === '/api/entries' && request.method === 'GET') {
          const { results } = await env.DB.prepare(
            'SELECT * FROM entries WHERE deleted_at IS NULL ORDER BY timestamp DESC'
          ).all();
          return jsonResponse({ entries: (results || []).map(mapRowToEntry) });
        }

        if (url.pathname === '/api/entries' && request.method === 'POST') {
          const entry = await request.json();
          if (!validateEntry(entry)) {
            return jsonResponse({ error: 'Invalid entry payload' }, 400);
          }
          if (entry.isSample) {
            return jsonResponse({ ok: true, skippedSample: true }, 200);
          }
          await buildUpsertStatement(env.DB, entry).run();
          return jsonResponse({ ok: true, id: entry.id }, 201);
        }

        if (url.pathname === '/api/sync' && request.method === 'POST') {
          const payload = (await request.json()) as { entries?: unknown };
          const rawEntries = Array.isArray(payload.entries) ? payload.entries : [];
          const validEntries = rawEntries.filter(
            (e): e is EntryPayload => validateEntry(e) && !e.isSample
          );

          const BATCH_SIZE = 50;
          for (let i = 0; i < validEntries.length; i += BATCH_SIZE) {
            const chunk = validEntries.slice(i, i + BATCH_SIZE);
            await env.DB.batch(chunk.map((e) => buildUpsertStatement(env.DB, e)));
          }

          const { results } = await env.DB.prepare(
            'SELECT * FROM entries WHERE deleted_at IS NULL ORDER BY timestamp DESC'
          ).all();
          return jsonResponse({ entries: (results || []).map(mapRowToEntry) });
        }

        if (url.pathname.startsWith('/api/entries/') && request.method === 'DELETE') {
          const id = decodeURIComponent(url.pathname.replace('/api/entries/', ''));
          if (!id) {
            return jsonResponse({ error: 'Missing entry id' }, 400);
          }
          const now = new Date().toISOString();
          await env.DB.prepare(
            'UPDATE entries SET deleted_at = ?, updated_at = ? WHERE id = ?'
          )
            .bind(now, now, id)
            .run();
          return jsonResponse({ ok: true });
        }

        return jsonResponse({ error: 'Not Found' }, 404);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Internal Server Error';
        return jsonResponse({ error: msg }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  },
};

function buildUpsertStatement(db: D1Database, e: EntryPayload): D1PreparedStatement {
  const now = e.updatedAt || new Date().toISOString();
  return db
    .prepare(
      `INSERT INTO entries (
        id, timestamp, date_str, mode, mood_id, mood_label, mood, suds,
        triggers_json, text, ai_feedback_json, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        timestamp = excluded.timestamp,
        date_str = excluded.date_str,
        mode = excluded.mode,
        mood_id = excluded.mood_id,
        mood_label = excluded.mood_label,
        mood = excluded.mood,
        suds = excluded.suds,
        triggers_json = excluded.triggers_json,
        text = excluded.text,
        ai_feedback_json = excluded.ai_feedback_json,
        updated_at = excluded.updated_at,
        deleted_at = COALESCE(entries.deleted_at, excluded.deleted_at)
      WHERE excluded.updated_at >= entries.updated_at`
    )
    .bind(
      e.id,
      e.timestamp,
      e.dateStr,
      e.mode,
      e.moodId,
      e.moodLabel,
      e.mood,
      e.suds,
      JSON.stringify(e.triggers || []),
      e.text,
      e.aiFeedback ? JSON.stringify(e.aiFeedback) : null,
      now,
      e.deletedAt || null
    );
}

function mapRowToEntry(row: Record<string, unknown>): EntryPayload {
  return {
    id: String(row.id),
    timestamp: String(row.timestamp),
    dateStr: String(row.date_str),
    mode: row.mode === 'quarantine' ? 'quarantine' : 'thought',
    moodId: Number(row.mood_id),
    moodLabel: String(row.mood_label),
    mood: Number(row.mood),
    suds: Number(row.suds),
    triggers: safeJsonParse<string[]>(row.triggers_json, []),
    text: String(row.text),
    aiFeedback: safeJsonParse<Record<string, unknown> | null>(row.ai_feedback_json, null),
    updatedAt: String(row.updated_at || row.timestamp),
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
  };
}

function buildDeterministicFallback(
  entryData: Partial<EntryPayload>,
  crisisAlert: boolean
): RealityCheckResponse {
  const isQuarantine = entryData.mode === 'quarantine';
  const highSuds = (entryData.suds ?? 50) >= 65;

  return {
    distortions: highSuds ? ['Emotional Reasoning', 'Catastrophizing'] : ['Balanced Appraisal'],
    reflection: crisisAlert
      ? 'If you are in immediate danger or having thoughts of self-harm, please call or text 988 (US) or reach out to local emergency services right now—you do not have to carry this alone.'
      : isQuarantine
      ? 'When you feel the urge to send a reactive message, it is usually a protective part of you trying to force certainty or relieve discomfort fast. Pausing to put this draft in quarantine is not weakness—it is self-mastery in action. Give this draft 20 to 60 minutes to sit while your nervous system settles, and let your calmer future self decide what actually needs to be said.'
      : 'What you are feeling right now is a signal, not a verdict. Often the heaviest moments are simply an old protective pattern trying to keep you safe in a familiar way, even when you are ready to outgrow it. You do not have to solve the whole story tonight—just take one small, steady microshift over the next 15 minutes and let yourself meet this moment without fighting it.',
    crisisAlert,
    source: 'fallback',
  };
}

async function runRealityCheckWithFallback(
  entryData: Partial<EntryPayload>,
  geminiApiKey: string,
  model: string
): Promise<RealityCheckResponse> {
  const crisisAlert = CRISIS_REGEX.test(entryData.text || '');
  if (!geminiApiKey) {
    return buildDeterministicFallback(entryData, crisisAlert);
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const systemInstruction = `You are Anchor, a deeply grounded, compassionate companion written in the voice and philosophy of "The Mountain Is You" by Brianna Wiest.
Write ONE cohesive, natural, human paragraph (4–6 sentences). Do NOT use numbered lists, section headers, or robotic clinical disclaimers like "No immediate risk of self-harm detected."
Weave these principles naturally into your prose:
- Self-sabotage and painful reactions are protective coping mechanisms trying to meet an unmet need for safety, familiarity, or connection—never a character flaw.
- Triggers and heavy emotions are information, not emergencies or permanent truths.
- Real change comes from one small, honest microshift—responding from your grounded future self rather than reacting from old pain.
If mode is quarantine, naturally encourage letting the draft sit for 20–60 minutes before deciding whether to send it.
If the entry mentions self-harm or immediate danger, gently prioritize directing the user to call or text 988 or emergency services.
Also identify 1 to 3 Beck/Burns distortions for the background chart (from: Catastrophizing, Mind Reading, Emotional Reasoning, All-or-Nothing Thinking, Discounting the Positive, Should Statements, Personalization, Fortune Telling, Overgeneralization, Labeling, or Balanced Appraisal).`;

  const userPrompt = `Mode: ${
    entryData.mode === 'quarantine'
      ? 'QUARANTINED TEXT DRAFT (user paused before sending a reactive message)'
      : 'THOUGHT CHECK-IN'
  }
Affect: ${entryData.moodLabel} (Mood: ${entryData.mood}/10, SUDS: ${entryData.suds}/100)
Triggers: ${
    entryData.triggers && entryData.triggers.length > 0
      ? entryData.triggers.join(', ')
      : 'None specified'
  }
User Entry:
"""
${entryData.text || ''}
"""

Respond with a single, warm, insightful paragraph in "reflection" and the 1–3 background tags in "distortions".`;

  const payload = {
    contents: [{ parts: [{ text: userPrompt }] }],
    systemInstruction: { parts: [{ text: systemInstruction }] },
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          distortions: { type: 'ARRAY', items: { type: 'STRING' } },
          reflection: { type: 'STRING' },
        },
        required: ['distortions', 'reflection'],
      },
    },
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': geminiApiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return buildDeterministicFallback(entryData, crisisAlert);

    const data = (await res.json()) as any;
    const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) return buildDeterministicFallback(entryData, crisisAlert);

    const parsed = JSON.parse(rawJson);
    return {
      ...parsed,
      crisisAlert,
      source: 'gemini',
    };
  } catch {
    return buildDeterministicFallback(entryData, crisisAlert);
  }
}
