import { useState } from 'react';
import { Loader2, Save, Sparkles } from 'lucide-react';
import type { ExtractedIncidentInput, Runbook, RunbookEffectiveness, Severity } from '../shared/types';
import { extractPostmortem } from '../lib/api';

const SAMPLE_SLACK_THREAD = `#inc-2026-12-14-redis-latency
[14:02 UTC] @maya (oncall): PagerDuty SEV2 — auth-service p99 latency > 1.8s, seeing Redis command timeouts.
[14:05 UTC] @carlos: Checked redis-session-cluster metrics. CPU 12%, memory at 100% maxmemory (8GB), evicted_keys spiking to 3,200/s.
[14:08 UTC] @maya: Found someone deployed a promo-feed cache job writing keys without TTL into the session cluster!
[14:12 UTC] @carlos: Running Cache, Queue & Rate-Limit Shedding runbook. Scanning and purging promo:* keys and bumping Redis memory to 16GB.
[14:21 UTC] @maya: Evictions dropped to 0, auth-service p99 back to 22ms. Total impact ~19 mins (detected in 3 mins).
Action items:
- Separate promo cache into dedicated Redis cluster
- Add maxmemory eviction rate > 10/s alert`;

interface PostmortemViewProps {
  runbooks: Runbook[];
  onSaveIncident: (input: ExtractedIncidentInput) => Promise<void>;
  onToast: (type: 'error' | 'success' | 'info', message: string) => void;
}

const EMPTY_FORM: ExtractedIncidentInput = {
  title: '',
  severity: 'SEV2',
  services_affected: [],
  symptoms: '',
  error_signatures: [],
  root_cause: '',
  resolution_steps: [],
  runbook_id: null,
  runbook_effective: 'yes',
  time_to_detect: 5,
  time_to_resolve: 20,
  tags: [],
  postmortem_lessons: '',
  follow_up_actions: [],
};

