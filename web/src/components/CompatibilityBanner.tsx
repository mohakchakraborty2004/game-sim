import { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { BrowserSupportInfo } from '../lib/browserSupport';

interface CompatibilityBannerProps {
  support: BrowserSupportInfo;
}

export function CompatibilityBanner({ support }: CompatibilityBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed || support.warnings.length === 0) {
    return null;
  }

  return (
    <div
      role="status"
      className="mx-auto mb-4 flex max-w-6xl items-start justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-950/35 px-4 py-2.5 text-xs text-amber-100 backdrop-blur-md"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <div className="space-y-0.5">
          {support.warnings.map((warning, idx) => (
            <p key={idx} className="leading-relaxed">
              {warning}
            </p>
          ))}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Dismiss compatibility notice"
        className="rounded-md p-1 text-amber-300/80 transition hover:bg-amber-500/20 hover:text-amber-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
