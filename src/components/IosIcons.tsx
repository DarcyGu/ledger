import React, { useId } from 'react';
import { UserRound } from 'lucide-react';

export function GuestIcon() {
  return (
    <span className="guest-icon" aria-hidden="true">
      <UserRound />
    </span>
  );
}

export function InitialAvatar({ name }: { name: string }) {
  const initial = Array.from(name.trim())[0] || '';
  return (
    <svg width="32" height="32" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="20" fill="var(--color-accent)" fillOpacity=".18" />
      <text x="20" y="26.5" textAnchor="middle" fontSize="18" fontWeight="600" fill="var(--color-accent)">
        {/[a-z]/.test(initial) ? initial.toUpperCase() : initial}
      </text>
    </svg>
  );
}

export const IosUserIcon: React.FC<{ className?: string }> = ({ className }) => {
  const maskId = useId();

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <circle cx="12" cy="9.1" r="3.35" fill="black" />
          <path
            d="M5.1 19.8C6.55 16.95 9.05 15.35 12 15.35C14.95 15.35 17.45 16.95 18.9 19.8L19.8 23.2H4.2L5.1 19.8Z"
            fill="black"
          />
        </mask>
      </defs>
      <circle
        cx="12"
        cy="12"
        r="10.25"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
};

export const MiniSparkIcon: React.FC<{ lit: boolean; className?: string }> = ({
  lit,
  className,
}) => {
  const outerGradId = useId();
  const innerGradId = useId();

  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={outerGradId} x1="0" y1="0" x2="0" y2="1">
          {lit ? (
            <>
              <stop offset="0%" stopColor="#FDE047" />
              <stop offset="55%" stopColor="#FBBF24" />
              <stop offset="100%" stopColor="#F59E0B" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#CBD5E1" />
              <stop offset="100%" stopColor="#94A3B8" />
            </>
          )}
        </linearGradient>
        <linearGradient id={innerGradId} x1="0" y1="0" x2="0" y2="1">
          {lit ? (
            <>
              <stop offset="0%" stopColor="#FEF3C7" />
              <stop offset="100%" stopColor="#FCD34D" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#F1F5F9" />
              <stop offset="100%" stopColor="#CBD5E1" />
            </>
          )}
        </linearGradient>
      </defs>
      <path
        d="M12.6 2.6C12.6 2.6 15.4 5.8 15.4 8.8C15.4 10.05 14.9 11.05 14.35 11.75C15.5 11.05 16.25 9.75 16.35 8.25C18.1 10.05 19.15 12.3 19.15 14.65C19.15 18.6 15.95 21.4 12 21.4C8.05 21.4 4.85 18.6 4.85 14.65C4.85 11.35 7.2 8.7 9.5 6.55C11.05 5.15 12.2 3.9 12.6 2.6Z"
        fill={`url(#${outerGradId})`}
      />
      <path
        d="M12.2 11.65C12.2 11.65 14.8 14.1 14.8 16.5C14.8 18.25 13.55 19.7 12 19.7C10.45 19.7 9.2 18.25 9.2 16.5C9.2 14.7 10.8 13.2 12.2 11.65Z"
        fill={`url(#${innerGradId})`}
      />
    </svg>
  );
};
