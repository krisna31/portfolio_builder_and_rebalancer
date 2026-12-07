import React, { useEffect, useState } from 'react';
import { CurrencyCode } from '../../lib/quant/types';
import { deriveCostBasisFromFloatingPnl } from '../../lib/quant/wealthTracker';
import { idrToUsd, usdToIdr } from '../../lib/formatters';
import { formatRebalancerMoney } from './CurrencyAmount';

export interface FloatingPnlInputProps {
  symbol: string;
  currentValueIdr: number;
  costBasisIdr?: number;
  onChangeCostBasisIdr: (newCostBasisIdr: number | undefined) => void;
  currency: CurrencyCode;
  usdIdrRate: number;
  compact?: boolean;
  isSyncedWithAvg?: boolean;
}

/**
 * Signed Floating Profit/Loss input backed by HoldingEntry.costBasisIdr.
 * Supports [+ | -] polarity buttons, '-' / '+' keyboard flipping,
 * and IDR / USD formatting while keeping mobile numeric/decimal keyboards clean.
 */
export const FloatingPnlInput: React.FC<FloatingPnlInputProps> = ({
  symbol,
  currentValueIdr,
  costBasisIdr,
  onChangeCostBasisIdr,
  currency,
  usdIdrRate,
  compact = false,
  isSyncedWithAvg = false,
}) => {
  const isUsd = currency === 'USD';
  const hasCurrentValue = Number.isFinite(currentValueIdr) && currentValueIdr > 0;
  const hasExplicitCostBasis =
    costBasisIdr !== undefined &&
    Number.isFinite(costBasisIdr) &&
    costBasisIdr >= 0;

  const floatingPnlIdr = hasExplicitCostBasis
    ? Math.round(currentValueIdr) - Math.round(costBasisIdr!)
    : 0;

  const floatingPnlPercent =
    hasExplicitCostBasis && costBasisIdr! > 0
      ? Number(((floatingPnlIdr / costBasisIdr!) * 100).toFixed(1))
      : undefined;

  const [polarity, setPolarity] = useState<'profit' | 'loss'>(() =>
    hasExplicitCostBasis && floatingPnlIdr < 0 ? 'loss' : 'profit'
  );
  const [isFocused, setIsFocused] = useState(false);
  const [inputText, setInputText] = useState('');

  // Keep polarity synced with external updates when input is not actively edited
  useEffect(() => {
    if (isFocused) return;
    if (hasExplicitCostBasis) {
      if (floatingPnlIdr < 0) setPolarity('loss');
      else if (floatingPnlIdr > 0) setPolarity('profit');
    }
  }, [hasExplicitCostBasis, floatingPnlIdr, isFocused]);

  if (!hasCurrentValue) {
    return (
      <div
        className="mt-1 pt-1 border-t border-black/5 dark:border-white/5 text-[10px] ui-text-muted text-right select-none"
        title="Isi saldo aset lebih dulu sebelum mencatat Floating P&L"
      >
        P&amp;L: Isi saldo dulu
      </div>
    );
  }

  const formatAbsDisplay = (absIdr: number): string => {
    if (!Number.isFinite(absIdr) || absIdr < 0) return '';
    if (!isUsd) {
      return Math.round(absIdr).toLocaleString('id-ID');
    }
    const usdVal = Number(idrToUsd(absIdr, usdIdrRate).toFixed(2));
    return usdVal.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  };

  const sanitizeDecimalText = (raw: string): string => {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    const dotIdx = cleaned.indexOf('.');
    if (dotIdx === -1) return cleaned;
    const intPart = cleaned.slice(0, dotIdx);
    const decPart = cleaned
      .slice(dotIdx + 1)
      .replace(/\./g, '')
      .slice(0, 2);
    return `${intPart}.${decPart}`;
  };

  const parseAbsIdrFromText = (text: string): number | null => {
    if (!isUsd) {
      const digits = text.replace(/[^\d]/g, '');
      if (!digits) return null;
      const num = Number(digits);
      return Number.isFinite(num) ? Math.round(num) : null;
    }
    const sanitized = sanitizeDecimalText(text);
    if (!sanitized || sanitized === '.') return null;
    const num = Number(sanitized);
    if (!Number.isFinite(num)) return null;
    return usdToIdr(num, usdIdrRate);
  };

  const commitAbsIdr = (absIdr: number | null, nextPolarity: 'profit' | 'loss') => {
    if (absIdr === null) {
      onChangeCostBasisIdr(undefined);
      return;
    }
    const signedPnlIdr = nextPolarity === 'loss' ? -Math.abs(absIdr) : Math.abs(absIdr);
    onChangeCostBasisIdr(deriveCostBasisFromFloatingPnl(currentValueIdr, signedPnlIdr));
  };

  const handleTogglePolarity = (nextPolarity: 'profit' | 'loss') => {
    setPolarity(nextPolarity);
    if (isFocused) {
      const parsed = parseAbsIdrFromText(inputText);
      if (parsed !== null) {
        commitAbsIdr(parsed, nextPolarity);
      }
      return;
    }
    if (hasExplicitCostBasis && floatingPnlIdr !== 0) {
      commitAbsIdr(Math.abs(floatingPnlIdr), nextPolarity);
    }
  };

  const handleFocus = () => {
    setIsFocused(true);
    if (!hasExplicitCostBasis) {
      setInputText('');
      return;
    }
    const absIdr = Math.abs(floatingPnlIdr);
    if (isUsd) {
      const usdVal = Number(idrToUsd(absIdr, usdIdrRate).toFixed(2));
      setInputText(String(usdVal));
    } else {
      setInputText(Math.round(absIdr).toLocaleString('id-ID'));
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    // Allow quick '-' or '+' inline typing even on mobile soft keyboards
    let activePolarity = polarity;
    if (raw.includes('-')) {
      activePolarity = 'loss';
      setPolarity('loss');
    } else if (raw.includes('+')) {
      activePolarity = 'profit';
      setPolarity('profit');
    }

    if (!isUsd) {
      const digits = raw.replace(/[^\d]/g, '');
      if (!digits) {
        setInputText('');
        commitAbsIdr(null, activePolarity);
        return;
      }
      const parsed = Number(digits);
      if (Number.isFinite(parsed)) {
        setInputText(parsed.toLocaleString('id-ID'));
        commitAbsIdr(parsed, activePolarity);
      }
      return;
    }

    const sanitized = sanitizeDecimalText(raw);
    setInputText(sanitized);
    if (!sanitized || sanitized === '.') {
      commitAbsIdr(null, activePolarity);
      return;
    }
    const parsedUsd = Number(sanitized);
    if (Number.isFinite(parsedUsd)) {
      commitAbsIdr(usdToIdr(parsedUsd, usdIdrRate), activePolarity);
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    const parsed = parseAbsIdrFromText(inputText);
    if (parsed === null) {
      setInputText('');
      commitAbsIdr(null, polarity);
    } else {
      setInputText(formatAbsDisplay(parsed));
      commitAbsIdr(parsed, polarity);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === '-') {
      e.preventDefault();
      handleTogglePolarity('loss');
    } else if (e.key === '+') {
      e.preventDefault();
      handleTogglePolarity('profit');
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const displayValue = isFocused
    ? inputText
    : hasExplicitCostBasis
      ? formatAbsDisplay(Math.abs(floatingPnlIdr))
      : '';

  const isLossDisplay = hasExplicitCostBasis
    ? floatingPnlIdr < 0 || (floatingPnlIdr === 0 && polarity === 'loss')
    : polarity === 'loss';

  return (
    <div className="mt-1 pt-1.5 border-t border-black/5 dark:border-white/5 space-y-1">
      <div className="flex items-center justify-end gap-1">
        <span className="ui-text-muted text-[9px] font-medium select-none mr-0.5">
          P&amp;L:
        </span>
        {/* [+ | -] Polarity Toggle */}
        <div
          role="group"
          aria-label={`Tipe P&L ${symbol}`}
          className="ui-subtle inline-flex shrink-0 items-center rounded border ui-border p-0.5 font-mono text-[10px]"
        >
          <button
            type="button"
            aria-pressed={!isLossDisplay}
            onClick={() => handleTogglePolarity('profit')}
            title={`Profit (+) untuk ${symbol}`}
            aria-label={`Profit untuk ${symbol}`}
            className={`rounded px-1.5 py-0.5 font-bold leading-none transition ${
              !isLossDisplay
                ? 'bg-emerald-600 text-white'
                : 'ui-text-muted hover:ui-text-main'
            }`}
          >
            +
          </button>
          <button
            type="button"
            aria-pressed={isLossDisplay}
            onClick={() => handleTogglePolarity('loss')}
            title={`Floating Loss (-) untuk ${symbol}`}
            aria-label={`Floating Loss untuk ${symbol}`}
            className={`rounded px-1.5 py-0.5 font-bold leading-none transition ${
              isLossDisplay
                ? 'bg-rose-600 text-white'
                : 'ui-text-muted hover:ui-text-main'
            }`}
          >
            −
          </button>
        </div>

        <div className="relative flex items-center">
          <span
            className={`font-mono text-[10px] mr-0.5 select-none ${
              hasExplicitCostBasis
                ? floatingPnlIdr < 0
                  ? 'text-rose-600 dark:text-rose-400 font-bold'
                  : floatingPnlIdr > 0
                    ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                    : 'ui-text-muted'
                : 'ui-text-muted'
            }`}
          >
            {isUsd ? '$' : 'Rp'}
          </span>
          <input
            type="text"
            inputMode={isUsd ? 'decimal' : 'numeric'}
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={displayValue}
            onFocus={handleFocus}
            onChange={handleChange}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            placeholder="Catat P&L"
            aria-label={`Floating P&L ${symbol} dalam ${isUsd ? 'USD' : 'IDR'}`}
            title={
              isSyncedWithAvg
                ? `Ketik nominal Floating ${isLossDisplay ? 'Loss (-)' : 'Profit (+)'} ${symbol} (tersinkronisasi 2-arah dengan Avg Price). Tekan - / + untuk ganti tanda.`
                : `Ketik nominal Floating ${isLossDisplay ? 'Loss (-)' : 'Profit (+)'} ${symbol}. Tekan - / + untuk ganti tanda.`
            }
            className={`ui-input rounded px-1.5 py-0.5 text-right font-mono tabular-nums text-[11px] font-semibold ${
              compact ? 'w-24' : 'w-24 sm:w-28'
            } ${
              hasExplicitCostBasis
                ? floatingPnlIdr < 0
                  ? 'border-rose-500/40 text-rose-600 dark:text-rose-400'
                  : floatingPnlIdr > 0
                    ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                    : ''
                : ''
            }`}
          />
        </div>

        {hasExplicitCostBasis && (
          <button
            type="button"
            onClick={() => {
              setInputText('');
              setPolarity('profit');
              onChangeCostBasisIdr(undefined);
            }}
            aria-label={`Hapus Floating P&L ${symbol}`}
            title="Hapus catatan Floating P&L aset ini"
            className="ui-text-muted hover:text-rose-500 p-1 rounded transition text-[10px] leading-none"
          >
            ✕
          </button>
        )}
      </div>

      {hasExplicitCostBasis && (
        <div className="flex flex-wrap items-center justify-end gap-1.5 text-[9px] font-mono tabular-nums ui-text-muted">
          <span>
            Modal:{' '}
            <strong className="ui-text-secondary font-semibold">
              {formatRebalancerMoney(costBasisIdr!, currency, usdIdrRate, true)}
            </strong>
          </span>
          {isSyncedWithAvg && (
            <span
              className="rounded bg-emerald-500/10 px-1 py-0.2 text-[8px] font-semibold text-emerald-700 dark:text-emerald-300 select-none"
              title="Tersinkronisasi otomatis 2-arah dengan Avg Price"
            >
              ↔ Avg
            </span>
          )}
          {floatingPnlPercent !== undefined && (
            <span
              className={`rounded px-1 py-0.2 font-bold ${
                floatingPnlIdr > 0
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : floatingPnlIdr < 0
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'ui-subtle ui-text-muted'
              }`}
            >
              {floatingPnlIdr > 0 ? '+' : ''}
              {floatingPnlPercent.toFixed(1)}%
            </span>
          )}
        </div>
      )}
    </div>
  );
};
