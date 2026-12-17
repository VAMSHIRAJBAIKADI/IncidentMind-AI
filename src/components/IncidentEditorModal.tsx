import { useState, useEffect } from 'react';
import { X, Save, Loader2 } from 'lucide-react';
import type { ExtractedIncidentInput, Incident, Runbook, RunbookEffectiveness, Severity } from '../shared/types';

interface IncidentEditorModalProps {
  open: boolean;
  incident: Incident | null;
  runbooks: Runbook[];
  onClose: () => void;
  onSave: (id: string | null, input: ExtractedIncidentInput) => Promise<void>;
}

const DEFAULT_FORM: ExtractedIncidentInput = {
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

export function IncidentEditorModal({
  open,
  incident,
  runbooks,
  onClose,
  onSave,
}: IncidentEditorModalProps) {
  const [form, setForm] = useState<ExtractedIncidentInput>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      if (incident) {
        setForm({
          title: incident.title,
          date: incident.date,
          severity: incident.severity,
          services_affected: incident.services_affected || [],
          symptoms: incident.symptoms,
          error_signatures: incident.error_signatures || [],
          root_cause: incident.root_cause || '',
          resolution_steps: incident.resolution_steps || [],
          runbook_id: incident.runbook_id,
          runbook_effective: incident.runbook_effective || 'yes',
          time_to_detect: incident.time_to_detect ?? 0,
          time_to_resolve: incident.time_to_resolve ?? 0,
          tags: incident.tags || [],
          postmortem_lessons: incident.postmortem_lessons || '',
          follow_up_actions: incident.follow_up_actions || [],
        });
      } else {
        setForm(DEFAULT_FORM);
      }
    }
  }, [open, incident]);

  if (!open) return null;

  const splitLines = (v: string) =>
    v
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

  const splitComma = (v: string) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(incident ? incident.id : null, form);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="incident-editor-title"
    >
      <div className="w-full max-w-3xl resq-card rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#141419] px-6 py-4">
          <div>
            <h2 id="incident-editor-title" className="font-display text-lg font-semibold text-white">
              {incident ? 'Incident Record' : 'New Incident Record'}
            </h2>
            {incident && (
              <p className="text-xs font-mono text-zinc-400 mt-0.5">{incident.id}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close incident editor"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-zinc-400 mb-1">Title</label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1">Severity</label>
              <select
                value={form.severity}
                onChange={(e) => setForm({ ...form, severity: e.target.value as Severity })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              >
                <option value="SEV1">SEV1</option>
                <option value="SEV2">SEV2</option>
                <option value="SEV3">SEV3</option>
                <option value="SEV4">SEV4</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Services Affected (comma-separated)
              </label>
              <input
                type="text"
                value={form.services_affected.join(', ')}
                onChange={(e) => setForm({ ...form, services_affected: splitComma(e.target.value) })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Tags (comma-separated)
              </label>
              <input
                type="text"
                value={form.tags.join(', ')}
                onChange={(e) => setForm({ ...form, tags: splitComma(e.target.value) })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">Symptoms</label>
            <textarea
              rows={2}
              required
              value={form.symptoms}
              onChange={(e) => setForm({ ...form, symptoms: e.target.value })}
              className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">
              Error Signatures (one per line)
            </label>
            <textarea
              rows={2}
              value={form.error_signatures.join('\n')}
              onChange={(e) => setForm({ ...form, error_signatures: splitLines(e.target.value) })}
              className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">Root Cause</label>
            <textarea
              rows={2}
              value={form.root_cause}
              onChange={(e) => setForm({ ...form, root_cause: e.target.value })}
              className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">
              Resolution Steps (one per line)
            </label>
            <textarea
              rows={3}
              value={form.resolution_steps.join('\n')}
              onChange={(e) => setForm({ ...form, resolution_steps: splitLines(e.target.value) })}
              className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-400 mb-1">Runbook</label>
              <select
                value={form.runbook_id || ''}
                onChange={(e) => setForm({ ...form, runbook_id: e.target.value || null })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-xs text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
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
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Runbook Effective
              </label>
              <select
                value={form.runbook_effective}
                onChange={(e) =>
                  setForm({ ...form, runbook_effective: e.target.value as RunbookEffectiveness })
                }
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-xs text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              >
                <option value="yes">Yes</option>
                <option value="partial">Partial</option>
                <option value="no">No</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">TTD (m)</label>
                <input
                  type="number"
                  min={0}
                  value={form.time_to_detect}
                  onChange={(e) => setForm({ ...form, time_to_detect: Number(e.target.value) || 0 })}
                  className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-2.5 py-2 text-xs font-mono tabular-nums text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1">TTR (m)</label>
                <input
                  type="number"
                  min={0}
                  value={form.time_to_resolve}
                  onChange={(e) => setForm({ ...form, time_to_resolve: Number(e.target.value) || 0 })}
                  className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-2.5 py-2 text-xs font-mono tabular-nums text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Post-mortem Lessons
              </label>
              <textarea
                rows={2}
                value={form.postmortem_lessons}
                onChange={(e) => setForm({ ...form, postmortem_lessons: e.target.value })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Follow-up Actions (one per line)
              </label>
              <textarea
                rows={2}
                value={form.follow_up_actions.join('\n')}
                onChange={(e) => setForm({ ...form, follow_up_actions: splitLines(e.target.value) })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-xs text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-white/10 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] px-4 py-2 text-xs font-semibold text-[#111114] hover:bg-[#FB923C] disabled:opacity-50 transition-colors"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{incident ? 'Save Changes' : 'Create Incident'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
