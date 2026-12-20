export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AI?: Ai;
  GEMINI_API_KEY: string;
  ANCHOR_ACCESS_TOKEN: string;
  GEMINI_MODEL?: string;
  SPEECHIFY_API_KEY?: string;
  SPEECHIFY_VOICE_ID?: string;
}

const GEMINI_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
];

const WORKERS_AI_FALLBACK_MODELS = [
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
];

const TTS_MONTHLY_CHAR_CAP = 490000;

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

type RecommendedTool = 'pmr' | 'bodyscan' | 'breathing' | 'pmr_then_bodyscan' | 'none';
type ValueAlignment = 'aligned' | 'clashing' | 'threatened' | 'neutral';

const DEFAULT_CORE_VALUES = [
  'Trust / Loyalty',
  'Family',
  'Justice / Fairness / Equality',
  'Knowledge',
  'Appreciation & Reciprocity',
];

type StuckPointTheme =
  | 'none'
  | 'self_blame'
  | 'esteem_shame'
  | 'safety'
  | 'trust_intimacy'
  | 'power_control';

interface RealityCheckResponse {
  distortions: string[];
  reflection: string;
  recommendedTool?: RecommendedTool;
  toolReason?: string;
  relatedValues?: string[];
  valueAlignment?: ValueAlignment;
  valueInsight?: string;
  stuckPointTheme?: StuckPointTheme;
  stuckPointNote?: string;
  ifsRelevant?: boolean;
  ifsQuestion1?: string;
  ifsQuestion2?: string;
  crisisAlert?: boolean;
  source: 'gemini' | 'workers-ai' | 'safety';
  modelUsed?: string;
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

