import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { DEFAULT_AI_PROXY_URL } from './constants';
import { sanitizeExtractedResult } from './timetableParser';
import type { ExtractedTimetableResult } from './timetableTypes';

const CONFIGURED_AI_MODEL =
  typeof import.meta !== 'undefined' ? import.meta.env?.VITE_AI_MODEL?.trim() : '';

const AI_VISION_MODELS = Array.from(
  new Set(
    [
      ...(CONFIGURED_AI_MODEL ? [CONFIGURED_AI_MODEL] : []),
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-pro-preview',
      'gemini-3.1-flash-lite',
      'gemini-3-pro-preview',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ].filter(Boolean)
  )
);

const DEFAULT_AI_MODEL = AI_VISION_MODELS[0];

export function resolveAiEndpoint(
  apiKey: string,
  model: string = DEFAULT_AI_MODEL
): {
  url: string;
  headers: Record<string, string>;
} {
  const key = apiKey.trim();
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-goog-api-key': key,
  };
  if (key.startsWith('AQ.')) {
    return {
      url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent`,
      headers: baseHeaders,
    };
  }
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
    headers: baseHeaders,
  };
}

function buildAiTargets(apiKey: string): Array<{
  url: string;
  headers: Record<string, string>;
  model: string;
}> {
  const key = apiKey.trim();
  const targets: Array<{ url: string; headers: Record<string, string>; model: string }> = [];

  for (const model of AI_VISION_MODELS) {
    const primary = resolveAiEndpoint(key, model);
    targets.push({ ...primary, model });
    if (key.startsWith('AQ.')) {
      targets.push({
        url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
        headers: primary.headers,
        model,
      });
    }
  }

  return targets;
}

async function postAiRequest(
  url: string,
  headers: Record<string, string>,
  requestBody: Record<string, unknown>
): Promise<{ status: number; json: unknown; detail?: string }> {
  let status: number;
  let parsed: unknown = null;

  if (Capacitor.isNativePlatform()) {
    const nativeRes = await CapacitorHttp.post({
      url,
      headers,
      data: requestBody,
      connectTimeout: 15000,
      readTimeout: 45000,
    });
    status = nativeRes.status;
    if (typeof nativeRes.data === 'string') {
      try {
        parsed = JSON.parse(nativeRes.data);
      } catch {
        parsed = { error: { message: nativeRes.data } };
      }
    } else {
      parsed = nativeRes.data;
    }
  } else {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
    });
    status =
      typeof response.status === 'number'
        ? response.status
        : response.ok
          ? 200
          : 500;
    try {
      if (typeof response.json === 'function') {
        parsed = await response.json();
      }
    } catch {
      // Ignore non-JSON error body
    }
  }

  const errMsg = (parsed as { error?: { message?: unknown } } | null)?.error?.message;
  const detail =
    typeof errMsg === 'string' && errMsg.trim()
      ? errMsg.replace(/gemini/gi, 'AI').trim().slice(0, 140)
      : undefined;

  return { status, json: parsed, detail };
}

export interface AiInlineFrame {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  base64Data: string;
}

function getConfiguredAiKey(): string {
  const raw =
    typeof import.meta !== 'undefined' && typeof import.meta.env?.VITE_AI_API_KEY === 'string'
      ? import.meta.env.VITE_AI_API_KEY
      : '';
  return raw.trim();
}

function getConfiguredAiProxyUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && typeof import.meta.env?.VITE_AI_PROXY_URL === 'string'
      ? import.meta.env.VITE_AI_PROXY_URL.trim()
      : '';
  return envUrl || DEFAULT_AI_PROXY_URL;
}

export function isAiScanConfigured(): boolean {
  return getConfiguredAiKey().length > 0 || getConfiguredAiProxyUrl().length > 0;
}

const EXTRACTION_PROMPT = [
  'Extract the weekly class timetable from the provided image or PDF document.',
  'Return JSON matching the response schema strictly.',
  'Rules:',
  '- Day integers follow JS Date.getDay(): 0=Sunday, 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday, 6=Saturday.',
  '- Normalize all slot times to 24-hour "HH:MM" start time (e.g. "09:00", "14:30"). Convert afternoon hours (e.g. 1:00-5:00) using 24-hour time.',
  '- Group repeated sessions of the same subject (and same theory/lab type) into one subject with multiple schedule slots.',
  '- Skip breaks, lunch, recess, vacant/free slots, library, or blank cells.',
  '- Mark isLab: true when the subject is a Lab / Practical session (including short lab codes ending in L such as DBMSL or OSL when paired with a theory course or spanning a 2-hour block).',
  '- Every Lab / Practical is a single 2-hour block: if a lab spans two consecutive 1-hour columns (e.g. 09:00 and 10:00, or 14:00 and 15:00), emit ONLY ONE slot in schedule[] using its start time (e.g. "09:00" or "14:00"), NEVER two separate slots for the same 2-hour lab.',
  '- Extract room/hall and faculty/instructor names when present.',
  '- If multiple sections/batches exist (e.g. CSE-1, CSE-2), return each as a separate entry in sections[].',
].join('\n');

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    sections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sectionName: { type: 'STRING' },
          subjects: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                name: { type: 'STRING' },
                code: { type: 'STRING' },
                credits: { type: 'INTEGER' },
                isLab: { type: 'BOOLEAN' },
                room: { type: 'STRING' },
                faculty: { type: 'STRING' },
                schedule: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      day: { type: 'INTEGER' },
                      slot: { type: 'STRING' },
                      room: { type: 'STRING' },
                      faculty: { type: 'STRING' },
                    },
                    required: ['day', 'slot'],
                  },
                },
              },
              required: ['name', 'schedule'],
            },
          },
        },
        required: ['sectionName', 'subjects'],
      },
    },
  },
  required: ['sections'],
};

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export async function requestAiStructuredJson<T>(options: {
  prompt: string;
  frames: AiInlineFrame[];
  responseSchema: Record<string, unknown>;
  apiKey?: string;
  emptyResultMessage?: string;
  invalidJsonMessage?: string;
}): Promise<T> {
  const hasExplicitKey = typeof options.apiKey === 'string';
  const key = (hasExplicitKey ? options.apiKey! : getConfiguredAiKey()).trim();
  const proxyUrl = getConfiguredAiProxyUrl();

  if (hasExplicitKey && !key) {
    throw new Error(
      'AI image scanning key is missing or empty. Please upload a digital PDF or paste text below.'
    );
  }
  if (!key && !proxyUrl) {
    throw new Error(
      'AI image scanning is not configured in this build. Please upload a digital PDF or paste text below.'
    );
  }
  if (options.frames.length === 0) {
    throw new Error('No image or PDF pages available for AI scanning.');
  }

  const parts = [
    { text: options.prompt },
    ...options.frames.map((frame) => ({
      inlineData: {
        mimeType: frame.mimeType,
        data: frame.base64Data,
      },
    })),
  ];

  const requestBody = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: options.responseSchema,
    },
  };

  const targets = key
    ? buildAiTargets(key)
    : [
        {
          url: proxyUrl,
          headers: { 'Content-Type': 'application/json' },
          model: 'proxy',
        },
      ];
  let lastResult: { status: number; json: unknown; detail?: string } | null = null;
  const blockedGateways = new Set<string>();
  const retriableStatuses = new Set([404, 408, 429, 500, 502, 503, 504]);

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const gatewayHost = target.url.startsWith('https://aiplatform.')
      ? 'aiplatform'
      : target.url.startsWith('https://generativelanguage.')
        ? 'generativelanguage'
        : 'proxy';
    if (blockedGateways.has(gatewayHost)) {
      continue;
    }

    try {
      const res = await postAiRequest(target.url, target.headers, requestBody);
      lastResult = res;
      if (res.status >= 200 && res.status < 300) {
        break;
      }

      if (res.status === 401 || res.status === 403) {
        if (
          res.status === 401 ||
          /api key.*(not valid|invalid|expired)|invalid api key|api_key_invalid/i.test(
            res.detail || ''
          )
        ) {
          blockedGateways.add(gatewayHost);
        }
        const hasAnotherGatewayOrModel = targets
          .slice(i + 1)
          .some((t) => {
            const host = t.url.startsWith('https://aiplatform.')
              ? 'aiplatform'
              : 'generativelanguage';
            return !blockedGateways.has(host);
          });
        if (hasAnotherGatewayOrModel && (targets[i + 1]?.model === target.model || !blockedGateways.has(gatewayHost))) {
          // For same-model gateway retry OR per-model permission restrictions
          continue;
        }
        break;
      }

      if (retriableStatuses.has(res.status) || res.status === 400) {
        continue;
      }
      break;
    } catch (err) {
      if (i + 1 >= targets.length && !lastResult) {
        throw new Error('Network error reaching AI scanning service. Check your internet connection.', {
          cause: err,
        });
      }
    }
  }

  if (!lastResult) {
    throw new Error('Network error reaching AI scanning service. Check your internet connection.');
  }

  const { status, json: rawJson, detail } = lastResult;

  if (status < 200 || status >= 300) {
    console.warn('AI scan request failed with HTTP status:', status, detail || '');
    if (status === 401 || status === 403) {
      throw new Error(
        detail
          ? `AI API key unauthorized (${detail}).`
          : 'AI API key in this build is invalid or unauthorized.'
      );
    }
    if (status === 429) {
      throw new Error('AI scanning rate limit or quota exceeded. Please wait a minute and retry.');
    }
    throw new Error(
      detail
        ? `AI scanning failed (${status}): ${detail}`
        : `AI scanning failed (${status}). Try a clearer photo or paste text.`
    );
  }

  const payload = (rawJson ?? {}) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
  };

  const rawText = payload.candidates?.[0]?.content?.parts
    ?.map((p) => p.text ?? '')
    .join('')
    .trim();

  if (!rawText) {
    throw new Error(
      options.emptyResultMessage ||
        'AI scanner returned an empty result. Try a clearer photo.'
    );
  }

  try {
    return JSON.parse(stripJsonFences(rawText)) as T;
  } catch {
    throw new Error(
      options.invalidJsonMessage || 'Could not parse structured data returned by AI.'
    );
  }
}

export async function extractTimetableWithAi(
  frames: AiInlineFrame[],
  options?: {
    apiKey?: string;
    sectionHint?: string;
    globalThreshold?: number;
  }
): Promise<ExtractedTimetableResult> {
  const hintInstruction = options?.sectionHint?.trim()
    ? `\nThe student requested section/batch: "${options.sectionHint.trim()}". Include it cleanly if found.`
    : '';

  const parsed = await requestAiStructuredJson<{
    sections?: Array<{ sectionName?: string; subjects?: Array<Record<string, unknown>> }>;
  }>({
    prompt: `${EXTRACTION_PROMPT}${hintInstruction}`,
    frames,
    responseSchema: RESPONSE_SCHEMA,
    apiKey: options?.apiKey,
    emptyResultMessage:
      'AI scanner returned an empty result. Try a clearer photo cropped to the timetable grid.',
    invalidJsonMessage: 'Could not parse structured timetable data returned by AI.',
  });

  const sections = (parsed.sections ?? []).map((sec) => ({
    sectionName: String(sec.sectionName ?? 'Class Timetable'),
    subjects: (sec.subjects ?? []).map((subj, idx) => ({
      id: `ai-${idx}`,
      name: String(subj.name ?? ''),
      code: typeof subj.code === 'string' ? subj.code : undefined,
      credits: typeof subj.credits === 'number' ? subj.credits : subj.isLab ? 1 : 3,
      isLab: Boolean(subj.isLab),
      room: typeof subj.room === 'string' ? subj.room : undefined,
      faculty: typeof subj.faculty === 'string' ? subj.faculty : undefined,
      schedule: Array.isArray(subj.schedule)
        ? subj.schedule.map((s: Record<string, unknown>) => ({
            day: Number(s.day),
            slot: String(s.slot ?? ''),
            room: typeof s.room === 'string' ? s.room : undefined,
            faculty: typeof s.faculty === 'string' ? s.faculty : undefined,
          }))
        : [],
      selected: true,
    })),
  }));

  const normalized = sanitizeExtractedResult(
    {
      sections,
      rawSectionHintMatched: true,
      warnings: [],
      sourceEngine: 'ai-vision',
    },
    options?.sectionHint
  );

  if (normalized.sections.length === 0) {
    normalized.warnings.push('No subjects matched valid class slots. Try zooming closer to the grid.');
  }

  return normalized;
}
