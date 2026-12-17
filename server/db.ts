import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { getServerConfig } from './config.ts';
import {
  DEMO_CHAT_SESSIONS,
  DEMO_INCIDENTS,
  DEMO_OUTCOMES,
  DEMO_RUNBOOKS,
  DEMO_TIMELINE_ENTRIES,
} from './demoData.ts';
import type {
  AnalyticsData,
  ChatMessage,
  ChatSession,
  ExtractedIncidentInput,
  HybridCandidate,
  Incident,
  Outcome,
  Runbook,
  RunbookEffectiveness,
  TimelineEntry,
} from '../src/shared/types.ts';

// Mutable in-memory fallback state used ONLY when SUPABASE_URL / SUPABASE_SECRET_KEY are absent
const memIncidents: Incident[] = structuredClone(DEMO_INCIDENTS);
const memRunbooks: Runbook[] = structuredClone(DEMO_RUNBOOKS);
const memOutcomes: Outcome[] = structuredClone(DEMO_OUTCOMES);
const memTimeline: TimelineEntry[] = structuredClone(DEMO_TIMELINE_ENTRIES);
const memChatSessions: ChatSession[] = structuredClone(DEMO_CHAT_SESSIONS);

let cachedClient: SupabaseClient | null = null;
let cachedKeySignature = '';