    if (url.pathname.startsWith('/api/hf/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return jsonResponse({ error: 'Method Not Allowed' }, 405);
      }
      const subPath = url.pathname.slice('/api/hf/'.length);
      if (!subPath.startsWith('onnx-community/Kokoro-82M-v1.0-ONNX/')) {
        return jsonResponse({ error: 'Forbidden model path' }, 403);
      }
      const targetUrl = `https://huggingface.co/${subPath}${url.search}`;
      const upstream = await fetch(targetUrl, {
        method: request.method,
        redirect: 'follow',
        headers: { 'User-Agent': 'Anchor-Worker/1.0' },
      });
      const headers = new Headers(upstream.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Cache-Control', 'public, max-age=86400');
      headers.delete('set-cookie');
      return new Response(upstream.body, {
        status: upstream.status,
        headers,
      });
    }

    if (url.pathname.startsWith('/api/')) {
      if (!(await isAuthorized(request, env))) {
        return jsonResponse({ error: 'Invalid or missing X-Anchor-Token' }, 401);
      }

      try {
        if (url.pathname === '/api/pep-talk' && request.method === 'POST') {
          const body = (await request.json()) as {
            streak?: number;
            repsToday?: number;
            moodLabel?: string;
          };
          const pepTalk = await runPepTalkWithFallback(
            Number(body.streak || 0),
            Number(body.repsToday || 0),
            String(body.moodLabel || 'Flat / Guarded'),
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
            env.AI
          );
          if (!pepTalk) {
            return jsonResponse({ error: 'All live AI models are temporarily unavailable.' }, 503);
          }
          return jsonResponse({ pepTalk });
        }

        if (url.pathname === '/api/worksheet-feedback' && request.method === 'POST') {
          const input = (await request.json().catch(() => null)) as { title?: unknown; first?: unknown; second?: unknown } | null;
          if (!input || typeof input.title !== 'string' || typeof input.first !== 'string' || typeof input.second !== 'string' ||
              input.first.length > 2000 || input.second.length > 2000 || !(input.first.trim() || input.second.trim()) ||
              !Object.prototype.hasOwnProperty.call(WORKSHEET_LESSONS, input.title)) {
            return jsonResponse({ error: 'Invalid worksheet answers' }, 400);
          }
          if (CRISIS_REGEX.test(input.first + ' ' + input.second)) {
            return jsonResponse({ source: 'safety', reflection: 'If you may hurt yourself or are in immediate danger, pause this exercise and reach out now. In the US, call or text 988 for crisis support; call local emergency services if there is immediate danger.' });
          }
          const coached = await coachWorksheet(
            input.title,
            input.first,
            input.second,
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
            env.AI
          );
          if (!coached) {
            return jsonResponse({ error: 'All live AI models are temporarily unavailable.' }, 503);
          }
          return jsonResponse(coached);
        }

        if (url.pathname === '/api/worksheets') {
          if (request.method === 'GET') {
            const { results } = await env.DB.prepare('SELECT * FROM worksheets ORDER BY created DESC LIMIT 200').all();
            return jsonResponse({ worksheets: results });
          }
          if (request.method === 'POST') {
            const w = await request.json() as Record<string, unknown> | null;
            if (!w || typeof w.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(w.id) ||
                !['created', 'title', 'first', 'second'].every(k => typeof w[k] === 'string' && (w[k] as string).length <= 2000) ||
                typeof w.created !== 'string' || !Number.isFinite(Date.parse(w.created))) {
              return jsonResponse({ error: 'Invalid worksheet' }, 400);
            }
            await env.DB.prepare('INSERT OR IGNORE INTO worksheets (id, created, title, first, second) VALUES (?, ?, ?, ?, ?)')
              .bind(w.id, w.created, w.title, w.first, w.second).run();
            return jsonResponse({ ok: true, id: w.id });
          }
        }

        if (url.pathname === '/api/daily-banner' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as {
            timeOfDay?: string;
            streak?: number;
            nonce?: string;
          };
          const banner = await runDailyBannerWithFallback(
            body.timeOfDay || 'day',
            Number(body.streak || 0),
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
            env.AI,
            body.nonce || String(Date.now())
          );
          if (!banner) {
            return jsonResponse({ error: 'All live AI models are temporarily unavailable.' }, 503);
          }
          return jsonResponse(banner);
        }

        if (url.pathname === '/api/therapy-prep' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as {
            rangeDays?: number;
            entries?: Partial<EntryPayload>[];
            coreValues?: string[];
          };
          const prep = await runTherapyPrepWithFallback(
            Number(body.rangeDays || 14),
            Array.isArray(body.entries) ? body.entries : [],
            Array.isArray(body.coreValues) && body.coreValues.length ? body.coreValues : DEFAULT_CORE_VALUES,
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
            env.AI
          );
          if (!prep) {
            return jsonResponse({ error: 'All live AI models are temporarily unavailable.' }, 503);
          }
          return jsonResponse(prep);
        }

        if (url.pathname === '/api/streak-note' && request.method === 'POST') {
          const body = (await request.json()) as {
            streak?: number;
            totalEntries?: number;
            breathingCount?: number;
          };
          const note = await runStreakNoteWithFallback(
            Number(body.streak || 1),
            Number(body.totalEntries || 1),
            Number(body.breathingCount || 0),
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
            env.AI
          );
          if (!note) {
            return jsonResponse({ error: 'All live AI models are temporarily unavailable.' }, 503);
          }
          return jsonResponse({ note });
        }

        if (url.pathname === '/api/values') {
          await env.DB.prepare(
            `CREATE TABLE IF NOT EXISTS user_settings (
              key TEXT PRIMARY KEY,
              value_json TEXT NOT NULL,
              updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            )`
          ).run();

          if (request.method === 'GET') {
            const row = await env.DB.prepare(
              'SELECT value_json FROM user_settings WHERE key = ?'
            )
              .bind('core_values')
              .first<{ value_json?: string }>();
            const values = safeJsonParse<string[]>(row?.value_json, DEFAULT_CORE_VALUES);
            return jsonResponse({ values: values.length ? values : DEFAULT_CORE_VALUES });
          }

          if (request.method === 'POST') {
            const body = (await request.json().catch(() => null)) as { values?: unknown } | null;
            const raw = Array.isArray(body?.values) ? body.values : [];
            const cleaned = raw
              .filter((v): v is string => typeof v === 'string')
              .map((v) => v.trim())
              .filter((v) => v.length > 0 && v.length <= 60)
              .slice(0, 7);
            if (!cleaned.length) {
              return jsonResponse({ error: 'At least one core value is required' }, 400);
            }
            const now = new Date().toISOString();
            await env.DB.prepare(
              `INSERT INTO user_settings (key, value_json, updated_at)
               VALUES ('core_values', ?, ?)
               ON CONFLICT(key) DO UPDATE SET
                 value_json = excluded.value_json,
                 updated_at = excluded.updated_at`
            )
              .bind(JSON.stringify(cleaned), now)
              .run();
            return jsonResponse({ ok: true, values: cleaned });
          }
        }

        if (url.pathname === '/api/tts-usage' && request.method === 'GET') {
          const usage = await getTtsUsage(env.DB);
          return jsonResponse({
            ...usage,
            cap: TTS_MONTHLY_CHAR_CAP,
            remaining: Math.max(0, TTS_MONTHLY_CHAR_CAP - usage.charsUsed),
            configured: Boolean(env.SPEECHIFY_API_KEY),
          });
        }

        if (url.pathname === '/api/tts' && request.method === 'POST') {
          if (!env.SPEECHIFY_API_KEY) {
            return jsonResponse({ error: 'SPEECHIFY_API_KEY is not configured in Cloudflare Secrets' }, 503);
          }
          const body = (await request.json().catch(() => null)) as { text?: unknown; voiceId?: unknown } | null;
          const text = typeof body?.text === 'string' ? body.text.trim() : '';
          if (!text || text.length > 3000) {
            return jsonResponse({ error: 'Text must be between 1 and 3000 characters' }, 400);
          }
          const usage = await getTtsUsage(env.DB);
          if (usage.charsUsed + text.length > TTS_MONTHLY_CHAR_CAP) {
            return jsonResponse(
              {
                error: 'Monthly Speechify character cap reached',
                charsUsed: usage.charsUsed,
                cap: TTS_MONTHLY_CHAR_CAP,
              },
              429
            );
          }
          const voiceId =
            typeof body?.voiceId === 'string' && body.voiceId.trim()
              ? body.voiceId.trim()
              : env.SPEECHIFY_VOICE_ID || 'geffen_32';

          const ttsRes = await fetch('https://api.speechify.ai/v1/audio/stream', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.SPEECHIFY_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              input: text,
              voice_id: voiceId,
              model: 'simba-3.2',
            }),
            signal: AbortSignal.timeout(20000),
          });

          if (!ttsRes.ok) {
            return jsonResponse({ error: `Speechify API error (${ttsRes.status})` }, 502);
          }

          const audioBytes = await ttsRes.arrayBuffer();
          const newTotal = await incrementTtsUsage(env.DB, usage.monthKey, text.length);
          return new Response(audioBytes, {
            status: 200,
            headers: {
              'Content-Type': 'audio/mpeg',
              'Cache-Control': 'no-store',
              'X-TTS-Chars-Used': String(newTotal),
              'X-TTS-Chars-Remaining': String(Math.max(0, TTS_MONTHLY_CHAR_CAP - newTotal)),
            },
          });
        }

        if (url.pathname === '/api/voice-note' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as Partial<EntryPayload> & {
            coreValues?: string[];
            relatedValues?: string[];
            valueAlignment?: ValueAlignment;
          };
          const note = await runVoiceNoteWithFallback(
            body,
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
            env.AI
          );
          if (!note) {
            return jsonResponse({ error: 'All live AI models are temporarily unavailable.' }, 503);
          }
          return jsonResponse(note);
        }

