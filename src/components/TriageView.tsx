import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  FileText,
  Loader2,
  MessageSquare,
  Plus,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import type {
  DraftPostmortem,
  ExtractedIncidentInput,
  HybridCandidate,
  Incident,
  Runbook,
  Severity,
  TimelineEntry,
  TriageResult,
} from '../shared/types';
import {
  addTimelineEntry,
  clearActiveTimeline,
  generateDraftPostmortem,
  recordOutcome,
  streamTriage,
} from '../lib/api';
import { DraftPostmortemModal } from './DraftPostmortemModal';

export const DEMO_DB_TIMEOUT_ALERT = `[ALERT] PagerDuty SEV1 — checkout-api DB Connection Timeout
Timestamp: 2026-12-16T23:31:04Z
Service: checkout-api, orders-service, pgbouncer-primary
Symptoms:
- HTTP 503 error rate spiked to 42% on POST /api/v1/checkout
- RDS primary CPU is low (28%), but application pods are stalling on DB queries
Log snippet:
2026-12-16T23:30:58Z ERROR checkout-api: timeout acquiring connection from pgbouncer after 5000ms
2026-12-16T23:30:59Z ERROR orders-service: FATAL: remaining connection slots are reserved for non-replication superuser connections
2026-12-16T23:31:01Z WARN  pgbouncer: pooler_db cl_waiting=138 sv_active=40 maxwait=5.12s`;

interface TriageViewProps {
  incidentText: string;
  setIncidentText: (val: string) => void;
  severity: Severity;
  setSeverity: (val: Severity) => void;
  triage: TriageResult | null;
  setTriage: (val: TriageResult | null) => void;
  candidates: HybridCandidate[];
  setCandidates: (val: HybridCandidate[]) => void;
  timelineEntries: TimelineEntry[];
  onRefreshTimeline: () => Promise<void>;
  runbooks: Runbook[];
  onSaveIncident: (input: ExtractedIncidentInput) => Promise<void>;
  onOpenChat: () => void;
  onInspectIncident: (incident: Incident) => void;
  onToast: (type: 'error' | 'success' | 'info', message: string) => void;
}

const SEVERITIES: Severity[] = ['SEV1', 'SEV2', 'SEV3', 'SEV4'];
const CLIENT_TRUNCATE_LIMIT = 12000;

