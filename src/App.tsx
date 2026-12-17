import { useState, useEffect, useCallback } from 'react';
import {
  AlertTriangle,
  Bell,
  Search,
  Settings,
  User,
} from 'lucide-react';
import type {
  AnalyticsData,
  AppStatus,
  ExtractedIncidentInput,
  HindsightRecallSummary,
  HybridCandidate,
  Incident,
  Outcome,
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
  fetchOutcomes,
  fetchRunbooks,
  fetchTimeline,
  getStoredGroqKey,
  updateIncident,
  updateRunbook,
} from './lib/api';
import { OverviewView, type IncidentStage } from './components/OverviewView';
import { DEMO_DB_TIMEOUT_ALERT, InvestigationView } from './components/InvestigationView';
import { IncidentsView } from './components/IncidentsView';
import { MetricsView } from './components/MetricsView';
import { HistoryView } from './components/HistoryView';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { PostmortemView } from './components/PostmortemView';
import { SettingsModal } from './components/SettingsModal';
import { IncidentEditorModal } from './components/IncidentEditorModal';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import {
  GlobalSearchModal,
  NotificationsPopover,
  ProfilePopover,
} from './components/HeaderOverlays';

export type NavTab =
  | 'overview'
  | 'incidents'
  | 'investigation'
  | 'metrics'
  | 'history'
  | 'knowledge'
  | 'postmortems';

