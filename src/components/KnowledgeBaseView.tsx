import { useState } from 'react';
import { BookOpen, Edit3, FileText, Lightbulb, Plus } from 'lucide-react';
import type { Incident, Runbook } from '../shared/types';

interface KnowledgeBaseViewProps {
  incidents: Incident[];
  runbooks: Runbook[];
  onInspectIncident: (incident: Incident) => void;
  onCreateRunbook: (input: { name: string; steps: string[] }) => Promise<void>;
  onUpdateRunbook: (id: string, patch: Partial<Runbook>) => Promise<void>;
  onOpenPostmortems: () => void;
}

export function KnowledgeBaseView({
  incidents,
  runbooks,
  onInspectIncident,
  onCreateRunbook,
  onUpdateRunbook,
  onOpenPostmortems,
}: KnowledgeBaseViewProps) {
  const [subTab, setSubTab] = useState<'runbooks' | 'lessons'>('runbooks');
  const [editingRunbookId, setEditingRunbookId] = useState<string | null>(null);
  const [newRunbookOpen, setNewRunbookOpen] = useState(false);
  const [rbName, setRbName] = useState('');
  const [rbStepsText, setRbStepsText] = useState('');

  const handleSaveNewRunbook = async (e: React.FormEvent) => {
    e.preventDefault();
    const steps = rbStepsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!rbName.trim() || steps.length === 0) return;

    if (editingRunbookId) {
      await onUpdateRunbook(editingRunbookId, { name: rbName.trim(), steps });
      setEditingRunbookId(null);
    } else {
      await onCreateRunbook({ name: rbName.trim(), steps });
    }
    setNewRunbookOpen(false);
    setRbName('');
    setRbStepsText('');
  };

  const startEditRunbook = (rb: Runbook) => {
    setEditingRunbookId(rb.id);
    setNewRunbookOpen(true);
    setRbName(rb.name);
    setRbStepsText((rb.steps || []).join('\n'));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold text-white">Knowledge Base</h1>
          <p className="text-sm text-zinc-400">
            Operational runbooks with live effectiveness scores and learned experiences from resolved post-mortems.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenPostmortems}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#18181D] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#22222A] transition-colors whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>Post-mortem Studio</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('runbooks');
              setEditingRunbookId(null);
              setRbName('');
              setRbStepsText('');
              setNewRunbookOpen((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F97316] px-4 py-2 text-xs font-semibold text-[#111114] hover:bg-[#FB923C] transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Runbook</span>
          </button>
        </div>
      </div>

      <section className="resq-card rounded-2xl overflow-hidden">
        <div className="border-b border-white/[0.07] bg-[#141419] px-5 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-1 rounded-xl bg-[#121217] p-1 border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setSubTab('runbooks')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                subTab === 'runbooks' ? 'bg-[#262632] text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Runbooks ({runbooks.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('lessons')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                subTab === 'lessons' ? 'bg-[#262632] text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Learned Experiences ({incidents.filter((i) => i.postmortem_lessons).length})
            </button>
          </div>
        </div>

        {subTab === 'runbooks' && (
          <div className="p-6 space-y-5">
            {newRunbookOpen && (
              <form onSubmit={handleSaveNewRunbook} className="resq-inset rounded-xl p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-white">
                    {editingRunbookId ? 'Edit Runbook' : 'Create Runbook'}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setNewRunbookOpen(false);
                      setEditingRunbookId(null);
                    }}
                    className="text-xs text-zinc-400 hover:text-white"
                  >
                    Cancel
                  </button>
                </div>
                <input
                  type="text"
                  required
                  value={rbName}
                  onChange={(e) => setRbName(e.target.value)}
                  placeholder="Runbook name"
                  className="w-full rounded-xl border border-white/[0.08] bg-[#18181D] px-3.5 py-2 text-sm text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                />
                <textarea
                  rows={4}
                  required
                  value={rbStepsText}
                  onChange={(e) => setRbStepsText(e.target.value)}
                  placeholder="Execution steps (one per line)"
                  className="w-full rounded-xl border border-white/[0.08] bg-[#18181D] px-3.5 py-2 text-xs font-mono text-zinc-100 focus:border-[#8B5CF6]/70 focus:outline-none"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-[#F97316] text-[#111114] text-xs font-semibold hover:bg-[#FB923C] transition-colors"
                  >
                    Save Runbook
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {runbooks.map((rb) => (
                <div key={rb.id} className="resq-inset rounded-xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 font-mono tabular-nums">
                        <BookOpen className="w-3.5 h-3.5 text-[#F472B6]" />
                        <span className="text-emerald-300 font-semibold">
                          {Number(rb.success_rate).toFixed(1)}% success
                        </span>
                        <span className="text-zinc-600">·</span>
                        <span>{rb.times_used} uses</span>
                        {rb.last_used && (
                          <>
                            <span className="text-zinc-600">·</span>
                            <span>Last {new Date(rb.last_used).toLocaleDateString()}</span>
                          </>
                        )}
                      </div>
                      <h3 className="text-sm font-semibold text-white">{rb.name}</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => startEditRunbook(rb)}
                      className="p-1.5 rounded-lg text-zinc-400 hover:bg-white/[0.06] hover:text-white transition-colors"
                      aria-label={`Edit ${rb.name}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <ol className="space-y-1.5 text-xs text-zinc-300 list-decimal list-inside">
                    {(rb.steps || []).map((step, i) => (
                      <li key={i} className="leading-relaxed">
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </div>
        )}

        {subTab === 'lessons' && (
          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
            {incidents
              .filter((inc) => inc.postmortem_lessons || (inc.follow_up_actions || []).length > 0)
              .map((inc) => (
                <div key={inc.id} className="resq-inset rounded-xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
                        <Lightbulb className="w-3.5 h-3.5 text-[#8B5CF6]" />
                        <span>{inc.severity}</span>
                        <span className="text-zinc-600">·</span>
                        <span>{new Date(inc.date).toLocaleDateString()}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onInspectIncident(inc)}
                        className="text-left text-sm font-semibold text-white hover:text-[#38BDF8] transition-colors"
                      >
                        {inc.title}
                      </button>
                    </div>
                  </div>

                  {inc.postmortem_lessons && (
                    <p className="text-xs text-zinc-300 leading-relaxed">{inc.postmortem_lessons}</p>
                  )}

                  {(inc.follow_up_actions || []).length > 0 && (
                    <div className="pt-2 border-t border-white/[0.06] space-y-1">
                      <p className="text-[11px] font-medium text-zinc-400">Follow-up actions</p>
                      <ul className="space-y-1 text-xs text-zinc-300 list-disc list-inside">
                        {inc.follow_up_actions.map((act, idx) => (
                          <li key={idx}>{act}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  );
}