export function TriageView({
  incidentText,
  setIncidentText,
  severity,
  setSeverity,
  triage,
  setTriage,
  candidates,
  setCandidates,
  timelineEntries,
  onRefreshTimeline,
  runbooks,
  onSaveIncident,
  onOpenChat,
  onInspectIncident,
  onToast,
}: TriageViewProps) {
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [truncationNotice, setTruncationNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmedRiskSteps, setConfirmedRiskSteps] = useState<Record<number, boolean>>({});

  // Learning loop state
  const [feedbackVote, setFeedbackVote] = useState<boolean | null>(null);
  const [feedbackNotes, setFeedbackNotes] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [feedbackSaved, setFeedbackSaved] = useState(false);

  // Timeline state
  const [timelineAction, setTimelineAction] = useState('');
  const [timelineActor, setTimelineActor] = useState('oncall-engineer');
  const [addingTimeline, setAddingTimeline] = useState(false);

  // Draft post-mortem modal
  const [draftingPm, setDraftingPm] = useState(false);
  const [draftPm, setDraftPm] = useState<DraftPostmortem | null>(null);
  const [draftModalOpen, setDraftModalOpen] = useState(false);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      onToast('error', 'Unable to copy to clipboard.');
    }
  };

  const runAnalysis = async (overrideText?: string) => {
    const inputToUse = (overrideText ?? incidentText).trim();
    if (!inputToUse) {
      onToast('error', 'Paste an alert, log snippet, or symptoms first.');
      return;
    }
    if (overrideText !== undefined) {
      setIncidentText(overrideText);
    }

    setLoading(true);
    setStatusMessage('Searching incident memory...');
    setIsRateLimited(false);
    setTruncationNotice(null);
    setConfirmedRiskSteps({});
    setFeedbackVote(null);
    setFeedbackNotes('');
    setFeedbackSaved(false);

    try {
      const result = await streamTriage({
        incidentText: inputToUse,
        severity,
        onStatus: (phase, message) => {
          setStatusMessage(message);
          setIsRateLimited(phase === 'rate_limited_retrying');
          if (phase === 'truncated') {
            setTruncationNotice(message);
          }
        },
      });

      setTriage(result.triage);
      setCandidates(result.candidates);
      if (result.truncated) {
        setTruncationNotice(
          `Log input exceeded context limit and was truncated from ${result.originalLength.toLocaleString()} to ${result.keptLength.toLocaleString()} characters.`
        );
      }

      // Auto-log triage event to active timeline
      await addTimelineEntry({
        incident_id: null,
        action: `Ran AI triage (${severity}): ${result.triage.likely_root_cause.summary.slice(0, 120)}`,
        actor: 'incident-agent',
      }).catch(() => {});
      await onRefreshTimeline();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Triage failed';
      onToast('error', msg);
    } finally {
      setLoading(false);
      setStatusMessage('');
      setIsRateLimited(false);
    }
  };

  const handleAddTimeline = async (actionText?: string) => {
    const action = (actionText ?? timelineAction).trim();
    if (!action) return;
    setAddingTimeline(true);
    try {
      await addTimelineEntry({
        incident_id: null,
        action,
        actor: timelineActor.trim() || 'oncall-engineer',
      });
      if (!actionText) setTimelineAction('');
      await onRefreshTimeline();
      onToast('success', 'Logged to incident timeline.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to log timeline entry.');
    } finally {
      setAddingTimeline(false);
    }
  };

  const handleClearTimeline = async () => {
    try {
      await clearActiveTimeline();
      await onRefreshTimeline();
      onToast('info', 'Active timeline cleared.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to clear timeline.');
    }
  };

  const handleGenerateDraftPm = async () => {
    setDraftingPm(true);
    try {
      const { draft } = await generateDraftPostmortem({
        incidentText: incidentText || 'Active production incident',
        severity,
        triage,
      });
      setDraftPm(draft);
      setDraftModalOpen(true);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to draft post-mortem.');
    } finally {
      setDraftingPm(false);
    }
  };

  const handleSubmitFeedback = async (worked: boolean) => {
    if (!triage) return;
    setFeedbackVote(worked);
    setSubmittingFeedback(true);
    try {
      const primaryIncidentId = triage.similar_incidents[0]?.incident_id || null;
      await recordOutcome({
        incident_id: primaryIncidentId,
        suggestion_id: triage.suggestion_id,
        worked,
        notes: feedbackNotes.trim() || (worked ? 'Suggestion helped mitigate incident.' : 'Suggestion did not resolve issue.'),
      });
      setFeedbackSaved(true);
      onToast('success', 'Outcome saved. Future hybrid rankings will factor this feedback.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save outcome.');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const severityStyle = (sev: Severity, active: boolean) => {
    if (!active) return 'text-slate-400 hover:text-slate-100';
    switch (sev) {
      case 'SEV1':
        return 'bg-red-600/20 text-red-300 border border-red-500/40';
      case 'SEV2':
        return 'bg-amber-500/20 text-amber-300 border border-amber-500/40';
      case 'SEV3':
        return 'bg-sky-500/20 text-sky-300 border border-sky-500/40';
      case 'SEV4':
        return 'bg-slate-700/60 text-slate-200 border border-slate-600';
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* LEFT PANE: Incident Input & Timeline */}
      <div className="lg:col-span-5 space-y-6">
        <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-100">Active Incident Input</h2>
            <button
              type="button"
              onClick={() => setIncidentText(DEMO_DB_TIMEOUT_ALERT)}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
            >
              Load DB Timeout Demo
            </button>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-400">Severity</span>
            <div className="grid grid-cols-4 gap-1.5 rounded-lg bg-[#0B1120] p-1 border border-slate-800">
              {SEVERITIES.map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverity(sev)}
                  className={`py-1.5 rounded-md text-xs font-mono font-semibold transition-colors whitespace-nowrap shrink-0 ${severityStyle(
                    sev,
                    severity === sev
                  )}`}
                >
                  {sev}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="incident-input" className="text-xs font-medium text-slate-400">
                Alert, Log Snippet, or Symptoms
              </label>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {incidentText.length.toLocaleString()} chars
              </span>
            </div>
            <textarea
              id="incident-input"
              rows={8}
              value={incidentText}
              onChange={(e) => setIncidentText(e.target.value)}
              placeholder="Paste PagerDuty alert, stack trace, Kubernetes events, or symptom summary..."
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3.5 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none leading-relaxed"
            />
            {incidentText.length > CLIENT_TRUNCATE_LIMIT && (
              <p className="text-xs text-amber-300">
                Input exceeds {CLIENT_TRUNCATE_LIMIT.toLocaleString()} characters; head and tail log lines will be preserved automatically.
              </p>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => runAnalysis()}
              disabled={loading}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{loading ? 'Analyzing Incident...' : 'Analyze Incident'}</span>
            </button>
          </div>
        </section>

        {/* Incident Timeline */}
        <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-slate-400" />
              <h2 className="text-base font-semibold text-slate-100">Incident Timeline</h2>
            </div>
            <div className="flex items-center gap-2">
              {timelineEntries.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearTimeline}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-red-300 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleGenerateDraftPm}
                disabled={draftingPm}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {draftingPm ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                <span>Draft Post-mortem</span>
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={timelineAction}
                onChange={(e) => setTimelineAction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddTimeline();
                }}
                placeholder="Log action (e.g. Scaled reporting-cron to 0)..."
                className="flex-1 rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
              <input
                type="text"
                value={timelineActor}
                onChange={(e) => setTimelineActor(e.target.value)}
                aria-label="Timeline actor"
                className="w-28 rounded-lg border border-slate-700 bg-[#0B1120] px-2.5 py-2 text-xs font-mono text-slate-300 focus:border-amber-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleAddTimeline()}
                disabled={addingTimeline || !timelineAction.trim()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Log</span>
              </button>
            </div>
          </div>

          {timelineEntries.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">
              No actions logged yet. Run triage or log manual steps to build a post-mortem timeline.
            </p>
          ) : (
            <div className="divide-y divide-slate-800/70 max-h-72 overflow-y-auto pr-1">
              {timelineEntries.map((entry) => (
                <div key={entry.id} className="py-2.5 flex items-start gap-3 text-xs">
                  <span className="font-mono tabular-nums text-slate-500 shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-slate-200 leading-snug">{entry.action}</p>
                    <p className="text-slate-500 font-mono mt-0.5">{entry.actor}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* RIGHT PANE: Suggestions & Similar Incidents */}
      <div className="lg:col-span-7 space-y-6">
        {truncationNotice && (
          <div className="rounded-lg border border-amber-700/60 bg-amber-950/40 px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{truncationNotice}</span>
          </div>
        )}

        {loading && (
          <div className="space-y-4">
            <div
              className={`rounded-lg border px-4 py-3 text-xs flex items-center gap-2.5 ${
                isRateLimited
                  ? 'border-amber-600/60 bg-amber-950/50 text-amber-200'
                  : 'border-slate-800 bg-[#111827] text-slate-300'
              }`}
            >
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-amber-400" />
              <span>{statusMessage || 'Analyzing incident...'}</span>
            </div>

            {/* Loading skeletons */}
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4 animate-pulse">
              <div className="h-5 w-1/3 rounded bg-slate-800" />
              <div className="h-4 w-full rounded bg-slate-800" />
              <div className="h-4 w-5/6 rounded bg-slate-800" />
              <div className="grid grid-cols-2 gap-4 pt-2">
                <div className="h-14 rounded bg-slate-800" />
                <div className="h-14 rounded bg-slate-800" />
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3 animate-pulse">
              <div className="h-5 w-1/4 rounded bg-slate-800" />
              <div className="h-20 w-full rounded bg-slate-800" />
              <div className="h-20 w-full rounded bg-slate-800" />
            </div>
          </div>
        )}

        {!loading && !triage && (
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-8 text-center space-y-4">
            <h3 className="text-lg font-semibold text-slate-100">Ready for Live Incident Triage</h3>
            <p className="text-sm text-slate-400 max-w-lg mx-auto leading-relaxed">
              Paste a production alert or log snippet on the left. The agent searches past incidents using hybrid PostgreSQL full-text and signature matching, re-ranks the top matches, and returns verified remediation steps.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => runAnalysis(DEMO_DB_TIMEOUT_ALERT)}
                className="px-4 py-2.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold hover:bg-amber-400 transition-colors"
              >
                Run Demo DB Connection Timeout Triage
              </button>
            </div>
          </div>
        )}

        {!loading && triage && (
          <div className="space-y-6">
            {/* Root Cause & Runbook Overview */}
            <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span className="font-semibold text-slate-200">Likely Root Cause</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-amber-300">
                    {triage.likely_root_cause.confidence_pct}% confidence
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {triage.likely_root_cause.from_history
                      ? `From history (${triage.likely_root_cause.cited_incident_ids.length} cited)`
                      : 'Suggested, not from history'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onOpenChat}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Follow up in Chat</span>
                </button>
              </div>

              <p className="text-sm text-slate-100 leading-relaxed font-medium">
                {triage.likely_root_cause.summary}
              </p>

              <p className="text-xs text-slate-400 leading-relaxed">
                {triage.likely_root_cause.uncertainty_note}
              </p>

              {triage.likely_root_cause.cited_incident_ids.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span>Cited incident IDs:</span>
                  {triage.likely_root_cause.cited_incident_ids.map((id) => (
                    <span key={id} className="font-mono text-slate-200">
                      {id.slice(0, 8)}…
                    </span>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-800">
                <div>
                  <p className="text-xs text-slate-400">Recommended Runbook</p>
                  <p className="text-sm font-semibold text-slate-100 mt-0.5">
                    {triage.recommended_runbook.name}
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                    {triage.recommended_runbook.from_history &&
                    triage.recommended_runbook.historical_success_rate !== null
                      ? `Historical success rate: ${triage.recommended_runbook.historical_success_rate}%`
                      : 'Suggested, not from history'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Estimated Time to Resolve</p>
                  <p className="text-sm font-semibold font-mono tabular-nums text-slate-100 mt-0.5">
                    {triage.estimated_ttr_minutes !== null
                      ? `~${triage.estimated_ttr_minutes} minutes`
                      : 'Insufficient history'}
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">{triage.estimated_ttr_basis}</p>
                </div>
              </div>
            </section>

            {/* Step-by-step Fix */}
            <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-100">
                  Recommended Remediation Steps
                </h3>
                <span className="text-xs text-slate-400">Ordered by fastest historical resolution</span>
              </div>

              <div className="divide-y divide-slate-800">
                {triage.fix_steps.map((step) => {
                  const isRiskConfirmed = Boolean(confirmedRiskSteps[step.step_number]);
                  return (
                    <div key={step.step_number} className="py-4 first:pt-1 last:pb-1 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                            <span className="font-mono font-semibold tabular-nums text-amber-400">
                              Step {step.step_number}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {step.source === 'history'
                                ? step.cited_incident_id
                                  ? `From history (${step.cited_incident_id.slice(0, 8)}…)`
                                  : 'From history'
                                : 'Suggested, not from history'}
                            </span>
                            {step.is_risky && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-red-300 font-medium">High-risk action</span>
                              </>
                            )}
                          </div>
                          <h4 className="text-sm font-semibold text-slate-100">{step.title}</h4>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopy(`step-${step.step_number}`, step.action)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            {copiedKey === `step-${step.step_number}` ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <ClipboardCopy className="w-3 h-3" />
                            )}
                            <span>{copiedKey === `step-${step.step_number}` ? 'Copied' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={step.is_risky && !isRiskConfirmed}
                            onClick={() =>
                              handleAddTimeline(`Executed Step ${step.step_number}: ${step.title}`)
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Log Step</span>
                          </button>
                        </div>
                      </div>

                      <p className="text-sm text-slate-200 leading-relaxed">{step.action}</p>

                      {step.is_risky && (
                        <div className="rounded-lg border border-red-800/60 bg-red-950/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start gap-2 text-xs text-red-200">
                            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                            <span>
                              {step.risk_warning ||
                                'This action can impact live traffic or state. Confirm blast radius before executing.'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmedRiskSteps((prev) => ({
                                ...prev,
                                [step.step_number]: !prev[step.step_number],
                              }))
                            }
                            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              isRiskConfirmed
                                ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-200'
                                : 'bg-red-600/20 border border-red-500/40 text-red-100 hover:bg-red-600/30'
                            }`}
                          >
                            {isRiskConfirmed ? 'Confirmed' : 'Confirm Risky Step'}
                          </button>
                        </div>
                      )}

                      {/* Verification check */}
                      <div className="rounded-lg border border-slate-800 bg-[#0B1120] p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-slate-400">Verification check</span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(`cmd-${step.step_number}`, step.verification_command)
                            }
                            className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100 transition-colors"
                          >
                            {copiedKey === `cmd-${step.step_number}` ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <ClipboardCopy className="w-3 h-3" />
                            )}
                            <span>{copiedKey === `cmd-${step.step_number}` ? 'Copied' : 'Copy command'}</span>
                          </button>
                        </div>
                        <pre className="text-xs font-mono text-emerald-300 overflow-x-auto whitespace-pre-wrap">
                          {step.verification_command}
                        </pre>
                        <p className="text-xs text-slate-400">
                          Expected: <span className="text-slate-300">{step.verification_expected}</span>
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-800">
                <div>
                  <p className="text-xs font-semibold text-slate-300 mb-1">Rollback Advice</p>
                  <p className="text-xs text-slate-400 leading-relaxed">{triage.rollback_advice}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-300 mb-1">Escalation Path</p>
                  <p className="text-xs text-slate-400 leading-relaxed">{triage.escalation_advice}</p>
                </div>
              </div>
            </section>

            {/* Learning Loop */}
            <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">Resolution Outcome Feedback</h3>
                  <p className="text-xs text-slate-400">
                    Record whether this triage suggestion worked to boost or demote future rankings.
                  </p>
                </div>
                {feedbackSaved && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300 font-medium">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Recorded</span>
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={feedbackNotes}
                  onChange={(e) => setFeedbackNotes(e.target.value)}
                  placeholder="Optional notes on what worked or failed..."
                  className="flex-1 rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={submittingFeedback}
                    onClick={() => handleSubmitFeedback(true)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      feedbackVote === true
                        ? 'border-emerald-500/60 bg-emerald-600/20 text-emerald-200'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    <span>Worked</span>
                  </button>
                  <button
                    type="button"
                    disabled={submittingFeedback}
                    onClick={() => handleSubmitFeedback(false)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      feedbackVote === false
                        ? 'border-red-500/60 bg-red-600/20 text-red-200'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <ThumbsDown className="w-3.5 h-3.5" />
                    <span>Did not work</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Top 3 Similar Past Incidents */}
            <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-100">Similar Past Incidents</h3>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {triage.similar_incidents.length} matched
                </span>
              </div>

              {triage.no_similar_match || triage.similar_incidents.length === 0 ? (
                <p className="text-sm text-slate-400 py-2">
                  No closely matching historical incidents were found in incident memory. Steps above are marked as suggested, not from history.
                </p>
              ) : (
                <div className="divide-y divide-slate-800">
                  {triage.similar_incidents.map((match) => {
                    const fullCandidate = candidates.find((c) => c.id === match.incident_id);
                    return (
                      <div key={match.incident_id} className="py-3.5 first:pt-1 last:pb-1 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                              <span className="font-mono tabular-nums text-amber-300 font-semibold">
                                {match.similarity_score}% match
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{match.incident_id}</span>
                              {fullCandidate && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{fullCandidate.severity}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    TTR {fullCandidate.time_to_resolve}m
                                  </span>
                                </>
                              )}
                            </div>
                            <h4 className="text-sm font-semibold text-slate-100">{match.title}</h4>
                          </div>
                          {fullCandidate && (
                            <button
                              type="button"
                              onClick={() => onInspectIncident(fullCandidate)}
                              className="px-2.5 py-1 rounded-md border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                            >
                              Inspect
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <span className="text-slate-400">Why it matches: </span>
                          {match.match_reason}
                        </p>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <span className="text-slate-400">Resolution: </span>
                          {match.resolution_summary}
                        </p>
                        {match.past_outcome_note && (
                          <p className="text-xs text-emerald-300/90">
                            Outcome history: {match.past_outcome_note}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      <DraftPostmortemModal
        open={draftModalOpen}
        draft={draftPm}
        runbooks={runbooks}
        onClose={() => setDraftModalOpen(false)}
        onSaveIncident={onSaveIncident}
      />
    </div>
  );
}
