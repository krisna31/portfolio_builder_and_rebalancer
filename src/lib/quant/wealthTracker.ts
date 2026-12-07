import {
  AssetDefinition,
  CurrencyCode,
  HoldingEntry,
  RebalanceHistoryEntry,
} from './types';
import { idrToUsd } from '../formatters';

export interface HoldingPnlResolution {
  currentValueIdr: number;
  costBasisIdr: number;
  floatingPnlIdr: number;
  floatingPnlPercent: number | undefined;
  hasExplicitPnl: boolean;
  source: 'cost-basis' | 'avg-price' | 'assumed-breakeven';
}

export interface AssetWealthBreakdownItem {
  assetId: string;
  symbol: string;
  name: string;
  color: string;
  category: AssetDefinition['category'];
  isNominalOnly: boolean;
  currentValueIdr: number;
  costBasisIdr: number;
  floatingPnlIdr: number;
  floatingPnlPercent: number | undefined;
  hasExplicitPnl: boolean;
  source: 'cost-basis' | 'avg-price' | 'assumed-breakeven';
  weightPercent: number;
  targetWeightPercent: number;
}

export interface PortfolioWealthSummary {
  totalCurrentValueIdr: number;
  totalCostBasisIdr: number;
  totalFloatingPnlIdr: number;
  totalFloatingPnlPercent: number;
  trackedAssetCount: number;
  activeAssetCount: number;
  hasAnyExplicitPnl: boolean;
  items: AssetWealthBreakdownItem[];
}

export interface WealthHistoryPoint {
  id: string;
  label: string;
  shortLabel: string;
  dateLabel: string;
  note: string;
  netWorthIdr: number;
  costBasisIdr: number;
  floatingPnlIdr: number;
  floatingPnlPercent: number;
  netWorthDisplay: number;
  costBasisDisplay: number;
  floatingPnlDisplay: number;
  hasRecordedPnl: boolean;
  isLiveCurrent: boolean;
  cashInjectedIdr?: number;
  totalBuyIdr?: number;
  totalSellIdr?: number;
}

/**
 * Derives invested cost basis (modal) in IDR from current asset value and signed Floating P&L.
 * Clamped at 0 so cost basis never goes negative if profit exceeds current value.
 */
export function deriveCostBasisFromFloatingPnl(
  currentValueIdr: number,
  signedFloatingPnlIdr: number
): number {
  if (!Number.isFinite(currentValueIdr) || currentValueIdr <= 0) {
    return 0;
  }
  const safePnl = Number.isFinite(signedFloatingPnlIdr) ? signedFloatingPnlIdr : 0;
  return Math.max(0, Math.round(currentValueIdr - safePnl));
}

export function roundAvgBuyPrice(
  avgInAssetCurrency: number,
  asset: AssetDefinition
): number {
  if (!Number.isFinite(avgInAssetCurrency) || avgInAssetCurrency <= 0) {
    return 0;
  }
  if (asset.currency === 'IDR') {
    return Math.round(avgInAssetCurrency);
  }
  if (asset.category === 'crypto' || avgInAssetCurrency < 10) {
    return Number(avgInAssetCurrency.toFixed(4));
  }
  return Number(avgInAssetCurrency.toFixed(2));
}

export function getHoldingEffectiveUnits(
  asset: AssetDefinition,
  holding: HoldingEntry | undefined,
  inputMode: 'nominal' | 'units',
  usdIdrRate: number
): number {
  if (!holding) return 0;
  const isNominal =
    holding.isNominalOnly ??
    asset.isNominalOnly ??
    (asset.category === 'bonds' || asset.category === 'money-market');
  if (isNominal) return 0;

  if (inputMode === 'units') {
    return Math.max(0, Number.isFinite(holding.units) ? holding.units : 0);
  }

  const safeRate =
    Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  const spotNative =
    holding.currentPrice > 0 ? holding.currentPrice : asset.defaultPrice;
  const spotIdr =
    asset.currency === 'USD' ? spotNative * safeRate : spotNative;
  const valIdr = Math.max(
    0,
    Number.isFinite(holding.currentValueIdr) ? holding.currentValueIdr : 0
  );
  return spotIdr > 0 ? valIdr / spotIdr : 0;
}

