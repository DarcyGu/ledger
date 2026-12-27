import { useLayoutEffect, useRef } from 'react';

interface Props<T extends string | boolean> {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}

export function StatisticsSegment<T extends string | boolean>({ label, value, options, onChange }: Props<T>) {
  const group = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const track = group.current!;
    const button = active.current!;
    const align = () => {
      const { left, width } = button.getBoundingClientRect();
      const x = left - track.getBoundingClientRect().left;
      track.style.setProperty('--selection-x', x + 'px');
      track.style.setProperty('--selection-width', width + 'px');
    };
    align();
    track.dataset.ready = '';
    // A longer partner name or a font change can shift the selected button.
    const observer = new ResizeObserver(align);
    for (const child of track.children) observer.observe(child, { box: 'border-box' });
    return () => observer.disconnect();
  }, [value]);

  return (
    <div className="stats-segment" ref={group} role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button type="button" key={String(id)} ref={id === value ? active : null}
          aria-pressed={id === value} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}