export function getSupabaseAdminClient(): SupabaseClient | null {
  const { supabaseUrl, supabaseSecretKey, supabaseConfigured } = getServerConfig();
  if (!supabaseConfigured) return null;

  const sig = `${supabaseUrl}::${supabaseSecretKey.slice(-6)}`;
  if (!cachedClient || cachedKeySignature !== sig) {
    cachedClient = createClient(supabaseUrl, supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    cachedKeySignature = sig;
  }
  return cachedClient;
}

export async function testSupabaseConnection(): Promise<{ ok: boolean; mode: 'supabase' | 'demo'; message: string }> {
  const client = getSupabaseAdminClient();
  if (!client) {
    return {
      ok: false,
      mode: 'demo',
      message: 'SUPABASE_URL or SUPABASE_SECRET_KEY is not configured in environment variables.',
    };
  }

  try {
    const { data, error } = await client.from('incidents').select('id').limit(1);
    if (error) {
      return { ok: false, mode: 'supabase', message: error.message };
    }
    return {
      ok: true,
      mode: 'supabase',
      message: `Connected to Supabase successfully (${data?.length ?? 0} row probe succeeded).`,
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'supabase',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

// ============================================================================
// Modular Retrieval Layer (Hybrid FTS + Semantic Tag/Service/Signature + Outcomes)
// TODO: When pgvector embeddings are populated on incidents.embedding,
// generate an embedding for `queryText` here and pass it to `search_incidents`
// (or compute cosine similarity) to blend dense semantic distance into combined_score.
// ============================================================================

function tokenize(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter((t) => t.length >= 3)
    )
  );
}

function attachOutcomeStats(candidates: HybridCandidate[], outcomes: Outcome[]): HybridCandidate[] {
  return candidates.map((c) => {
    const rel = outcomes.filter((o) => o.incident_id === c.id);
    return {
      ...c,
      outcome_history: {
        positive: rel.filter((o) => o.worked).length,
        negative: rel.filter((o) => !o.worked).length,
        notes: rel.map((o) => `${o.worked ? '[Worked]' : '[Did not work]'} ${o.notes}`).filter(Boolean),
      },
    };
  });
}

export async function searchIncidentsHybrid(
  queryText: string,
  filterServices: string[] = [],
  filterTags: string[] = [],
  matchLimit = 5
): Promise<HybridCandidate[]> {
  const client = getSupabaseAdminClient();

  if (client) {
    const { data, error } = await client.rpc('search_incidents', {
      query_text: queryText,
      filter_services: filterServices,
      filter_tags: filterTags,
      match_limit: matchLimit,
    });

    if (error) {
      throw new Error(`Supabase search_incidents RPC failed: ${error.message}`);
    }

    const candidates = (data || []) as HybridCandidate[];
    const ids = candidates.map((c) => c.id);
    let outcomes: Outcome[] = [];
    if (ids.length > 0) {
      const { data: outData } = await client.from('outcomes').select('*').in('incident_id', ids);
      outcomes = (outData || []) as Outcome[];
    }
    return attachOutcomeStats(candidates, outcomes);
  }

  // In-memory demo fallback matching Postgres search_incidents scoring semantics
  const lowerQuery = queryText.toLowerCase();
  const tokens = tokenize(queryText);

  const scored: HybridCandidate[] = memIncidents
    .map((inc) => {
      const corpus = [
        inc.title,
        inc.symptoms,
        inc.root_cause,
        ...inc.error_signatures,
        ...inc.tags,
      ]
        .join(' ')
        .toLowerCase();

      let keywordHits = 0;
      for (const tok of tokens) {
        if (corpus.includes(tok)) {
          keywordHits += 1;
        }
      }
      const keywordScore = tokens.length > 0 ? (keywordHits / Math.min(tokens.length, 8)) * 0.9 : 0;

      let semanticScore = 0;
      for (const sig of inc.error_signatures) {
        const ls = sig.toLowerCase();
        if (lowerQuery.includes(ls) || tokenize(ls).some((t) => tokens.includes(t))) {
          semanticScore += 0.45;
        }
      }
      for (const tg of inc.tags) {
        const lt = tg.toLowerCase();
        if (lowerQuery.includes(lt) || filterTags.includes(tg)) {
          semanticScore += 0.25;
        }
      }
      for (const svc of inc.services_affected) {
        const lsvc = svc.toLowerCase();
        if (lowerQuery.includes(lsvc) || filterServices.includes(svc)) {
          semanticScore += 0.3;
        }
      }

      const relOutcomes = memOutcomes.filter((o) => o.incident_id === inc.id);
      const netVotes = relOutcomes.reduce((acc, o) => acc + (o.worked ? 1 : -1), 0);
      const outcomeAdj = netVotes * 0.12;
      const combinedScore = keywordScore * 1.2 + semanticScore + outcomeAdj;

      return {
        ...inc,
        keyword_score: Number(keywordScore.toFixed(4)),
        semantic_score: Number(semanticScore.toFixed(4)),
        outcome_adjustment: Number(outcomeAdj.toFixed(4)),
        combined_score: Number(combinedScore.toFixed(4)),
      };
    })
    .filter((c) => c.keyword_score > 0 || c.semantic_score > 0 || lowerQuery.trim() === '')
    .sort((a, b) => b.combined_score - a.combined_score)
    .slice(0, matchLimit);

  return attachOutcomeStats(scored, memOutcomes);
}

// ============================================================================
// CRUD Operations
// ============================================================================

export async function listIncidents(): Promise<Incident[]> {
  const client = getSupabaseAdminClient();
  if (client) {
    const { data, error } = await client.from('incidents').select('*').order('date', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []) as Incident[];
  }
  return [...memIncidents].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export async function getIncidentById(id: string): Promise<Incident | null> {
  const client = getSupabaseAdminClient();
  if (client) {
    const { data, error } = await client.from('incidents').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as Incident) || null;
  }
  return memIncidents.find((i) => i.id === id) || null;
}

export async function createIncident(input: ExtractedIncidentInput): Promise<Incident> {
  const client = getSupabaseAdminClient();
  const payload = {
    title: input.title,
    date: input.date || new Date().toISOString(),
    severity: input.severity,
    services_affected: input.services_affected,
    symptoms: input.symptoms,
    error_signatures: input.error_signatures,
    root_cause: input.root_cause,
    resolution_steps: input.resolution_steps,
    runbook_id: input.runbook_id || null,
    runbook_effective: input.runbook_effective || null,
    time_to_detect: input.time_to_detect ?? 0,
    time_to_resolve: input.time_to_resolve ?? 0,
    tags: input.tags,
    postmortem_lessons: input.postmortem_lessons || '',
    follow_up_actions: input.follow_up_actions || [],
  };

  let created: Incident;
  if (client) {
    const { data, error } = await client.from('incidents').insert(payload).select('*').single();
    if (error) throw new Error(error.message);
    created = data as Incident;
  } else {
    created = {
      id: crypto.randomUUID(),
      ...payload,
      created_at: new Date().toISOString(),
    };
    memIncidents.unshift(created);
  }

  if (created.runbook_id && created.runbook_effective) {
    await updateRunbookMetrics(created.runbook_id, created.runbook_effective);
  }

  return created;
}

export async function updateIncident(id: string, patch: Partial<ExtractedIncidentInput>): Promise<Incident> {
  const client = getSupabaseAdminClient();
  if (client) {
    const { data, error } = await client.from('incidents').update(patch).eq('id', id).select('*').single();
    if (error) throw new Error(error.message);
    return data as Incident;
  }

  const idx = memIncidents.findIndex((i) => i.id === id);
  if (idx === -1) throw new Error('Incident not found');
  memIncidents[idx] = { ...memIncidents[idx], ...patch };
  return memIncidents[idx];
}

export async function deleteIncident(id: string): Promise<void> {
  const client = getSupabaseAdminClient();
  if (client) {
    const { error } = await client.from('incidents').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const idx = memIncidents.findIndex((i) => i.id === id);
  if (idx !== -1) memIncidents.splice(idx, 1);
}

export async function listRunbooks(): Promise<Runbook[]> {
  const client = getSupabaseAdminClient();
  if (client) {
    const { data, error } = await client.from('runbooks').select('*').order('success_rate', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []) as Runbook[];
  }
  return [...memRunbooks].sort((a, b) => Number(b.success_rate) - Number(a.success_rate));
}

export async function createRunbook(input: {
  name: string;
  steps: string[];
  success_rate?: number;
  times_used?: number;
}): Promise<Runbook> {
  const client = getSupabaseAdminClient();
  const payload = {
    name: input.name,
    steps: input.steps,
    success_rate: input.success_rate ?? 100,
    times_used: input.times_used ?? 0,
    last_used: null,
  };
  if (client) {
    const { data, error } = await client.from('runbooks').insert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data as Runbook;
  }
  const created: Runbook = {
    id: crypto.randomUUID(),
    ...payload,
    created_at: new Date().toISOString(),
  };
  memRunbooks.push(created);
  return created;
}

export async function updateRunbook(id: string, patch: Partial<Runbook>): Promise<Runbook> {
  const client = getSupabaseAdminClient();
  if (client) {
    const { data, error } = await client.from('runbooks').update(patch).eq('id', id).select('*').single();
    if (error) throw new Error(error.message);
    return data as Runbook;
  }
  const idx = memRunbooks.findIndex((r) => r.id === id);
  if (idx === -1) throw new Error('Runbook not found');
  memRunbooks[idx] = { ...memRunbooks[idx], ...patch };
  return memRunbooks[idx];
}

export async function updateRunbookMetrics(
  runbookId: string,
  effective: RunbookEffectiveness
): Promise<Runbook | null> {
  const runbooks = await listRunbooks();
  const target = runbooks.find((r) => r.id === runbookId);
  if (!target) return null;

  const scoreForEvent = effective === 'yes' ? 100 : effective === 'partial' ? 50 : 0;
  const prevUses = Number(target.times_used) || 0;
  const prevRate = Number(target.success_rate) || 0;
  const nextUses = prevUses + 1;
  const nextRate = Number((((prevRate * prevUses) + scoreForEvent) / nextUses).toFixed(2));

  return updateRunbook(runbookId, {
    times_used: nextUses,
    success_rate: nextRate,
    last_used: new Date().toISOString(),
  });
}

export async function listOutcomes(): Promise<Outcome[]> {
  const client = getSupabaseAdminClient();
  if (client) {
    const { data, error } = await client.from('outcomes').select('*').order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data || []) as Outcome[];
  }
  return [...memOutcomes].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export async function createOutcome(input: {
  incident_id?: string | null;
  suggestion_id: string;
  worked: boolean;
  notes: string;
}): Promise<Outcome> {
  const client = getSupabaseAdminClient();
  const payload = {
    incident_id: input.incident_id || null,
    suggestion_id: input.suggestion_id,
    worked: input.worked,
    notes: input.notes || '',
  };
  if (client) {
    const { data, error } = await client.from('outcomes').insert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data as Outcome;
  }
  const created: Outcome = {
    id: crypto.randomUUID(),
    ...payload,
    created_at: new Date().toISOString(),
  };
  memOutcomes.unshift(created);
  return created;
}

export async function listTimelineEntries(incidentId?: string | null): Promise<TimelineEntry[]> {
  const client = getSupabaseAdminClient();
  if (client) {
    let query = client.from('timeline_entries').select('*').order('timestamp', { ascending: true });
    if (incidentId) {
      query = query.eq('incident_id', incidentId);
    } else {
      query = query.is('incident_id', null);
    }
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data || []) as TimelineEntry[];
  }
  return memTimeline
    .filter((t) => (incidentId ? t.incident_id === incidentId : t.incident_id === null))
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

export async function createTimelineEntry(input: {
  incident_id?: string | null;
  action: string;
  actor: string;
  timestamp?: string;
}): Promise<TimelineEntry> {
  const client = getSupabaseAdminClient();
  const payload = {
    incident_id: input.incident_id || null,
    action: input.action,
    actor: input.actor || 'oncall-engineer',
    timestamp: input.timestamp || new Date().toISOString(),
  };
  if (client) {
    const { data, error } = await client.from('timeline_entries').insert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data as TimelineEntry;
  }
  const created: TimelineEntry = {
    id: crypto.randomUUID(),
    ...payload,
  };
  memTimeline.push(created);
  return created;
}

export async function clearActiveTimelineEntries(): Promise<void> {
  const client = getSupabaseAdminClient();
  if (client) {
    const { error } = await client.from('timeline_entries').delete().is('incident_id', null);
    if (error) throw new Error(error.message);
    return;
  }
  for (let i = memTimeline.length - 1; i >= 0; i -= 1) {
    if (memTimeline[i].incident_id === null) {
      memTimeline.splice(i, 1);
    }
  }
}

export async function saveChatSession(
  sessionId: string | null,
  incidentContext: string,
  messages: ChatMessage[]
): Promise<ChatSession> {
  const client = getSupabaseAdminClient();
  const now = new Date().toISOString();

  if (client) {
    if (sessionId) {
      const { data, error } = await client
        .from('chat_sessions')
        .update({ incident_context: incidentContext, messages, updated_at: now })
        .eq('id', sessionId)
        .select('*')
        .single();
      if (!error && data) return data as ChatSession;
    }
    const { data, error } = await client
      .from('chat_sessions')
      .insert({ incident_context: incidentContext, messages, updated_at: now })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data as ChatSession;
  }

  if (sessionId) {
    const existing = memChatSessions.find((s) => s.id === sessionId);
    if (existing) {
      existing.incident_context = incidentContext;
      existing.messages = messages;
      existing.updated_at = now;
      return existing;
    }
  }
  const created: ChatSession = {
    id: sessionId || crypto.randomUUID(),
    incident_context: incidentContext,
    messages,
    created_at: now,
    updated_at: now,
  };
  memChatSessions.unshift(created);
  return created;
}

export async function getAnalyticsData(): Promise<AnalyticsData> {
  const [incidents, runbooks] = await Promise.all([listIncidents(), listRunbooks()]);
  const totalIncidents = incidents.length;
  const avgMttrMinutes =
    totalIncidents > 0
      ? Math.round(incidents.reduce((sum, i) => sum + (Number(i.time_to_resolve) || 0), 0) / totalIncidents)
      : 0;
  const avgMttdMinutes =
    totalIncidents > 0
      ? Math.round(incidents.reduce((sum, i) => sum + (Number(i.time_to_detect) || 0), 0) / totalIncidents)
      : 0;
  const sev1Count = incidents.filter((i) => i.severity === 'SEV1').length;

  // Group recurring root causes by primary tag / category
  const tagMap = new Map<string, { count: number; totalTtr: number }>();
  for (const inc of incidents) {
    const primaryTag = inc.tags?.[0] || 'uncategorized';
    const current = tagMap.get(primaryTag) || { count: 0, totalTtr: 0 };
    current.count += 1;
    current.totalTtr += Number(inc.time_to_resolve) || 0;
    tagMap.set(primaryTag, current);
  }

  const recurringRootCauses = Array.from(tagMap.entries())
    .map(([label, stats]) => ({
      label,
      count: stats.count,
      avgTtr: Math.round(stats.totalTtr / stats.count),
    }))
    .sort((a, b) => b.count - a.count || b.avgTtr - a.avgTtr)
    .slice(0, 8);

  const mttrTrend = [...incidents]
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    .slice(-12)
    .map((i) => ({
      id: i.id,
      title: i.title,
      date: i.date,
      severity: i.severity,
      time_to_resolve: Number(i.time_to_resolve) || 0,
    }));

  const runbookEffectiveness = runbooks.map((r) => ({
    id: r.id,
    name: r.name,
    success_rate: Number(r.success_rate) || 0,
    times_used: Number(r.times_used) || 0,
    last_used: r.last_used,
  }));

  return {
    totalIncidents,
    avgMttrMinutes,
    avgMttdMinutes,
    sev1Count,
    recurringRootCauses,
    mttrTrend,
    runbookEffectiveness,
  };
}
