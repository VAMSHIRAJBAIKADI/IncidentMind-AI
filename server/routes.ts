import { Router, type Request, type Response } from 'express';
import { getServerConfig, maskSecret, resolveGroqKey, resolveGroqModel } from './config.ts';
import {
  clearActiveTimelineEntries,
  createIncident,
  createOutcome,
  createRunbook,
  createTimelineEntry,
  deleteIncident,
  getAnalyticsData,
  listIncidents,
  listOutcomes,
  listRunbooks,
  listTimelineEntries,
  saveChatSession,
  searchIncidentsHybrid,
  testSupabaseConnection,
  updateIncident,
  updateRunbook,
} from './db.ts';
import {
  AGENT_BEHAVIOR_RULES,
  extractPostmortemToIncident,
  fetchGroqWithBackoff,
  generateDraftPostmortem,
  runTriageAnalysis,
  truncateLogInput,
} from './groq.ts';
import {
  ExtractedIncidentSchema,
  OutcomeCreateSchema,
  RunbookCreateSchema,
  SeveritySchema,
  TimelineCreateSchema,
} from '../src/shared/schemas.ts';
import type { ChatMessage, Severity, TriageResult } from '../src/shared/types.ts';

export const apiRouter = Router();

function sendSse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function escapeCsvCell(value: unknown): string {
  const str = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

apiRouter.get('/status', (_req: Request, res: Response) => {
  const cfg = getServerConfig();
  res.json({
    supabaseConfigured: cfg.supabaseConfigured,
    supabaseMode: cfg.supabaseConfigured ? 'supabase' : 'demo',
    groqEnvConfigured: Boolean(cfg.groqApiKey),
    defaultModel: cfg.groqModel,
    maskedEnvGroqKey: maskSecret(cfg.groqApiKey),
  });
});

apiRouter.post('/test/supabase', async (_req: Request, res: Response) => {
  const result = await testSupabaseConnection();
  res.status(result.ok ? 200 : 200).json(result);
});

apiRouter.post('/test/groq', async (req: Request, res: Response) => {
  const apiKey = resolveGroqKey(req.headers['x-groq-key']);
  const model = resolveGroqModel(req.headers['x-groq-model']);

  if (!apiKey) {
    res.json({
      ok: false,
      model,
      message: 'No Groq API key found. Add GROQ_API_KEY in .env or enter your key in Settings.',
    });
    return;
  }

  try {
    const response = await fetchGroqWithBackoff(apiKey, {
      model,
      max_tokens: 8,
      temperature: 0,
      messages: [{ role: 'user', content: 'Respond with OK.' }],
    });
    const json = (await response.json()) as { model?: string };
    res.json({
      ok: true,
      model: json.model || model,
      message: `Groq connection verified using ${json.model || model}.`,
    });
  } catch (err) {
    res.json({
      ok: false,
      model,
      message: err instanceof Error ? err.message : String(err),
    });
  }
});

apiRouter.post('/triage', async (req: Request, res: Response) => {
  const apiKey = resolveGroqKey(req.headers['x-groq-key']);
  const model = resolveGroqModel(req.headers['x-groq-model']);

  const rawText = typeof req.body?.incidentText === 'string' ? req.body.incidentText.trim() : '';
  const severityParsed = SeveritySchema.safeParse(req.body?.severity || 'SEV1');
  const severity: Severity = severityParsed.success ? severityParsed.data : 'SEV1';

  if (!rawText) {
    res.status(400).json({ error: 'Incident description or log snippet is required.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const trunc = truncateLogInput(rawText);
    if (trunc.truncated) {
      sendSse(res, 'status', {
        phase: 'truncated',
        message: `Input log truncated from ${trunc.originalLength.toLocaleString()} to ${trunc.keptLength.toLocaleString()} characters to fit context budget.`,
      });
    }

    sendSse(res, 'status', {
      phase: 'searching',
      message: 'Running hybrid keyword + semantic search across incident memory...',
    });

    const [candidates, runbooks] = await Promise.all([
      searchIncidentsHybrid(trunc.text, [], [], 5),
      listRunbooks(),
    ]);

    sendSse(res, 'status', {
      phase: 'analyzing',
      message: `Re-ranking ${candidates.length} historical candidates with ${model}...`,
    });

    const triage = await runTriageAnalysis({
      apiKey,
      model,
      incidentText: trunc.text,
      severity,
      candidates,
      runbooks,
      onRetry429: (attempt, delayMs) => {
        sendSse(res, 'status', {
          phase: 'rate_limited_retrying',
          message: `Rate limited, retrying (attempt ${attempt}/3 in ${Math.round(delayMs / 1000)}s)...`,
        });
      },
      onRetryJson: () => {
        sendSse(res, 'status', {
          phase: 'retrying_json',
          message: 'Model output needed strict JSON formatting — retrying once...',
        });
      },
    });

    sendSse(res, 'result', {
      triage,
      candidates,
      truncated: trunc.truncated,
      originalLength: trunc.originalLength,
      keptLength: trunc.keptLength,
    });
    res.end();
  } catch (err) {
    sendSse(res, 'error', {
      message: err instanceof Error ? err.message : 'Triage failed unexpectedly.',
    });
    res.end();
  }
});

apiRouter.post('/chat/stream', async (req: Request, res: Response) => {
  const apiKey = resolveGroqKey(req.headers['x-groq-key']);
  const model = resolveGroqModel(req.headers['x-groq-model']);

  const messages = Array.isArray(req.body?.messages) ? (req.body.messages as ChatMessage[]) : [];
  const incidentText = typeof req.body?.incidentText === 'string' ? req.body.incidentText : '';
  const triage = (req.body?.triage as TriageResult | null) || null;
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : null;

  if (messages.length === 0) {
    res.status(400).json({ error: 'Chat messages cannot be empty.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const trunc = truncateLogInput(incidentText, 6000);
    const candidates = trunc.text ? await searchIncidentsHybrid(trunc.text, [], [], 5) : [];

    const systemPrompt = `You are an expert SRE Incident Response Agent continuing a live troubleshooting session.

${AGENT_BEHAVIOR_RULES}

CURRENT INCIDENT CONTEXT:
${trunc.text || 'No active incident pasted yet.'}

CURRENT TRIAGE SUMMARY:
${triage ? JSON.stringify(triage, null, 2) : 'None yet.'}

RETRIEVED HISTORICAL INCIDENTS (cite ONLY IDs from this list):
${JSON.stringify(
  candidates.map((c) => ({
    id: c.id,
    title: c.title,
    severity: c.severity,
    root_cause: c.root_cause,
    resolution_steps: c.resolution_steps,
    time_to_resolve: c.time_to_resolve,
    outcome_history: c.outcome_history,
  })),
  null,
  2
)}`;

    const groqMessages = [
      { role: 'system' as const, content: systemPrompt },
      ...messages.slice(-16).map((m) => ({
        role: m.role,
        content: m.content,
      })),
    ];

    const upstreamRes = await fetchGroqWithBackoff(
      apiKey,
      {
        model,
        temperature: 0.4,
        stream: true,
        messages: groqMessages,
      },
      (attempt, delayMs) => {
        sendSse(res, 'status', {
          phase: 'rate_limited_retrying',
          message: `Rate limited, retrying (attempt ${attempt}/3 in ${Math.round(delayMs / 1000)}s)...`,
        });
      }
    );

    if (!upstreamRes.body) {
      throw new Error('Groq returned an empty stream body.');
    }

    const reader = upstreamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullAssistantText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;

        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            fullAssistantText += delta;
            sendSse(res, 'delta', { content: delta });
          }
        } catch {
          // Ignore malformed keepalive chunks
        }
      }
    }

    const assistantMsg: ChatMessage = {
      id: `msg-${Date.now().toString(36)}`,
      role: 'assistant',
      content: fullAssistantText,
      timestamp: new Date().toISOString(),
    };

    const updatedSession = await saveChatSession(
      sessionId,
      trunc.text.slice(0, 1000),
      [...messages, assistantMsg]
    );

    sendSse(res, 'done', { sessionId: updatedSession.id, message: assistantMsg });
    res.end();
  } catch (err) {
    sendSse(res, 'error', {
      message: err instanceof Error ? err.message : 'Chat stream failed.',
    });
    res.end();
  }
});

apiRouter.post('/postmortem/extract', async (req: Request, res: Response) => {
  const apiKey = resolveGroqKey(req.headers['x-groq-key']);
  const model = resolveGroqModel(req.headers['x-groq-model']);
  const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';

  if (!rawText) {
    res.status(400).json({ error: 'Paste a post-mortem or Slack thread to extract.' });
    return;
  }

  try {
    const trunc = truncateLogInput(rawText);
    const runbooks = await listRunbooks();
    const extracted = await extractPostmortemToIncident({
      apiKey,
      model,
      rawText: trunc.text,
      runbooks,
    });
    res.json({
      extracted,
      truncated: trunc.truncated,
      originalLength: trunc.originalLength,
      keptLength: trunc.keptLength,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to extract post-mortem.',
    });
  }
});

apiRouter.post('/postmortem/draft', async (req: Request, res: Response) => {
  const apiKey = resolveGroqKey(req.headers['x-groq-key']);
  const model = resolveGroqModel(req.headers['x-groq-model']);
  const rawText = typeof req.body?.incidentText === 'string' ? req.body.incidentText.trim() : '';
  const severityParsed = SeveritySchema.safeParse(req.body?.severity || 'SEV2');
  const severity: Severity = severityParsed.success ? severityParsed.data : 'SEV2';
  const triage = (req.body?.triage as TriageResult | null) || null;

  try {
    const trunc = truncateLogInput(rawText || 'Active incident investigation');
    const [timelineEntries, runbooks] = await Promise.all([
      listTimelineEntries(null),
      listRunbooks(),
    ]);

    const draft = await generateDraftPostmortem({
      apiKey,
      model,
      incidentText: trunc.text,
      severity,
      timelineEntries,
      triageResult: triage,
      runbooks,
    });

    res.json({ draft, truncated: trunc.truncated });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate draft post-mortem.',
    });
  }
});

