import crypto from 'crypto';
import { HindsightClient, HindsightError } from '@vectorize-io/hindsight-client';
import { getServerConfig, maskSecret } from './config.ts';
import type {
  HindsightConnectionState,
  HindsightMemoryItem,
  HindsightRecallSummary,
  HindsightReflectResponse,
  HindsightRetainResponse,
  HindsightStatus,
  Severity,
} from '../src/shared/types.ts';

const DEFAULT_TIMEOUT_MS = 10000;
const RETAIN_TIMEOUT_MS = 30000;
const REFLECT_TIMEOUT_MS = 20000;

interface HindsightClientBundle {
  client: HindsightClient;
  bankId: string;
  baseUrl: string;
}

let cachedBundle: HindsightClientBundle | null = null;
let cachedSignature = '';

let lastState: HindsightConnectionState | null = null;
let lastOperation: string | null = null;
let lastOperationAt: string | null = null;
let lastError: string | null = null;

/**
 * Redact potential secrets, API keys, JWTs, credentials-in-URLs, and PII emails
 * before transmitting incident data to Hindsight Cloud.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return '';
  return input
    .replace(/\bgsk_[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_GROQ_KEY]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/(https?:\/\/)([^:\s/@]+):([^@\s/]+)@/gi, '$1[REDACTED_USER]:[REDACTED_PASS]@')
    .replace(
      /\b(password|passwd|secret|api_key|apikey|access_token|refresh_token|authorization)\s*[:=]\s*(['"]?)[^\s'",;]{4,}\2/gi,
      '$1=[REDACTED]'
    )
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]');
}

function updateRuntimeState(
  state: HindsightConnectionState,
  operation: string | null,
  error: string | null = null
) {
  lastState = state;
  lastOperation = operation;
  lastOperationAt = new Date().toISOString();
  lastError = error;
}

function formatHindsightError(err: unknown): string {
  if (err instanceof HindsightError) {
    const status = err.statusCode ? ` (HTTP ${err.statusCode})` : '';
    return `Hindsight API error${status}: ${err.message}`;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      return 'Hindsight request timed out.';
    }
    return err.message;
  }
  return String(err);
}

export function initializeHindsight(): HindsightClientBundle | null {
  const cfg = getServerConfig();
  if (!cfg.hindsightConfigured) {
    cachedBundle = null;
    cachedSignature = '';
    return null;
  }

  const sig = `${cfg.hindsightBaseUrl}::${cfg.hindsightBankId}::${cfg.hindsightApiKey.slice(-6)}`;
  if (!cachedBundle || cachedSignature !== sig) {
    const client = new HindsightClient({
      baseUrl: cfg.hindsightBaseUrl,
      apiKey: cfg.hindsightApiKey,
    });
    cachedBundle = {
      client,
      bankId: cfg.hindsightBankId,
      baseUrl: cfg.hindsightBaseUrl,
    };
    cachedSignature = sig;
  }

  return cachedBundle;
}

export function getHindsightRuntimeStatus(): HindsightStatus {
  const cfg = getServerConfig();
  if (!cfg.hindsightConfigured) {
    const missing: string[] = [];
    if (!cfg.hindsightApiKey) missing.push('HINDSIGHT_API_KEY');
    if (!cfg.hindsightBankId) missing.push('HINDSIGHT_BANK_ID');
    return {
      configured: false,
      state: 'Not Connected',
      baseUrl: cfg.hindsightBaseUrl,
      bankIdConfigured: Boolean(cfg.hindsightBankId),
      maskedBankId: maskSecret(cfg.hindsightBankId),
      lastOperation: null,
      lastOperationAt: null,
      lastError: missing.length > 0 ? `Missing ${missing.join(' and ')} on server.` : null,
    };
  }

  return {
    configured: true,
    state: lastState || 'Connected',
    baseUrl: cfg.hindsightBaseUrl,
    bankIdConfigured: true,
    maskedBankId: maskSecret(cfg.hindsightBankId),
    lastOperation,
    lastOperationAt,
    lastError,
  };
}

export async function checkHindsightConnection(): Promise<{
  ok: boolean;
  state: HindsightConnectionState;
  baseUrl: string;
  bankIdConfigured: boolean;
  apiVersion: string | null;
  bankVerified: boolean;
  recallVerified: boolean;
  latencyMs: number;
  message: string;
}> {
  const cfg = getServerConfig();
  const startedAt = Date.now();
  const bundle = initializeHindsight();

  if (!bundle) {
    const missing: string[] = [];
    if (!cfg.hindsightApiKey) missing.push('HINDSIGHT_API_KEY');
    if (!cfg.hindsightBankId) missing.push('HINDSIGHT_BANK_ID');
    const message = `Not Connected — missing ${missing.join(' and ')} in server environment variables.`;
    return {
      ok: false,
      state: 'Not Connected',
      baseUrl: cfg.hindsightBaseUrl,
      bankIdConfigured: Boolean(cfg.hindsightBankId),
      apiVersion: null,
      bankVerified: false,
      recallVerified: false,
      latencyMs: Date.now() - startedAt,
      message,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    const version = await bundle.client.getVersion({ signal: controller.signal });
    await bundle.client.getBankConfig(bundle.bankId, { signal: controller.signal });
    await bundle.client.recall(bundle.bankId, 'incident response memory health check', {
      budget: 'low',
      maxTokens: 128,
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startedAt;
    const apiVersion = version?.api_version || 'v1';
    const message = `Connected to Hindsight (${apiVersion}) · bank verified and recall succeeded in ${latencyMs}ms.`;
    updateRuntimeState('Connected', 'Connection Test Passed', null);

    return {
      ok: true,
      state: 'Connected',
      baseUrl: bundle.baseUrl,
      bankIdConfigured: true,
      apiVersion,
      bankVerified: true,
      recallVerified: true,
      latencyMs,
      message,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = formatHindsightError(err);
    updateRuntimeState('Connection Error', 'Connection Test Failed', message);

    return {
      ok: false,
      state: 'Connection Error',
      baseUrl: bundle.baseUrl,
      bankIdConfigured: true,
      apiVersion: null,
      bankVerified: false,
      recallVerified: false,
      latencyMs,
      message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface RetainIncidentMemoryInput {
  incidentId?: string | null;
  suggestionId?: string | null;
  title: string;
  severity: Severity;
  servicesAffected: string[];
  observedSymptoms: string;
  confirmedRootCause: string;
  verifiedResolutionSteps: string[];
  verificationEvidence: string;
  whatWorked: string;
  whatFailed?: string;
  postmortemLessons?: string;
  humanVerified: boolean;
  worked: boolean;
}

export async function retainIncidentMemory(
  input: RetainIncidentMemoryInput
): Promise<HindsightRetainResponse> {
  if (!input.humanVerified) {
    console.warn('[Hindsight] Retain skipped: human verification required.', {
      incidentId: input.incidentId || null,
      suggestionId: input.suggestionId || null,
    });
    return {
      ok: false,
      retained: false,
      state: getHindsightRuntimeStatus().state,
      message: 'Human verification is required before retaining an incident experience in Hindsight.',
    };
  }

  if (!input.worked) {
    console.warn('[Hindsight] Retain skipped: resolution was not marked as worked.', {
      incidentId: input.incidentId || null,
      suggestionId: input.suggestionId || null,
    });
    return {
      ok: false,
      retained: false,
      state: getHindsightRuntimeStatus().state,
      message: 'Unresolved or failed suggestions are not retained as verified resolution memories.',
    };
  }

  const bundle = initializeHindsight();
  if (!bundle) {
    console.warn('[Hindsight] Retain skipped: HINDSIGHT_API_KEY or HINDSIGHT_BANK_ID not configured.');
    return {
      ok: false,
      retained: false,
      state: 'Not Connected',
      message: 'Hindsight is Not Connected (missing HINDSIGHT_API_KEY or HINDSIGHT_BANK_ID). Saved in Supabase only.',
    };
  }

  const startedAt = Date.now();
  const cleanTitle = redactSensitiveText(input.title.trim() || 'Production Incident');
  const cleanSymptoms = redactSensitiveText(input.observedSymptoms.trim());
  const cleanRootCause = redactSensitiveText(input.confirmedRootCause.trim());
  const cleanSteps = input.verifiedResolutionSteps.map((s) => redactSensitiveText(s.trim())).filter(Boolean);
  const cleanEvidence = redactSensitiveText(input.verificationEvidence.trim());
  const cleanWorked = redactSensitiveText(input.whatWorked.trim());
  const cleanFailed = redactSensitiveText((input.whatFailed || '').trim());
  const cleanLessons = redactSensitiveText((input.postmortemLessons || '').trim());
  const cleanServices = input.servicesAffected.map((s) => redactSensitiveText(s.trim())).filter(Boolean);

  const cleanSuggestionId = (input.suggestionId || '').trim();
  const cleanIncidentId = (input.incidentId || '').trim();
  const deterministicBase = cleanSuggestionId
    ? cleanSuggestionId.startsWith('triage-')
      ? cleanSuggestionId
      : `triage-${cleanSuggestionId}`
    : cleanIncidentId
    ? `incident-${cleanIncidentId}`
    : crypto.createHash('sha256').update(`${cleanTitle}::${cleanRootCause}`).digest('hex').slice(0, 16);
  const documentId = `${deterministicBase}-verified`;

  const structuredContent = [
    `VERIFIED PRODUCTION INCIDENT EXPERIENCE`,
    `Incident ID: ${cleanIncidentId || cleanSuggestionId || documentId}`,
    `Title: ${cleanTitle}`,
    `Severity: ${input.severity}`,
    `Affected Services: ${cleanServices.length > 0 ? cleanServices.join(', ') : 'Unspecified'}`,
    `Observed Symptoms:\n${cleanSymptoms || 'Not recorded'}`,
    `Confirmed Root Cause (Human-Verified):\n${cleanRootCause || 'Verified by on-call engineer'}`,
    `Verified Resolution Steps:\n${cleanSteps.length > 0 ? cleanSteps.map((s, i) => `${i + 1}. ${s}`).join('\n') : 'See what worked notes'}`,
    `Verification Evidence:\n${cleanEvidence || 'Engineer verified service recovery'}`,
    `What Worked:\n${cleanWorked || 'Verified resolution steps resolved incident'}`,
    cleanFailed ? `What Failed / Did Not Work:\n${cleanFailed}` : null,
    cleanLessons ? `Postmortem Lessons:\n${cleanLessons}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const sanitizedTags = Array.from(
    new Set(
      ['verified_incident', input.severity.toLowerCase(), ...cleanServices.slice(0, 5)]
        .map((t) =>
          t
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '_')
            .replace(/^_+|_+$/g, '')
        )
        .filter(Boolean)
    )
  );

  const metadata: Record<string, string> = {
    severity: input.severity,
    human_verified: 'true',
    outcome: 'worked',
  };
  if (cleanIncidentId) metadata.incident_id = cleanIncidentId.slice(0, 200);
  if (cleanSuggestionId) metadata.suggestion_id = cleanSuggestionId.slice(0, 200);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RETAIN_TIMEOUT_MS);

  console.info('[Hindsight] Retaining verified incident experience...', {
    bankId: bundle.bankId,
    documentId,
    severity: input.severity,
    servicesCount: cleanServices.length,
    stepsCount: cleanSteps.length,
    contentChars: structuredContent.length,
  });

  try {
    const retainResponse = await bundle.client.retain(bundle.bankId, structuredContent, {
      documentId,
      updateMode: 'replace',
      async: false,
      timestamp: new Date(),
      context: `Verified ${input.severity} incident resolution for ${cleanServices.join(', ') || 'production'}`.slice(
        0,
        500
      ),
      tags: sanitizedTags,
      metadata,
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startedAt;
    console.info('[Hindsight] Raw retain response received.', {
      bankId: bundle.bankId,
      documentId,
      success: retainResponse?.success,
      responseBankId: retainResponse?.bank_id,
      itemsCount: retainResponse?.items_count,
      async: retainResponse?.async,
      operationId: retainResponse?.operation_id || null,
      latencyMs,
    });

    if (!retainResponse || retainResponse.success !== true) {
      throw new Error(
        `Hindsight retain returned unconfirmed response (success=${String(retainResponse?.success)}).`
      );
    }

    const confirmedBankId = retainResponse.bank_id || bundle.bankId;
    const itemsCount = typeof retainResponse.items_count === 'number' ? retainResponse.items_count : 0;

    if (!retainResponse.async && itemsCount <= 0) {
      throw new Error(
        `Hindsight retain acknowledged request but stored 0 items in bank "${confirmedBankId}".`
      );
    }

    updateRuntimeState(
      'Memory Retention Successful',
      `Retained ${documentId} (${itemsCount} item${itemsCount === 1 ? '' : 's'})`,
      null
    );

    const statusSummary = retainResponse.async
      ? `Queued async retention in Hindsight bank "${confirmedBankId}" (operation ${retainResponse.operation_id || 'pending'}, doc ${documentId})`
      : `Memory Retention Successful — stored in Hindsight bank "${confirmedBankId}" (${itemsCount} item${itemsCount === 1 ? '' : 's'}, doc ${documentId}) in ${latencyMs}ms.`;

    return {
      ok: true,
      retained: true,
      deduplicated: false,
      documentId,
      bankId: confirmedBankId,
      itemsCount,
      latencyMs,
      state: 'Memory Retention Successful',
      message: statusSummary,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = formatHindsightError(err);
    updateRuntimeState('Connection Error', 'Memory Retention Failed', message);
    console.error('[Hindsight] Memory retention failed.', {
      bankId: bundle.bankId,
      documentId,
      latencyMs,
      error: message,
      statusCode: err instanceof HindsightError ? err.statusCode : undefined,
      details: err instanceof HindsightError ? err.details : undefined,
    });
    return {
      ok: false,
      retained: false,
      documentId,
      bankId: bundle.bankId,
      latencyMs,
      state: 'Connection Error',
      message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function recallIncidentMemories(params: {
  incidentText: string;
  severity?: Severity;
  services?: string[];
  limit?: number;
}): Promise<HindsightRecallSummary> {
  const bundle = initializeHindsight();
  if (!bundle) {
    return {
      status: 'Not Connected',
      count: 0,
      memories: [],
      fallbackUsed: true,
      message: 'Hindsight is Not Connected. Using Supabase PostgreSQL hybrid search only.',
    };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  const sanitizedText = redactSensitiveText(params.incidentText).slice(0, 1200);
  const query = [
    params.severity ? `Severity: ${params.severity}` : '',
    params.services && params.services.length > 0 ? `Services: ${params.services.join(', ')}` : '',
    `Incident symptoms and root cause resolution: ${sanitizedText}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await bundle.client.recall(bundle.bankId, query, {
      budget: 'mid',
      maxTokens: 2048,
      types: ['experience', 'observation', 'world'],
      includeEntities: true,
      signal: controller.signal,
    });

    const limit = params.limit ?? 5;
    const rawResults = Array.isArray(response?.results) ? response.results : [];
    const memories: HindsightMemoryItem[] = rawResults.slice(0, limit).map((item) => {
      const rawScore =
        item.scores?.final ??
        item.scores?.reranker ??
        item.scores?.semantic ??
        item.scores?.keyword ??
        null;
      const normalizedScore =
        typeof rawScore === 'number'
          ? Math.round(rawScore <= 1 ? rawScore * 100 : Math.min(100, rawScore))
          : null;

      return {
        id: item.id,
        text: item.text,
        type: item.type || 'experience',
        context: item.context ?? null,
        entities: Array.isArray(item.entities) ? item.entities : [],
        tags: Array.isArray(item.tags) ? item.tags : [],
        document_id: item.document_id ?? null,
        occurred_start: item.occurred_start ?? null,
        metadata: item.metadata ?? {},
        relevance_score: normalizedScore,
      };
    });

    const latencyMs = Date.now() - startedAt;
    updateRuntimeState(
      'Memory Recall Successful',
      `Recalled ${memories.length} memor${memories.length === 1 ? 'y' : 'ies'}`,
      null
    );

    console.info('[Hindsight] Memory recall completed.', {
      bankId: bundle.bankId,
      count: memories.length,
      latencyMs,
    });

    return {
      status: 'Memory Recall Successful',
      count: memories.length,
      memories,
      fallbackUsed: false,
      latencyMs,
      message:
        memories.length > 0
          ? `Memory Recall Successful (${memories.length} historical memory item${memories.length === 1 ? '' : 's'} retrieved in ${latencyMs}ms).`
          : `Memory Recall Successful (0 matching experiences stored in this Hindsight bank yet).`,
    };
  } catch (err) {
    const message = formatHindsightError(err);
    updateRuntimeState('Connection Error', 'Memory Recall Failed', message);
    console.error('[Hindsight] Memory recall failed.', {
      bankId: bundle.bankId,
      error: message,
    });
    return {
      status: 'Connection Error',
      count: 0,
      memories: [],
      fallbackUsed: true,
      latencyMs: Date.now() - startedAt,
      message: `${message} Falling back to Supabase PostgreSQL hybrid search.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function reflectOnIncidentHistory(params: {
  query: string;
  context?: string;
}): Promise<HindsightReflectResponse> {
  const bundle = initializeHindsight();
  if (!bundle) {
    return {
      ok: false,
      state: 'Not Connected',
      synthesis: '',
      sourceFacts: [],
      message: 'Hindsight is Not Connected. Configure HINDSIGHT_API_KEY and HINDSIGHT_BANK_ID on the server to reflect across stored experiences.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REFLECT_TIMEOUT_MS);

  try {
    const res = await bundle.client.reflect(bundle.bankId, redactSensitiveText(params.query), {
      budget: 'low',
      context: params.context ? redactSensitiveText(params.context) : undefined,
      includeFacts: true,
      signal: controller.signal,
    });

    const facts = Array.isArray(res?.based_on?.memories) ? res.based_on.memories : [];
    const sourceFacts = facts.map((f, idx) => ({
      id: f.id || `fact-${idx + 1}`,
      text: f.text,
      type: f.type || 'experience',
      context: f.context ?? null,
      document_id: f.document_id ?? null,
    }));

    updateRuntimeState('Connected', `Reflected across ${sourceFacts.length} facts`, null);

    return {
      ok: true,
      state: 'Connected',
      synthesis: res?.text || 'No reflection narrative returned.',
      sourceFacts,
      message: `Synthesized patterns across ${sourceFacts.length} stored Hindsight memory fact(s).`,
    };
  } catch (err) {
    const message = formatHindsightError(err);
    updateRuntimeState('Connection Error', 'Reflect Failed', message);
    return {
      ok: false,
      state: 'Connection Error',
      synthesis: '',
      sourceFacts: [],
      message,
    };
  } finally {
    clearTimeout(timer);
  }
}
