import type { ProviderId } from '../types/models';

export const PROVIDER_META: Record<
  ProviderId,
  { name: string; accent: string; hi: string; lip: string }
> = {
  antigravity: { name: 'Google AI Pro', accent: '#4D8BFF', hi: '#7AA8FF', lip: '#2A5BC2' },
  claude: { name: 'Claude', accent: '#D97757', hi: '#E8957A', lip: '#A2482C' },
  chatgpt: { name: 'ChatGPT', accent: '#10A37F', hi: '#27B892', lip: '#0A6E55' },
};

/** Anodized provider badge with specular top edge + physical bottom lip. */
export function ProviderIcon({
  providerId,
  size = 'sm',
}: {
  providerId: ProviderId;
  size?: 'xs' | 'sm' | 'md';
}) {
  const meta = PROVIDER_META[providerId];
  const box =
    size === 'md'
      ? 'w-8 h-8 rounded-[10px]'
      : size === 'xs'
        ? 'w-5 h-5 rounded-[6px]'
        : 'w-7 h-7 rounded-[9px]';
  const svgSize =
    size === 'md' ? 'w-[19px] h-[19px]' : size === 'xs' ? 'w-3 h-3' : 'w-4 h-4';

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 text-white ${box}`}
      style={{
        background: `linear-gradient(180deg, ${meta.hi} 0%, ${meta.accent} 100%)`,
        boxShadow: `0 2px 0 ${meta.lip}, 0 4px 8px rgba(0,0,0,0.25), inset 0 1px 0 rgba(255,255,255,0.4)`,
      }}
      aria-hidden="true"
    >
      {providerId === 'antigravity' && (
        <svg viewBox="0 0 24 24" fill="currentColor" className={svgSize}>
          <path d="M12 2.25c.45 4.92 4.33 8.8 9.25 9.25-4.92.45-8.8 4.33-9.25 9.25-.45-4.92-4.33-8.8-9.25-9.25 4.92-.45 8.8-4.33 9.25-9.25Z" />
        </svg>
      )}
      {providerId === 'claude' && (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" className={svgSize}>
          <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" />
        </svg>
      )}
      {providerId === 'chatgpt' && (
        /* Authentic OpenAI 6-petal interwoven knot mark */
        <svg viewBox="0 0 24 24" fill="currentColor" className={svgSize}>
          <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
        </svg>
      )}
    </span>
  );
}

/** "!TOKENPULSE" wordmark with the signature vermilion exclamation mark. */
export function Wordmark({ size = 19 }: { size?: number }) {
  return (
    <span
      className="font-display font-extrabold tracking-[-0.01em] leading-none nb-ink select-none"
      style={{ fontSize: size }}
    >
      <span style={{ color: 'var(--nb-vermilion)' }}>!</span>TOKENPULSE
    </span>
  );
}

export function TokenPulseLogo({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="#4D8BFF" strokeWidth="2.6" strokeDasharray="15 39" strokeLinecap="round" />
      <circle cx="12" cy="12" r="8.5" stroke="#D97757" strokeWidth="2.6" strokeDasharray="15 39" strokeDashoffset="-18" strokeLinecap="round" />
      <circle cx="12" cy="12" r="8.5" stroke="#10A37F" strokeWidth="2.6" strokeDasharray="15 39" strokeDashoffset="-36" strokeLinecap="round" />
      <circle cx="12" cy="12" r="2.2" fill="#FF542E" />
    </svg>
  );
}
