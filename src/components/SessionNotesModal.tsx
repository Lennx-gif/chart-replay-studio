import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { StickyNote, X, Check, Loader2, AlertTriangle, Clock } from 'lucide-react';
import type { SaveStatus } from '@/hooks/useSessionAutosave';
import { formatBarTime } from '@/lib/replay';

interface SessionNotesModalProps {
  open: boolean;
  onClose: () => void;
  sessionName: string;
  symbol: string;
  notes: string;
  onNotesChange: (notes: string) => void;
  saveStatus: SaveStatus;
  currentTime?: number;
  tzOffset?: number;
}

const STATUS = {
  saved: { icon: <Check size={11} />, text: 'Saved', cls: 'text-muted-foreground' },
  saving: { icon: <Loader2 size={11} className="animate-spin" />, text: 'Saving…', cls: 'text-[#f59e0b]' },
  error: { icon: <AlertTriangle size={11} />, text: 'Not saved', cls: 'text-destructive' },
} as const;

export function SessionNotesModal({
  open,
  onClose,
  sessionName,
  symbol,
  notes,
  onNotesChange,
  saveStatus,
  currentTime,
  tzOffset = 0,
}: SessionNotesModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const status = STATUS[saveStatus];
  const handleInsertTimestamp = () => {
    if (currentTime == null) return;
    const stamp = `[${formatBarTime(currentTime, tzOffset)}] `;
    const next = notes.trimEnd() ? `${notes.trimEnd()}\n${stamp}` : stamp;
    onNotesChange(next);
  };

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-notes-title"
    >
      <div className="w-full max-w-xl bg-[#141413] border border-[#2a2926] rounded-xl shadow-2xl flex flex-col overflow-hidden max-h-[85vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#2a2926] flex items-center justify-between bg-[#1c1b18]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#f59e0b]/15 border border-[#f59e0b]/30 text-[#f59e0b] flex items-center justify-center shrink-0">
              <StickyNote size={14} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 id="session-notes-title" className="text-sm font-bold text-foreground truncate">
                  Session Notes &amp; Reflections
                </h2>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#141413] border border-[#2a2926] text-[#f59e0b] shrink-0">
                  {symbol}
                </span>
              </div>
              <div className="text-[11px] font-mono text-muted-foreground truncate flex items-center gap-2">
                <span className="truncate">{sessionName}</span>
                <span>·</span>
                <span className={`inline-flex items-center gap-1 ${status.cls}`}>
                  {status.icon}
                  {status.text}
                </span>
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-muted-foreground hover:text-foreground rounded-lg hover:bg-[#292620] transition-colors cursor-pointer"
            aria-label="Close session notes"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex-1 flex flex-col gap-3 min-h-0">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Document setups, execution rules, psychology, and key observations.</span>
            {currentTime != null && (
              <button
                type="button"
                onClick={handleInsertTimestamp}
                className="flex items-center gap-1 px-2 py-1 rounded bg-[#1c1b18] hover:bg-[#292620] border border-[#2a2926] text-[#f59e0b] font-mono text-[10px] transition-colors cursor-pointer shrink-0"
                title="Insert current replay candle timestamp"
              >
                <Clock size={11} />
                <span>+ Replay Time</span>
              </button>
            )}
          </div>

          <textarea
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            placeholder="What are you practising? Rules, setup criteria, mistakes, observations…"
            className="w-full h-64 resize-y bg-[#1c1b18] border border-[#2a2926] rounded-lg p-3.5 text-xs text-foreground leading-relaxed focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
            autoFocus
          />
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#2a2926] bg-[#1c1b18]/60 flex items-center justify-between">
          <span className="text-[10px] font-mono text-muted-foreground">
            {notes.length.toLocaleString()} chars · {notes.trim() ? notes.trim().split(/\s+/).length : 0} words
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
