import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, CircleAlert, RotateCcw } from 'lucide-react';

const ToastTarget = createContext<HTMLDivElement | null>(null);
const ModalTarget = createContext<((node: HTMLDivElement | null) => void) | null>(null);
const stackClass = 'pointer-events-none fixed inset-x-4 bottom-[var(--toast-bottom,var(--safe-bottom))] z-[60] flex flex-col items-center gap-2';

// Keep notices in one stack, outside scrolling pages and transformed drawers.
export function ToastProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const [modal, setModal] = useState<HTMLDivElement | null>(null);
  return (
    <ToastTarget.Provider value={modal ?? target}>
      <ModalTarget.Provider value={setModal}>{children}</ModalTarget.Provider>
      <div ref={setTarget} className={stackClass} />
    </ToastTarget.Provider>
  );
}

// Native modal dialogs make the normal toast stack inert, including Undo.
export function ModalToastStack() {
  const ref = useContext(ModalTarget);
  return <div ref={ref} className={stackClass} />;
}

export function ToastSlot({ children }: { children: ReactNode }) {
  const target = useContext(ToastTarget);
  return target ? createPortal(children, target) : <div className={stackClass}>{children}</div>;
}

interface ToastMessage {
  message: string;
  error?: boolean;
  textOnly?: boolean;
}

interface BottomToastProps extends ToastMessage {
  onUndo?: () => void;
  truncate?: boolean;
}

export function BottomToast({ message, error, textOnly, onUndo, truncate }: BottomToastProps) {
  const Icon = error ? CircleAlert : CheckCircle2;
  const messageClass = onUndo
    ? 'truncate max-w-[200px] sm:max-w-xs'
    : truncate
      ? 'truncate max-w-[240px] sm:max-w-xs'
      : 'min-w-0 max-w-xs wrap-anywhere';
  return (
    <ToastSlot>
      <div
        role={error ? 'alert' : 'status'}
        className={`flex max-w-full items-center rounded-2xl bg-raised border border-line text-ink text-xs sm:text-sm shadow-xl px-4 py-3 ${onUndo ? 'gap-3' : 'gap-2.5'}`}
      >
        {!onUndo && !textOnly && (
          <Icon aria-hidden="true" className={`w-4 h-4 shrink-0 ${error ? 'text-danger' : 'text-accent'}`} />
        )}
        <span className={messageClass}>{message}</span>
        {onUndo && (
          <button
            type="button"
            onClick={onUndo}
            className="pointer-events-auto inline-flex items-center gap-1 font-semibold text-accent whitespace-nowrap shrink-0"
          >
            <RotateCcw aria-hidden="true" className="w-3.5 h-3.5" />
            撤销
          </button>
        )}
      </div>
    </ToastSlot>
  );
}

export function useToast(successDuration = 3500) {
  const [notice, setNotice] = useState<ToastMessage | null>(null);
  const showSuccess = useCallback((message: string, options?: { textOnly?: boolean }) => {
    setNotice({ message, textOnly: options?.textOnly });
  }, []);
  const showError = useCallback((message: string) => setNotice({ message, error: true }), []);
  const clearToast = useCallback(() => setNotice(null), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(clearToast, notice.error ? 4000 : successDuration);
    return () => window.clearTimeout(timer);
  }, [notice, successDuration, clearToast]);

  return { toast: notice && <BottomToast {...notice} />, showSuccess, showError, clearToast };
}
