import { useLayoutEffect, useRef, type ReactNode } from 'react';

interface Props<T extends string | boolean> {
  label: string;
  value: T;
  options: readonly (readonly [T, string, string?])[];
  onChange: (value: T) => void;
  variant?: 'segment' | 'tabs';
  children?: ReactNode;
}

export function StatisticsSegment<T extends string | boolean>({ label, value, options, onChange, variant, children }: Props<T>) {
  const group = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const fullLabel = useRef<HTMLSpanElement>(null);
  const hasExtra = Boolean(children);

  useLayoutEffect(() => {
    const track = group.current!;
    const button = active.current!;
    const name = fullLabel.current;
    const align = () => {
      if (name) {
        // The full name remains measurable even when the short label is shown.
        const tab = name.parentElement!;
        const last = track.lastElementChild as HTMLElement;
        const otherWidth = last.offsetLeft + last.offsetWidth - tab.offsetWidth;
        tab.toggleAttribute('data-compact', name.offsetWidth > track.clientWidth - otherWidth);
      }
      const { left, width } = button.getBoundingClientRect();
      const x = left - track.getBoundingClientRect().left;
      track.style.setProperty('--selection-x', x + 'px');
      track.style.setProperty('--selection-width', width + 'px');
    };
    align();
    track.dataset.ready = '';
    // A longer partner name or a font change can shift the selected button.
    const observer = new ResizeObserver(align);
    if (name) {
      observer.observe(track);
      observer.observe(name);
    }
    for (const child of track.children) observer.observe(child, { box: 'border-box' });
    return () => observer.disconnect();
  }, [value, options.length, variant, hasExtra]);

  return (
    <div className={variant === 'tabs' ? 'ledger-owner-tabs' : 'stats-segment'} ref={group} role="group" aria-label={label}>
      {options.map(([id, text, short]) => (
        <button type="button" key={String(id)} ref={id === value ? active : null}
          aria-label={short ? text : undefined}
          aria-pressed={id === value} onClick={() => onChange(id)}>
          {short ? <><span ref={fullLabel}>{text}</span><span aria-hidden="true">{short}</span></> : text}
        </button>
      ))}
      {children}
    </div>
  );
}