        if (url.pathname === '/api/ifs-response' && request.method === 'POST') {
          const body = (await request.json().catch(() => null)) as {
            moodLabel?: string;
            suds?: number;
            text?: string;
            guardFear?: string;
            youngerFeeling?: string;
          } | null;
          if (!body || (!(body.guardFear || '').trim() && !(body.youngerFeeling || '').trim())) {
            return jsonResponse({ error: 'Please answer at least one IFS question' }, 400);
          }
          const ifs = await runIfsResponseWithFallback(
            body,
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
            env.AI
          );
          if (!ifs) {
            return jsonResponse({ error: 'All live AI models are temporarily unavailable.' }, 503);
          }
          return jsonResponse(ifs);
        }

        if (url.pathname === '/api/reality-check' && request.method === 'POST') {
          const body = (await request.json()) as Partial<EntryPayload> & { coreValues?: string[] };
          const recentHistory = await fetchRecentHistoryContext(env.DB, body.id);
          const analysis = await runRealityCheckWithFallback(
            body,
            env.GEMINI_API_KEY,
            env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
            env.AI,
            recentHistory
          );
          if (!analysis) {
            return jsonResponse(
              { error: 'All live AI models are temporarily unavailable. Please try again in a moment.' },
              503
            );
          }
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

async function fetchRecentHistoryContext(db: D1Database, excludeId?: string): Promise<string> {
  try {
    const { results } = await db
      .prepare(
        'SELECT id, date_str, mood_label, mood, suds, triggers_json, text, ai_feedback_json FROM entries WHERE deleted_at IS NULL ORDER BY timestamp DESC LIMIT 10'
      )
      .all();

    const rows = (results || []).filter((r: any) => !excludeId || String(r.id) !== excludeId).slice(0, 8);
    if (!rows.length) return 'No prior entries yet.';

    const distortionCounts: Record<string, number> = {};
    const lines = rows.map((r: any) => {
      const fb = safeJsonParse<{ distortions?: string[]; stuckPointTheme?: string } | null>(r.ai_feedback_json, null);
      for (const d of fb?.distortions || []) {
        if (d && d !== 'Balanced Appraisal' && d !== 'Self-Observation') {
          distortionCounts[d] = (distortionCounts[d] || 0) + 1;
        }
      }
      const snippet = String(r.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      return `- [${r.date_str}] Mood: ${r.mood_label} (${r.mood}/10, SUDS ${r.suds}): "${snippet}"`;
    });

    const topPatterns = Object.entries(distortionCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k, v]) => `${k} (${v}x)`)
      .join(', ');

    return `Recent patterns observed: ${topPatterns || 'None dominant yet'}\nRecent entries (newest first):\n${lines.join('\n')}`;
  } catch {
    return 'Recent history unavailable.';
  }
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callLiveLlmText(
  systemInstruction: string,
  userPrompt: string,
  geminiApiKey: string,
  primaryModel: string,
  aiBinding?: Ai,
  maxTokens = 500
): Promise<{ text: string; source: 'gemini' | 'workers-ai'; modelUsed: string } | null> {
  if (geminiApiKey) {
    const geminiModels = Array.from(new Set([primaryModel, ...GEMINI_FALLBACK_MODELS].filter(Boolean)));
    const payload = {
      contents: [{ parts: [{ text: userPrompt }] }],
      systemInstruction: { parts: [{ text: systemInstruction }] },
    };

    for (const modelName of geminiModels) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as any;
        const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        if (text) {
          return { text, source: 'gemini', modelUsed: modelName };
        }
      } catch {
        // Try next Gemini model
      }
    }
  }

  if (aiBinding) {
    for (const cfModel of WORKERS_AI_FALLBACK_MODELS) {
      try {
        const aiRes = (await aiBinding.run(cfModel as any, {
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: maxTokens,
          temperature: 0.5,
        })) as any;
        const text = String(
          typeof aiRes?.response === 'string'
            ? aiRes.response
            : aiRes?.choices?.[0]?.message?.content || ''
        ).trim();
        if (text) {
          return { text, source: 'workers-ai', modelUsed: cfModel };
        }
      } catch {
        // Try next Workers AI model
      }
    }
  }

  return null;
}

async function callLiveLlmJson<T>(
  systemInstruction: string,
  userPrompt: string,
  responseSchema: Record<string, unknown>,
  workersJsonShape: string,
  geminiApiKey: string,
  primaryModel: string,
  aiBinding?: Ai,
  maxTokens = 900,
  temperature = 0.4
): Promise<{ data: T; source: 'gemini' | 'workers-ai'; modelUsed: string } | null> {
  if (geminiApiKey) {
    const geminiModels = Array.from(new Set([primaryModel, ...GEMINI_FALLBACK_MODELS].filter(Boolean)));
    const payload = {
      contents: [{ parts: [{ text: userPrompt }] }],
      systemInstruction: { parts: [{ text: systemInstruction }] },
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema,
        temperature,
      },
    };

    for (const modelName of geminiModels) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as any;
        const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawJson) continue;
        const parsed = extractJsonObject(rawJson);
        if (parsed) {
          return { data: parsed as unknown as T, source: 'gemini', modelUsed: modelName };
        }
      } catch {
        // Try next Gemini model
      }
    }
  }

  if (aiBinding) {
    const cfSystem = `${systemInstruction}\n\nReturn ONLY a raw JSON object (no markdown fences, no commentary) matching this shape:\n${workersJsonShape}`;
    for (const cfModel of WORKERS_AI_FALLBACK_MODELS) {
      try {
        const aiRes = (await aiBinding.run(cfModel as any, {
          messages: [
            { role: 'system', content: cfSystem },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: maxTokens,
          temperature,
        })) as any;
        const rawText =
          typeof aiRes?.response === 'string'
            ? aiRes.response
            : typeof aiRes?.choices?.[0]?.message?.content === 'string'
              ? aiRes.choices[0].message.content
              : '';
        if (!rawText) continue;
        const parsed = extractJsonObject(rawText);
        if (parsed) {
          return { data: parsed as unknown as T, source: 'workers-ai', modelUsed: cfModel };
        }
      } catch {
        // Try next Workers AI model
      }
    }
  }

  return null;
}