const CENTER_NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'incidents', label: 'Incidents' },
  { id: 'investigation', label: 'AI Investigation' },
  { id: 'metrics', label: 'Metrics' },
  { id: 'history', label: 'History' },
  { id: 'knowledge', label: 'Knowledge Base' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');

  // Header controls & modals
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [operatorName, setOperatorName] = useState('oncall-engineer');

  // Configuration status
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [hasClientGroqKey, setHasClientGroqKey] = useState<boolean>(() => Boolean(getStoredGroqKey()));

  // Shared active investigation state
  const [incidentText, setIncidentText] = useState('');
  const [severity, setSeverity] = useState<Severity>('SEV1');
  const [analyzedSeverity, setAnalyzedSeverity] = useState<Severity>('SEV1');
  const [triage, setTriage] = useState<TriageResult | null>(null);
  const [candidates, setCandidates] = useState<HybridCandidate[]>([]);
  const [hindsightRecall, setHindsightRecall] = useState<HindsightRecallSummary | null>(null);
  const [timelineEntries, setTimelineEntries] = useState<TimelineEntry[]>([]);
  const [activeStage, setActiveStage] = useState<IncidentStage>('Triage');
  const [humanVerified, setHumanVerified] = useState(false);
  const [activeDetectedAt, setActiveDetectedAt] = useState<number | null>(null);
  const [pendingChatPrompt, setPendingChatPrompt] = useState<string | null>(null);

  // Knowledge base & telemetry state
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [runbooks, setRunbooks] = useState<Runbook[]>([]);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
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
      const [incList, rbList, analyticsData, outcomeList] = await Promise.all([
        fetchIncidents(),
        fetchRunbooks(),
        fetchAnalytics(),
        fetchOutcomes(),
      ]);
      setIncidents(incList);
      setRunbooks(rbList);
      setAnalytics(analyticsData);
      setOutcomes(outcomeList);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to load incident memory.');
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

  const handleLoadDemoAlert = () => {
    setSeverity('SEV1');
    setIncidentText(DEMO_DB_TIMEOUT_ALERT);
    setActiveStage('Triage');
    setActiveDetectedAt((prev) => prev ?? Date.now());
    setActiveTab('investigation');
    pushToast('info', 'Loaded SEV1 DB timeout alert into AI Investigation.');
  };

  const handleInvestigateIncident = (inc: Incident) => {
    const formatted = `[REPLAY] ${inc.severity} — ${inc.title}
Service: ${(inc.services_affected || []).join(', ')}
Symptoms:
${inc.symptoms}
Error signatures:
${(inc.error_signatures || []).join('\n')}`;
    setSeverity(inc.severity);
    setIncidentText(formatted);
    setTriage(null);
    setHindsightRecall(null);
    setActiveStage('Triage');
    setHumanVerified(false);
    setActiveDetectedAt(Date.now());
    setActiveTab('investigation');
    pushToast('info', `Loaded "${inc.title}" into AI Investigation.`);
  };

  const hasGroqKey = Boolean(status?.groqEnvConfigured || hasClientGroqKey);
  const showSupabaseBanner = status !== null && !status.supabaseConfigured;
  const showGroqBanner = status !== null && !hasGroqKey;
  const hasActiveIncident = Boolean(incidentText.trim() || triage);

  return (
    <div className="min-h-screen bg-[#0B0B0E] text-zinc-100 p-2 sm:p-4 lg:p-6">
      {/* Large Rounded Main Application Container */}
      <div className="max-w-[1440px] mx-auto app-shell rounded-[24px] sm:rounded-[30px] min-h-[calc(100vh-3rem)] flex flex-col overflow-hidden">
        {/* TOP NAVIGATION BAR */}
        <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#111114]/95 backdrop-blur-md">
          <div className="px-5 sm:px-8 h-16 flex items-center justify-between gap-6">
            {/* Left: IncidentMind AI Logo & Branding */}
            <a
              href="#overview"
              onClick={(e) => {
                e.preventDefault();
                setActiveTab('overview');
              }}
              className="flex items-center gap-2.5 whitespace-nowrap shrink-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/60 rounded-lg"
            >
              <svg
                width="26"
                height="26"
                viewBox="0 0 26 26"
                fill="none"
                aria-hidden="true"
                className="shrink-0"
              >
                <defs>
                  <linearGradient id="imBrandGrad" x1="2" y1="2" x2="24" y2="24" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#F472B6" />
                    <stop offset="50%" stopColor="#8B5CF6" />
                    <stop offset="100%" stopColor="#38BDF8" />
                  </linearGradient>
                </defs>
                <rect
                  x="1.5"
                  y="1.5"
                  width="23"
                  height="23"
                  rx="7"
                  fill="#18181D"
                  stroke="rgba(255,255,255,0.14)"
                  strokeWidth="1.25"
                />
                <path
                  d="M7 14.5L10.5 9L14 16.5L19 10"
                  stroke="url(#imBrandGrad)"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="font-display text-[17px] font-semibold tracking-tight text-white">
                IncidentMind AI
              </span>
            </a>

            {/* Center: Horizontal Navigation Links */}
            <nav
              aria-label="Primary navigation"
              className="hidden lg:flex items-center gap-6 overflow-x-auto text-[13px] font-medium"
            >
              {CENTER_NAV_ITEMS.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`relative py-5 transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none ${
                      active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span>{item.label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-gradient-to-r from-[#F472B6] via-[#8B5CF6] to-[#38BDF8]"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Right: Search, Notifications, Settings, Profile */}
            <div className="relative flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Search incidents and runbooks"
                className="w-9 h-9 rounded-xl border border-white/[0.08] bg-[#18181D] flex items-center justify-center text-zinc-400 hover:text-white hover:border-white/15 transition-colors"
              >
                <Search className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Notifications and activity"
                className="relative w-9 h-9 rounded-xl border border-white/[0.08] bg-[#18181D] flex items-center justify-center text-zinc-400 hover:text-white hover:border-white/15 transition-colors"
              >
                <Bell className="w-4 h-4" />
                {(showSupabaseBanner || showGroqBanner) && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-[#F97316]"
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Settings"
                className="w-9 h-9 rounded-xl border border-white/[0.08] bg-[#18181D] flex items-center justify-center text-zinc-400 hover:text-white hover:border-white/15 transition-colors"
              >
                <Settings className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setNotificationsOpen(false);
                }}
                aria-label="Operator profile"
                className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#F472B6]/80 via-[#8B5CF6]/80 to-[#38BDF8]/80 flex items-center justify-center text-white hover:opacity-95 transition-opacity"
              >
                <User className="w-4 h-4" />
              </button>

              <NotificationsPopover
                open={notificationsOpen}
                status={status}
                hasGroqKey={hasGroqKey}
                timelineEntries={timelineEntries}
                onClose={() => setNotificationsOpen(false)}
                onOpenSettings={() => setSettingsOpen(true)}
                onOpenInvestigation={() => setActiveTab('investigation')}
              />

              <ProfilePopover
                open={profileOpen}
                operatorName={operatorName}
                setOperatorName={setOperatorName}
                status={status}
                onClose={() => setProfileOpen(false)}
                onOpenSettings={() => setSettingsOpen(true)}
                onOpenPostmortems={() => setActiveTab('postmortems')}
              />
            </div>
          </div>

          {/* Mobile / Tablet Navigation Bar */}
          <nav
            aria-label="Mobile navigation"
            className="flex lg:hidden items-center gap-5 px-5 pb-3 overflow-x-auto text-xs font-medium border-t border-white/[0.05] pt-2.5"
          >
            {CENTER_NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`whitespace-nowrap shrink-0 pb-1 transition-colors ${
                    active ? 'text-white border-b-2 border-[#8B5CF6]' : 'text-zinc-400'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </header>

        {/* Configuration Notice Bar (only when Supabase or Groq missing) */}
        {(showSupabaseBanner || showGroqBanner) && (
          <div className="border-b border-white/[0.07] bg-[#16161B]">
            <div className="px-5 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-5">
                {showSupabaseBanner && (
                  <div className="flex items-center gap-2 text-orange-200/90">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
                    <span>Connect Supabase in Settings or .env (using in-memory demo dataset).</span>
                  </div>
                )}
                {showGroqBanner && (
                  <div className="flex items-center gap-2 text-orange-200/90">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
                    <span>Add your Groq API key in Settings.</span>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="text-xs font-semibold text-[#F97316] hover:text-[#FB923C] transition-colors whitespace-nowrap shrink-0"
              >
                Open Settings
              </button>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 px-5 sm:px-8 py-7">
          {activeTab === 'overview' && (
            <OverviewView
              status={status}
              incidents={incidents}
              runbooks={runbooks}
              outcomes={outcomes}
              analytics={analytics}
              timelineEntries={timelineEntries}
              incidentText={incidentText}
              severity={severity}
              analyzedSeverity={analyzedSeverity}
              triage={triage}
              candidates={candidates}
              activeStage={activeStage}
              activeDetectedAt={activeDetectedAt}
              hasActiveIncident={hasActiveIncident}
              onNavigate={(tab) => setActiveTab(tab)}
              onInspectIncident={(inc) => {
                setEditingIncident(inc);
                setEditorOpen(true);
              }}
              onLoadDemoAlert={handleLoadDemoAlert}
              onOpenSettings={() => setSettingsOpen(true)}
              onQuickPromptToChat={(prompt) => {
                setPendingChatPrompt(prompt);
                setActiveTab('investigation');
              }}
              onToast={pushToast}
            />
          )}

          {activeTab === 'incidents' && (
            <IncidentsView
              incidents={incidents}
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
              onInvestigateIncident={handleInvestigateIncident}
              onOpenPostmortems={() => setActiveTab('postmortems')}
            />
          )}

          {activeTab === 'investigation' && (
            <InvestigationView
              status={status}
              incidentText={incidentText}
              setIncidentText={setIncidentText}
              severity={severity}
              setSeverity={setSeverity}
              analyzedSeverity={analyzedSeverity}
              setAnalyzedSeverity={setAnalyzedSeverity}
              triage={triage}
              setTriage={setTriage}
              candidates={candidates}
              setCandidates={setCandidates}
              hindsightRecall={hindsightRecall}
              setHindsightRecall={setHindsightRecall}
              timelineEntries={timelineEntries}
              onRefreshTimeline={refreshTimeline}
              onRefreshStatus={refreshStatus}
              onOpenSettings={() => setSettingsOpen(true)}
              runbooks={runbooks}
              activeStage={activeStage}
              setActiveStage={setActiveStage}
              humanVerified={humanVerified}
              setHumanVerified={setHumanVerified}
              onMarkDetected={() => setActiveDetectedAt((prev) => prev ?? Date.now())}
              defaultActor={operatorName}
              pendingChatPrompt={pendingChatPrompt}
              onConsumePendingChatPrompt={() => setPendingChatPrompt(null)}
              onSaveIncident={handleSaveIncident}
              onInspectIncident={(inc) => {
                setEditingIncident(inc);
                setEditorOpen(true);
              }}
              onRefreshKnowledgeBase={refreshKnowledgeBase}
              onToast={pushToast}
            />
          )}

          {activeTab === 'metrics' && (
            <MetricsView
              incidents={incidents}
              runbooks={runbooks}
              outcomes={outcomes}
              analytics={analytics}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              incidents={incidents}
              runbooks={runbooks}
              onInspectIncident={(inc) => {
                setEditingIncident(inc);
                setEditorOpen(true);
              }}
              onInvestigateIncident={handleInvestigateIncident}
            />
          )}

          {activeTab === 'knowledge' && (
            <KnowledgeBaseView
              incidents={incidents}
              runbooks={runbooks}
              onInspectIncident={(inc) => {
                setEditingIncident(inc);
                setEditorOpen(true);
              }}
              onCreateRunbook={handleCreateRunbook}
              onUpdateRunbook={handleUpdateRunbook}
              onOpenPostmortems={() => setActiveTab('postmortems')}
            />
          )}

          {activeTab === 'postmortems' && (
            <PostmortemView
              runbooks={runbooks}
              onSaveIncident={handleSaveIncident}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      <GlobalSearchModal
        open={searchOpen}
        incidents={incidents}
        runbooks={runbooks}
        onClose={() => setSearchOpen(false)}
        onInspectIncident={(inc) => {
          setEditingIncident(inc);
          setEditorOpen(true);
        }}
        onInvestigateIncident={handleInvestigateIncident}
        onOpenKnowledgeBase={() => setActiveTab('knowledge')}
      />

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
