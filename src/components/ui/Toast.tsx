import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastMessage } from '../../types/bloodlink';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast-item ${toast.tone}`}>
          {toast.tone === 'success' && (
            <CheckCircle2 size={18} color="#0d9468" style={{ flexShrink: 0, marginTop: 1 }} />
          )}
          {toast.tone === 'error' && (
            <AlertCircle size={18} color="#d92332" style={{ flexShrink: 0, marginTop: 1 }} />
          )}
          {toast.tone === 'warning' && (
            <AlertCircle size={18} color="#c87b0a" style={{ flexShrink: 0, marginTop: 1 }} />
          )}
          {toast.tone === 'info' && (
            <Info size={18} color="#17243a" style={{ flexShrink: 0, marginTop: 1 }} />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="toast-title">{toast.title}</div>
            {toast.description && <div className="toast-desc">{toast.description}</div>}
          </div>
          <button
            type="button"
            className="fc-close-btn"
            style={{ width: 24, height: 24 }}
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
