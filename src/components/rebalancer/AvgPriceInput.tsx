import React, { useState } from 'react';
import { CurrencyCode } from '../../lib/quant/types';

export interface AvgPriceInputProps {
  symbol: string;
  value?: number;
  currency: CurrencyCode;
  isCrypto?: boolean;
  currentPrice?: number;
  onChange: (nextAvgPrice: number | undefined) => void;
  width?: string;
}

/**
 * Compact formatted input for Avg Buy Price per unit/share.
 * Supports IDR thousand formatting (`10.000`) and USD fractional formatting (`550.25` / `0.1234`),
 * committing updates live while keeping cursor typing smooth.
 */
export const AvgPriceInput: React.FC<AvgPriceInputProps> = ({
  symbol,
  value,
  currency,
  isCrypto = false,
  currentPrice,
  onChange,
  width,
}) => {
  const isUsd = currency === 'USD';
  const maxDecimals =
    isCrypto ||
    (currentPrice !== undefined && currentPrice > 0 && currentPrice < 10) ||
    (value !== undefined && value > 0 && value < 10)
      ? 4
      : 2;

  const [isFocused, setIsFocused] = useState(false);
  const [inputText, setInputText] = useState('');

  const hasValue = value !== undefined && Number.isFinite(value) && value > 0;

  const formatDisplay = (num: number): string => {
    if (!Number.isFinite(num) || num <= 0) return '';
    if (!isUsd) {
      return Math.round(num).toLocaleString('id-ID');
    }
    const factor = 10 ** maxDecimals;
    const rounded = Math.round(num * factor) / factor;
    return rounded.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: maxDecimals,
    });
  };

  const sanitizeUsdText = (raw: string): string => {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    const dotIdx = cleaned.indexOf('.');
    if (dotIdx === -1) return cleaned;
    const intPart = cleaned.slice(0, dotIdx);
    const decPart = cleaned
      .slice(dotIdx + 1)
      .replace(/\./g, '')
      .slice(0, maxDecimals);
    return `${intPart}.${decPart}`;
  };

  const handleFocus = () => {
    setIsFocused(true);
    if (!hasValue) {
      setInputText('');
      return;
    }
    if (isUsd) {
      const factor = 10 ** maxDecimals;
      const rounded = Math.round(value! * factor) / factor;
      setInputText(String(rounded));
    } else {
      setInputText(Math.round(value!).toLocaleString('id-ID'));
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (!isUsd) {
      const digits = raw.replace(/[^\d]/g, '');
      if (!digits) {
        setInputText('');
        onChange(undefined);
        return;
      }
      const parsed = Math.round(Number(digits));
      if (Number.isFinite(parsed)) {
        setInputText(parsed.toLocaleString('id-ID'));
        onChange(parsed > 0 ? parsed : undefined);
      }
      return;
    }

    const sanitized = sanitizeUsdText(raw);
    setInputText(sanitized);
    if (!sanitized || sanitized === '.') {
      onChange(undefined);
      return;
    }
    const parsedUsd = Number(sanitized);
    if (Number.isFinite(parsedUsd)) {
      onChange(parsedUsd > 0 ? parsedUsd : undefined);
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    if (!isUsd) {
      const digits = inputText.replace(/[^\d]/g, '');
      if (!digits) {
        setInputText('');
        onChange(undefined);
        return;
      }
      const parsed = Math.round(Number(digits));
      if (Number.isFinite(parsed) && parsed > 0) {
        setInputText(formatDisplay(parsed));
        onChange(parsed);
      } else {
        setInputText('');
        onChange(undefined);
      }
      return;
    }

    const sanitized = sanitizeUsdText(inputText);
    if (!sanitized || sanitized === '.') {
      setInputText('');
      onChange(undefined);
      return;
    }
    const parsedUsd = Number(sanitized);
    if (Number.isFinite(parsedUsd) && parsedUsd > 0) {
      const factor = 10 ** maxDecimals;
      const rounded = Math.round(parsedUsd * factor) / factor;
      setInputText(formatDisplay(rounded));
      onChange(rounded);
    } else {
      setInputText('');
      onChange(undefined);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const displayValue = isFocused ? inputText : hasValue ? formatDisplay(value!) : '';

  return (
    <div
      className="flex items-center gap-1 pt-0.5"
      title={`Harga modal beli rata-rata ${symbol} (otomatis menghitung Modal & Floating P&L, tersinkronisasi 2-arah)`}
    >
      <span className="ui-text-muted font-mono text-[9px] select-none">Avg:</span>
      <span className="ui-text-muted font-mono text-[9px] select-none">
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
        placeholder="Avg Beli"
        className="ui-input rounded px-1.5 py-0.5 font-mono text-[10px] text-right tabular-nums"
        style={{ width: width ?? (isUsd ? '5.5rem' : '6.25rem') }}
        aria-label={`Harga modal beli rata-rata ${symbol}`}
      />
      {hasValue && (
        <button
          type="button"
          onClick={() => {
            setInputText('');
            onChange(undefined);
          }}
          aria-label={`Hapus modal beli ${symbol}`}
          className="ui-text-muted hover:text-rose-500 p-1 rounded transition text-[10px] leading-none"
          title="Hapus Avg Price & Modal P&L"
        >
          ✕
        </button>
      )}
    </div>
  );
};