export function deriveCostBasisIdrFromAvgPrice(params: {
  asset: AssetDefinition;
  holding: HoldingEntry | undefined;
  avgBuyPrice: number;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
}): number | undefined {
  const { asset, holding, avgBuyPrice, inputMode, usdIdrRate } = params;
  if (!Number.isFinite(avgBuyPrice) || avgBuyPrice <= 0) return undefined;
  const units = getHoldingEffectiveUnits(asset, holding, inputMode, usdIdrRate);
  if (units <= 0) return undefined;

  const safeRate =
    Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  const fxRate = asset.currency === 'USD' ? safeRate : 1;
  return Math.max(0, Math.round(units * avgBuyPrice * fxRate));
}

export function deriveAvgBuyPriceFromCostBasis(params: {
  asset: AssetDefinition;
  holding: HoldingEntry | undefined;
  costBasisIdr: number;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
}): number | undefined {
  const { asset, holding, costBasisIdr, inputMode, usdIdrRate } = params;
  if (!Number.isFinite(costBasisIdr) || costBasisIdr <= 0) return undefined;
  const units = getHoldingEffectiveUnits(asset, holding, inputMode, usdIdrRate);
  if (units <= 0) return undefined;

  const safeRate =
    Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  const fxRate = asset.currency === 'USD' ? safeRate : 1;
  const rawAvg = costBasisIdr / (units * fxRate);
  if (!Number.isFinite(rawAvg) || rawAvg <= 0) return undefined;
  return roundAvgBuyPrice(rawAvg, asset);
}

export function buildAvgPriceSyncPatch(params: {
  asset: AssetDefinition;
  holding: HoldingEntry | undefined;
  avgBuyPrice: number | undefined;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
}): Partial<HoldingEntry> {
  const { asset, holding, avgBuyPrice, inputMode, usdIdrRate } = params;
  if (avgBuyPrice === undefined || !Number.isFinite(avgBuyPrice) || avgBuyPrice <= 0) {
    return {
      avgBuyPrice: undefined,
      costBasisIdr: undefined,
    };
  }
  const costBasisIdr = deriveCostBasisIdrFromAvgPrice({
    asset,
    holding,
    avgBuyPrice,
    inputMode,
    usdIdrRate,
  });
  return {
    avgBuyPrice,
    costBasisIdr,
  };
}

export function buildCostBasisSyncPatch(params: {
  asset: AssetDefinition;
  holding: HoldingEntry | undefined;
  costBasisIdr: number | undefined;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
}): Partial<HoldingEntry> {
  const { asset, holding, costBasisIdr, inputMode, usdIdrRate } = params;
  const isNominal =
    holding?.isNominalOnly ??
    asset.isNominalOnly ??
    (asset.category === 'bonds' || asset.category === 'money-market');

  if (costBasisIdr === undefined || !Number.isFinite(costBasisIdr) || costBasisIdr < 0) {
    return isNominal
      ? { costBasisIdr: undefined }
      : { costBasisIdr: undefined, avgBuyPrice: undefined };
  }

  const roundedCost = Math.max(0, Math.round(costBasisIdr));
  if (isNominal) {
    return { costBasisIdr: roundedCost };
  }

  const derivedAvg = deriveAvgBuyPriceFromCostBasis({
    asset,
    holding,
    costBasisIdr: roundedCost,
    inputMode,
    usdIdrRate,
  });

  return {
    costBasisIdr: roundedCost,
    avgBuyPrice: derivedAvg,
  };
}

/**
 * Computes pre-shock current IDR value of a holding using the active input mode.
 */
