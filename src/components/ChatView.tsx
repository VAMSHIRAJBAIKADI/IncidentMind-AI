import { useState, useRef, useEffect } from 'react';
import { Send, Loader2, RotateCcw, ClipboardCopy, Check, MessageSquare } from 'lucide-react';
import type { ChatMessage, HybridCandidate, Severity, TriageResult } from '../shared/types';
import { streamChat } from '../lib/api';

interface ChatViewProps {
  incidentText: string;
  severity: Severity;
  triage: TriageResult | null;
  candidates: HybridCandidate[];
  onToast: (type: 'error' | 'success' | 'info', message: string) => void;
}

const SUGGESTED_PROMPTS = [
  'Which remediation step should I run first and what is the blast radius?',
  'Walk me through a safe rollback plan if mitigation does not hold.',
  'Compare current symptoms against the cited historical outage.',
  'Which verification metrics confirm full service recovery?',
];

export function ChatView({ incidentText, severity, triage, candidates, onToast }: ChatViewProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streamingText, setStreamingText] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, streamingText]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      onToast('error', 'Failed to copy text.');
    }
  };

  const handleSend = async (promptOverride?: string) => {
    const content = (promptOverride ?? input).trim();
    if (!content || streaming) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now().toString(36)}`,
      role: 'user',
      content,
      timestamp: new Date().toISOString(),
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    if (!promptOverride) setInput('');
    setStreaming(true);
    setStreamingText('');
    setStatusNote(null);

    try {
      let accumulated = '';
      await streamChat({
        messages: nextMessages,
        incidentText,
        triage,
        sessionId,
        onStatus: (msg) => setStatusNote(msg),
        onDelta: (delta) => {
          accumulated += delta;
          setStreamingText(accumulated);
          setStatusNote(null);
        },
        onDone: (nextSessionId, assistantMsg) => {
          setSessionId(nextSessionId);
          setMessages((prev) => [...prev, assistantMsg]);
          setStreamingText('');
        },
      });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Chat stream failed');
      setStreamingText('');
    } finally {
      setStreaming(false);
      setStatusNote(null);
    }
  };

  const handleReset = () => {
    setMessages([]);
    setSessionId(null);
    setStreamingText('');
    setStatusNote(null);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Context Sidebar */}
      <aside className="lg:col-span-4 surface-card rounded-2xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-base font-semibold text-slate-50">Session Context</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Active triage & historical memory attached
            </p>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>New Thread</span>
            </button>
          )}
        </div>

        <div className="space-y-3 text-xs">
          <div className="surface-inset rounded-xl p-3.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-slate-200">Active Incident</p>
              <span className="font-mono text-[11px] text-[#F97316]">{severity}</span>
            </div>
            <p className="text-slate-400 line-clamp-4 font-mono leading-relaxed">
              {incidentText.trim() || 'No alert pasted in Triage yet. You can still ask general incident questions.'}
            </p>
          </div>

          <div className="surface-inset rounded-xl p-3.5 space-y-1.5">
            <p className="font-semibold text-slate-200">Investigation Grounding</p>
            {triage ? (
              <>
                <p className="text-slate-300 leading-relaxed">{triage.likely_root_cause.summary}</p>
                <p className="text-slate-500 font-mono tabular-nums pt-1">
                  {triage.similar_incidents.length} matched · {candidates.length} candidates
                </p>
              </>
            ) : (
              <p className="text-slate-500">Run Incident Triage first to attach historical citations.</p>
            )}
          </div>
        </div>

        <div className="space-y-2.5 pt-3 border-t border-slate-800/80">
          <p className="text-xs font-medium text-slate-400">Suggested Follow-ups</p>
          <div className="flex flex-col gap-2">
            {SUGGESTED_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                disabled={streaming}
                onClick={() => handleSend(p)}
                className="text-left rounded-xl border border-slate-800/80 bg-[#080D18] px-3.5 py-2.5 text-xs text-slate-300 hover:border-slate-700 hover:text-slate-100 disabled:opacity-50 transition-colors leading-snug"
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Streaming Chat Thread */}
      <section className="lg:col-span-8 surface-card rounded-2xl flex flex-col h-[660px] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800/80 bg-[#090E1B] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <MessageSquare className="w-4 h-4 text-[#F97316]" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-50">
                Incident Follow-up Chat
              </h2>
              <p className="text-xs text-slate-400">
                Streaming assistant grounded in current triage and Supabase history
              </p>
            </div>
          </div>
          {statusNote && (
            <span className="text-xs font-mono text-amber-300">{statusNote}</span>
          )}
        </div>

        <div ref={scrollRef} className="flex-1 overflow-y-auto p-6 space-y-4">
          {messages.length === 0 && !streamingText && (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-2.5 text-slate-400">
              <div className="w-10 h-10 rounded-xl border border-slate-800 bg-[#080D18] flex items-center justify-center">
                <MessageSquare className="w-4 h-4 text-[#F97316]" />
              </div>
              <p className="text-sm font-semibold text-slate-100">
                Ask a follow-up question about verification, rollback, or historical precedent.
              </p>
              <p className="text-xs max-w-md leading-relaxed">
                Responses stream in real time, cite verified historical incident IDs, and flag destructive commands for human approval.
              </p>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-4 py-3.5 text-sm leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-[#F97316]/12 border border-[#F97316]/35 text-slate-100'
                    : 'bg-[#080D18] border border-slate-800/90 text-slate-200'
                }`}
              >
                {msg.content}
                {msg.role === 'assistant' && (
                  <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-500">
                    <span className="font-mono tabular-nums">
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(msg.id, msg.content)}
                      className="inline-flex items-center gap-1 hover:text-slate-200 transition-colors"
                    >
                      {copiedId === msg.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <ClipboardCopy className="w-3 h-3" />
                      )}
                      <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}

          {streamingText && (
            <div className="flex flex-col items-start">
              <div className="max-w-[88%] rounded-2xl px-4 py-3.5 text-sm leading-relaxed whitespace-pre-wrap bg-[#080D18] border border-slate-800/90 text-slate-200">
                {streamingText}
              </div>
            </div>
          )}

          {streaming && !streamingText && (
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F97316]" />
              <span>{statusNote || 'Streaming response...'}</span>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="border-t border-slate-800/80 bg-[#090E1B] p-4 flex gap-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about a command, rollback plan, or historical precedent..."
            className="flex-1 rounded-xl border border-slate-800 bg-[#080D18] px-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-[#F97316]/70 focus:outline-none"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] px-4 py-2.5 text-xs font-semibold text-[#070B14] hover:bg-[#FB923C] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            {streaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>Send</span>
          </button>
        </form>
      </section>
    </div>
  );
}
