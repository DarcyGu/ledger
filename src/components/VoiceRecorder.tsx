import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, Trash2 } from 'lucide-react';
import { MAX_MEDIA_BYTES, MAX_VOICE_SECONDS, type MediaMime, type OutgoingMedia } from '../types/chatMedia';
import { attachmentId } from '../utils/chatMedia';

type Capture = {
  pointer: number;
  startY: number;
  cancel: boolean;
  recorder?: MediaRecorder;
  started?: number;
  timer?: number;
};

export function VoiceRecorder({ send, error, onStart }: {
  send: (attachment: OutgoingMedia) => void;
  error: (message: string) => void;
  onStart: () => void;
}) {
  const current = useRef<Capture | null>(null);
  const [phase, setPhase] = useState<'idle' | 'request' | 'record' | 'cancel'>('idle');
  const [seconds, setSeconds] = useState(0);
  const mounted = useRef(true);

  function finish(cancel = false) {
    const capture = current.current;
    if (!capture) return;
    current.current = null;
    capture.cancel ||= cancel;
    window.clearInterval(capture.timer);
    if (mounted.current) setPhase('idle');
    const rec = capture.recorder;
    if (rec && rec.state !== 'inactive') rec.stop();
    rec?.stream.getTracks().forEach(t => t.stop());
  }

  useEffect(() => {
    mounted.current = true;
    const hide = () => { if (document.hidden) finish(true); };
    const cancel = () => finish(true);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', cancel);
    window.addEventListener('blur', cancel);
    return () => {
      mounted.current = false;
      finish(true);
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  async function begin(pointer: number, y: number) {
    if (current.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      error('当前环境无法录音，请使用支持麦克风的 HTTPS 浏览器');
      return;
    }
    const capture: Capture = { pointer, startY: y, cancel: false };
    current.current = capture;
    setPhase('request');
    setSeconds(0);
    onStart();
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (current.current !== capture || document.hidden) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      const mimeType = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus']
        .find(type => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw Error('format');
      const rec = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });
      capture.recorder = rec;
      const parts: Blob[] = [];
      rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      rec.onerror = () => {
        capture.cancel = true;
        if (current.current === capture) finish(true);
        if (mounted.current) error('录音中断，请重新录制');
      };
      rec.onstop = () => {
        if (current.current === capture) finish(true);
        if (!mounted.current || capture.cancel || document.hidden) return;
        const elapsed = performance.now() - capture.started!;
        if (elapsed < 600 || !parts.length) return error('说话时间太短');
        const mime = mimeType.split(';')[0] as MediaMime;
        const file = new Blob(parts, { type: mime });
        if (file.size > MAX_MEDIA_BYTES) return error('录音文件过大，请分段录制');
        send({ file, media: { id: attachmentId(), kind: 'voice', mime,
          seconds: Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.round(elapsed / 1000))) } });
      };
      rec.start();
      capture.started = performance.now();
      setPhase(capture.cancel ? 'cancel' : 'record');
      capture.timer = window.setInterval(() => {
        const elapsed = Math.floor((performance.now() - capture.started!) / 1000);
        setSeconds(elapsed);
        if (elapsed >= MAX_VOICE_SECONDS) finish();
      }, 100);
    } catch (e) {
      stream?.getTracks().forEach(t => t.stop());
      if (current.current === capture) finish(true);
      if (mounted.current) error(e instanceof Error && e.name === 'NotAllowedError' ? '请允许访问麦克风后再录音' : '无法开始录音，请检查麦克风');
    }
  }

  const cancelling = phase === 'cancel';
  return <>
    <button type="button" className="min-w-0 flex-1 min-h-11 select-none touch-none rounded-2xl text-[15px] font-semibold text-ink bg-surface active:bg-pressed [-webkit-touch-callout:none]"
      onContextMenu={e => e.preventDefault()}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        void begin(e.pointerId, e.clientY);
      }}
      onPointerMove={e => {
        const capture = current.current;
        if (!capture || capture.pointer !== e.pointerId) return;
        capture.cancel = capture.startY - e.clientY > 55;
        if (capture.recorder) setPhase(capture.cancel ? 'cancel' : 'record');
      }}
      onPointerUp={e => {
        const capture = current.current;
        if (capture?.pointer === e.pointerId) finish(capture.startY - e.clientY > 55);
      }}
      onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish(true)}
      onKeyDown={e => { if (e.key === ' ' && !e.repeat) { e.preventDefault(); void begin(-1, 0); } }}
      onKeyUp={e => { if (e.key === ' ') finish(); }}>
      {phase === 'idle' ? '按住说话' : cancelling ? '松开取消' : phase === 'request' ? '正在打开麦克风' : '松开发送'}
    </button>
    {phase !== 'idle' && createPortal(
      <div className="fixed inset-0 z-[80] pointer-events-none grid place-items-center bg-black/25 select-none [-webkit-user-select:none] [-webkit-touch-callout:none]">
        <div role="status" className={`flex flex-col items-center gap-3 rounded-[28px] px-9 py-6 shadow-2xl backdrop-blur-2xl ${cancelling ? 'bg-destructive/95 text-on-destructive' : 'bg-surface/95 text-ink'}`}>
          {cancelling ? <Trash2 size={34} /> : <AudioLines className="text-accent animate-pulse" size={38} />}
          <span className="text-2xl font-num tabular-nums">{seconds < 60 ? '0:' + String(seconds).padStart(2, '0') : '1:00'}</span>
          <span className="text-sm">{phase === 'request' ? '正在准备…' : cancelling ? '松开手指，取消发送' : seconds >= 50 ? '还剩 ' + (60 - seconds) + ' 秒' : '松开发送，上滑取消'}</span>
        </div>
      </div>, document.body)}
  </>;
}