export function getHoldingCurrentValueIdr(
  asset: AssetDefinition,
  holding: HoldingEntry | undefined,
  inputMode: 'nominal' | 'units',
  usdIdrRate: number
): number {
  if (!holding) return 0;
  const isNominal =
    holding.isNominalOnly ??
    asset.isNominalOnly ??
    (asset.category === 'bonds' || asset.category === 'money-market');

  if (inputMode === 'nominal' || isNominal) {
    return Math.max(
      0,
      Number.isFinite(holding.currentValueIdr) ? holding.currentValueIdr : 0
    );
  }

  const safeUsdIdrRate =
    Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  const unitPriceNative =
    holding.currentPrice > 0 ? holding.currentPrice : asset.defaultPrice;
  const unitPriceIdr =
    asset.currency === 'USD' ? unitPriceNative * safeUsdIdrRate : unitPriceNative;
  const units = Number.isFinite(holding.units) ? holding.units : 0;
  return Math.max(0, units * unitPriceIdr);
}

/**
 * Resolves cost basis and Floating P&L with deterministic precedence:
 * 1. Explicit holding.costBasisIdr (works for all assets including nominal-only RDPT/RDPU)
 * 2. Fallback to holding.avgBuyPrice when !ignoreAvgBuyPrice && !isNominal
 * 3. Unannotated fallback (costBasisIdr = currentValueIdr, floatingPnlIdr = 0)
 */
export function resolveHoldingCostBasisAndPnl(params: {
  asset: AssetDefinition;
  holding: HoldingEntry | undefined;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
  ignoreAvgBuyPrice?: boolean;
}): HoldingPnlResolution {
  const {
    asset,
    holding,
    inputMode,
    usdIdrRate,
    ignoreAvgBuyPrice = false,
  } = params;

  const safeUsdIdrRate =
    Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  const initialValIdr = getHoldingCurrentValueIdr(
    asset,
    holding,
    inputMode,
    safeUsdIdrRate
  );
  const roundedCurrentVal = Math.round(initialValIdr);

  if (roundedCurrentVal <= 0) {
    return {
      currentValueIdr: 0,
      costBasisIdr: 0,
      floatingPnlIdr: 0,
      floatingPnlPercent: undefined,
      hasExplicitPnl: false,
      source: 'assumed-breakeven',
    };
  }

  // Priority 1: Explicit costBasisIdr (universal across nominal & market-priced assets)
  if (
    holding?.costBasisIdr !== undefined &&
    Number.isFinite(holding.costBasisIdr) &&
    holding.costBasisIdr >= 0
  ) {
    const costBasisIdr = Math.round(holding.costBasisIdr);
    const floatingPnlIdr = roundedCurrentVal - costBasisIdr;
    const floatingPnlPercent =
      costBasisIdr > 0
        ? Number(((floatingPnlIdr / costBasisIdr) * 100).toFixed(2))
        : undefined;

    return {
      currentValueIdr: roundedCurrentVal,
      costBasisIdr,
      floatingPnlIdr,
      floatingPnlPercent,
      hasExplicitPnl: true,
      source: 'cost-basis',
    };
  }

  const isNominal =
    holding?.isNominalOnly ??
    asset.isNominalOnly ??
    (asset.category === 'bonds' || asset.category === 'money-market');

  // Priority 2: Legacy per-unit avgBuyPrice (when enabled and asset is unit-priced)
  if (
    !ignoreAvgBuyPrice &&
    !isNominal &&
    holding?.avgBuyPrice !== undefined &&
    Number.isFinite(holding.avgBuyPrice) &&
    holding.avgBuyPrice > 0
  ) {
    const spotNative =
      holding.currentPrice > 0 ? holding.currentPrice : asset.defaultPrice;
    const unitPriceIdr =
      asset.currency === 'USD' ? spotNative * safeUsdIdrRate : spotNative;
    const unitsHeld =
      inputMode === 'nominal'
        ? initialValIdr / Math.max(1e-6, unitPriceIdr)
        : (holding.units ?? 0);
    const fxRate = asset.currency === 'USD' ? safeUsdIdrRate : 1;
    const floatingPnlIdr = Math.round(
      (spotNative - holding.avgBuyPrice) * unitsHeld * fxRate
    );
    const costBasisIdr = Math.max(0, roundedCurrentVal - floatingPnlIdr);
    const floatingPnlPercent = Number(
      (((spotNative - holding.avgBuyPrice) / holding.avgBuyPrice) * 100).toFixed(2)
    );

    return {
      currentValueIdr: roundedCurrentVal,
      costBasisIdr,
      floatingPnlIdr,
      floatingPnlPercent,
      hasExplicitPnl: true,
      source: 'avg-price',
    };
  }

  // Priority 3: Unannotated active asset — assume breakeven so portfolio totals reconcile cleanly
  return {
    currentValueIdr: roundedCurrentVal,
    costBasisIdr: roundedCurrentVal,
    floatingPnlIdr: 0,
    floatingPnlPercent: undefined,
    hasExplicitPnl: false,
    source: 'assumed-breakeven',
  };
}

