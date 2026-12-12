import React from 'react';

/**
 * Geometric lowercase "sonara" wordmark with a single #E5383B recording/melody dot.
 * Uses pure typography + SVG dot (no music notes, headphones, or gradients).
 */
export function SonaraWordmark({ size = 'md', suffix = '', className = '' }) {
  const sizes = {
    sm: { text: 'text-[19px]', dot: 'w-[6px] h-[6px]', gap: 'gap-0.5' },
    md: { text: 'text-[22px]', dot: 'w-[7px] h-[7px]', gap: 'gap-0.5' },
    lg: { text: 'text-[28px]', dot: 'w-[9px] h-[9px]', gap: 'gap-1' },
  }[size] || { text: 'text-[22px]', dot: 'w-[7px] h-[7px]', gap: 'gap-0.5' };

  return (
    <span className={`inline-flex items-baseline font-sans font-bold tracking-[-0.04em] text-sonara-text select-none leading-none ${sizes.text} ${sizes.gap} ${className}`}>
      <span>s</span>
      <span className="relative inline-flex items-center justify-center">
        <span>o</span>
        <span
          aria-hidden="true"
          className={`absolute rounded-full bg-[#E5383B] ${sizes.dot}`}
          style={{ top: '52%', left: '50%', transform: 'translate(-50%, -44%)' }}
        />
      </span>
      <span>nara</span>
      {suffix && (
        <span className="ml-2 text-[11px] font-semibold uppercase tracking-[0.08em] px-1.5 py-0.5 rounded-[6px] bg-sonara-elevated text-sonara-secondary border border-sonara-border">
          {suffix}
        </span>
      )}
    </span>
  );
}

/**
 * Square app mark: lowercase geometric "s" + single #E5383B dot.
 */
export function SonaraIconMark({ size = 36, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Sonara"
      className={className}
    >
      <rect width="36" height="36" rx="8" fill="#1B1A1B" stroke="rgba(255,255,255,0.08)" />
      <path
        d="M17.8 11.2c-2.9 0-4.9 1.5-4.9 3.7 0 2.3 1.9 3.2 4.4 3.8 1.9.4 2.7.9 2.7 1.9 0 1.1-1 1.8-2.7 1.8-1.6 0-2.9-.7-3.7-1.7l-2.1 1.9c1.2 1.6 3.2 2.5 5.7 2.5 3.5 0 5.6-1.7 5.6-4.4 0-2.5-1.7-3.5-4.6-4-1.8-.3-2.6-.8-2.6-1.7 0-.9.9-1.5 2.1-1.5 1.3 0 2.3.4 3.1 1.3l2-1.8c-1.2-1.2-2.9-1.8-5-1.8z"
        fill="#F2EFEA"
      />
      <circle cx="25.8" cy="24.2" r="2.8" fill="#E5383B" />
    </svg>
  );
}
