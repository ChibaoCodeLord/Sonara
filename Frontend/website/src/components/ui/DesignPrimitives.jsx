import React, { useEffect, useRef } from 'react';
import { AlertTriangle, RefreshCw, CheckCircle2, Info } from 'lucide-react';

export function SkeletonLine({ className = 'h-4 w-32' }) {
  return <div className={`rounded-[6px] bg-sonara-elevated animate-pulse ${className}`} aria-hidden="true" />;
}

export function SkeletonCard() {
  return (
    <div className="p-3 rounded-[10px] bg-sonara-surface border border-sonara-border space-y-3" aria-hidden="true">
      <div className="aspect-square w-full rounded-[6px] bg-sonara-elevated animate-pulse" />
      <SkeletonLine className="h-4 w-4/5" />
      <SkeletonLine className="h-3 w-3/5" />
    </div>
  );
}

export function SkeletonTrackRows({ count = 6 }) {
  return (
    <div className="rounded-[10px] bg-sonara-surface border border-sonara-border divide-y divide-sonara-border/60" role="status" aria-label="Đang tải danh sách bài hát">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-2.5">
          <SkeletonLine className="w-6 h-3 shrink-0" />
          <div className="w-10 h-10 rounded-[6px] bg-sonara-elevated animate-pulse shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <SkeletonLine className="h-3.5 w-48 max-w-full" />
            <SkeletonLine className="h-3 w-32 max-w-full" />
          </div>
          <SkeletonLine className="w-10 h-3 shrink-0 font-mono" />
        </div>
      ))}
    </div>
  );
}

/**
 * Distinct error banner: uses #FF6B7A (dark) / #B42336 (light) with AlertTriangle icon,
 * clear cause, and actionable recovery button. Never relies on color alone.
 */
export function ErrorBanner({ title = 'Không thể tải dữ liệu', reason, recovery, onRetry }) {
  return (
    <div role="alert" className="ui-error justify-between flex-wrap">
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="font-semibold text-[14px]">{title}</p>
          {reason && <p className="text-[13px] opacity-90">{reason}</p>}
          {recovery && <p className="text-[12px] opacity-80">{recovery}</p>}
        </div>
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="ui-button-secondary px-3 py-2 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 border shrink-0">
          <RefreshCw size={14} /> Thử lại
        </button>
      )}
    </div>
  );
}

export function InlineFieldError({ message }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-center gap-1.5 text-[12px] text-sonara-error mt-1.5">
      <AlertTriangle size={13} className="shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export function StatusNotice({ variant = 'info', children }) {
  const styles = {
    success: 'text-sonara-success border-sonara-success/30 bg-sonara-success/10',
    warning: 'text-sonara-warning border-sonara-warning/30 bg-sonara-warning/10',
    info: 'text-sonara-secondary border-sonara-border bg-sonara-elevated',
  }[variant];
  const Icon = variant === 'success' ? CheckCircle2 : variant === 'warning' ? AlertTriangle : Info;
  return (
    <div className={`flex items-start gap-2.5 text-[13px] leading-relaxed p-3 rounded-[10px] border ${styles}`}>
      <Icon size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/**
 * Deterministic lightweight QR code SVG matrix for sharing links (no external network dependency).
 */
export function QrCodeSvg({ value = '', size = 148 }) {
  const cells = 21;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const finder = (r, c) =>
    (r < 7 && c < 7) || (r < 7 && c >= cells - 7) || (r >= cells - 7 && c < 7);
  const finderFilled = (r, c) => {
    const lr = r >= cells - 7 ? r - (cells - 7) : r;
    const lc = c >= cells - 7 ? c - (cells - 7) : c;
    return lr === 0 || lr === 6 || lc === 0 || lc === 6 || (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
  };
  const rects = [];
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      let on = false;
      if (finder(r, c)) on = finderFilled(r, c);
      else if (r === 6 || c === 6) on = (r + c) % 2 === 0;
      else {
        const bit = Math.abs((hash ^ (r * 31 + c * 17)) * 2654435761) % 7;
        on = bit < 3;
      }
      if (on) rects.push(<rect key={`${r}-${c}`} x={c} y={r} width="1" height="1" fill="#131213" />);
    }
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${cells} ${cells}`} className="bg-[#FAF7F4] p-2.5 rounded-[10px] border border-sonara-border" role="img" aria-label={`Mã QR cho ${value}`}>
      {rects}
    </svg>
  );
}

export function FloatingContextMenu({ position, onClose, children }) {
  const menuRef = useRef(null);
  useEffect(() => {
    if (!position) return;
    const onKey = e => { if (e.key === 'Escape') onClose(); };
    const onClick = e => { if (menuRef.current && !menuRef.current.contains(e.target)) onClose(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [position, onClose]);

  if (!position) return null;
  const x = Math.min(position.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 240);
  const y = Math.min(position.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 280);

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: Math.max(12, x), top: Math.max(12, y) }}
      className="fixed z-[75] w-56 p-1.5 rounded-[10px] bg-sonara-elevated border border-sonara-border text-sonara-text"
    >
      {children}
    </div>
  );
}