async function runRealityCheckWithFallback(
  entryData: Partial<EntryPayload> & { coreValues?: string[] },
  geminiApiKey: string,
  primaryModel: string,
  aiBinding?: Ai,
  recentHistory = ''
): Promise<RealityCheckResponse | null> {
  const crisisAlert = CRISIS_REGEX.test(entryData.text || '');

  const systemInstruction = `You are Anchor, a grounded, perceptive, evidence-based CBT/ACT/DBT/CPT reflection companion who learns from what the user actually writes in the moment.
CRITICAL RULE: Read the user's selected mood face (Mood score / label), SUDS level, and actual journal text FIRST before choosing your tone. NEVER assume the user is upset, spiraling, or having a mood swing if they are simply making a calm observation, reflecting on a pattern, or logging a neutral/positive moment.
LONGITUDINAL CONTEXT RULE: You are given a brief summary of the user's recent journal entries so you can learn his baseline, communication style, recurring themes (such as black-and-white thinking, catastrophizing, or wins), and progress over time. Use that history ONLY when it genuinely illuminates today's entry—never let past negative entries override a calm, neutral, or positive entry today.

Match your tone to what is actually happening in the entry:
1. NEUTRAL / OBSERVATIONAL / META-REFLECTION (e.g., calmly noticing black-and-white thinking, analyzing a habit, or making a matter-of-fact observation without high distress):
   - Meet him as an intelligent, curious partner. Acknowledge the clarity of the observation, explore how the pattern works (without lecturing or telling him to "cool down"), and offer one thoughtful Socratic or CBT angle to deepen the insight.
2. POSITIVE / STEADY / WINS (Mood >= 8 and low SUDS):
   - Reinforce the win or steadiness genuinely without being cheesy or assuming something bad is coming. Note what helped or what value it reflects.
3. TRIGGERED / DISTRESSED / SPIRALING / SELF-CRITICAL:
   - Slow the thought down before trying to "fix" it. Be direct, warm, and grounded—never robotic or patronizing.
   - Use evidence-based CBT/DBT therapist moves ONLY when they fit the entry:
     • Spot the hooks (absolute words, labels, "either/or" traps)
     • Map triggers & function (what happened right before, what emotion sits underneath, what the thought might be trying to protect)
     • Trace the core belief ("If that's true, what does it mean about me?")
     • Test reality with evidence (facts for/against, exceptions filtered out)
     • Continuum / 0–100 scaling ("Where does this actually land on a 0–100 scale?")
     • Swapping "but" for "and" (dialectical framing)
     • The friend test ("If a close friend did this, how would you read it?")
     • Defusion / naming the story ("Notice the 'all-or-nothing' headline your mind is serving up")
     • Collaborative Socratic curiosity or a small "good enough" behavioral experiment.

Write ONE cohesive, natural, human paragraph (4–6 sentences) in "reflection". No numbered lists, no section headers, no robotic therapy clichés.
If the entry mentions self-harm or immediate danger, clearly and warmly direct him to call or text 988 (US) or local emergency services right now.

COGNITIVE DISTORTIONS ("distortions"):
Identify 1 to 3 relevant tags from Beck/Burns' cognitive model ONLY when actually present in the text (or being explicitly observed by the user):
- "All-or-Nothing Thinking" (Dichotomous / Black-and-White / Polarized Thinking)
- "Overgeneralization" (sweeping rules from a single event: "always", "never")
- "Mental Filtering" (locking onto one negative detail and ignoring the rest)
- "Discounting the Positive" (brushing off wins as flukes or saying they don't count)
- "Mind Reading" (assuming what others think without evidence)
- "Fortune Telling" (predicting a bad outcome as certain)
- "Catastrophizing" (magnification & minimization: blowing mistakes up, shrinking strengths)
- "Emotional Reasoning" (treating a feeling as hard proof: "I feel X, so I am X")
- "Should Statements" (rigid "should" / "must" rules for self or others)
- "Labeling" (slapping a fixed, global tag on self or others instead of describing behavior)
- "Personalization & Blame" (taking responsibility for things outside control, or dumping all fault outward)
If no active distortion is driving distress, use "Balanced Appraisal" or "Self-Observation".

CPT TRAUMA STUCK POINTS ("stuckPointTheme" and "stuckPointNote"):
ONLY when the entry genuinely reflects a deeper trauma-related stuck point, identify the single closest theme; otherwise set "stuckPointTheme" to "none" and "stuckPointNote" to "":
- "self_blame": Assimilated self-blame beliefs ("I'm to blame," "I should have known," "It wasn't that bad so I shouldn't be affected")
- "esteem_shame": Core shame/worthlessness ("I'm damaged forever," "I'm unlovable," "I'm worthless")
- "safety": Global danger beliefs ("The world is completely unsafe," "If I let my guard down something bad will happen," "Must stay on high alert")
- "trust_intimacy": Relational threat beliefs ("If I let people get close I'll get hurt," "People always let me down," "No one can understand")
- "power_control": Rigid control/helplessness ("I must control everything," "I have no control over my future")
If a stuck point is genuinely present, write 1 concise, compassionate Socratic sentence in "stuckPointNote" using A-B-C framing or developmental context (e.g., recognizing a child's limited power at the time); otherwise return "".

SOMATIC TOOL ("recommendedTool" and "toolReason"):
- "pmr": High-energy anger, clenched jaw, tight fists, acute panic, intense physical tension.
- "bodyscan": Mild anxiety, looping thoughts, numbness/disconnection, lying awake overthinking.
- "pmr_then_bodyscan": Both intense physical charge AND racing thoughts.
- "breathing": Quick 4-7-8 nervous-system reset when mildly activated.
- "none": Neutral/observational entries, calm entries, or Happy/Great entries (do NOT recommend somatic tools when he is simply making a calm observation).

ACT CORE VALUES ("relatedValues", "valueAlignment", "valueInsight"):
- "relatedValues": 0 to 2 exact strings from the user's Core Values list that clearly apply (empty array if none).
- "valueAlignment": "aligned", "clashing", "threatened", or "neutral".
- "valueInsight": 1 crisp sentence if relatedValues is non-empty; otherwise "".

IFS PROTECTIVE PARTS ("ifsRelevant", "ifsQuestion1", "ifsQuestion2"):
- "ifsRelevant": true ONLY if the entry clearly involves a strong protective reaction (anger, defensiveness, shutting down, panic, hypervigilance, or a relational wound). Set to false for calm, observational, positive, or ordinary entries.
- "ifsQuestion1" / "ifsQuestion2": If ifsRelevant is true, write two natural, tailored questions (what the protective reaction is trying to protect him from, and what softer/younger feeling sits underneath). Otherwise return "".`;

  const activeValues =
    Array.isArray(entryData.coreValues) && entryData.coreValues.length > 0
      ? entryData.coreValues
      : DEFAULT_CORE_VALUES;

  const userPrompt = `Core Values: ${activeValues.join(', ')}
Recent History Context:
${recentHistory || 'No prior entries yet.'}

Selected Mood Face: ${entryData.moodLabel || 'Unspecified'} (Mood: ${entryData.mood ?? 'N/A'}/10, SUDS: ${entryData.suds ?? 'N/A'}/100)
Triggers: ${
    entryData.triggers && entryData.triggers.length > 0
      ? entryData.triggers.join(', ')
      : 'None specified'
  }
User Entry:
"""
${entryData.text || ''}
"""

Return ONLY valid JSON matching the required schema.`;

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      distortions: { type: 'ARRAY', items: { type: 'STRING' } },
      reflection: { type: 'STRING' },
      recommendedTool: {
        type: 'STRING',
        enum: ['pmr', 'bodyscan', 'breathing', 'pmr_then_bodyscan', 'none'],
      },
      toolReason: { type: 'STRING' },
      relatedValues: { type: 'ARRAY', items: { type: 'STRING' } },
      valueAlignment: {
        type: 'STRING',
        enum: ['aligned', 'clashing', 'threatened', 'neutral'],
      },
      valueInsight: { type: 'STRING' },
      stuckPointTheme: {
        type: 'STRING',
        enum: ['none', 'self_blame', 'esteem_shame', 'safety', 'trust_intimacy', 'power_control'],
      },
      stuckPointNote: { type: 'STRING' },
      ifsRelevant: { type: 'BOOLEAN' },
      ifsQuestion1: { type: 'STRING' },
      ifsQuestion2: { type: 'STRING' },
    },
    required: [
      'distortions',
      'reflection',
      'recommendedTool',
      'toolReason',
      'relatedValues',
      'valueAlignment',
      'valueInsight',
      'stuckPointTheme',
      'stuckPointNote',
      'ifsRelevant',
      'ifsQuestion1',
      'ifsQuestion2',
    ],
  };

  // 1. Try Gemini primary model + Gemini free-tier fallback models
  if (geminiApiKey) {
    const geminiModels = Array.from(new Set([primaryModel, ...GEMINI_FALLBACK_MODELS].filter(Boolean)));
    const payload = {
      contents: [{ parts: [{ text: userPrompt }] }],
      systemInstruction: { parts: [{ text: systemInstruction }] },
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema,
      },
    };

    for (const modelName of geminiModels) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        });

        if (!res.ok) continue;

        const data = (await res.json()) as any;
        const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawJson) continue;

        const parsed = extractJsonObject(rawJson);
        if (parsed && typeof parsed.reflection === 'string' && parsed.reflection.trim()) {
          return {
            ...(parsed as unknown as RealityCheckResponse),
            crisisAlert,
            source: 'gemini',
            modelUsed: modelName,
          };
        }
      } catch {
        // Try next Gemini model
      }
    }
  }

  // 2. Fallback to Cloudflare Workers AI free-tier models
  if (aiBinding) {
    const workersJsonInstruction = `${systemInstruction}

Return ONLY a raw JSON object (no markdown fences, no commentary) with these exact keys:
{
  "distortions": ["string"],
  "reflection": "string",
  "recommendedTool": "pmr" | "bodyscan" | "breathing" | "pmr_then_bodyscan" | "none",
  "toolReason": "string",
  "relatedValues": ["string"],
  "valueAlignment": "aligned" | "clashing" | "threatened" | "neutral",
  "valueInsight": "string",
  "stuckPointTheme": "none" | "self_blame" | "esteem_shame" | "safety" | "trust_intimacy" | "power_control",
  "stuckPointNote": "string",
  "ifsRelevant": false,
  "ifsQuestion1": "string",
  "ifsQuestion2": "string"
}`;

    for (const cfModel of WORKERS_AI_FALLBACK_MODELS) {
      try {
        const aiRes = (await aiBinding.run(cfModel as any, {
          messages: [
            { role: 'system', content: workersJsonInstruction },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: 900,
          temperature: 0.4,
        })) as any;

        const rawText =
          typeof aiRes?.response === 'string'
            ? aiRes.response
            : typeof aiRes?.choices?.[0]?.message?.content === 'string'
              ? aiRes.choices[0].message.content
              : '';

        if (!rawText) continue;

        const parsed = extractJsonObject(rawText);
        if (parsed && typeof parsed.reflection === 'string' && parsed.reflection.trim()) {
          return {
            ...(parsed as unknown as RealityCheckResponse),
            crisisAlert,
            source: 'workers-ai',
            modelUsed: cfModel,
          };
        }
      } catch {
        // Try next Workers AI model
      }
    }
  }

  // 3. Safety-only guardrail if crisis language was detected while all AI providers are down
  if (crisisAlert) {
    return {
      distortions: [],
      reflection:
        'If you are in immediate danger or having thoughts of self-harm, please call or text 988 (US) or reach out to local emergency services right now—you do not have to carry this alone.',
      recommendedTool: 'none',
      toolReason: '',
      relatedValues: [],
      valueAlignment: 'neutral',
      valueInsight: '',
      stuckPointTheme: 'none',
      stuckPointNote: '',
      ifsRelevant: false,
      ifsQuestion1: '',
      ifsQuestion2: '',
      crisisAlert: true,
      source: 'safety',
    };
  }

  return null;
}

