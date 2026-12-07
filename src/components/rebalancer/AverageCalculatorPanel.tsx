import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Check,
  CheckCircle2,
  Coins,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { AssetDefinition, CurrencyCode, HoldingEntry } from '../../lib/quant/types';
import {
  AVG_CALC_MODE_CONFIG,
  AvgCalcAssetMode,
  AvgCalcEntryMode,
  AvgCalcMode,
  AvgCalcTranche,
  buildHoldingPatchFromAverageResult,
  calculateMultiTrancheAverage,
  convertCurrencyAmount,
  extractInitialPositionFromHolding,
  solveTargetAveragePosition,
  TargetAverageOption,
} from '../../lib/quant/averageCalculatorEngine';
import { roundToIdxTick } from '../../lib/quant/rebalancerEngine';
import { GUEST_STORAGE_KEYS } from '../../lib/auth/authUtils';
import { formatIdr, formatUsd, idrToUsd } from '../../lib/formatters';
import { FormattedNumberInput } from '../FormattedNumberInput';
import { CurrencyAmount, formatRebalancerMoney } from './CurrencyAmount';

const OWNER_AVG_CALC_STORAGE_KEY = 'quantporto_avg_calculator_v1';

export interface AverageCalculatorPanelProps {
  allAssets: AssetDefinition[];
  holdings: Record<string, HoldingEntry>;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
  activeCurrency: CurrencyCode;
  enableBrokerFees?: boolean;
  isGuestMode?: boolean;
  onUpdateHolding: (assetId: string, patch: Partial<HoldingEntry>) => void;
  onSwitchToRebalancer: () => void;
}

interface PersistedAvgCalcState {
  assetMode: AvgCalcAssetMode;
  calcMode: AvgCalcMode;
  entryMode: AvgCalcEntryMode;
  priceCurrency: CurrencyCode;
  linkedAssetId: string;
  customTicker: string;
  currentQty: number;
  currentAvgPrice: number;
  spotPrice: number;
  feeEnabled: boolean;
  buyFeePercent: number;
  tranches: AvgCalcTranche[];
  plannedBuyPrice: number;
  targetAvgPrice: number;
}

function getDefaultPresetForMode(
  mode: AvgCalcAssetMode,
  feeEnabledDefault = false
): PersistedAvgCalcState {
  const cfg = AVG_CALC_MODE_CONFIG[mode];
  if (mode === 'idx-lot') {
    return {
      assetMode: 'idx-lot',
      calcMode: 'multi-tranche',
      entryMode: 'qty',
      priceCurrency: 'IDR',
      linkedAssetId: '',
      customTicker: 'BBCA',
      currentQty: 10,
      currentAvgPrice: 10_000,
      spotPrice: 9_000,
      feeEnabled: feeEnabledDefault,
      buyFeePercent: cfg.defaultBuyFeePercent,
      tranches: [
        {
          id: 'tranche-1',
          label: 'Beli #1',
          quantity: 10,
          price: 9_000,
          cashBudget: 9_000_000,
          cashCurrency: 'IDR',
          enabled: true,
        },
      ],
      plannedBuyPrice: 9_000,
      targetAvgPrice: 9_500,
    };
  }
  if (mode === 'us-equity') {
    return {
      assetMode: 'us-equity',
      calcMode: 'multi-tranche',
      entryMode: 'qty',
      priceCurrency: 'USD',
      linkedAssetId: '',
      customTicker: 'SPY',
      currentQty: 5,
      currentAvgPrice: 580,
      spotPrice: 540,
      feeEnabled: feeEnabledDefault,
      buyFeePercent: cfg.defaultBuyFeePercent,
      tranches: [
        {
          id: 'tranche-1',
          label: 'Beli #1',
          quantity: 3,
          price: 540,
          cashBudget: 1_500,
          cashCurrency: 'USD',
          enabled: true,
        },
      ],
      plannedBuyPrice: 540,
      targetAvgPrice: 560,
    };
  }
  return {
    assetMode: 'crypto',
    calcMode: 'multi-tranche',
    entryMode: 'qty',
    priceCurrency: 'USD',
    linkedAssetId: '',
    customTicker: 'BTC',
    currentQty: 0.05,
    currentAvgPrice: 95_000,
    spotPrice: 85_000,
    feeEnabled: feeEnabledDefault,
    buyFeePercent: cfg.defaultBuyFeePercent,
    tranches: [
      {
        id: 'tranche-1',
        label: 'Beli #1',
        quantity: 0.025,
        price: 85_000,
        cashBudget: 2_000,
        cashCurrency: 'USD',
        enabled: true,
      },
    ],
    plannedBuyPrice: 85_000,
    targetAvgPrice: 90_000,
  };
}

function getClearedStateForMode(
  mode: AvgCalcAssetMode,
  priceCurrency: CurrencyCode,
  feeEnabled: boolean,
  buyFeePercent: number
): PersistedAvgCalcState {
  return {
    assetMode: mode,
    calcMode: 'multi-tranche',
    entryMode: 'qty',
    priceCurrency,
    linkedAssetId: '',
    customTicker:
      mode === 'idx-lot' ? 'IHSG' : mode === 'us-equity' ? 'SPY' : 'BTC',
    currentQty: 0,
    currentAvgPrice: 0,
    spotPrice: 0,
    feeEnabled,
    buyFeePercent,
    tranches: [
      {
        id: `tranche-${Date.now()}`,
        label: 'Beli #1',
        quantity: 0,
        price: 0,
        cashBudget: 0,
        cashCurrency: priceCurrency,
        enabled: true,
      },
    ],
    plannedBuyPrice: 0,
    targetAvgPrice: 0,
  };
}

function loadInitialAvgCalcState(
  isGuestMode: boolean,
  enableBrokerFeesDefault: boolean
): PersistedAvgCalcState {
  try {
    const storage = isGuestMode ? sessionStorage : localStorage;
    const key = isGuestMode
      ? GUEST_STORAGE_KEYS.AVG_CALCULATOR
      : OWNER_AVG_CALC_STORAGE_KEY;
    const raw = storage.getItem(key);
    if (!raw) return getDefaultPresetForMode('idx-lot', enableBrokerFeesDefault);
    const parsed = JSON.parse(raw) as Partial<PersistedAvgCalcState>;
    const mode: AvgCalcAssetMode =
      parsed.assetMode === 'idx-lot' ||
      parsed.assetMode === 'us-equity' ||
      parsed.assetMode === 'crypto'
        ? parsed.assetMode
        : 'idx-lot';
    const base = getDefaultPresetForMode(mode, enableBrokerFeesDefault);
    const tranches =
      Array.isArray(parsed.tranches) && parsed.tranches.length > 0
        ? parsed.tranches.map((t, idx) => ({
            id: typeof t.id === 'string' ? t.id : `tranche-${idx + 1}`,
            label: typeof t.label === 'string' ? t.label : `Beli #${idx + 1}`,
            quantity:
              typeof t.quantity === 'number' && Number.isFinite(t.quantity)
                ? Math.max(0, t.quantity)
                : 0,
            price:
              typeof t.price === 'number' && Number.isFinite(t.price)
                ? Math.max(0, t.price)
                : 0,
            cashBudget:
              typeof t.cashBudget === 'number' && Number.isFinite(t.cashBudget)
                ? Math.max(0, t.cashBudget)
                : 0,
            cashCurrency:
              t.cashCurrency === 'IDR' || t.cashCurrency === 'USD'
                ? t.cashCurrency
                : base.priceCurrency,
            enabled: t.enabled !== undefined ? Boolean(t.enabled) : true,
          }))
        : base.tranches;

    return {
      assetMode: mode,
      calcMode: parsed.calcMode === 'target-avg' ? 'target-avg' : 'multi-tranche',
      entryMode: parsed.entryMode === 'cash' ? 'cash' : 'qty',
      priceCurrency:
        parsed.priceCurrency === 'IDR' || parsed.priceCurrency === 'USD'
          ? parsed.priceCurrency
          : base.priceCurrency,
      linkedAssetId:
        typeof parsed.linkedAssetId === 'string' ? parsed.linkedAssetId : '',
      customTicker:
        typeof parsed.customTicker === 'string'
          ? parsed.customTicker
          : base.customTicker,
      currentQty:
        typeof parsed.currentQty === 'number' && Number.isFinite(parsed.currentQty)
          ? Math.max(0, parsed.currentQty)
          : base.currentQty,
      currentAvgPrice:
        typeof parsed.currentAvgPrice === 'number' &&
        Number.isFinite(parsed.currentAvgPrice)
          ? Math.max(0, parsed.currentAvgPrice)
          : base.currentAvgPrice,
      spotPrice:
        typeof parsed.spotPrice === 'number' && Number.isFinite(parsed.spotPrice)
          ? Math.max(0, parsed.spotPrice)
          : base.spotPrice,
      feeEnabled:
        parsed.feeEnabled !== undefined
          ? Boolean(parsed.feeEnabled)
          : enableBrokerFeesDefault,
      buyFeePercent:
        typeof parsed.buyFeePercent === 'number' &&
        Number.isFinite(parsed.buyFeePercent)
          ? Math.max(0, parsed.buyFeePercent)
          : base.buyFeePercent,
      tranches,
      plannedBuyPrice:
        typeof parsed.plannedBuyPrice === 'number' &&
        Number.isFinite(parsed.plannedBuyPrice)
          ? Math.max(0, parsed.plannedBuyPrice)
          : base.plannedBuyPrice,
      targetAvgPrice:
        typeof parsed.targetAvgPrice === 'number' &&
        Number.isFinite(parsed.targetAvgPrice)
          ? Math.max(0, parsed.targetAvgPrice)
          : base.targetAvgPrice,
    };
  } catch {
    return getDefaultPresetForMode('idx-lot', enableBrokerFeesDefault);
  }
}

