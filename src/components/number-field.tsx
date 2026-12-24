import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Text field that edits a number as a draft and commits when it loses focus. Enter leaves the field. Arrow keys step by 1, Shift by 10. */
export function NumberField({ label, value, onCommit, disabled, suffix, className, 'aria-label': ariaLabel }: {
  label?: ReactNode; value: number; onCommit: (value: number) => void; disabled?: boolean;
  suffix?: string; className?: string; 'aria-label': string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const parsed = (text: string | null) => (text !== null && text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : null);
  const commit = () => {
    const n = parsed(draft); setDraft(null);
    if (n !== null && n !== value) onCommit(n);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } // leaving the field commits, and gives the shortcuts back
    else if (e.key === 'Escape') { e.preventDefault(); setDraft(null); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = parsed(draft) ?? value; setDraft(null);
      onCommit(base + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
    }
  };
  return <label className={cn('field flex h-7 items-center gap-1.5 px-2', disabled && 'opacity-40', className)}>
    {label && <span className="min-w-2.5 shrink-0 text-[11px] text-muted-foreground">{label}</span>}
    <input aria-label={ariaLabel} type="text" inputMode="numeric" autoComplete="off" spellCheck={false} disabled={disabled}
      className="w-full min-w-0 bg-transparent font-mono text-xs tabular-nums outline-none"
      value={draft ?? (disabled ? '' : String(Math.round(value)))}
      onChange={e => setDraft(e.target.value)} onFocus={e => e.target.select()} onBlur={commit} onKeyDown={onKeyDown} />
    {suffix && <span className="text-[11px] text-muted-foreground">{suffix}</span>}
  </label>;
}
