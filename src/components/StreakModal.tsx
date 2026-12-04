import React, { useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import type { PartnerStreak } from '../utils/streak';
import { useModalViewport } from '../hooks/useVisualViewportStyle';
import { IosUserIcon } from './IosIcons';

interface StreakModalProps {
  isOpen: boolean;
  streak: PartnerStreak;
  myName?: string;
  myAvatar?: string | null;
  partnerName?: string;
  partnerAvatar?: string | null;
  onClose: () => void;
}

export const StreakModal: React.FC<StreakModalProps> = ({
  isOpen,
  streak,
  myName,
  myAvatar,
  partnerName,
  partnerAvatar,
  onClose,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const isVisible = isOpen && streak.days > 0;
  const { containerRef, viewportStyle } = useModalViewport(isVisible);
  const isLit = streak.status === 'active';

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isVisible && (
        <div
          className="fixed inset-0 z-50"
          role="dialog"
          aria-modal="true"
          aria-label="双人连续记录火花"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs"
          />

          {/* Viewport-Bounded Positioning Layer */}
          <div
            ref={containerRef}
            style={viewportStyle}
            onClick={(e) => {
              if (e.target === e.currentTarget) onClose();
            }}
            className="fixed inset-x-0 top-0 h-dvh z-10 flex flex-col items-center pt-[max(env(safe-area-inset-top),16px)] sm:p-4 overflow-hidden"
          >
            {/* Sliding Bottom Sheet */}
            <motion.div
              initial={{ y: prefersReducedMotion ? 0 : '100%' }}
              animate={{ y: 0 }}
              exit={{ y: prefersReducedMotion ? 0 : '100%' }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 420, damping: 38, mass: 0.9 }
              }
              className="mt-auto sm:my-auto shrink-0 relative w-full max-w-md max-h-[min(88dvh,100%)] bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col pb-[var(--safe-bottom)] sm:pb-6"
            >
              {/* Mobile Sheet Handle */}
              <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
                <div className="w-9 h-1 rounded-full bg-slate-200" />
              </div>

              <div className="flex justify-end px-3 pt-1 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-400 active:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 pb-2 flex flex-col items-center text-center">
              {/* Large Animated Spark Icon */}
              <div className="relative w-32 h-32 flex items-center justify-center">
                {/* Ambient Halo */}
                <motion.div
                  animate={
                    prefersReducedMotion
                      ? undefined
                      : isLit
                        ? { scale: [0.92, 1.08, 0.92], opacity: [0.45, 0.8, 0.45] }
                        : { scale: [0.96, 1.02, 0.96], opacity: [0.3, 0.5, 0.3] }
                  }
                  transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                  className={`absolute inset-3 rounded-full blur-xl ${
                    isLit ? 'bg-amber-300/60' : 'bg-slate-200/70'
                  }`}
                />

                {/* Rising Tiny Spark Particles when active */}
                {isLit && !prefersReducedMotion && (
                  <>
                    <motion.span
                      animate={{ y: [6, -22], opacity: [0, 1, 0], scale: [0.6, 1, 0.4] }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
                      className="absolute top-5 left-7 w-2 h-2 rounded-full bg-amber-400"
                    />
                    <motion.span
                      animate={{ y: [8, -24], opacity: [0, 0.9, 0], scale: [0.5, 1, 0.3] }}
                      transition={{
                        duration: 2.1,
                        delay: 0.65,
                        repeat: Infinity,
                        ease: 'easeOut',
                      }}
                      className="absolute top-6 right-7 w-1.5 h-1.5 rounded-full bg-orange-400"
                    />
                    <motion.span
                      animate={{ y: [4, -18], opacity: [0, 0.85, 0], scale: [0.5, 0.9, 0.4] }}
                      transition={{
                        duration: 1.6,
                        delay: 1.1,
                        repeat: Infinity,
                        ease: 'easeOut',
                      }}
                      className="absolute top-3 left-1/2 w-1.5 h-1.5 rounded-full bg-yellow-400"
                    />
                  </>
                )}

                {/* Main Flame SVG */}
                <motion.svg
                  viewBox="0 0 64 64"
                  className="relative z-10 w-24 h-24 drop-shadow-sm"
                  animate={
                    prefersReducedMotion
                      ? undefined
                      : isLit
                        ? {
                            scale: [1, 1.06, 0.98, 1.04, 1],
                            rotate: [-1.5, 1.5, -1, 1, -1.5],
                            y: [0, -2, 0, -1, 0],
                          }
                        : {
                            scale: [1, 1.02, 1],
                            opacity: [0.82, 0.95, 0.82],
                          }
                  }
                  transition={{
                    duration: isLit ? 2.2 : 2.8,
                    repeat: Infinity,
                    ease: 'easeInOut',
                  }}
                >
                  <defs>
                    <linearGradient id="sparkOuterLit" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FBBF24" />
                      <stop offset="55%" stopColor="#F97316" />
                      <stop offset="100%" stopColor="#EA580C" />
                    </linearGradient>
                    <linearGradient id="sparkInnerLit" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FEF3C7" />
                      <stop offset="100%" stopColor="#FCD34D" />
                    </linearGradient>
                    <linearGradient id="sparkOuterGray" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#CBD5E1" />
                      <stop offset="100%" stopColor="#94A3B8" />
                    </linearGradient>
                    <linearGradient id="sparkInnerGray" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#F1F5F9" />
                      <stop offset="100%" stopColor="#CBD5E1" />
                    </linearGradient>
                  </defs>

                  <path
                    d="M33.5 7C33.5 7 41 15.5 41 23.5C41 26.8 39.6 29.4 38.2 31.2C41.2 29.4 43.2 26 43.5 22C48.2 26.8 51 32.8 51 39C51 49.5 42.5 57 32 57C21.5 57 13 49.5 13 39C13 30.2 19.2 23.2 25.4 17.5C29.4 13.8 32.5 10.5 33.5 7Z"
                    fill={isLit ? 'url(#sparkOuterLit)' : 'url(#sparkOuterGray)'}
                  />
                  <motion.path
                    d="M32.5 31C32.5 31 39.5 37.5 39.5 44C39.5 48.7 36.1 52.5 32 52.5C27.9 52.5 24.5 48.7 24.5 44C24.5 39.2 28.8 35.2 32.5 31Z"
                    fill={isLit ? 'url(#sparkInnerLit)' : 'url(#sparkInnerGray)'}
                    animate={
                      prefersReducedMotion || !isLit
                        ? undefined
                        : { scale: [1, 1.08, 0.96, 1] }
                    }
                    style={{ transformOrigin: '32px 44px' }}
                    transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
                  />
                </motion.svg>
              </div>

              {(myAvatar || partnerAvatar) && (
                <div className="mt-2 flex items-center justify-center -space-x-2.5">
                  <div className="relative z-10 w-10 h-10 rounded-full ring-2 ring-white bg-slate-100 overflow-hidden flex items-center justify-center shadow-xs">
                    {myAvatar ? (
                      <img
                        src={myAvatar}
                        alt={myName || '我'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <IosUserIcon className="w-8 h-8 text-slate-400" />
                    )}
                  </div>
                  <div className="relative z-0 w-10 h-10 rounded-full ring-2 ring-white bg-slate-100 overflow-hidden flex items-center justify-center shadow-xs">
                    {partnerAvatar ? (
                      <img
                        src={partnerAvatar}
                        alt={partnerName || '对方'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <IosUserIcon className="w-8 h-8 text-slate-400" />
                    )}
                  </div>
                </div>
              )}

              <h3 className="mt-2.5 text-lg font-bold text-slate-900 tracking-tight">
                你们已经连续记录{' '}
                <span
                  className={`font-num text-2xl mx-0.5 ${
                    isLit ? 'text-orange-600' : 'text-slate-500'
                  }`}
                >
                  {streak.days}
                </span>{' '}
                天啦
              </h3>

              <p className="mt-1.5 text-xs text-slate-500">
                {isLit
                  ? `今日你和 ${partnerName || '对方'} 已共同续上火花`
                  : `今天你和 ${partnerName || '对方'} 各记一笔或设为无消费即可点亮火花`}
              </p>

              <button
                type="button"
                onClick={onClose}
                className="mt-6 w-full min-h-[44px] rounded-2xl bg-emerald-500 text-white text-sm font-semibold active:opacity-85 transition-opacity"
              >
                知道了
              </button>
            </div>
            </motion.div>
          </div>
        </div>
      )}
    </AnimatePresence>
  );
};