export function PostmortemView({ runbooks, onSaveIncident, onToast }: PostmortemViewProps) {
  const [rawText, setRawText] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<ExtractedIncidentInput>(EMPTY_FORM);
  const [hasExtracted, setHasExtracted] = useState(false);

  const handleExtract = async () => {
    if (!rawText.trim()) {
      onToast('error', 'Paste a raw post-mortem or Slack thread first.');
      return;
    }
    setExtracting(true);
    try {
      const { extracted, truncated } = await extractPostmortem(rawText);
      setForm(extracted);
      setHasExtracted(true);
      if (truncated) {
        onToast('info', 'Long post-mortem input was truncated before extraction.');
      } else {
        onToast('success', 'Extracted structured incident fields. Review and save below.');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Extraction failed.');
    } finally {
      setExtracting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.symptoms.trim()) {
      onToast('error', 'Title and symptoms are required.');
      return;
    }
    setSaving(true);
    try {
      await onSaveIncident(form);
      setForm(EMPTY_FORM);
      setRawText('');
      setHasExtracted(false);
    } finally {
      setSaving(false);
    }
  };

  const splitLines = (value: string) =>
    value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

  const splitComma = (value: string) =>
    value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Raw Post-mortem / Slack Thread */}
      <section className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-100">Post-mortem Ingestion</h2>
          <button
            type="button"
            onClick={() => setRawText(SAMPLE_SLACK_THREAD)}
            className="text-xs font-medium text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
          >
            Load Sample Thread
          </button>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          Paste an unstructured post-mortem doc or Slack incident channel transcript. The agent extracts structured fields, matches a runbook, and updates runbook effectiveness metrics upon saving.
        </p>

        <textarea
          rows={14}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder="Paste raw post-mortem markdown or Slack thread..."
          className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3.5 py-2.5 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none leading-relaxed"
        />

        <button
          type="button"
          onClick={handleExtract}
          disabled={extracting}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors"
        >
          {extracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          <span>{extracting ? 'Extracting Fields...' : 'Extract to Incident Schema'}</span>
        </button>
      </section>

      {/* Right: Editable Review Form */}
      <form
        onSubmit={handleSave}
        className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Editable Incident Review Form</h2>
            <p className="text-xs text-slate-400">
              {hasExtracted
                ? 'Review extracted values before committing to incident memory.'
                : 'Extract a thread on the left or fill fields manually.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-3">
            <label className="block text-xs text-slate-400 mb-1">Incident Title</label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Redis session eviction spike from promo cache job"
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Severity</label>
            <select
              value={form.severity}
              onChange={(e) => setForm({ ...form, severity: e.target.value as Severity })}
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
            >
              <option value="SEV1">SEV1</option>
              <option value="SEV2">SEV2</option>
              <option value="SEV3">SEV3</option>
              <option value="SEV4">SEV4</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Services Affected (comma-separated)</label>
            <input
              type="text"
              value={form.services_affected.join(', ')}
              onChange={(e) => setForm({ ...form, services_affected: splitComma(e.target.value) })}
              placeholder="auth-service, redis-session-cluster"
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Tags (comma-separated)</label>
            <input
              type="text"
              value={form.tags.join(', ')}
              onChange={(e) => setForm({ ...form, tags: splitComma(e.target.value) })}
              placeholder="redis, eviction, latency"
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Symptoms</label>
          <textarea
            rows={2}
            required
            value={form.symptoms}
            onChange={(e) => setForm({ ...form, symptoms: e.target.value })}
            className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Error Signatures (one per line)</label>
          <textarea
            rows={2}
            value={form.error_signatures.join('\n')}
            onChange={(e) => setForm({ ...form, error_signatures: splitLines(e.target.value) })}
            className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Root Cause</label>
          <textarea
            rows={2}
            value={form.root_cause}
            onChange={(e) => setForm({ ...form, root_cause: e.target.value })}
            className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-400 mb-1">Resolution Steps (one per line)</label>
          <textarea
            rows={3}
            value={form.resolution_steps.join('\n')}
            onChange={(e) => setForm({ ...form, resolution_steps: splitLines(e.target.value) })}
            className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs font-mono text-slate-100 focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">Runbook Used</label>
            <select
              value={form.runbook_id || ''}
              onChange={(e) => setForm({ ...form, runbook_id: e.target.value || null })}
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
            >
              <option value="">None</option>
              {runbooks.map((rb) => (
                <option key={rb.id} value={rb.id}>
                  {rb.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Effective</label>
            <select
              value={form.runbook_effective}
              onChange={(e) =>
                setForm({ ...form, runbook_effective: e.target.value as RunbookEffectiveness })
              }
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
            >
              <option value="yes">Yes</option>
              <option value="partial">Partial</option>
              <option value="no">No</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-slate-400 mb-1">TTD (m)</label>
              <input
                type="number"
                min={0}
                value={form.time_to_detect}
                onChange={(e) => setForm({ ...form, time_to_detect: Number(e.target.value) || 0 })}
                className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">TTR (m)</label>
              <input
                type="number"
                min={0}
                value={form.time_to_resolve}
                onChange={(e) => setForm({ ...form, time_to_resolve: Number(e.target.value) || 0 })}
                className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-2.5 py-2 text-xs font-mono tabular-nums text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Post-mortem Lessons</label>
            <textarea
              rows={2}
              value={form.postmortem_lessons}
              onChange={(e) => setForm({ ...form, postmortem_lessons: e.target.value })}
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Follow-up Actions (one per line)</label>
            <textarea
              rows={2}
              value={form.follow_up_actions.join('\n')}
              onChange={(e) => setForm({ ...form, follow_up_actions: splitLines(e.target.value) })}
              className="w-full rounded-lg border border-slate-700 bg-[#0B1120] px-3 py-2 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save & Update Runbook Metrics</span>
          </button>
        </div>
      </form>
    </div>
  );
}