export const AverageCalculatorPanel: React.FC<AverageCalculatorPanelProps> = ({
  allAssets,
  holdings,
  inputMode,
  usdIdrRate,
  activeCurrency,
  enableBrokerFees = false,
  isGuestMode = false,
  onUpdateHolding,
  onSwitchToRebalancer,
}) => {
  const [state, setState] = useState<PersistedAvgCalcState>(() =>
    loadInitialAvgCalcState(isGuestMode, enableBrokerFees)
  );
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [appliedBanner, setAppliedBanner] = useState<string | null>(null);

  // Persist scratchpad cleanly to localStorage (Owner) or sessionStorage (Guest Mode)
  useEffect(() => {
    try {
      const storage = isGuestMode ? sessionStorage : localStorage;
      const key = isGuestMode
        ? GUEST_STORAGE_KEYS.AVG_CALCULATOR
        : OWNER_AVG_CALC_STORAGE_KEY;
      storage.setItem(key, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state, isGuestMode]);

  const modeCfg = AVG_CALC_MODE_CONFIG[state.assetMode];
  const isUsdPrice = state.priceCurrency === 'USD';

  // Eligible non-nominal portfolio assets for Load / Apply bridge
  const eligibleAssets = useMemo(() => {
    const list = allAssets.filter(
      (a) =>
        !a.isNominalOnly &&
        a.category !== 'bonds' &&
        a.category !== 'money-market'
    );
    return list.sort((a, b) => {
      const hasA = (holdings[a.id]?.currentValueIdr ?? 0) > 0 || (holdings[a.id]?.units ?? 0) > 0 ? 1 : 0;
      const hasB = (holdings[b.id]?.currentValueIdr ?? 0) > 0 || (holdings[b.id]?.units ?? 0) > 0 ? 1 : 0;
      return hasB - hasA;
    });
  }, [allAssets, holdings]);

  const linkedAsset = useMemo(
    () =>
      state.linkedAssetId
        ? allAssets.find((a) => a.id === state.linkedAssetId) ?? null
        : null,
    [allAssets, state.linkedAssetId]
  );

  // Clear pending confirmation if inputs shift
  useEffect(() => {
    setConfirmApplyOpen(false);
  }, [
    state.assetMode,
    state.calcMode,
    state.entryMode,
    state.priceCurrency,
    state.linkedAssetId,
    state.currentQty,
    state.currentAvgPrice,
    state.spotPrice,
    state.tranches,
    state.plannedBuyPrice,
    state.targetAvgPrice,
    state.feeEnabled,
    state.buyFeePercent,
  ]);

  const multiTrancheResult = useMemo(
    () =>
      calculateMultiTrancheAverage({
        assetMode: state.assetMode,
        priceCurrency: state.priceCurrency,
        entryMode: state.entryMode,
        currentQty: state.currentQty,
        currentAvgPrice: state.currentAvgPrice,
        spotPrice: state.spotPrice,
        tranches: state.tranches,
        feeEnabled: state.feeEnabled,
        buyFeePercent: state.buyFeePercent,
        usdIdrRate,
      }),
    [state, usdIdrRate]
  );

  const targetSolverResult = useMemo(
    () =>
      solveTargetAveragePosition({
        assetMode: state.assetMode,
        priceCurrency: state.priceCurrency,
        currentQty: state.currentQty,
        currentAvgPrice: state.currentAvgPrice,
        spotPrice: state.spotPrice,
        plannedBuyPrice: state.plannedBuyPrice,
        targetAvgPrice: state.targetAvgPrice,
        feeEnabled: state.feeEnabled,
        buyFeePercent: state.buyFeePercent,
        usdIdrRate,
      }),
    [state, usdIdrRate]
  );

  const formatPrice = (val: number): string => {
    if (!Number.isFinite(val)) return isUsdPrice ? '$0.00' : 'Rp 0';
    if (isUsdPrice) {
      return val > 0 && val < 10
        ? `$${val.toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 4,
          })}`
        : formatUsd(val);
    }
    return `Rp ${Math.round(val).toLocaleString('id-ID')}`;
  };

  const formatQtyDisplay = (qty: number, units?: number): string => {
    if (state.assetMode === 'idx-lot') {
      const lots = Math.round(qty);
      const lbr = units !== undefined ? Math.round(units) : lots * 100;
      return `${lots.toLocaleString('id-ID')} Lot (${lbr.toLocaleString('id-ID')} lbr)`;
    }
    if (state.assetMode === 'us-equity') {
      return `${Number(qty.toFixed(4)).toLocaleString('en-US', {
        maximumFractionDigits: 4,
      })} Shares`;
    }
    return `${Number(qty.toFixed(8)).toLocaleString('en-US', {
      maximumFractionDigits: 8,
    })} Unit`;
  };

  const formatMoneyInPriceCurrency = (
    amountNative: number,
    compact = false
  ): string => {
    if (isUsdPrice) {
      return formatUsd(amountNative, compact);
    }
    return formatIdr(amountNative, compact);
  };

  const formatDualCost = (amountNative: number, amountIdr: number, compact = false): string => {
    if (isUsdPrice) {
      return `${formatUsd(amountNative, compact)} (≈ ${formatIdr(amountIdr, compact)})`;
    }
    return formatIdr(amountNative, compact);
  };

  const handleSelectAssetMode = (nextMode: AvgCalcAssetMode) => {
    if (nextMode === state.assetMode && !state.linkedAssetId) return;
    const preset = getDefaultPresetForMode(nextMode, state.feeEnabled);
    setState((prev) => ({
      ...preset,
      calcMode: prev.calcMode,
      entryMode: prev.entryMode,
      feeEnabled: prev.feeEnabled,
    }));
  };

  const handleSelectPortfolioAsset = (assetId: string) => {
    if (!assetId) {
      setState((prev) => ({
        ...prev,
        linkedAssetId: '',
      }));
      return;
    }
    const asset = allAssets.find((a) => a.id === assetId);
    if (!asset) return;

    const extracted = extractInitialPositionFromHolding({
      asset,
      holding: holdings[asset.id],
      inputMode,
      usdIdrRate,
    });
    const nextCfg = AVG_CALC_MODE_CONFIG[extracted.assetMode];
    const dipPriceRaw =
      extracted.spotPrice > 0 ? extracted.spotPrice * 0.9 : extracted.currentAvgPrice * 0.9;
    const dipPrice =
      extracted.assetMode === 'idx-lot'
        ? roundToIdxTick(dipPriceRaw, 'nearest')
        : Number(dipPriceRaw.toFixed(extracted.spotPrice < 10 ? 4 : 2));

    const midpointTargetRaw =
      extracted.currentAvgPrice > 0 && extracted.spotPrice > 0 && extracted.spotPrice !== extracted.currentAvgPrice
        ? (extracted.currentAvgPrice + extracted.spotPrice) / 2
        : dipPrice;
    const targetAvg =
      extracted.assetMode === 'idx-lot'
        ? Math.round(midpointTargetRaw)
        : Number(midpointTargetRaw.toFixed(extracted.spotPrice < 10 ? 4 : 2));

    setState((prev) => ({
      ...prev,
      assetMode: extracted.assetMode,
      priceCurrency: extracted.priceCurrency,
      linkedAssetId: asset.id,
      customTicker: asset.shortName || asset.symbol,
      currentQty: extracted.currentQty,
      currentAvgPrice: extracted.currentAvgPrice,
      spotPrice: extracted.spotPrice,
      buyFeePercent: nextCfg.defaultBuyFeePercent,
      plannedBuyPrice: extracted.spotPrice,
      targetAvgPrice: targetAvg,
      tranches: [
        {
          id: 'tranche-1',
          label: 'Beli #1',
          quantity:
            extracted.assetMode === 'idx-lot'
              ? Math.max(1, Math.round(extracted.currentQty * 0.5) || 5)
              : extracted.assetMode === 'us-equity'
                ? Math.max(1, Number((extracted.currentQty * 0.5 || 1).toFixed(2)))
                : Math.max(0.001, Number((extracted.currentQty * 0.5 || 0.01).toFixed(4))),
          price: extracted.spotPrice,
          cashBudget:
            extracted.priceCurrency === 'IDR' ? 5_000_000 : 500,
          cashCurrency: extracted.priceCurrency,
          enabled: true,
        },
      ],
    }));
  };

  const handleToggleCryptoQuoteCurrency = (nextCurr: CurrencyCode) => {
    if (nextCurr === state.priceCurrency) return;
    setState((prev) => {
      const factor = (val: number) => {
        const converted = convertCurrencyAmount(
          val,
          prev.priceCurrency,
          nextCurr,
          usdIdrRate
        );
        return nextCurr === 'IDR'
          ? Math.round(converted)
          : Number(converted.toFixed(converted < 10 ? 4 : 2));
      };
      return {
        ...prev,
        priceCurrency: nextCurr,
        currentAvgPrice: factor(prev.currentAvgPrice),
        spotPrice: factor(prev.spotPrice),
        plannedBuyPrice: factor(prev.plannedBuyPrice),
        targetAvgPrice: factor(prev.targetAvgPrice),
        tranches: prev.tranches.map((t) => ({
          ...t,
          price: factor(t.price),
        })),
      };
    });
  };

  const handleAddTranche = () => {
    setState((prev) => {
      const last = prev.tranches[prev.tranches.length - 1];
      const basePrice = last?.price > 0 ? last.price : prev.spotPrice;
      const nextPriceRaw = basePrice * 0.95;
      const nextPrice =
        prev.assetMode === 'idx-lot'
          ? roundToIdxTick(nextPriceRaw, 'nearest')
          : Number(nextPriceRaw.toFixed(basePrice < 10 ? 4 : 2));
      return {
        ...prev,
        tranches: [
          ...prev.tranches,
          {
            id: `tranche-${Date.now()}-${prev.tranches.length + 1}`,
            label: `Beli #${prev.tranches.length + 1}`,
            quantity: last?.quantity ?? (prev.assetMode === 'idx-lot' ? 5 : 1),
            price: nextPrice,
            cashBudget:
              last?.cashBudget ??
              (prev.priceCurrency === 'IDR' ? 5_000_000 : 500),
            cashCurrency: last?.cashCurrency ?? prev.priceCurrency,
            enabled: true,
          },
        ],
      };
    });
  };

  const handleGenerateDipLadder = () => {
    const baseSpot =
      state.spotPrice > 0 ? state.spotPrice : state.currentAvgPrice;
    if (baseSpot <= 0) return;

    const drops = [5, 10, 20];
    const baseQty =
      state.currentQty > 0
        ? state.assetMode === 'idx-lot'
          ? Math.max(1, Math.round(state.currentQty * 0.25))
          : Number((state.currentQty * 0.25).toFixed(state.assetMode === 'crypto' ? 6 : 2))
        : state.assetMode === 'idx-lot'
          ? 5
          : state.assetMode === 'us-equity'
            ? 2
            : 0.01;

    setState((prev) => ({
      ...prev,
      calcMode: 'multi-tranche',
      tranches: drops.map((dropPct, idx) => {
        const rawP = baseSpot * (1 - dropPct / 100);
        const p =
          prev.assetMode === 'idx-lot'
            ? roundToIdxTick(rawP, 'nearest')
            : Number(rawP.toFixed(baseSpot < 10 ? 4 : 2));
        const qty =
          prev.assetMode === 'idx-lot'
            ? Math.max(1, Math.round(baseQty * (idx + 1)))
            : Number((baseQty * (idx + 1)).toFixed(prev.assetMode === 'crypto' ? 6 : 2));
        return {
          id: `ladder-${dropPct}-${Date.now()}-${idx}`,
          label: `Serok -${dropPct}%`,
          quantity: qty,
          price: p,
          cashBudget:
            prev.priceCurrency === 'IDR'
              ? Math.round((idx + 1) * 3_000_000)
              : (idx + 1) * 300,
          cashCurrency: prev.priceCurrency,
          enabled: true,
        };
      }),
    }));
  };

  const handleUpdateTranche = (
    id: string,
    patch: Partial<AvgCalcTranche>
  ) => {
    setState((prev) => ({
      ...prev,
      tranches: prev.tranches.map((t) =>
        t.id === id ? { ...t, ...patch } : t
      ),
    }));
  };

  const handleRemoveTranche = (id: string) => {
    setState((prev) => {
      if (prev.tranches.length <= 1) return prev;
      return {
        ...prev,
        tranches: prev.tranches.filter((t) => t.id !== id),
      };
    });
  };

  const handleConvertOptionToTranche = (option: TargetAverageOption) => {
    setState((prev) => ({
      ...prev,
      calcMode: 'multi-tranche',
      entryMode: 'qty',
      tranches: [
        {
          id: `solver-${Date.now()}`,
          label: `Target Avg ${formatPrice(option.resultingAvgPrice)}`,
          quantity: option.qty,
          price: prev.plannedBuyPrice,
          cashBudget:
            prev.priceCurrency === 'IDR'
              ? option.netCostIdr
              : Number(option.netCostNative.toFixed(2)),
          cashCurrency: prev.priceCurrency,
          enabled: true,
        },
      ],
    }));
  };

  // Resolve the active candidate to apply back into Rebalancer Holdings
  const applyCandidate = useMemo(() => {
    if (state.calcMode === 'multi-tranche') {
      if (multiTrancheResult.totalUnits <= 0) return null;
      return {
        totalQty: multiTrancheResult.totalQty,
        totalUnits: multiTrancheResult.totalUnits,
        effectiveAvgPrice: multiTrancheResult.effectiveAvgPrice,
        totalEffectiveCostNative: multiTrancheResult.totalEffectiveCostNative,
        totalEffectiveCostIdr: multiTrancheResult.totalEffectiveCostIdr,
      };
    }
    if (targetSolverResult.status === 'ok' && targetSolverResult.recommended) {
      const opt = targetSolverResult.recommended;
      return {
        totalQty: opt.totalQty,
        totalUnits: opt.totalUnits,
        effectiveAvgPrice: opt.resultingAvgPrice,
        totalEffectiveCostNative: opt.totalEffectiveCostNative,
        totalEffectiveCostIdr: opt.totalEffectiveCostIdr,
      };
    }
    return null;
  }, [state.calcMode, multiTrancheResult, targetSolverResult]);

  const handleApplyToHolding = () => {
    if (!linkedAsset || !applyCandidate) return;
    const spotToUse =
      state.spotPrice > 0 ? state.spotPrice : applyCandidate.effectiveAvgPrice;
    const patch = buildHoldingPatchFromAverageResult({
      asset: linkedAsset,
      totalUnits: applyCandidate.totalUnits,
      effectiveAvgPriceInCalcCurrency: applyCandidate.effectiveAvgPrice,
      totalEffectiveCostIdr: applyCandidate.totalEffectiveCostIdr,
      spotPriceInCalcCurrency: spotToUse,
      calcPriceCurrency: state.priceCurrency,
      usdIdrRate,
    });
    onUpdateHolding(linkedAsset.id, patch);
    setConfirmApplyOpen(false);
    setAppliedBanner(
      `${linkedAsset.shortName || linkedAsset.symbol} diperbarui: ${formatQtyDisplay(
        applyCandidate.totalQty,
        applyCandidate.totalUnits
      )} @ Avg ${formatPrice(applyCandidate.effectiveAvgPrice)}`
    );
    setTimeout(() => setAppliedBanner(null), 5000);
  };

  const priceDecimals =
    state.assetMode === 'idx-lot'
      ? 0
      : state.spotPrice > 0 && state.spotPrice < 10
        ? 4
        : 2;

  const currentModalIdr = Math.round(
    convertCurrencyAmount(
      multiTrancheResult.currentCostNative,
      state.priceCurrency,
      'IDR',
      usdIdrRate
    )
  );

  const tickerLabel =
    linkedAsset?.shortName ||
    linkedAsset?.symbol ||
    state.customTicker.trim() ||
    modeCfg.shortLabel;

  return (
    <div className="space-y-5">
      {/* TOP INSTRUMENT, PORTFOLIO BRIDGE & CALC MODE BAR */}
      <section className="ui-card rounded-xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* 3 Instrument Mode Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Mode Instrumen Average Calculator"
              className="ui-subtle inline-flex flex-wrap rounded-lg p-0.5 border ui-border text-xs"
            >
              {(['idx-lot', 'us-equity', 'crypto'] as AvgCalcAssetMode[]).map(
                (m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={state.assetMode === m}
                    onClick={() => handleSelectAssetMode(m)}
                    className={`rounded-md px-2.5 py-1 font-semibold transition ${
                      state.assetMode === m
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'ui-text-secondary hover:ui-text-main'
                    }`}
                  >
                    {AVG_CALC_MODE_CONFIG[m].label}
                  </button>
                )
              )}
            </div>

            {modeCfg.allowPriceCurrencyToggle && (
              <div
                role="group"
                aria-label="Mata uang harga Crypto/Gold"
                className="ui-subtle inline-flex rounded-lg p-0.5 border ui-border text-[11px] font-mono"
              >
                {(['USD', 'IDR'] as CurrencyCode[]).map((curr) => (
                  <button
                    key={curr}
                    type="button"
                    aria-pressed={state.priceCurrency === curr}
                    onClick={() => handleToggleCryptoQuoteCurrency(curr)}
                    className={`rounded px-2 py-0.5 font-bold transition ${
                      state.priceCurrency === curr
                        ? 'ui-card ui-text-main shadow-2xs'
                        : 'ui-text-muted hover:ui-text-main'
                    }`}
                  >
                    {curr === 'USD' ? '$ USD' : 'Rp IDR'}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Calculation Mode Switcher + Broker Fee Toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Mode Perhitungan Average"
              className="ui-subtle inline-flex rounded-lg p-0.5 border ui-border text-xs"
            >
              <button
                type="button"
                aria-pressed={state.calcMode === 'multi-tranche'}
                onClick={() =>
                  setState((prev) => ({ ...prev, calcMode: 'multi-tranche' }))
                }
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  state.calcMode === 'multi-tranche'
                    ? 'ui-card ui-text-main shadow-2xs'
                    : 'ui-text-secondary hover:ui-text-main'
                }`}
              >
                Multi-Beli (Simulasi)
              </button>
              <button
                type="button"
                aria-pressed={state.calcMode === 'target-avg'}
                onClick={() =>
                  setState((prev) => ({ ...prev, calcMode: 'target-avg' }))
                }
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  state.calcMode === 'target-avg'
                    ? 'ui-card ui-text-main shadow-2xs'
                    : 'ui-text-secondary hover:ui-text-main'
                }`}
              >
                Target Avg (Solver)
              </button>
            </div>

            {/* Optional Broker Buy Fee Toggle */}
            <div className="ui-subtle inline-flex items-center gap-1.5 rounded-lg border ui-border px-2 py-1 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={state.feeEnabled}
                  onChange={(e) =>
                    setState((prev) => ({
                      ...prev,
                      feeEnabled: e.target.checked,
                    }))
                  }
                  className="accent-emerald-500 rounded cursor-pointer"
                />
                <span className="font-medium ui-text-secondary">
                  Fee Beli
                </span>
              </label>
              {state.feeEnabled && (
                <div className="flex items-center gap-0.5">
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.05}
                    value={state.buyFeePercent}
                    onChange={(e) =>
                      setState((prev) => ({
                        ...prev,
                        buyFeePercent: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                      }))
                    }
                    aria-label="Persentase fee beli broker"
                    className="ui-input w-14 rounded px-1 py-0.5 text-right font-mono text-[11px] font-bold"
                  />
                  <span className="ui-text-muted font-mono text-[11px]">%</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Portfolio Bridge Strip: Load from Holding or Custom Ticker */}
        <div className="border-t ui-border pt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="avg-calc-asset-select"
              className="ui-text-muted font-medium flex items-center gap-1"
            >
              <Coins className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Muat Holding:</span>
            </label>
            <select
              id="avg-calc-asset-select"
              value={state.linkedAssetId}
              onChange={(e) => handleSelectPortfolioAsset(e.target.value)}
              className="ui-input rounded-lg px-2.5 py-1 text-xs font-semibold max-w-[230px]"
            >
              <option value="">Mode Bebas (Simulasi Mandiri)</option>
              {eligibleAssets.map((a) => {
                const h = holdings[a.id];
                const hasBal = (h?.currentValueIdr ?? 0) > 0 || (h?.units ?? 0) > 0;
                const posHint = hasBal
                  ? ` (${formatRebalancerMoney(
                      h?.currentValueIdr ?? 0,
                      activeCurrency,
                      usdIdrRate,
                      true
                    )})`
                  : '';
                return (
                  <option key={a.id} value={a.id}>
                    {a.shortName || a.symbol} — {a.name}
                    {posHint}
                  </option>
                );
              })}
            </select>

            {!state.linkedAssetId && (
              <input
                type="text"
                maxLength={14}
                value={state.customTicker}
                onChange={(e) =>
                  setState((prev) => ({
                    ...prev,
                    customTicker: e.target.value.toUpperCase(),
                  }))
                }
                placeholder="Ticker (mis. BBCA)"
                aria-label="Nama ticker kustom"
                className="ui-input w-28 rounded-lg px-2 py-1 font-mono text-xs font-bold uppercase"
              />
            )}
          </div>

          <div className="flex items-center gap-2">
            {linkedAsset && (
              <button
                type="button"
                onClick={() => handleSelectPortfolioAsset(linkedAsset.id)}
                className="ui-subtle ui-border rounded-md border px-2 py-1 text-[11px] font-medium ui-text-secondary hover:ui-text-main transition"
                title="Muat ulang saldo dan harga spot terbaru dari tab Rebalancer"
              >
                Sync Ulang Holding
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setState((prev) =>
                  getClearedStateForMode(
                    prev.assetMode,
                    prev.priceCurrency,
                    prev.feeEnabled,
                    prev.buyFeePercent
                  )
                );
              }}
              className="ui-subtle ui-border inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium ui-text-muted hover:text-rose-500 transition"
              title="Kosongkan semua angka kalkulator"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </section>

      {appliedBanner && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{appliedBanner}</span>
          </div>
          <button
            type="button"
            onClick={onSwitchToRebalancer}
            className="font-bold underline hover:opacity-80 flex items-center gap-1"
          >
            <span>Lihat di Rebalancer</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* MAIN CALCULATOR GRID */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT 7 COLS: CURRENT POSITION + TRANCHES / TARGET SOLVER */}
        <div className="space-y-5 lg:col-span-7">
          {/* Card 1: Current Position */}
          <section className="ui-card rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b ui-border pb-2.5">
              <div>
                <h3 className="ui-text-main text-sm font-bold flex items-center gap-2">
                  <Calculator className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Posisi Saat Ini — {tickerLabel}</span>
                </h3>
                <p className="ui-text-muted text-xs mt-0.5">
                  {state.assetMode === 'idx-lot'
                    ? 'Masukkan jumlah lot (1 Lot = 100 lembar) dan harga rata-rata beli sekarang.'
                    : 'Masukkan jumlah unit/lembar yang dimiliki dan harga rata-rata beli sekarang.'}
                </p>
              </div>
              {state.assetMode === 'idx-lot' && (
                <span className="ui-subtle ui-text-secondary rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold">
                  1 Lot = 100 lbr
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              {/* Current Qty */}
              <div className="space-y-1">
                <label
                  htmlFor="avg-calc-current-qty"
                  className="ui-text-secondary block text-xs font-medium"
                >
                  Jumlah Saat Ini ({modeCfg.qtyUnitPluralLabel})
                </label>
                <div className="flex items-center gap-1.5">
                  <FormattedNumberInput
                    id="avg-calc-current-qty"
                    min={0}
                    step={state.assetMode === 'idx-lot' ? 1 : state.assetMode === 'us-equity' ? 1 : 0.01}
                    allowDecimals={state.assetMode !== 'idx-lot'}
                    maxDecimals={modeCfg.qtyDecimals}
                    locale={state.assetMode === 'idx-lot' ? 'id-ID' : 'en-US'}
                    value={state.currentQty}
                    onChange={(val) =>
                      setState((prev) => ({
                        ...prev,
                        currentQty:
                          prev.assetMode === 'idx-lot'
                            ? Math.max(0, Math.round(val))
                            : Math.max(0, val),
                      }))
                    }
                    className="ui-input w-full rounded-lg px-2.5 py-1.5 text-right font-mono text-sm font-bold"
                    ariaLabel={`Jumlah ${modeCfg.qtyUnitPluralLabel} saat ini`}
                  />
                </div>
                {state.assetMode === 'idx-lot' && (
                  <div className="text-[10px] ui-text-muted font-mono tabular-nums text-right">
                    = {(Math.round(state.currentQty) * 100).toLocaleString('id-ID')} lembar
                  </div>
                )}
              </div>

              {/* Current Avg Price */}
              <div className="space-y-1">
                <label
                  htmlFor="avg-calc-current-avg"
                  className="ui-text-secondary block text-xs font-medium"
                >
                  Avg Beli Sekarang ({isUsdPrice ? '$' : 'Rp'})
                </label>
                <div className="flex items-center gap-1">
                  <span className="ui-text-muted font-mono text-xs">
                    {isUsdPrice ? '$' : 'Rp'}
                  </span>
                  <FormattedNumberInput
                    id="avg-calc-current-avg"
                    min={0}
                    step={isUsdPrice ? 1 : 25}
                    allowDecimals={isUsdPrice}
                    maxDecimals={isUsdPrice ? 4 : 0}
                    locale={isUsdPrice ? 'en-US' : 'id-ID'}
                    value={state.currentAvgPrice}
                    onChange={(val) =>
                      setState((prev) => ({
                        ...prev,
                        currentAvgPrice: Math.max(0, val),
                      }))
                    }
                    className="ui-input w-full rounded-lg px-2.5 py-1.5 text-right font-mono text-sm font-bold"
                    ariaLabel="Harga rata-rata beli sekarang"
                  />
                </div>
                {isUsdPrice && state.currentAvgPrice > 0 && (
                  <div className="text-[10px] ui-text-muted font-mono tabular-nums text-right">
                    ≈ {formatIdr(convertCurrencyAmount(state.currentAvgPrice, 'USD', 'IDR', usdIdrRate))}
                  </div>
                )}
              </div>

              {/* Spot Market Price */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <label
                    htmlFor="avg-calc-spot-price"
                    className="ui-text-secondary block text-xs font-medium"
                  >
                    Harga Pasar Kini ({isUsdPrice ? '$' : 'Rp'})
                  </label>
                  {state.assetMode === 'idx-lot' &&
                    state.spotPrice > 0 &&
                    roundToIdxTick(state.spotPrice, 'nearest') !== state.spotPrice && (
                      <button
                        type="button"
                        onClick={() =>
                          setState((prev) => ({
                            ...prev,
                            spotPrice: roundToIdxTick(prev.spotPrice, 'nearest'),
                          }))
                        }
                        className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline font-mono"
                      >
                        Tick BEI
                      </button>
                    )}
                </div>
                <div className="flex items-center gap-1">
                  <span className="ui-text-muted font-mono text-xs">
                    {isUsdPrice ? '$' : 'Rp'}
                  </span>
                  <FormattedNumberInput
                    id="avg-calc-spot-price"
                    min={0}
                    step={isUsdPrice ? 1 : 25}
                    allowDecimals={isUsdPrice}
                    maxDecimals={isUsdPrice ? 4 : 0}
                    locale={isUsdPrice ? 'en-US' : 'id-ID'}
                    value={state.spotPrice}
                    onChange={(val) =>
                      setState((prev) => ({
                        ...prev,
                        spotPrice: Math.max(0, val),
                      }))
                    }
                    className="ui-input w-full rounded-lg px-2.5 py-1.5 text-right font-mono text-sm font-bold"
                    ariaLabel="Harga pasar saat ini"
                  />
                </div>
                {state.currentAvgPrice > 0 && (
                  <div className="flex items-center justify-end gap-1 pt-0.5">
                    {[5, 10, 20].map((dipPct) => {
                      const rawP = state.currentAvgPrice * (1 - dipPct / 100);
                      const p =
                        state.assetMode === 'idx-lot'
                          ? roundToIdxTick(rawP, 'nearest')
                          : Number(rawP.toFixed(priceDecimals));
                      return (
                        <button
                          key={dipPct}
                          type="button"
                          onClick={() =>
                            setState((prev) => ({ ...prev, spotPrice: p }))
                          }
                          className="ui-subtle ui-text-muted hover:text-rose-500 rounded px-1.5 py-0.5 font-mono text-[9px] transition"
                          title={`Simulasikan harga pasar -${dipPct}% dari Avg lama`}
                        >
                          -{dipPct}%
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Current Modal & Unrealized P&L strip */}
            <div className="ui-subtle rounded-lg border ui-border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-mono tabular-nums">
                <span className="ui-text-muted font-sans">Modal Awal: </span>
                <strong className="ui-text-main">
                  {formatDualCost(
                    multiTrancheResult.currentCostNative,
                    currentModalIdr
                  )}
                </strong>
              </div>
              {multiTrancheResult.currentUnits > 0 && state.spotPrice > 0 && (
                <div className="font-mono tabular-nums flex items-center gap-2">
                  <span className="ui-text-muted font-sans">P&amp;L Kini:</span>
                  <span
                    className={`font-bold ${
                      multiTrancheResult.beforePnlNative >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {multiTrancheResult.beforePnlNative >= 0 ? '+' : ''}
                    {formatMoneyInPriceCurrency(
                      multiTrancheResult.beforePnlNative,
                      true
                    )}{' '}
                    ({multiTrancheResult.beforePnlPercent >= 0 ? '+' : ''}
                    {multiTrancheResult.beforePnlPercent.toFixed(1)}%)
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Card 2: Mode 1 (Multi-Tranche) OR Mode 2 (Reverse Target Average Solver) */}
          {state.calcMode === 'multi-tranche' ? (
            <section className="ui-card rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b ui-border pb-3">
                <div>
                  <h3 className="ui-text-main text-sm font-bold">
                    Rencana Pembelian (Multi-Tranche)
                  </h3>
                  <p className="ui-text-muted text-xs mt-0.5">
                    Simulasikan satu atau beberapa titik beli sekaligus (ladder average down/up).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* By Qty vs By Cash toggle */}
                  <div
                    role="group"
                    aria-label="Cara input pembelian"
                    className="ui-subtle inline-flex rounded-lg p-0.5 border ui-border text-xs"
                  >
                    <button
                      type="button"
                      aria-pressed={state.entryMode === 'qty'}
                      onClick={() =>
                        setState((prev) => ({ ...prev, entryMode: 'qty' }))
                      }
                      className={`rounded-md px-2.5 py-1 font-semibold transition ${
                        state.entryMode === 'qty'
                          ? 'ui-card ui-text-main shadow-2xs'
                          : 'ui-text-muted hover:ui-text-main'
                      }`}
                    >
                      By {modeCfg.qtyUnitPluralLabel}
                    </button>
                    <button
                      type="button"
                      aria-pressed={state.entryMode === 'cash'}
                      onClick={() =>
                        setState((prev) => ({ ...prev, entryMode: 'cash' }))
                      }
                      className={`rounded-md px-2.5 py-1 font-semibold transition ${
                        state.entryMode === 'cash'
                          ? 'ui-card ui-text-main shadow-2xs'
                          : 'ui-text-muted hover:ui-text-main'
                      }`}
                    >
                      By Kas (Rp / $)
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleGenerateDipLadder}
                    className="border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition"
                    title="Buat otomatis 3 lapis beli di -5%, -10%, dan -20% dari harga pasar"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Ladder -5/-10/-20%</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {state.tranches.map((tranche, idx) => {
                  const computed = multiTrancheResult.tranches[idx];
                  const isCashUsd = tranche.cashCurrency === 'USD';
                  const tickedPrice =
                    state.assetMode === 'idx-lot' && tranche.price > 0
                      ? roundToIdxTick(tranche.price, 'nearest')
                      : tranche.price;

                  return (
                    <div
                      key={tranche.id}
                      className={`rounded-xl border p-3 transition ${
                        tranche.enabled
                          ? 'ui-subtle ui-border'
                          : 'border-dashed ui-border opacity-60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={tranche.enabled}
                            onChange={(e) =>
                              handleUpdateTranche(tranche.id, {
                                enabled: e.target.checked,
                              })
                            }
                            aria-label={`Aktifkan ${tranche.label || `Beli #${idx + 1}`}`}
                            className="accent-emerald-500 rounded cursor-pointer"
                          />
                          <input
                            type="text"
                            maxLength={24}
                            value={tranche.label ?? `Beli #${idx + 1}`}
                            onChange={(e) =>
                              handleUpdateTranche(tranche.id, {
                                label: e.target.value,
                              })
                            }
                            aria-label={`Label tranche ${idx + 1}`}
                            className="bg-transparent ui-text-main font-semibold text-xs focus:outline-none border-b border-transparent focus:border-emerald-500 w-36"
                          />
                        </div>

                        <div className="flex items-center gap-2">
                          {computed && computed.isActive && (
                            <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                              {formatDualCost(
                                computed.netCostNative,
                                computed.netCostIdr,
                                true
                              )}
                            </span>
                          )}
                          {state.tranches.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveTranche(tranche.id)}
                              aria-label={`Hapus ${tranche.label || `Beli #${idx + 1}`}`}
                              className="ui-text-muted hover:text-rose-500 p-1 rounded transition"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {/* Tranche Price */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="ui-text-muted text-[11px]">
                              Harga Beli ({isUsdPrice ? '$' : 'Rp'})
                            </span>
                            {state.assetMode === 'idx-lot' &&
                              tranche.price > 0 &&
                              tickedPrice !== tranche.price && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateTranche(tranche.id, {
                                      price: tickedPrice,
                                    })
                                  }
                                  className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline font-mono"
                                >
                                  Tick: {tickedPrice.toLocaleString('id-ID')}
                                </button>
                              )}
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="ui-text-muted font-mono text-xs">
                              {isUsdPrice ? '$' : 'Rp'}
                            </span>
                            <FormattedNumberInput
                              min={0}
                              step={isUsdPrice ? 1 : 25}
                              allowDecimals={isUsdPrice}
                              maxDecimals={isUsdPrice ? 4 : 0}
                              locale={isUsdPrice ? 'en-US' : 'id-ID'}
                              value={tranche.price}
                              onChange={(val) =>
                                handleUpdateTranche(tranche.id, {
                                  price: Math.max(0, val),
                                })
                              }
                              className="ui-input w-full rounded-lg px-2.5 py-1 text-right font-mono text-xs font-bold"
                              ariaLabel={`Harga beli tranche ${idx + 1}`}
                            />
                          </div>
                        </div>

                        {/* Tranche Qty OR Cash Budget */}
                        {state.entryMode === 'qty' ? (
                          <div className="space-y-1">
                            <span className="ui-text-muted text-[11px] block">
                              Jumlah ({modeCfg.qtyUnitPluralLabel})
                            </span>
                            <FormattedNumberInput
                              min={0}
                              step={
                                state.assetMode === 'idx-lot'
                                  ? 1
                                  : state.assetMode === 'us-equity'
                                    ? 1
                                    : 0.01
                              }
                              allowDecimals={state.assetMode !== 'idx-lot'}
                              maxDecimals={modeCfg.qtyDecimals}
                              locale={
                                state.assetMode === 'idx-lot' ? 'id-ID' : 'en-US'
                              }
                              value={tranche.quantity}
                              onChange={(val) =>
                                handleUpdateTranche(tranche.id, {
                                  quantity:
                                    state.assetMode === 'idx-lot'
                                      ? Math.max(0, Math.round(val))
                                      : Math.max(0, val),
                                })
                              }
                              className="ui-input w-full rounded-lg px-2.5 py-1 text-right font-mono text-xs font-bold"
                              ariaLabel={`Jumlah ${modeCfg.qtyUnitPluralLabel} tranche ${idx + 1}`}
                            />
                            {state.assetMode === 'idx-lot' && (
                              <div className="text-[10px] ui-text-muted font-mono text-right tabular-nums">
                                = {(Math.round(tranche.quantity) * 100).toLocaleString('id-ID')} lbr
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="ui-text-muted text-[11px]">
                                Anggaran Kas
                              </span>
                              <div className="ui-card inline-flex rounded border ui-border p-0.5 text-[9px] font-mono">
                                {(['IDR', 'USD'] as CurrencyCode[]).map((c) => (
                                  <button
                                    key={c}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateTranche(tranche.id, {
                                        cashCurrency: c,
                                      })
                                    }
                                    className={`rounded px-1.5 py-0.2 font-bold transition ${
                                      tranche.cashCurrency === c
                                        ? 'bg-emerald-600 text-white'
                                        : 'ui-text-muted hover:ui-text-main'
                                    }`}
                                  >
                                    {c === 'USD' ? '$' : 'Rp'}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="ui-text-muted font-mono text-xs">
                                {isCashUsd ? '$' : 'Rp'}
                              </span>
                              <FormattedNumberInput
                                min={0}
                                step={isCashUsd ? 100 : 500_000}
                                allowDecimals={isCashUsd}
                                maxDecimals={2}
                                locale={isCashUsd ? 'en-US' : 'id-ID'}
                                value={tranche.cashBudget}
                                onChange={(val) =>
                                  handleUpdateTranche(tranche.id, {
                                    cashBudget: Math.max(0, val),
                                  })
                                }
                                className="ui-input w-full rounded-lg px-2.5 py-1 text-right font-mono text-xs font-bold"
                                ariaLabel={`Anggaran kas tranche ${idx + 1}`}
                              />
                            </div>
                            {computed && (
                              <div className="text-[10px] ui-text-muted font-mono text-right tabular-nums">
                                Dapat:{' '}
                                <strong className="ui-text-secondary">
                                  {formatQtyDisplay(
                                    computed.executedQty,
                                    computed.executedUnits
                                  )}
                                </strong>
                                {computed.unspentCashIdr > 0 && (
                                  <span className="ml-1.5 text-amber-600 dark:text-amber-400">
                                    • Sisa: {formatIdr(computed.unspentCashIdr, true)}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleAddTranche}
                className="w-full rounded-lg border border-dashed ui-border py-2 text-xs font-semibold ui-text-secondary hover:ui-text-main hover:border-emerald-500/50 flex items-center justify-center gap-1.5 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Baris Pembelian</span>
              </button>
            </section>
          ) : (
            <section className="ui-card rounded-xl p-4 sm:p-5 space-y-4">
              <div className="border-b ui-border pb-3">
                <h3 className="ui-text-main text-sm font-bold">
                  Target Average Solver (Cari Jumlah Beli)
                </h3>
                <p className="ui-text-muted text-xs mt-0.5">
                  Hitung otomatis berapa banyak {modeCfg.qtyUnitPluralLabel.toLowerCase()} &amp; modal yang dibutuhkan untuk mencapai target rata-rata tertentu.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="avg-calc-planned-buy"
                      className="ui-text-secondary text-xs font-medium"
                    >
                      Harga Rencana Beli ({isUsdPrice ? '$' : 'Rp'})
                    </label>
                    {state.assetMode === 'idx-lot' &&
                      state.plannedBuyPrice > 0 &&
                      roundToIdxTick(state.plannedBuyPrice, 'nearest') !==
                        state.plannedBuyPrice && (
                        <button
                          type="button"
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              plannedBuyPrice: roundToIdxTick(
                                prev.plannedBuyPrice,
                                'nearest'
                              ),
                            }))
                          }
                          className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline font-mono"
                        >
                          Tick BEI
                        </button>
                      )}
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="ui-text-muted font-mono text-xs">
                      {isUsdPrice ? '$' : 'Rp'}
                    </span>
                    <FormattedNumberInput
                      id="avg-calc-planned-buy"
                      min={0}
                      step={isUsdPrice ? 1 : 25}
                      allowDecimals={isUsdPrice}
                      maxDecimals={isUsdPrice ? 4 : 0}
                      locale={isUsdPrice ? 'en-US' : 'id-ID'}
                      value={state.plannedBuyPrice}
                      onChange={(val) =>
                        setState((prev) => ({
                          ...prev,
                          plannedBuyPrice: Math.max(0, val),
                        }))
                      }
                      className="ui-input w-full rounded-lg px-2.5 py-1.5 text-right font-mono text-sm font-bold"
                      ariaLabel="Harga rencana beli"
                    />
                  </div>
                  {state.spotPrice > 0 && (
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {[0, 5, 10, 20].map((dropPct) => {
                        const rawP = state.spotPrice * (1 - dropPct / 100);
                        const p =
                          state.assetMode === 'idx-lot'
                            ? roundToIdxTick(rawP, 'nearest')
                            : Number(rawP.toFixed(priceDecimals));
                        return (
                          <button
                            key={dropPct}
                            type="button"
                            onClick={() =>
                              setState((prev) => ({
                                ...prev,
                                plannedBuyPrice: p,
                              }))
                            }
                            className="ui-subtle ui-text-muted hover:ui-text-main rounded px-1.5 py-0.5 font-mono text-[9px] transition"
                          >
                            {dropPct === 0 ? 'Spot' : `-${dropPct}%`}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="avg-calc-target-avg"
                    className="ui-text-secondary block text-xs font-medium"
                  >
                    Target Harga Rata-Rata Baru ({isUsdPrice ? '$' : 'Rp'})
                  </label>
                  <div className="flex items-center gap-1">
                    <span className="ui-text-muted font-mono text-xs">
                      {isUsdPrice ? '$' : 'Rp'}
                    </span>
                    <FormattedNumberInput
                      id="avg-calc-target-avg"
                      min={0}
                      step={isUsdPrice ? 1 : 25}
                      allowDecimals={isUsdPrice}
                      maxDecimals={isUsdPrice ? 4 : 0}
                      locale={isUsdPrice ? 'en-US' : 'id-ID'}
                      value={state.targetAvgPrice}
                      onChange={(val) =>
                        setState((prev) => ({
                          ...prev,
                          targetAvgPrice: Math.max(0, val),
                        }))
                      }
                      className="ui-input w-full rounded-lg px-2.5 py-1.5 text-right font-mono text-sm font-bold"
                      ariaLabel="Target harga rata-rata baru"
                    />
                  </div>
                  {state.currentAvgPrice > 0 && state.plannedBuyPrice > 0 && (
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {[0.25, 0.5, 0.75].map((pctGap) => {
                        const rawT =
                          state.currentAvgPrice +
                          (state.plannedBuyPrice - state.currentAvgPrice) *
                            pctGap;
                        const t =
                          state.assetMode === 'idx-lot'
                            ? Math.round(rawT)
                            : Number(rawT.toFixed(priceDecimals));
                        return (
                          <button
                            key={pctGap}
                            type="button"
                            onClick={() =>
                              setState((prev) => ({
                                ...prev,
                                targetAvgPrice: t,
                              }))
                            }
                            className="ui-subtle ui-text-muted hover:text-emerald-600 rounded px-1.5 py-0.5 font-mono text-[9px] transition"
                            title={`Tutup ${(pctGap * 100).toFixed(0)}% selisih ke harga beli`}
                          >
                            {Math.round(pctGap * 100)}% Gap
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {targetSolverResult.status !== 'ok' && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{targetSolverResult.message}</span>
                </div>
              )}
            </section>
          )}
        </div>

        {/* RIGHT 5 COLS: RESULTS SUMMARY & BEFORE/AFTER COMPARISON */}
        <div className="space-y-4 lg:col-span-5 lg:sticky lg:top-20 lg:self-start">
          <section className="ui-card rounded-xl p-4 sm:p-5 space-y-4">
            {/* Hero Result */}
            {state.calcMode === 'multi-tranche' ? (
              <>
                <div className="border-b ui-border pb-3">
                  <div className="ui-text-muted text-xs font-medium">
                    Estimasi Rata-Rata Baru ({tickerLabel})
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-2">
                    <span className="ui-text-main font-mono text-2xl font-bold tabular-nums">
                      {multiTrancheResult.totalUnits > 0
                        ? formatPrice(multiTrancheResult.effectiveAvgPrice)
                        : '—'}
                    </span>
                    {multiTrancheResult.currentUnits > 0 &&
                      multiTrancheResult.addedUnits > 0 && (
                        <span
                          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums ${
                            multiTrancheResult.avgPriceChange <= 0
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {multiTrancheResult.avgPriceChange <= 0 ? (
                            <TrendingDown className="h-3 w-3" />
                          ) : (
                            <TrendingUp className="h-3 w-3" />
                          )}
                          <span>
                            {multiTrancheResult.avgPriceChange > 0 ? '+' : ''}
                            {multiTrancheResult.avgPriceChangePercent.toFixed(2)}%
                          </span>
                        </span>
                      )}
                  </div>
                  {state.feeEnabled && multiTrancheResult.addedFeeCostNative > 0 && (
                    <div className="mt-1 text-[11px] ui-text-muted font-mono tabular-nums">
                      Gross (tanpa fee): {formatPrice(multiTrancheResult.newAvgPriceGross)} • Fee beli:{' '}
                      {formatMoneyInPriceCurrency(
                        multiTrancheResult.addedFeeCostNative
                      )}
                    </div>
                  )}
                </div>

                {/* Before vs After Comparison Table */}
                <div className="space-y-2 text-xs">
                  <div className="grid grid-cols-3 gap-2 font-mono text-[10px] uppercase ui-text-muted border-b ui-border pb-1">
                    <span>Metrik</span>
                    <span className="text-right">Sebelum</span>
                    <span className="text-right">Sesudah</span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 items-center border-b ui-border pb-1.5">
                    <span className="ui-text-secondary">Total Posisi</span>
                    <span className="text-right font-mono tabular-nums ui-text-muted">
                      {formatQtyDisplay(
                        multiTrancheResult.currentQty,
                        multiTrancheResult.currentUnits
                      )}
                    </span>
                    <span className="text-right font-mono tabular-nums font-bold ui-text-main">
                      {formatQtyDisplay(
                        multiTrancheResult.totalQty,
                        multiTrancheResult.totalUnits
                      )}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 items-center border-b ui-border pb-1.5">
                    <span className="ui-text-secondary">Rata-Rata</span>
                    <span className="text-right font-mono tabular-nums ui-text-muted">
                      {formatPrice(multiTrancheResult.currentAvgPrice)}
                    </span>
                    <span className="text-right font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                      {multiTrancheResult.totalUnits > 0
                        ? formatPrice(multiTrancheResult.effectiveAvgPrice)
                        : '—'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 items-start border-b ui-border pb-1.5">
                    <span className="ui-text-secondary">Total Modal</span>
                    <span className="text-right font-mono tabular-nums ui-text-muted">
                      {formatMoneyInPriceCurrency(
                        multiTrancheResult.currentCostNative,
                        true
                      )}
                    </span>
                    <div className="text-right font-mono tabular-nums font-bold ui-text-main">
                      <div>
                        {formatMoneyInPriceCurrency(
                          multiTrancheResult.totalEffectiveCostNative,
                          true
                        )}
                      </div>
                      {isUsdPrice && (
                        <div className="text-[10px] font-normal ui-text-muted">
                          ≈ {formatIdr(multiTrancheResult.totalEffectiveCostIdr, true)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 items-center border-b ui-border pb-1.5">
                    <span className="ui-text-secondary">Floating P&amp;L</span>
                    <span
                      className={`text-right font-mono tabular-nums ${
                        multiTrancheResult.beforePnlNative >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {multiTrancheResult.currentUnits > 0 && state.spotPrice > 0
                        ? `${multiTrancheResult.beforePnlPercent >= 0 ? '+' : ''}${multiTrancheResult.beforePnlPercent.toFixed(1)}%`
                        : '—'}
                    </span>
                    <span
                      className={`text-right font-mono tabular-nums font-bold ${
                        multiTrancheResult.afterPnlNative >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {multiTrancheResult.totalUnits > 0 && state.spotPrice > 0
                        ? `${multiTrancheResult.afterPnlPercent >= 0 ? '+' : ''}${multiTrancheResult.afterPnlPercent.toFixed(1)}%`
                        : '—'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 items-center">
                    <span className="ui-text-secondary">Naik ke BEP</span>
                    <span className="text-right font-mono tabular-nums ui-text-muted">
                      {multiTrancheResult.beforeBreakevenGainPercent > 0
                        ? `+${multiTrancheResult.beforeBreakevenGainPercent.toFixed(1)}%`
                        : 'Profit'}
                    </span>
                    <span className="text-right font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                      {multiTrancheResult.totalUnits > 0 && state.spotPrice > 0
                        ? multiTrancheResult.afterBreakevenGainPercent > 0
                          ? `+${multiTrancheResult.afterBreakevenGainPercent.toFixed(1)}%`
                          : 'Profit'
                        : '—'}
                    </span>
                  </div>
                </div>

                {/* New Cash Needed Summary Box */}
                <div className="ui-subtle rounded-lg border ui-border p-3 space-y-1 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="ui-text-secondary font-medium">
                      Dana Beli Baru Dibutuhkan:
                    </span>
                    <div className="text-right font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      <div>
                        {formatMoneyInPriceCurrency(
                          multiTrancheResult.addedNetCostNative
                        )}
                      </div>
                      {isUsdPrice && (
                        <div className="text-[10px] font-normal ui-text-muted">
                          ≈ {formatIdr(multiTrancheResult.addedNetCostIdr)}
                        </div>
                      )}
                    </div>
                  </div>
                  {multiTrancheResult.totalUnspentCashIdr > 0 && (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-amber-600 dark:text-amber-400 font-mono">
                      <span>Sisa Kas Pecahan Lot:</span>
                      <span>{formatIdr(multiTrancheResult.totalUnspentCashIdr)}</span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              /* MODE 2 RESULT: REVERSE TARGET AVERAGE SOLVER */
              <>
                <div className="border-b ui-border pb-3">
                  <div className="ui-text-muted text-xs font-medium">
                    Kebutuhan Beli untuk Target {formatPrice(state.targetAvgPrice)}
                  </div>
                  {targetSolverResult.status === 'ok' &&
                  targetSolverResult.recommended ? (
                    <div className="mt-1 space-y-1">
                      <div className="ui-text-main font-mono text-2xl font-bold tabular-nums">
                        {formatQtyDisplay(
                          targetSolverResult.recommended.qty,
                          targetSolverResult.recommended.units
                        )}
                      </div>
                      <div className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
                        Dana dibutuhkan:{' '}
                        {formatDualCost(
                          targetSolverResult.recommended.netCostNative,
                          targetSolverResult.recommended.netCostIdr
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-1 ui-text-muted font-mono text-lg font-bold">
                      —
                    </div>
                  )}
                </div>

                {targetSolverResult.status === 'ok' &&
                  targetSolverResult.recommended && (
                    <div className="space-y-3">
                      <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between font-bold text-emerald-700 dark:text-emerald-300">
                          <span>
                            {state.assetMode === 'idx-lot'
                              ? 'Rekomendasi Bulat Atas (Capai Target)'
                              : 'Rekomendasi Pembelian'}
                          </span>
                          <span className="font-mono tabular-nums">
                            Avg {formatPrice(targetSolverResult.recommended.resultingAvgPrice)}
                          </span>
                        </div>
                        <div className="flex justify-between font-mono text-[11px] ui-text-secondary tabular-nums">
                          <span>Total Posisi Baru:</span>
                          <span>
                            {formatQtyDisplay(
                              targetSolverResult.recommended.totalQty,
                              targetSolverResult.recommended.totalUnits
                            )}
                          </span>
                        </div>
                        <div className="flex justify-between font-mono text-[11px] ui-text-secondary tabular-nums">
                          <span>Total Modal:</span>
                          <span>
                            {formatDualCost(
                              targetSolverResult.recommended.totalEffectiveCostNative,
                              targetSolverResult.recommended.totalEffectiveCostIdr,
                              true
                            )}
                          </span>
                        </div>
                        {state.spotPrice > 0 && (
                          <div className="flex justify-between font-mono text-[11px] ui-text-secondary tabular-nums">
                            <span>Kenaikan ke BEP:</span>
                            <span className="font-bold text-emerald-600 dark:text-emerald-400">
                              {targetSolverResult.recommended.afterBreakevenGainPercent > 0
                                ? `+${targetSolverResult.recommended.afterBreakevenGainPercent.toFixed(1)}%`
                                : 'Profit'}
                            </span>
                          </div>
                        )}
                      </div>

                      {targetSolverResult.alternativeFloor && (
                        <div className="ui-subtle rounded-xl border ui-border p-3 space-y-1.5 text-xs">
                          <div className="flex items-center justify-between font-semibold ui-text-main">
                            <span>Alternatif Bulat Bawah (-1 Lot)</span>
                            <span className="font-mono tabular-nums">
                              Avg {formatPrice(targetSolverResult.alternativeFloor.resultingAvgPrice)}
                            </span>
                          </div>
                          <div className="flex justify-between font-mono text-[11px] ui-text-muted tabular-nums">
                            <span>Beli:</span>
                            <span>
                              {formatQtyDisplay(
                                targetSolverResult.alternativeFloor.qty,
                                targetSolverResult.alternativeFloor.units
                              )}{' '}
                              ({formatIdr(targetSolverResult.alternativeFloor.netCostIdr, true)})
                            </span>
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          handleConvertOptionToTranche(
                            targetSolverResult.recommended!
                          )
                        }
                        className="w-full rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 py-2 text-xs font-semibold transition flex items-center justify-center gap-1.5"
                      >
                        <span>Jadikan Tranche Multi-Beli</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
              </>
            )}

            {/* Portfolio Write-Back Action Footer */}
            {linkedAsset && applyCandidate && (
              <div className="border-t ui-border pt-3 space-y-2.5">
                {!confirmApplyOpen ? (
                  <button
                    type="button"
                    onClick={() => setConfirmApplyOpen(true)}
                    className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white py-2 px-3 text-xs font-bold transition shadow-xs flex items-center justify-center gap-1.5"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>
                      Terapkan ke Holding {linkedAsset.shortName || linkedAsset.symbol}
                    </span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 space-y-2 text-xs">
                    <div className="font-bold text-emerald-800 dark:text-emerald-200">
                      Konfirmasi Update Holding {linkedAsset.shortName || linkedAsset.symbol}
                    </div>
                    <div className="space-y-1 font-mono text-[11px] ui-text-secondary tabular-nums">
                      <div className="flex justify-between">
                        <span>Posisi Baru:</span>
                        <span className="font-bold ui-text-main">
                          {formatQtyDisplay(
                            applyCandidate.totalQty,
                            applyCandidate.totalUnits
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Avg Buy Price:</span>
                        <span className="font-bold ui-text-main">
                          {formatPrice(applyCandidate.effectiveAvgPrice)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Total Modal (Cost Basis):</span>
                        <span className="font-bold ui-text-main">
                          {formatIdr(applyCandidate.totalEffectiveCostIdr)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setConfirmApplyOpen(false)}
                        className="ui-subtle ui-border rounded-md border px-2.5 py-1 text-[11px] font-semibold ui-text-secondary hover:ui-text-main"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={handleApplyToHolding}
                        className="rounded-md bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1 text-[11px] font-bold transition"
                      >
                        Ya, Terapkan
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
