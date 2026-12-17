import { useMemo, useState } from 'react';
import { BookOpen, Clock, Search, Sparkles } from 'lucide-react';
import type { Incident, Runbook, Severity } from '../shared/types';

interface HistoryViewProps {
  incidents: Incident[];
  runbooks: Runbook[];
  onInspectIncident: (incident: Incident) => void;
  onInvestigateIncident: (incident: Incident) => void;
}

export function HistoryView({
  incidents,
  runbooks,
  onInspectIncident,
  onInvestigateIncident,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [sevFilter, setSevFilter] = useState<'ALL' | Severity>('ALL');

  const sortedIncidents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...incidents]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .filter((inc) => {
        if (sevFilter !== 'ALL' && inc.severity !== sevFilter) return false;
        if (!q) return true;
        return [
          inc.title,
          inc.root_cause,
          inc.postmortem_lessons,
          ...inc.services_affected,
          ...inc.tags,
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      });
  }, [incidents, query, sevFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold text-white">Incident History</h1>
          <p className="text-sm text-zinc-400">
            Chronological archive of past outages, verified root causes, resolution steps, and post-mortem lessons.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search historical records..."
              className="rounded-xl border border-white/[0.08] bg-[#18181D] pl-8 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6]/70 focus:outline-none w-56"
            />
          </div>
          <select
            value={sevFilter}
            onChange={(e) => setSevFilter(e.target.value as 'ALL' | Severity)}
            aria-label="Filter history by severity"
            className="rounded-xl border border-white/[0.08] bg-[#18181D] px-3 py-2 text-xs text-zinc-200 focus:border-[#8B5CF6]/70 focus:outline-none"
          >
            <option value="ALL">All</option>
            <option value="SEV1">SEV1</option>
            <option value="SEV2">SEV2</option>
            <option value="SEV3">SEV3</option>
            <option value="SEV4">SEV4</option>
          </select>
        </div>
      </div>

      <div className="space-y-4">
        {sortedIncidents.map((inc) => {
          const linkedRb = runbooks.find((r) => r.id === inc.runbook_id);
          return (
            <article key={inc.id} className="resq-card rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-zinc-400">
                    <span
                      className={
                        inc.severity === 'SEV1'
                          ? 'text-[#F472B6] font-semibold'
                          : inc.severity === 'SEV2'
                          ? 'text-[#FB923C] font-semibold'
                          : 'text-[#38BDF8] font-semibold'
                      }
                    >
                      {inc.severity}
                    </span>
                    <span className="text-zinc-600">·</span>
                    <span>{new Date(inc.date).toLocaleDateString()}</span>
                    <span className="text-zinc-600">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      TTD {inc.time_to_detect}m / TTR {inc.time_to_resolve}m
                    </span>
                    <span className="text-zinc-600">·</span>
                    <span className="text-zinc-500">{inc.id.slice(0, 8)}</span>
                  </div>
                  <h2 className="font-display text-lg font-semibold text-white">{inc.title}</h2>
                  <p className="text-xs font-mono text-zinc-400">
                    {(inc.services_affected || []).join(' · ')}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onInvestigateIncident(inc)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#121217] px-3 py-1.5 text-xs font-medium text-[#38BDF8] hover:bg-[#1E1E26] transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Load in AI Investigation</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onInspectIncident(inc)}
                    className="rounded-xl border border-white/10 bg-[#121217] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#1E1E26] transition-colors"
                  >
                    Edit Record
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="resq-inset rounded-xl p-4 space-y-1.5">
                  <p className="text-xs font-medium text-[#A78BFA]">Verified Root Cause</p>
                  <p className="text-xs text-zinc-200 leading-relaxed">
                    {inc.root_cause || 'Not recorded.'}
                  </p>
                </div>

                <div className="resq-inset rounded-xl p-4 space-y-1.5">
                  <p className="text-xs font-medium text-[#38BDF8]">Resolution Steps</p>
                  {inc.resolution_steps.length > 0 ? (
                    <ol className="space-y-1 text-xs text-zinc-300 list-decimal list-inside">
                      {inc.resolution_steps.slice(0, 4).map((s, i) => (
                        <li key={i} className="leading-snug">
                          {s}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-xs text-zinc-500">No steps recorded.</p>
                  )}
                </div>

                <div className="resq-inset rounded-xl p-4 space-y-1.5">
                  <p className="text-xs font-medium text-[#F472B6]">Post-mortem Lessons & Runbook</p>
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    {inc.postmortem_lessons || 'No lessons recorded.'}
                  </p>
                  {linkedRb && (
                    <p className="text-[11px] font-mono text-zinc-400 pt-1 flex items-center gap-1.5">
                      <BookOpen className="w-3 h-3 text-emerald-400" />
                      <span>
                        {linkedRb.name} ({inc.runbook_effective || 'unrated'})
                      </span>
                    </p>
                  )}
                </div>
              </div>
            </article>
          );
        })}

        {sortedIncidents.length === 0 && (
          <div className="resq-card rounded-2xl p-10 text-center text-sm text-zinc-400">
            No historical incident records match your search.
          </div>
        )}
      </div>
    </div>
  );
}
