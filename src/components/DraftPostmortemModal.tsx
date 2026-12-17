import { useState, useEffect } from 'react';
import { X, Save, Loader2 } from 'lucide-react';
import type { DraftPostmortem, ExtractedIncidentInput, Runbook } from '../shared/types';

interface DraftPostmortemModalProps {
  open: boolean;
  draft: DraftPostmortem | null;
  runbooks: Runbook[];
  onClose: () => void;
  onSaveIncident: (input: ExtractedIncidentInput) => Promise<void>;
}

export function DraftPostmortemModal({
  open,
  draft,
  runbooks,
  onClose,
  onSaveIncident,
}: DraftPostmortemModalProps) {
  const [form, setForm] = useState<ExtractedIncidentInput | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && draft) {
      setForm(structuredClone(draft.extracted_incident));
    }
  }, [open, draft]);

  if (!open || !draft || !form) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveIncident(form);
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
      aria-labelledby="draft-pm-title"
    >
      <div className="w-full max-w-3xl resq-card rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#141419] px-6 py-4">
          <h2 id="draft-pm-title" className="font-display text-lg font-semibold text-white">
            Draft Post-mortem Review
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close draft post-mortem"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          <div className="space-y-4 resq-inset rounded-xl p-4 text-sm">
            <div>
              <p className="text-xs font-semibold text-zinc-400 mb-1">Summary</p>
              <p className="text-zinc-200 leading-relaxed">{draft.summary}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-white/[0.07]">
              <div>
                <p className="text-xs font-semibold text-zinc-400 mb-1">Impact</p>
                <p className="text-zinc-300 leading-relaxed">{draft.impact}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-zinc-400 mb-1">Timeline Summary</p>
                <p className="text-zinc-300 leading-relaxed">{draft.timeline_summary}</p>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-zinc-200">Save as Incident Record</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-zinc-400 mb-1">Title</label>
                <input
                  type="text"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Severity</label>
                <select
                  value={form.severity}
                  onChange={(e) =>
                    setForm({ ...form, severity: e.target.value as ExtractedIncidentInput['severity'] })
                  }
                  className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                >
                  <option value="SEV1">SEV1</option>
                  <option value="SEV2">SEV2</option>
                  <option value="SEV3">SEV3</option>
                  <option value="SEV4">SEV4</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Runbook Used</label>
                <select
                  value={form.runbook_id || ''}
                  onChange={(e) => setForm({ ...form, runbook_id: e.target.value || null })}
                  className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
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
                <label className="block text-xs text-zinc-400 mb-1">Runbook Effective</label>
                <select
                  value={form.runbook_effective}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      runbook_effective: e.target.value as ExtractedIncidentInput['runbook_effective'],
                    })
                  }
                  className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                >
                  <option value="yes">Yes</option>
                  <option value="partial">Partial</option>
                  <option value="no">No</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">TTD (min)</label>
                  <input
                    type="number"
                    min={0}
                    value={form.time_to_detect}
                    onChange={(e) => setForm({ ...form, time_to_detect: Number(e.target.value) || 0 })}
                    className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-sm font-mono tabular-nums text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">TTR (min)</label>
                  <input
                    type="number"
                    min={0}
                    value={form.time_to_resolve}
                    onChange={(e) => setForm({ ...form, time_to_resolve: Number(e.target.value) || 0 })}
                    className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3 py-2 text-sm font-mono tabular-nums text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Root Cause</label>
              <textarea
                rows={2}
                value={form.root_cause}
                onChange={(e) => setForm({ ...form, root_cause: e.target.value })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">Post-mortem Lessons</label>
              <textarea
                rows={2}
                value={form.postmortem_lessons}
                onChange={(e) => setForm({ ...form, postmortem_lessons: e.target.value })}
                className="w-full rounded-xl border border-white/[0.08] bg-[#121217] px-3.5 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-white/[0.07] px-6 py-4 bg-[#141419]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-white/10 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#F97316] text-[#111114] text-xs font-semibold hover:bg-[#FB923C] disabled:opacity-50 transition-colors"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save Incident to Memory</span>
          </button>
        </div>
      </div>
    </div>
  );
}