/**
 * Computes portfolio-level wealth, cost basis, Floating P&L, and sorted per-asset breakdown.
 */
export function computePortfolioWealthSummary(params: {
  assets: AssetDefinition[];
  holdings: Record<string, HoldingEntry>;
  targetWeights?: Record<string, number>;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
  ignoreAvgBuyPrice?: boolean;
  leftoverCashIdr?: number;
}): PortfolioWealthSummary {
  const {
    assets,
    holdings,
    targetWeights = {},
    inputMode,
    usdIdrRate,
    ignoreAvgBuyPrice = false,
    leftoverCashIdr = 0,
  } = params;

  const safeLeftoverCash =
    Number.isFinite(leftoverCashIdr) && leftoverCashIdr > 0
      ? Math.round(leftoverCashIdr)
      : 0;

  let holdingsValueTotalIdr = 0;
  let totalCostBasisIdr = safeLeftoverCash;
  let trackedAssetCount = 0;

  const rawItems: Array<{
    asset: AssetDefinition;
    isNominalOnly: boolean;
    res: HoldingPnlResolution;
  }> = [];

  for (const asset of assets) {
    const holding = holdings[asset.id];
    const res = resolveHoldingCostBasisAndPnl({
      asset,
      holding,
      inputMode,
      usdIdrRate,
      ignoreAvgBuyPrice,
    });

    if (res.currentValueIdr <= 0 && !res.hasExplicitPnl) {
      continue;
    }

    const isNominalOnly = Boolean(
      holding?.isNominalOnly ??
        asset.isNominalOnly ??
        (asset.category === 'bonds' || asset.category === 'money-market')
    );

    holdingsValueTotalIdr += res.currentValueIdr;
    totalCostBasisIdr += res.costBasisIdr;
    if (res.hasExplicitPnl) {
      trackedAssetCount += 1;
    }

    rawItems.push({
      asset,
      isNominalOnly,
      res,
    });
  }

  const totalCurrentValueIdr = holdingsValueTotalIdr + safeLeftoverCash;
  const totalFloatingPnlIdr = totalCurrentValueIdr - totalCostBasisIdr;
  const totalFloatingPnlPercent =
    totalCostBasisIdr > 0
      ? Number(((totalFloatingPnlIdr / totalCostBasisIdr) * 100).toFixed(2))
      : 0;

  const items: AssetWealthBreakdownItem[] = rawItems
    .map(({ asset, isNominalOnly, res }) => ({
      assetId: asset.id,
      symbol: asset.shortName || asset.symbol,
      name: asset.name,
      color: asset.color,
      category: asset.category,
      isNominalOnly,
      currentValueIdr: res.currentValueIdr,
      costBasisIdr: res.costBasisIdr,
      floatingPnlIdr: res.floatingPnlIdr,
      floatingPnlPercent: res.floatingPnlPercent,
      hasExplicitPnl: res.hasExplicitPnl,
      source: res.source,
      weightPercent:
        totalCurrentValueIdr > 0
          ? Number(((res.currentValueIdr / totalCurrentValueIdr) * 100).toFixed(2))
          : 0,
      targetWeightPercent: Number((targetWeights[asset.id] ?? 0).toFixed(2)),
    }))
    .sort((a, b) => {
      const pnlDiff = Math.abs(b.floatingPnlIdr) - Math.abs(a.floatingPnlIdr);
      if (pnlDiff !== 0) return pnlDiff;
      return b.currentValueIdr - a.currentValueIdr;
    });

  return {
    totalCurrentValueIdr,
    totalCostBasisIdr,
    totalFloatingPnlIdr,
    totalFloatingPnlPercent,
    trackedAssetCount,
    activeAssetCount: items.length,
    hasAnyExplicitPnl: trackedAssetCount > 0,
    items,
  };
}