async function runStreakNoteWithFallback(
  streak: number,
  totalEntries: number,
  breathingCount: number,
  geminiApiKey: string,
  model: string,
  aiBinding?: Ai
): Promise<string | null> {
  const systemInstruction = `You are Anchor, a grounded, straight-shooting self-mastery companion. Write 2 concise, warm, human sentences acknowledging the user's consistency without being cheesy or robotic. No emojis, no bullet points.`;
  const userPrompt = `Current streak: ${streak} day(s). Total logged entries: ${totalEntries}. Breathing resets completed: ${breathingCount}. Write a brief, genuine note about showing up consistently.`;
  const res = await callLiveLlmText(systemInstruction, userPrompt, geminiApiKey, model, aiBinding, 160);
  return res ? res.text : null;
}

async function runPepTalkWithFallback(
  streak: number,
  repsToday: number,
  moodLabel: string,
  geminiApiKey: string,
  model: string,
  aiBinding?: Ai
): Promise<string | null> {
  const systemInstruction = `You are Anchor, a grounded, straight-shooting personal coach. Write 2 to 3 concise, human sentences tailored to the user's current mood and daily reps. No emojis, no bullet points, no clichés.`;
  const userPrompt = `Current mood: ${moodLabel}. Streak: ${streak} day(s). Check-ins logged today: ${repsToday}. Give a grounded, encouraging pep talk that matches this mood.`;
  const res = await callLiveLlmText(systemInstruction, userPrompt, geminiApiKey, model, aiBinding, 200);
  return res ? res.text : null;
}

