import { useState, useEffect, useCallback } from 'react';
import { AlertTriangle } from 'lucide-react';
import type {
  AnalyticsData,
  AppStatus,
  ExtractedIncidentInput,
  HybridCandidate,
  Incident,
  Runbook,
  Severity,
  TimelineEntry,
  TriageResult,
} from './shared/types';
import {
  createIncident,
  createRunbook,
  deleteIncident,
  fetchAnalytics,
  fetchAppStatus,
  fetchIncidents,
  fetchRunbooks,
  fetchTimeline,
  getStoredGroqKey,
  updateIncident,
  updateRunbook,
} from './lib/api';
import { DEMO_DB_TIMEOUT_ALERT, TriageView } from './components/TriageView';
import { ChatView } from './components/ChatView';
import { PostmortemView } from './components/PostmortemView';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { SettingsModal } from './components/SettingsModal';
import { IncidentEditorModal } from './components/IncidentEditorModal';
import { ToastContainer, type ToastItem } from './components/ToastContainer';

type NavTab = 'triage' | 'chat' | 'postmortems' | 'knowledge';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('triage');
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Configuration status
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [hasClientGroqKey, setHasClientGroqKey] = useState<boolean>(() => Boolean(getStoredGroqKey()));

  // Shared triage/chat state
  const [incidentText, setIncidentText] = useState('');
  const [severity, setSeverity] = useState<Severity>('SEV1');
  const [triage, setTriage] = useState<TriageResult | null>(null);
  const [candidates, setCandidates] = useState<HybridCandidate[]>([]);
  const [timelineEntries, setTimelineEntries] = useState<TimelineEntry[]>([]);

  // Knowledge base state
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [runbooks, setRunbooks] = useState<Runbook[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [kbLoading, setKbLoading] = useState(true);

  // Incident inspect/edit modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingIncident, setEditingIncident] = useState<Incident | null>(null);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await fetchAppStatus();
      setStatus(s);
    } catch {
      // Ignore transient status fetch failure
    }
    setHasClientGroqKey(Boolean(getStoredGroqKey()));
  }, []);

  const refreshKnowledgeBase = useCallback(async () => {
    setKbLoading(true);
    try {
      const [incList, rbList, analyticsData] = await Promise.all([
        fetchIncidents(),
        fetchRunbooks(),
        fetchAnalytics(),
      ]);
      setIncidents(incList);
      setRunbooks(rbList);
      setAnalytics(analyticsData);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to load knowledge base.');
    } finally {
      setKbLoading(false);
    }
  }, [pushToast]);

  const refreshTimeline = useCallback(async () => {
    try {
      const entries = await fetchTimeline(null);
      setTimelineEntries(entries);
    } catch {
      // Ignore timeline error on mount
    }
  }, []);

  useEffect(() => {
    refreshStatus();
    refreshKnowledgeBase();
    refreshTimeline();
  }, [refreshStatus, refreshKnowledgeBase, refreshTimeline]);

  const handleSaveIncident = async (input: ExtractedIncidentInput) => {
    try {
      await createIncident(input);
      await refreshKnowledgeBase();
      pushToast('success', 'Incident saved to memory and runbook metrics updated.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save incident.';
      pushToast('error', msg);
      throw err;
    }
  };

  const handleModalSaveIncident = async (id: string | null, input: ExtractedIncidentInput) => {
    try {
      if (id) {
        await updateIncident(id, input);
        pushToast('success', 'Incident record updated.');
      } else {
        await createIncident(input);
        pushToast('success', 'New incident added to memory.');
      }
      await refreshKnowledgeBase();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to save incident.');
      throw err;
    }
  };

  const handleDeleteIncident = async (id: string) => {
    try {
      await deleteIncident(id);
      await refreshKnowledgeBase();
      pushToast('info', 'Incident deleted from memory.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to delete incident.');
    }
  };

  const handleCreateRunbook = async (input: { name: string; steps: string[] }) => {
    try {
      await createRunbook(input);
      await refreshKnowledgeBase();
      pushToast('success', 'Runbook created.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to create runbook.');
    }
  };

  const handleUpdateRunbook = async (id: string, patch: Partial<Runbook>) => {
    try {
      await updateRunbook(id, patch);
      await refreshKnowledgeBase();
      pushToast('success', 'Runbook updated.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to update runbook.');
    }
  };

  const hasGroqKey = Boolean(status?.groqEnvConfigured || hasClientGroqKey);
  const showSupabaseBanner = status !== null && !status.supabaseConfigured;
  const showGroqBanner = status !== null && !hasGroqKey;

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col">
      {/* Top Bar: strict 3-zone contract */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0B1120]/95 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#triage"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('triage');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Incident Response Agent
          </a>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
            {(
              [
                ['triage', 'Triage'],
                ['chat', 'Chat'],
                ['postmortems', 'Post-mortems'],
                ['knowledge', 'Knowledge Base'],
              ] as Array<[NavTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === id
                    ? 'border-amber-400 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                settingsOpen
                  ? 'border-amber-400 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Settings
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="hidden sm:flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setActiveTab('triage');
                setSeverity('SEV1');
                setIncidentText(DEMO_DB_TIMEOUT_ALERT);
                pushToast('info', 'Loaded DB connection timeout alert. Click Analyze Incident.');
              }}
              className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
            >
              Load Demo Alert
            </button>
          </div>
        </div>
      </header>

      {/* Configuration Banners */}
      {(showSupabaseBanner || showGroqBanner) && (
        <div className="border-b border-slate-800 bg-[#111827]">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              {showSupabaseBanner && (
                <div className="flex items-center gap-2 text-amber-200">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>
                    Connect Supabase in Settings or .env (using in-memory demo dataset).
                  </span>
                </div>
              )}
              {showGroqBanner && (
                <div className="flex items-center gap-2 text-amber-200">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Add your Groq API key in Settings.</span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="text-xs font-semibold text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0"
            >
              Open Settings
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'triage' && (
          <TriageView
            incidentText={incidentText}
            setIncidentText={setIncidentText}
            severity={severity}
            setSeverity={setSeverity}
            triage={triage}
            setTriage={setTriage}
            candidates={candidates}
            setCandidates={setCandidates}
            timelineEntries={timelineEntries}
            onRefreshTimeline={refreshTimeline}
            runbooks={runbooks}
            onSaveIncident={handleSaveIncident}
            onOpenChat={() => setActiveTab('chat')}
            onInspectIncident={(inc) => {
              setEditingIncident(inc);
              setEditorOpen(true);
            }}
            onToast={pushToast}
          />
        )}

        {activeTab === 'chat' && (
          <ChatView
            incidentText={incidentText}
            triage={triage}
            candidates={candidates}
            onToast={pushToast}
          />
        )}

        {activeTab === 'postmortems' && (
          <PostmortemView
            runbooks={runbooks}
            onSaveIncident={handleSaveIncident}
            onToast={pushToast}
          />
        )}

        {activeTab === 'knowledge' && (
          <KnowledgeBaseView
            incidents={incidents}
            runbooks={runbooks}
            analytics={analytics}
            loading={kbLoading}
            onInspectIncident={(inc) => {
              setEditingIncident(inc);
              setEditorOpen(true);
            }}
            onNewIncident={() => {
              setEditingIncident(null);
              setEditorOpen(true);
            }}
            onDeleteIncident={handleDeleteIncident}
            onCreateRunbook={handleCreateRunbook}
            onUpdateRunbook={handleUpdateRunbook}
          />
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        status={status}
        onClose={() => setSettingsOpen(false)}
        onSettingsUpdated={refreshStatus}
      />

      <IncidentEditorModal
        open={editorOpen}
        incident={editingIncident}
        runbooks={runbooks}
        onClose={() => setEditorOpen(false)}
        onSave={handleModalSaveIncident}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