apiRouter.get('/incidents', async (_req: Request, res: Response) => {
  try {
    const incidents = await listIncidents();
    res.json({ incidents });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch incidents.' });
  }
});

apiRouter.post('/incidents', async (req: Request, res: Response) => {
  const parsed = ExtractedIncidentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: `Invalid incident payload: ${parsed.error.issues[0]?.message}` });
    return;
  }

  try {
    const incident = await createIncident(parsed.data);
    res.status(201).json({ incident });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save incident.' });
  }
});

apiRouter.patch('/incidents/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  const parsed = ExtractedIncidentSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: `Invalid update payload: ${parsed.error.issues[0]?.message}` });
    return;
  }

  try {
    const incident = await updateIncident(id, parsed.data);
    res.json({ incident });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update incident.' });
  }
});

apiRouter.delete('/incidents/:id', async (req: Request, res: Response) => {
  try {
    await deleteIncident(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete incident.' });
  }
});

apiRouter.get('/runbooks', async (_req: Request, res: Response) => {
  try {
    const runbooks = await listRunbooks();
    res.json({ runbooks });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch runbooks.' });
  }
});

apiRouter.post('/runbooks', async (req: Request, res: Response) => {
  const parsed = RunbookCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: `Invalid runbook: ${parsed.error.issues[0]?.message}` });
    return;
  }
  try {
    const runbook = await createRunbook(parsed.data);
    res.status(201).json({ runbook });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create runbook.' });
  }
});

