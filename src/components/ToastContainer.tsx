import { X, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export interface ToastItem {
  id: string;
  type: 'error' | 'success' | 'info';
  message: string;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-md w-full px-4 sm:px-0 pointer-events-none"
    >
      {toasts.map((toast) => {
        const tone =
          toast.type === 'error'
            ? 'bg-[#221216]/95 border-red-500/40 text-red-100'
            : toast.type === 'success'
            ? 'bg-[#11221B]/95 border-emerald-500/40 text-emerald-100'
            : 'bg-[#18181D]/95 border-white/15 text-zinc-100';

        const iconColor =
          toast.type === 'error'
            ? 'text-red-400'
            : toast.type === 'success'
            ? 'text-emerald-400'
            : 'text-[#F472B6]';

        const Icon =
          toast.type === 'error' ? AlertTriangle : toast.type === 'success' ? CheckCircle2 : Info;

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 text-xs shadow-2xl backdrop-blur-md transition-all duration-150 ${tone}`}
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
            <p className="flex-1 leading-relaxed">{toast.message}</p>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="text-zinc-400 hover:text-white transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