const DAILY_BANNER_ANGLES = [
  { show: 'The Office', vibe: 'Michael Scott accidental wisdom—heartfelt, slightly absurd confidence that somehow lands' },
  { show: 'The Office', vibe: 'Jim Halpert dry, reassuring camera-glance perspective on an absurd day' },
  { show: 'The Office', vibe: 'Dwight Schrute intense, overly prepared readiness applied to emotional steadiness' },
  { show: 'The Office', vibe: 'Pam Beesly quiet courage, small honest steps, and celebrating showing up' },
  { show: 'The Office', vibe: 'Stanley Hudson fierce boundary-setting and protecting your peace without apology' },
  { show: 'The Office', vibe: 'Kevin Malone delightfully simple, low-pressure philosophy ("why waste time...")' },
  { show: 'The Office', vibe: 'Darryl Philbin grounded, cool-headed practicality and calm leadership' },
  { show: 'The Office', vibe: 'Dunder Mifflin conference-room absurdity turned into a warm nudge to check in' },
  { show: 'Parks and Recreation', vibe: 'Leslie Knope color-coded binder enthusiasm and fierce belief in your potential' },
  { show: 'Parks and Recreation', vibe: 'Ron Swanson deadpan, minimalist practicality and self-reliant calm' },
  { show: 'Parks and Recreation', vibe: 'Chris Traeger literally the most encouraging, upbeat hype-man energy' },
  { show: 'Parks and Recreation', vibe: 'Ben Wyatt calm, nerdy, grounded steadiness when everything feels chaotic' },
  { show: 'Parks and Recreation', vibe: 'Donna Meagle & Tom Haverford "Treat Yo Self" energy—permission for real self-compassion' },
  { show: 'Parks and Recreation', vibe: 'April Ludgate dry, begrudgingly caring deadpan support' },
  { show: 'Parks and Recreation', vibe: 'Andy Dwyer earnest golden-retriever optimism about starting fresh' },
  { show: 'Parks and Recreation', vibe: 'Pawnee town-hall chaos reframed as a gentle reminder to breathe and reset' },
];