/**
 * Resolves Net Worth, Cost Basis, and Floating P&L from a historical RebalanceHistoryEntry.
 * Safely handles legacy entries that predate costBasisIdr tracking without falsely dropping Modal to 0.
 */
export function resolveHistoryEntryWealthMetrics(
  entry: RebalanceHistoryEntry,
  assets: AssetDefinition[],
  usdIdrRate: number
): {
  netWorthIdr: number;
  costBasisIdr: number;
  floatingPnlIdr: number;
  floatingPnlPercent: number;
  hasRecordedPnl: boolean;
} {
  const netWorthIdr = Math.round(entry.totalValueAfterIdr ?? 0);

  if (
    typeof entry.totalCostBasisAfterIdr === 'number' &&
    Number.isFinite(entry.totalCostBasisAfterIdr)
  ) {
    const costBasisIdr = Math.max(0, Math.round(entry.totalCostBasisAfterIdr));
    const floatingPnlIdr =
      typeof entry.totalFloatingPnlAfterIdr === 'number' &&
      Number.isFinite(entry.totalFloatingPnlAfterIdr)
        ? Math.round(entry.totalFloatingPnlAfterIdr)
        : netWorthIdr - costBasisIdr;
    const floatingPnlPercent =
      typeof entry.floatingPnlPercentAfter === 'number' &&
      Number.isFinite(entry.floatingPnlPercentAfter)
        ? entry.floatingPnlPercentAfter
        : costBasisIdr > 0
          ? Number(((floatingPnlIdr / costBasisIdr) * 100).toFixed(2))
          : 0;
    const hasRecordedPnl =
      (entry.trackedPnlAssetCount ?? 1) > 0 || floatingPnlIdr !== 0;

    return {
      netWorthIdr,
      costBasisIdr,
      floatingPnlIdr,
      floatingPnlPercent,
      hasRecordedPnl,
    };
  }

  if (entry.holdingsAfter) {
    const hasSnapshotCostBasis = Object.values(entry.holdingsAfter).some(
      (h) =>
        h &&
        h.costBasisIdr !== undefined &&
        Number.isFinite(h.costBasisIdr) &&
        h.costBasisIdr >= 0
    );

    if (hasSnapshotCostBasis) {
      const summary = computePortfolioWealthSummary({
        assets,
        holdings: entry.holdingsAfter,
        inputMode: 'nominal',
        usdIdrRate,
        ignoreAvgBuyPrice: true,
        leftoverCashIdr: entry.unspentCashRemainderIdr ?? 0,
      });

      return {
        netWorthIdr,
        costBasisIdr: summary.totalCostBasisIdr,
        floatingPnlIdr: netWorthIdr - summary.totalCostBasisIdr,
        floatingPnlPercent:
          summary.totalCostBasisIdr > 0
            ? Number(
                (
                  ((netWorthIdr - summary.totalCostBasisIdr) /
                    summary.totalCostBasisIdr) *
                  100
                ).toFixed(2)
              )
            : 0,
        hasRecordedPnl: summary.hasAnyExplicitPnl,
      };
    }
  }

  return {
    netWorthIdr,
    costBasisIdr: netWorthIdr,
    floatingPnlIdr: 0,
    floatingPnlPercent: 0,
    hasRecordedPnl: false,
  };
}

