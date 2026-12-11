import type { ProviderQuotaSnapshot } from '../types/models';

export interface ProviderStatusInfo {
  label: string;
  color: string;
}

/** Short status for a provider whose numbers are not live; null when they are live. */
export function providerStatus(p: ProviderQuotaSnapshot): ProviderStatusInfo | null {
  const warn = 'var(--nb-ring-warn)';
  const critical = 'var(--nb-ring-critical)';
  switch (p.status) {
    case 'auth_expired':
      return { label: 'Sign in', color: critical };
    case 'rate_limited':
      return { label: 'Rate limited', color: warn };
    case 'not_configured':
      return { label: 'Not set up', color: warn };
    case 'error':
      return { label: 'Error', color: critical };
    case 'stale':
      return { label: 'Stale', color: warn };
    default:
      return p.stale ? { label: 'Stale', color: warn } : null;
  }
}

/** Newest provider sync time, so "Synced" reflects real data rather than when the payload was built. */
export function latestProviderSync(providers: ProviderQuotaSnapshot[]): string | null {
  let best: number | null = null;
  let bestIso: string | null = null;
  for (const p of providers) {
    if (!p.lastSyncedAt) continue;
    const ts = Date.parse(p.lastSyncedAt);
    if (Number.isNaN(ts)) continue;
    if (best === null || ts > best) {
      best = ts;
      bestIso = p.lastSyncedAt;
    }
  }
  return bestIso;
}

/** Small uppercase badge that warns when a provider's numbers are old or missing. */
export function StatusChip({
  provider,
  className = '',
}: {
  provider: ProviderQuotaSnapshot;
  className?: string;
}) {
  const info = providerStatus(provider);
  if (!info) return null;
  return (
    <span
      title={provider.lastError ?? info.label}
      className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${className}`}
      style={{ color: info.color, border: `1px solid ${info.color}` }}
    >
      {info.label}
    </span>
  );
}