async function runDailyBannerWithFallback(
  timeOfDay: string,
  streak: number,
  geminiApiKey: string,
  model: string,
  aiBinding?: Ai,
  nonce = ''
): Promise<{ headline: string; subline: string; source: 'gemini' | 'workers-ai'; modelUsed: string } | null> {
  const pick = DAILY_BANNER_ANGLES[Math.floor(Math.random() * DAILY_BANNER_ANGLES.length)];

  const systemInstruction = `You are Anchor, a sharp, warm, funny companion greeting the user when they open their CBT/ACT app.
Generate a completely original, clever two-part banner inspired by ${pick.show}:
- Angle for THIS load: ${pick.vibe}.
- "headline": punchy bold line (under 13 words) with a fun, recognizable nod to ${pick.show} or that character's voice/energy.
- "subline": short complementary follow-up line (under 16 words) that flows naturally right before the link "Need a Pep Talk? →".
STRICT RULES:
- Never mention coffee, caffeine, "heavy lifting", or generic morning-grind clichés.
- Never repeat generic Hallmark platitudes, never preach, and no emojis.
- Keep it fresh, specific to the assigned show/angle, and genuinely smile-inducing.`;

  const userPrompt = `Time of day: ${timeOfDay}. Current streak: ${streak} day(s). Show: ${pick.show}. Angle: ${pick.vibe}. Nonce: ${nonce || Date.now()}. Return JSON with "headline" and "subline".`;
  const schema = {
    type: 'OBJECT',
    properties: {
      headline: { type: 'STRING' },
      subline: { type: 'STRING' },
    },
    required: ['headline', 'subline'],
  };
  const shape = `{ "headline": "string", "subline": "string" }`;
  const res = await callLiveLlmJson<{ headline: string; subline: string }>(
    systemInstruction,
    userPrompt,
    schema,
    shape,
    geminiApiKey,
    model,
    aiBinding,
    180,
    0.95
  );
  if (!res || !res.data.headline || !res.data.subline) return null;
  return {
    headline: res.data.headline,
    subline: res.data.subline,
    source: res.source,
    modelUsed: res.modelUsed,
  };
}

interface TherapyPrepResponse {
  recurringLoops: string[];
  valuesTensions: string[];
  whatWorked: string;
  sessionQuestions: string[];
  source: 'gemini' | 'workers-ai';
  modelUsed?: string;
}

async function runTherapyPrepWithFallback(
  rangeDays: number,
  entries: Partial<EntryPayload>[],
  coreValues: string[],
  geminiApiKey: string,
  model: string,
  aiBinding?: Ai
): Promise<TherapyPrepResponse | null> {
  const realEntries = entries.filter((e) => !e.isSample).slice(0, 60);
  const compactEntries = realEntries.map((e) => ({
    date: e.dateStr,
    mood: e.moodLabel,
    suds: e.suds,
    triggers: e.triggers || [],
    text: String(e.text || '').slice(0, 280),
  }));

  const systemInstruction = `You are a skilled CBT/ACT/CPT clinician helping the user prepare a concise, honest therapy session brief from their recent journal entries.
Be specific to what they actually logged—do not invent patterns that aren't in the entries.
Return JSON with:
- "recurringLoops": 2 to 4 concise bullet strings naming actual recurring thought loops or triggers from the entries
- "valuesTensions": 1 to 3 concise strings naming where their entries touched or clashed with their Core Values
- "whatWorked": 2 to 3 grounded sentences summarizing what helped, moments of steadiness, or wins
- "sessionQuestions": 3 specific, thoughtful questions they could bring to their therapist.`;

  const userPrompt = `Timeframe: Last ${rangeDays} days
Core Values: ${coreValues.join(', ')}
Entries (${compactEntries.length}):
${JSON.stringify(compactEntries)}`;

  const schema = {
    type: 'OBJECT',
    properties: {
      recurringLoops: { type: 'ARRAY', items: { type: 'STRING' } },
      valuesTensions: { type: 'ARRAY', items: { type: 'STRING' } },
      whatWorked: { type: 'STRING' },
      sessionQuestions: { type: 'ARRAY', items: { type: 'STRING' } },
    },
    required: ['recurringLoops', 'valuesTensions', 'whatWorked', 'sessionQuestions'],
  };
  const shape = `{ "recurringLoops": ["string"], "valuesTensions": ["string"], "whatWorked": "string", "sessionQuestions": ["string"] }`;

  const res = await callLiveLlmJson<Omit<TherapyPrepResponse, 'source' | 'modelUsed'>>(
    systemInstruction,
    userPrompt,
    schema,
    shape,
    geminiApiKey,
    model,
    aiBinding,
    900
  );
  if (!res) return null;
  return {
    ...res.data,
    source: res.source,
    modelUsed: res.modelUsed,
  };
}

const WORKSHEET_LESSONS: Record<string, { purpose: string; prompts: string[] }> = {
  "Check the prediction": {
    "purpose": "Separate observations from guesses without replacing a scary guess with a comforting certainty.",
    "prompts": [
      "What would a camera have recorded?",
      "What is another plausible explanation or outcome?"
    ]
  },
  "Put the worry in perspective": {
    "purpose": "Separate what is possible from what is likely, then identify a response you can control.",
    "prompts": [
      "What is the most likely outcome, based on what you know?",
      "If the harder outcome happens, what could help you handle it?"
    ]
  },
  "Try the friend test": {
    "purpose": "Keep the standard you care about while replacing a rigid rule with a fairer one.",
    "prompts": [
      "What rigid rule or either-or judgment are you applying?",
      "What would you say to a friend in this situation?"
    ]
  },
  "Separate feeling from evidence": {
    "purpose": "Acknowledge the feeling without treating it as proof about the situation.",
    "prompts": [
      "What are you feeling, and what does that feeling seem to tell you?",
      "What facts support or challenge that conclusion?"
    ]
  },
  "Balanced perspective": {
    "purpose": "Make room for other facts and explanations without minimizing what genuinely hurt.",
    "prompts": [
      "What happened that you can directly observe?",
      "What is one balanced way to look at it?"
    ]
  }
};