apiRouter.patch('/runbooks/:id', async (req: Request, res: Response) => {
  try {
    const runbook = await updateRunbook(req.params.id, req.body);
    res.json({ runbook });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update runbook.' });
  }
});

apiRouter.get('/outcomes', async (_req: Request, res: Response) => {
  try {
    const outcomes = await listOutcomes();
    res.json({ outcomes });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch outcomes.' });
  }
});

apiRouter.post('/outcomes', async (req: Request, res: Response) => {
  const parsed = OutcomeCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: `Invalid outcome: ${parsed.error.issues[0]?.message}` });
    return;
  }

  try {
    const outcome = await createOutcome(parsed.data);
    res.status(201).json({ outcome });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record outcome.' });
  }
});

apiRouter.get('/timeline', async (req: Request, res: Response) => {
  const incidentId = typeof req.query.incidentId === 'string' ? req.query.incidentId : null;
  try {
    const entries = await listTimelineEntries(incidentId);
    res.json({ entries });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load timeline.' });
  }
});

apiRouter.post('/timeline', async (req: Request, res: Response) => {
  const parsed = TimelineCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: `Invalid timeline entry: ${parsed.error.issues[0]?.message}` });
    return;
  }

  try {
    const entry = await createTimelineEntry(parsed.data);
    res.status(201).json({ entry });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add timeline entry.' });
  }
});

apiRouter.delete('/timeline/active', async (_req: Request, res: Response) => {
  try {
    await clearActiveTimelineEntries();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear active timeline.' });
  }
});

apiRouter.get('/analytics', async (_req: Request, res: Response) => {
  try {
    const analytics = await getAnalyticsData();
    res.json(analytics);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to compute analytics.' });
  }
});

apiRouter.get('/export', async (req: Request, res: Response) => {
  const format = req.query.format === 'csv' ? 'csv' : 'json';
  try {
    const incidents = await listIncidents();
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="incidents-export.json"');
      res.send(JSON.stringify(incidents, null, 2));
      return;
    }

    const headers = [
      'id',
      'title',
      'date',
      'severity',
      'services_affected',
      'symptoms',
      'error_signatures',
      'root_cause',
      'resolution_steps',
      'runbook_id',
      'runbook_effective',
      'time_to_detect',
      'time_to_resolve',
      'tags',
      'postmortem_lessons',
      'follow_up_actions',
    ];

    const rows = incidents.map((inc) =>
      [
        inc.id,
        inc.title,
        inc.date,
        inc.severity,
        inc.services_affected.join('; '),
        inc.symptoms,
        inc.error_signatures.join('; '),
        inc.root_cause,
        inc.resolution_steps.join(' | '),
        inc.runbook_id || '',
        inc.runbook_effective || '',
        String(inc.time_to_detect),
        String(inc.time_to_resolve),
        inc.tags.join('; '),
        inc.postmortem_lessons,
        inc.follow_up_actions.join('; '),
      ]
        .map(escapeCsvCell)
        .join(',')
    );

    const csv = [headers.join(','), ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="incidents-export.csv"');
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to export incidents.' });
  }
});