function toChartDisplayValue(
  amountIdr: number,
  currency: CurrencyCode,
  usdIdrRate: number
): number {
  if (currency === 'USD') {
    return Number(idrToUsd(amountIdr, usdIdrRate).toFixed(2));
  }
  return Number((amountIdr / 1_000_000).toFixed(3));
}

/**
 * Builds chronological wealth timeline series from Rebalance History plus trailing live "Saat Ini" snapshot.
 */
export function buildWealthHistorySeries(params: {
  rebalanceHistory: RebalanceHistoryEntry[];
  assets: AssetDefinition[];
  currentHoldings: Record<string, HoldingEntry>;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
  currency: CurrencyCode;
  ignoreAvgBuyPrice?: boolean;
}): WealthHistoryPoint[] {
  const {
    rebalanceHistory,
    assets,
    currentHoldings,
    inputMode,
    usdIdrRate,
    currency,
    ignoreAvgBuyPrice = false,
  } = params;

  const chronological = [...rebalanceHistory].reverse();
  const points: WealthHistoryPoint[] = chronological.map((entry, idx) => {
    const metrics = resolveHistoryEntryWealthMetrics(entry, assets, usdIdrRate);
    return {
      id: entry.id,
      label: `#${idx + 1} (${entry.timestamp})`,
      shortLabel: `#${idx + 1}`,
      dateLabel: entry.timestamp,
      note: entry.note,
      netWorthIdr: metrics.netWorthIdr,
      costBasisIdr: metrics.costBasisIdr,
      floatingPnlIdr: metrics.floatingPnlIdr,
      floatingPnlPercent: metrics.floatingPnlPercent,
      netWorthDisplay: toChartDisplayValue(
        metrics.netWorthIdr,
        currency,
        usdIdrRate
      ),
      costBasisDisplay: toChartDisplayValue(
        metrics.costBasisIdr,
        currency,
        usdIdrRate
      ),
      floatingPnlDisplay: toChartDisplayValue(
        metrics.floatingPnlIdr,
        currency,
        usdIdrRate
      ),
      hasRecordedPnl: metrics.hasRecordedPnl,
      isLiveCurrent: false,
      cashInjectedIdr: entry.cashInjectedIdr,
      totalBuyIdr: entry.totalBuyIdr,
      totalSellIdr: entry.totalSellIdr,
    };
  });

  const liveSummary = computePortfolioWealthSummary({
    assets,
    holdings: currentHoldings,
    inputMode,
    usdIdrRate,
    ignoreAvgBuyPrice,
  });

  if (liveSummary.totalCurrentValueIdr > 0 || points.length > 0) {
    points.push({
      id: 'live-current',
      label: 'Saat Ini',
      shortLabel: 'Kini',
      dateLabel: 'Saat Ini (Live)',
      note: 'Posisi Live Saat Ini',
      netWorthIdr: liveSummary.totalCurrentValueIdr,
      costBasisIdr: liveSummary.totalCostBasisIdr,
      floatingPnlIdr: liveSummary.totalFloatingPnlIdr,
      floatingPnlPercent: liveSummary.totalFloatingPnlPercent,
      netWorthDisplay: toChartDisplayValue(
        liveSummary.totalCurrentValueIdr,
        currency,
        usdIdrRate
      ),
      costBasisDisplay: toChartDisplayValue(
        liveSummary.totalCostBasisIdr,
        currency,
        usdIdrRate
      ),
      floatingPnlDisplay: toChartDisplayValue(
        liveSummary.totalFloatingPnlIdr,
        currency,
        usdIdrRate
      ),
      hasRecordedPnl: liveSummary.hasAnyExplicitPnl,
      isLiveCurrent: true,
    });
  }

  return points;
}