async function coachWorksheet(
  title: string,
  first: string,
  second: string,
  key: string,
  model: string,
  aiBinding?: Ai
): Promise<{ source: 'gemini' | 'workers-ai'; reflection: string; question: string; modelUsed?: string } | null> {
  const lesson = WORKSHEET_LESSONS[title];
  const systemInstruction = `You are a grounded CBT/ACT therapist reviewing a brief worksheet the user just completed.
Be warm, specific to their exact answers, and concise.
Return JSON with:
- "reflection": 2 to 3 clear sentences reflecting back what they noticed and why it matters
- "question": 1 natural, Socratic follow-up question tailored directly to their answers.`;

  const userPrompt = `Worksheet: ${title}
Purpose: ${lesson.purpose}
Prompt 1 (${lesson.prompts[0]}): ${first}
Prompt 2 (${lesson.prompts[1]}): ${second}`;

  const schema = {
    type: 'OBJECT',
    properties: {
      reflection: { type: 'STRING' },
      question: { type: 'STRING' },
    },
    required: ['reflection', 'question'],
  };
  const shape = `{ "reflection": "string", "question": "string" }`;

  const res = await callLiveLlmJson<{ reflection: string; question: string }>(
    systemInstruction,
    userPrompt,
    schema,
    shape,
    key,
    model,
    aiBinding,
    400
  );
  if (!res || !res.data.reflection) return null;
  return {
    source: res.source,
    reflection: res.data.reflection,
    question: res.data.question || '',
    modelUsed: res.modelUsed,
  };
}

function getCurrentMonthKey(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

async function ensureTtsTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS tts_usage (
        month_key TEXT PRIMARY KEY,
        chars_used INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      )`
    )
    .run();
}

async function getTtsUsage(db: D1Database): Promise<{ monthKey: string; charsUsed: number }> {
  await ensureTtsTable(db);
  const monthKey = getCurrentMonthKey();
  const row = await db
    .prepare('SELECT chars_used FROM tts_usage WHERE month_key = ?')
    .bind(monthKey)
    .first<{ chars_used?: number }>();
  return { monthKey, charsUsed: Number(row?.chars_used || 0) };
}

async function incrementTtsUsage(db: D1Database, monthKey: string, delta: number): Promise<number> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO tts_usage (month_key, chars_used, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(month_key) DO UPDATE SET
         chars_used = tts_usage.chars_used + excluded.chars_used,
         updated_at = excluded.updated_at`
    )
    .bind(monthKey, delta, now)
    .run();
  const row = await db
    .prepare('SELECT chars_used FROM tts_usage WHERE month_key = ?')
    .bind(monthKey)
    .first<{ chars_used?: number }>();
  return Number(row?.chars_used || delta);
}

async function runVoiceNoteWithFallback(
  entryData: Partial<EntryPayload> & {
    coreValues?: string[];
    relatedValues?: string[];
    valueAlignment?: ValueAlignment;
  },
  geminiApiKey: string,
  model: string,
  aiBinding?: Ai
): Promise<{ script: string; source: 'gemini' | 'workers-ai' | 'safety'; modelUsed?: string } | null> {
  const combined = `${entryData.text || ''}`;
  if (CRISIS_REGEX.test(combined)) {
    return {
      script:
        'Pause right here. If you are in immediate danger or having thoughts of self-harm, please call or text 988 in the United States, or contact your local emergency services right now. You do not have to carry this alone.',
      source: 'safety',
    };
  }

  const systemInstruction = `You are Anchor, speaking a short, calm, grounded 30-to-45-second spoken voice note (around 75 to 110 words) directly to the user based on what they just wrote and their selected mood.
Write for natural spoken delivery—no markdown, no bullet points, no emojis. Match their actual mood and intent (do not assume they are upset if they made a calm observation).`;

  const userPrompt = `Mood: ${entryData.moodLabel || 'Unspecified'} (Mood: ${entryData.mood ?? 'N/A'}/10, SUDS: ${entryData.suds ?? 'N/A'}/100)
Related Values: ${(entryData.relatedValues || []).join(', ') || 'None'}
Entry:
"""
${entryData.text || ''}
"""`;

  const res = await callLiveLlmText(systemInstruction, userPrompt, geminiApiKey, model, aiBinding, 260);
  if (!res) return null;
  return {
    script: res.text,
    source: res.source,
    modelUsed: res.modelUsed,
  };
}

async function runIfsResponseWithFallback(
  input: {
    moodLabel?: string;
    suds?: number;
    text?: string;
    guardFear?: string;
    youngerFeeling?: string;
  },
  geminiApiKey: string,
  model: string,
  aiBinding?: Ai
): Promise<{ response: string; source: 'gemini' | 'workers-ai' | 'safety'; modelUsed?: string } | null> {
  const combined = `${input.text || ''} ${input.guardFear || ''} ${input.youngerFeeling || ''}`;
  if (CRISIS_REGEX.test(combined)) {
    return {
      response:
        'If you are in immediate danger or having thoughts of self-harm, please pause this exercise and call or text 988 (US) or reach out to local emergency services right now.',
      source: 'safety',
    };
  }

  const systemInstruction = `You are Anchor, a compassionate, grounded Internal Family Systems (IFS) and CBT companion.
Write ONE cohesive, warm, human paragraph (3 to 5 sentences) responding directly to what the user shared about their protective part and any softer/younger feeling underneath.
Validate the protective part's intention without letting it run the show, acknowledge the deeper feeling with steadiness, and offer one small grounded next step. No bullet points, no therapy clichés.`;

  const userPrompt = `Mood: ${input.moodLabel || 'Unspecified'} (SUDS: ${input.suds ?? 'N/A'}/100)
Original entry: ${input.text || ''}
What the protective part is trying to protect from: ${input.guardFear || 'Not answered'}
Softer or younger feeling underneath: ${input.youngerFeeling || 'Not answered'}`;

  const res = await callLiveLlmText(systemInstruction, userPrompt, geminiApiKey, model, aiBinding, 320);
  if (!res) return null;
  return {
    response: res.text,
    source: res.source,
    modelUsed: res.modelUsed,
  };
}
