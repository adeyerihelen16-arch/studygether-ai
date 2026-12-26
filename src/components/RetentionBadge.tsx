import { Clock } from 'lucide-react';
import type { Timestamp } from 'firebase/firestore';
import { getRetentionInfo } from '../types/study';

interface RetentionMetaProps {
  createdAt?: Timestamp | Date | null;
  expiresAt?: Timestamp | Date | null;
  serverNowMs?: number;
  compact?: boolean;
}

/**
 * Displays creation date, automatic 5-day expiration date, and days remaining
 * computed from the server clock offset when available.
 */
export function RetentionMeta({
  createdAt,
  expiresAt,
  serverNowMs,
  compact = false,
}: RetentionMetaProps) {
  const info = getRetentionInfo(createdAt, expiresAt, serverNowMs);

  const badgeClass = info.isExpired
    ? 'bg-red-50 text-red-700 border-red-200'
    : info.isExpiringSoon
    ? 'bg-amber-50 text-amber-800 border-amber-200'
    : 'bg-slate-100 text-slate-600 border-slate-200';

  if (compact) {
    return (
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 tabular-nums">
        <span>Created {info.createdLabel}</span>
        <span aria-hidden="true">·</span>
        <span>Expires {info.expiresLabel}</span>
        <span
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border font-semibold ${badgeClass}`}
        >
          <Clock className="w-2.5 h-2.5" />
          {info.badgeText}
        </span>
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>
          Created <strong className="font-semibold text-slate-800">{info.createdLabel}</strong>
        </span>
        <span aria-hidden="true" className="text-slate-300">
          ·
        </span>
        <span>
          Auto-deletes <strong className="font-semibold text-slate-800">{info.expiresLabel}</strong>
        </span>
      </div>
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-semibold ${badgeClass}`}
      >
        <Clock className="w-3 h-3" />
        {info.badgeText}
      </span>
    </div>
  );
}
