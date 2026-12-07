import { AssetDefinition, CurrencyCode, HoldingEntry } from './types';
import { roundToIdxTick } from './rebalancerEngine';

export type AvgCalcAssetMode = 'idx-lot' | 'us-equity' | 'crypto';
export type AvgCalcMode = 'multi-tranche' | 'target-avg';
export type AvgCalcEntryMode = 'qty' | 'cash';

export interface AvgCalcModeConfig {
  mode: AvgCalcAssetMode;
  label: string;
  shortLabel: string;
  lotSize: number;
  defaultPriceCurrency: CurrencyCode;
  allowPriceCurrencyToggle: boolean;
  defaultBuyFeePercent: number;
  qtyDecimals: number;
  priceDecimals: number;
  qtyUnitLabel: string;
  qtyUnitPluralLabel: string;
}

export const AVG_CALC_MODE_CONFIG: Record<AvgCalcAssetMode, AvgCalcModeConfig> = {
  'idx-lot': {
    mode: 'idx-lot',
    label: 'Saham IHSG (Lot · Rp)',
    shortLabel: 'IHSG Lot',
    lotSize: 100,
    defaultPriceCurrency: 'IDR',
    allowPriceCurrencyToggle: false,
    defaultBuyFeePercent: 0.15,
    qtyDecimals: 0,
    priceDecimals: 0,
    qtyUnitLabel: 'Lot',
    qtyUnitPluralLabel: 'Lot',
  },
  'us-equity': {
    mode: 'us-equity',
    label: 'US Stock / ETF ($)',
    shortLabel: 'US ETF ($)',
    lotSize: 1,
    defaultPriceCurrency: 'USD',
    allowPriceCurrencyToggle: false,
    defaultBuyFeePercent: 0.1,
    qtyDecimals: 4,
    priceDecimals: 2,
    qtyUnitLabel: 'Share',
    qtyUnitPluralLabel: 'Shares',
  },
  crypto: {
    mode: 'crypto',
    label: 'Crypto / Gold ($ / Rp)',
    shortLabel: 'Crypto / Gold',
    lotSize: 1,
    defaultPriceCurrency: 'USD',
    allowPriceCurrencyToggle: true,
    defaultBuyFeePercent: 0.15,
    qtyDecimals: 8,
    priceDecimals: 2,
    qtyUnitLabel: 'Unit',
    qtyUnitPluralLabel: 'Unit',
  },
};

export interface AvgCalcTranche {
  id: string;
  label?: string;
  quantity: number;
  price: number;
  cashBudget: number;
  cashCurrency: CurrencyCode;
  enabled: boolean;
}

export interface ComputedTrancheResult {
  id: string;
  label: string;
  enabled: boolean;
  price: number;
  executedQty: number;
  executedUnits: number;
  grossCostNative: number;
  feeCostNative: number;
  netCostNative: number;
  netCostIdr: number;
  unspentCashNative: number;
  unspentCashIdr: number;
  isActive: boolean;
}

export interface MultiTrancheAverageResult {
  assetMode: AvgCalcAssetMode;
  lotSize: number;
  priceCurrency: CurrencyCode;
  currentQty: number;
  currentUnits: number;
  currentAvgPrice: number;
  currentCostNative: number;
  currentCostIdr: number;
  addedQty: number;
  addedUnits: number;
  addedGrossCostNative: number;
  addedFeeCostNative: number;
  addedNetCostNative: number;
  addedNetCostIdr: number;
  totalUnspentCashNative: number;
  totalUnspentCashIdr: number;
  totalQty: number;
  totalUnits: number;
  totalGrossCostNative: number;
  totalNetCostNative: number;
  totalEffectiveCostNative: number;
  totalEffectiveCostIdr: number;
  newAvgPriceGross: number;
  newAvgPriceNet: number;
  effectiveAvgPrice: number;
  avgPriceChange: number;
  avgPriceChangePercent: number;
  spotPrice: number;
  beforeMarketValueNative: number;
  beforePnlNative: number;
  beforePnlIdr: number;
  beforePnlPercent: number;
  beforeBreakevenGainPercent: number;
  afterMarketValueNative: number;
  afterPnlNative: number;
  afterPnlIdr: number;
  afterPnlPercent: number;
  afterBreakevenGainPercent: number;
  tranches: ComputedTrancheResult[];
}

export interface TargetAverageOption {
  qty: number;
  units: number;
  grossCostNative: number;
  feeCostNative: number;
  netCostNative: number;
  netCostIdr: number;
  resultingAvgPrice: number;
  totalQty: number;
  totalUnits: number;
  totalEffectiveCostNative: number;
  totalEffectiveCostIdr: number;
  afterPnlNative: number;
  afterPnlIdr: number;
  afterPnlPercent: number;
  afterBreakevenGainPercent: number;
}

export interface TargetAverageSolverResult {
  status:
    | 'ok'
    | 'missing-current'
    | 'invalid-input'
    | 'already-met'
    | 'wrong-direction'
    | 'unreachable';
  message: string;
  direction: 'average-down' | 'average-up' | 'neutral';
  effectiveBuyPrice: number;
  exactQty: number;
  exactUnits: number;
  recommended?: TargetAverageOption;
  alternativeFloor?: TargetAverageOption;
}

export interface InitialExtractedPosition {
  assetMode: AvgCalcAssetMode;
  priceCurrency: CurrencyCode;
  spotPrice: number;
  currentQty: number;
  currentUnits: number;
  currentAvgPrice: number;
}

function roundTo(val: number, decimals: number): number {
  if (!Number.isFinite(val)) return 0;
  const factor = 10 ** Math.max(0, decimals);
  return Math.round(val * factor) / factor;
}

export function convertCurrencyAmount(
  amount: number,
  from: CurrencyCode,
  to: CurrencyCode,
  usdIdrRate: number
): number {
  if (!Number.isFinite(amount)) return 0;
  if (from === to) return amount;
  const safeRate = Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  if (from === 'USD' && to === 'IDR') {
    return amount * safeRate;
  }
  return amount / safeRate;
}

export function getAssetAvgCalcMode(asset: AssetDefinition): AvgCalcAssetMode {
  if (
    asset.category === 'idx-equity' ||
    (asset.currency === 'IDR' && asset.lotSize === 100 && !asset.isNominalOnly)
  ) {
    return 'idx-lot';
  }
  if (asset.category === 'us-equity') {
    return 'us-equity';
  }
  return 'crypto';
}

/**
 * Extracts starting position (qty/lots, units, spot price, and starting avg price)
 * from an existing Rebalancer HoldingEntry.
 * Precedence for starting avg: avgBuyPrice > derived from costBasisIdr/units > spotPrice.
 */
export function extractInitialPositionFromHolding(params: {
  asset: AssetDefinition;
  holding?: HoldingEntry;
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
}): InitialExtractedPosition {
  const { asset, holding, inputMode, usdIdrRate } = params;
  const assetMode = getAssetAvgCalcMode(asset);
  const cfg = AVG_CALC_MODE_CONFIG[assetMode];
  const priceCurrency: CurrencyCode = asset.currency;
  const safeRate = Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;

  const spotPrice =
    holding && Number.isFinite(holding.currentPrice) && holding.currentPrice > 0
      ? holding.currentPrice
      : asset.defaultPrice > 0
        ? asset.defaultPrice
        : 1;
  const spotPriceIdr = priceCurrency === 'USD' ? spotPrice * safeRate : spotPrice;

  let currentUnits = 0;
  if (holding) {
    const isNominal =
      holding.isNominalOnly ??
      asset.isNominalOnly ??
      (asset.category === 'bonds' || asset.category === 'money-market');
    if (!isNominal) {
      if (inputMode === 'units') {
        currentUnits = Math.max(0, Number.isFinite(holding.units) ? holding.units : 0);
      } else {
        const valIdr = Math.max(
          0,
          Number.isFinite(holding.currentValueIdr) ? holding.currentValueIdr : 0
        );
        currentUnits = spotPriceIdr > 0 ? valIdr / spotPriceIdr : 0;
      }
    }
  }

  const currentQty =
    assetMode === 'idx-lot'
      ? Math.max(0, Math.round(currentUnits / cfg.lotSize))
      : roundTo(Math.max(0, currentUnits), cfg.qtyDecimals);

  const normalizedUnits =
    assetMode === 'idx-lot' ? currentQty * cfg.lotSize : currentQty;

  let currentAvgPrice = spotPrice;
  if (
    holding?.avgBuyPrice !== undefined &&
    Number.isFinite(holding.avgBuyPrice) &&
    holding.avgBuyPrice > 0
  ) {
    currentAvgPrice = holding.avgBuyPrice;
  } else if (
    holding?.costBasisIdr !== undefined &&
    Number.isFinite(holding.costBasisIdr) &&
    holding.costBasisIdr >= 0 &&
    normalizedUnits > 0
  ) {
    const costInAssetCurr = convertCurrencyAmount(
      holding.costBasisIdr,
      'IDR',
      priceCurrency,
      safeRate
    );
    const derivedAvg = costInAssetCurr / normalizedUnits;
    currentAvgPrice =
      assetMode === 'idx-lot'
        ? Math.round(derivedAvg)
        : roundTo(derivedAvg, spotPrice < 10 ? 4 : 2);
  }

  return {
    assetMode,
    priceCurrency,
    spotPrice,
    currentQty,
    currentUnits: normalizedUnits,
    currentAvgPrice,
  };
}

export interface CalculateMultiTrancheParams {
  assetMode: AvgCalcAssetMode;
  priceCurrency: CurrencyCode;
  entryMode: AvgCalcEntryMode;
  currentQty: number;
  currentAvgPrice: number;
  spotPrice: number;
  tranches: AvgCalcTranche[];
  feeEnabled: boolean;
  buyFeePercent: number;
  usdIdrRate: number;
}

/**
 * Computes weighted average price, total modal, IDX whole-lot remainder,
 * Before vs After Floating P&L, and Breakeven Rally % across N planned buy tranches.
 * Note: Optional broker buy fee applies strictly to NEW planned tranches (never retroactively to existing holdings).
 */
export function calculateMultiTrancheAverage(
  params: CalculateMultiTrancheParams
): MultiTrancheAverageResult {
  const {
    assetMode,
    priceCurrency,
    entryMode,
    currentQty,
    currentAvgPrice,
    spotPrice,
    tranches,
    feeEnabled,
    buyFeePercent,
    usdIdrRate,
  } = params;

  const cfg = AVG_CALC_MODE_CONFIG[assetMode];
  const lotSize = cfg.lotSize;
  const safeRate = Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  const feeRate = feeEnabled
    ? Math.max(0, Number.isFinite(buyFeePercent) ? buyFeePercent : 0) / 100
    : 0;

  const safeCurrentQty =
    assetMode === 'idx-lot'
      ? Math.max(0, Math.floor(Number.isFinite(currentQty) ? currentQty : 0))
      : Math.max(0, Number.isFinite(currentQty) ? currentQty : 0);
  const currentUnits = safeCurrentQty * lotSize;
  const safeCurrentAvg = Math.max(
    0,
    Number.isFinite(currentAvgPrice) ? currentAvgPrice : 0
  );
  const safeSpot = Math.max(0, Number.isFinite(spotPrice) ? spotPrice : 0);

  const currentCostNative = currentUnits * safeCurrentAvg;
  const currentCostIdr = Math.round(
    convertCurrencyAmount(currentCostNative, priceCurrency, 'IDR', safeRate)
  );

  let addedUnits = 0;
  let addedGrossCostNative = 0;
  let addedFeeCostNative = 0;
  let addedNetCostNative = 0;
  let totalUnspentCashNative = 0;

  const computedTranches: ComputedTrancheResult[] = tranches.map((t, index) => {
    const label = t.label?.trim() || `Beli #${index + 1}`;
    const safePrice = Math.max(0, Number.isFinite(t.price) ? t.price : 0);

    if (!t.enabled || safePrice <= 0) {
      return {
        id: t.id,
        label,
        enabled: t.enabled,
        price: safePrice,
        executedQty: 0,
        executedUnits: 0,
        grossCostNative: 0,
        feeCostNative: 0,
        netCostNative: 0,
        netCostIdr: 0,
        unspentCashNative: 0,
        unspentCashIdr: 0,
        isActive: false,
      };
    }

    let executedQty = 0;
    let executedUnits = 0;
    let grossCostNative = 0;
    let feeCostNative = 0;
    let netCostNative = 0;
    let unspentCashNative = 0;

    if (entryMode === 'qty') {
      const rawQty = Number.isFinite(t.quantity) ? t.quantity : 0;
      executedQty =
        assetMode === 'idx-lot'
          ? Math.max(0, Math.floor(rawQty))
          : roundTo(Math.max(0, rawQty), cfg.qtyDecimals);
      executedUnits = executedQty * lotSize;
      grossCostNative = executedUnits * safePrice;
      feeCostNative = grossCostNative * feeRate;
      netCostNative = grossCostNative + feeCostNative;
    } else {
      const rawBudget = Math.max(0, Number.isFinite(t.cashBudget) ? t.cashBudget : 0);
      const budgetInPriceCurrency = convertCurrencyAmount(
        rawBudget,
        t.cashCurrency,
        priceCurrency,
        safeRate
      );

      if (assetMode === 'idx-lot') {
        const costPerLotNet = safePrice * lotSize * (1 + feeRate);
        executedQty =
          costPerLotNet > 0
            ? Math.max(0, Math.floor(budgetInPriceCurrency / costPerLotNet))
            : 0;
        executedUnits = executedQty * lotSize;
        grossCostNative = executedUnits * safePrice;
        feeCostNative = grossCostNative * feeRate;
        netCostNative = grossCostNative + feeCostNative;
        unspentCashNative = Math.max(0, budgetInPriceCurrency - netCostNative);
      } else {
        const unitCostNet = safePrice * (1 + feeRate);
        executedUnits =
          unitCostNet > 0
            ? roundTo(budgetInPriceCurrency / unitCostNet, cfg.qtyDecimals)
            : 0;
        executedQty = executedUnits;
        grossCostNative = executedUnits * safePrice;
        feeCostNative = grossCostNative * feeRate;
        netCostNative = grossCostNative + feeCostNative;
        unspentCashNative = 0;
      }
    }

    const netCostIdr = Math.round(
      convertCurrencyAmount(netCostNative, priceCurrency, 'IDR', safeRate)
    );
    const unspentCashIdr = Math.round(
      convertCurrencyAmount(unspentCashNative, priceCurrency, 'IDR', safeRate)
    );

    addedUnits += executedUnits;
    addedGrossCostNative += grossCostNative;
    addedFeeCostNative += feeCostNative;
    addedNetCostNative += netCostNative;
    totalUnspentCashNative += unspentCashNative;

    return {
      id: t.id,
      label,
      enabled: t.enabled,
      price: safePrice,
      executedQty,
      executedUnits,
      grossCostNative,
      feeCostNative,
      netCostNative,
      netCostIdr,
      unspentCashNative,
      unspentCashIdr,
      isActive: executedUnits > 0,
    };
  });

  const addedQty =
    assetMode === 'idx-lot'
      ? Math.round(addedUnits / lotSize)
      : roundTo(addedUnits, cfg.qtyDecimals);
  const addedNetCostIdr = Math.round(
    convertCurrencyAmount(addedNetCostNative, priceCurrency, 'IDR', safeRate)
  );
  const totalUnspentCashIdr = Math.round(
    convertCurrencyAmount(totalUnspentCashNative, priceCurrency, 'IDR', safeRate)
  );

  const totalUnits = currentUnits + addedUnits;
  const totalQty =
    assetMode === 'idx-lot'
      ? Math.round(totalUnits / lotSize)
      : roundTo(totalUnits, cfg.qtyDecimals);

  const totalGrossCostNative = currentCostNative + addedGrossCostNative;
  const totalNetCostNative = currentCostNative + addedNetCostNative;
  const totalEffectiveCostNative = feeEnabled
    ? totalNetCostNative
    : totalGrossCostNative;
  const totalEffectiveCostIdr = Math.round(
    convertCurrencyAmount(totalEffectiveCostNative, priceCurrency, 'IDR', safeRate)
  );

  const newAvgPriceGross = totalUnits > 0 ? totalGrossCostNative / totalUnits : 0;
  const newAvgPriceNet = totalUnits > 0 ? totalNetCostNative / totalUnits : 0;
  const effectiveAvgPrice = feeEnabled ? newAvgPriceNet : newAvgPriceGross;

  const avgPriceChange =
    currentUnits > 0 && totalUnits > 0 ? effectiveAvgPrice - safeCurrentAvg : 0;
  const avgPriceChangePercent =
    currentUnits > 0 && safeCurrentAvg > 0 && totalUnits > 0
      ? (avgPriceChange / safeCurrentAvg) * 100
      : 0;

  const beforeMarketValueNative = currentUnits * safeSpot;
  const beforePnlNative = beforeMarketValueNative - currentCostNative;
  const beforePnlIdr = Math.round(
    convertCurrencyAmount(beforePnlNative, priceCurrency, 'IDR', safeRate)
  );
  const beforePnlPercent =
    currentCostNative > 0 ? (beforePnlNative / currentCostNative) * 100 : 0;
  const beforeBreakevenGainPercent =
    safeSpot > 0 && safeCurrentAvg > safeSpot
      ? ((safeCurrentAvg - safeSpot) / safeSpot) * 100
      : 0;

  const afterMarketValueNative = totalUnits * safeSpot;
  const afterPnlNative = afterMarketValueNative - totalEffectiveCostNative;
  const afterPnlIdr = Math.round(
    convertCurrencyAmount(afterPnlNative, priceCurrency, 'IDR', safeRate)
  );
  const afterPnlPercent =
    totalEffectiveCostNative > 0
      ? (afterPnlNative / totalEffectiveCostNative) * 100
      : 0;
  const afterBreakevenGainPercent =
    safeSpot > 0 && effectiveAvgPrice > safeSpot
      ? ((effectiveAvgPrice - safeSpot) / safeSpot) * 100
      : 0;

  return {
    assetMode,
    lotSize,
    priceCurrency,
    currentQty: safeCurrentQty,
    currentUnits,
    currentAvgPrice: safeCurrentAvg,
    currentCostNative,
    currentCostIdr,
    addedQty,
    addedUnits,
    addedGrossCostNative,
    addedFeeCostNative,
    addedNetCostNative,
    addedNetCostIdr,
    totalUnspentCashNative,
    totalUnspentCashIdr,
    totalQty,
    totalUnits,
    totalGrossCostNative,
    totalNetCostNative,
    totalEffectiveCostNative,
    totalEffectiveCostIdr,
    newAvgPriceGross,
    newAvgPriceNet,
    effectiveAvgPrice,
    avgPriceChange,
    avgPriceChangePercent,
    spotPrice: safeSpot,
    beforeMarketValueNative,
    beforePnlNative,
    beforePnlIdr,
    beforePnlPercent,
    beforeBreakevenGainPercent,
    afterMarketValueNative,
    afterPnlNative,
    afterPnlIdr,
    afterPnlPercent,
    afterBreakevenGainPercent,
    tranches: computedTranches,
  };
}

export interface SolveTargetAverageParams {
  assetMode: AvgCalcAssetMode;
  priceCurrency: CurrencyCode;
  currentQty: number;
  currentAvgPrice: number;
  spotPrice: number;
  plannedBuyPrice: number;
  targetAvgPrice: number;
  feeEnabled: boolean;
  buyFeePercent: number;
  usdIdrRate: number;
}

/**
 * Reverse Target Average Solver:
 * Solves U_add = U_0 * (A_0 - T) / (T - P_b * (1 + fee))
 * Supports both averaging down and averaging up, optional buy fee, and
 * IHSG integer Ceil / Floor whole-lot outputs.
 */
export function solveTargetAveragePosition(
  params: SolveTargetAverageParams
): TargetAverageSolverResult {
  const {
    assetMode,
    priceCurrency,
    currentQty,
    currentAvgPrice,
    spotPrice,
    plannedBuyPrice,
    targetAvgPrice,
    feeEnabled,
    buyFeePercent,
    usdIdrRate,
  } = params;

  const cfg = AVG_CALC_MODE_CONFIG[assetMode];
  const lotSize = cfg.lotSize;
  const safeRate = Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  const feeRate = feeEnabled
    ? Math.max(0, Number.isFinite(buyFeePercent) ? buyFeePercent : 0) / 100
    : 0;

  const safeCurrentQty =
    assetMode === 'idx-lot'
      ? Math.max(0, Math.floor(Number.isFinite(currentQty) ? currentQty : 0))
      : Math.max(0, Number.isFinite(currentQty) ? currentQty : 0);
  const currentUnits = safeCurrentQty * lotSize;
  const safeCurrentAvg = Math.max(
    0,
    Number.isFinite(currentAvgPrice) ? currentAvgPrice : 0
  );
  const safeSpot = Math.max(0, Number.isFinite(spotPrice) ? spotPrice : 0);
  const safeBuyPrice = Math.max(
    0,
    Number.isFinite(plannedBuyPrice) ? plannedBuyPrice : 0
  );
  const safeTargetAvg = Math.max(
    0,
    Number.isFinite(targetAvgPrice) ? targetAvgPrice : 0
  );
  const effectiveBuyPrice = safeBuyPrice * (1 + feeRate);

  if (currentUnits <= 0 || safeCurrentAvg <= 0) {
    return {
      status: 'missing-current',
      message: 'Isi jumlah posisi & harga rata-rata saat ini terlebih dahulu.',
      direction: 'neutral',
      effectiveBuyPrice,
      exactQty: 0,
      exactUnits: 0,
    };
  }

  if (safeBuyPrice <= 0 || safeTargetAvg <= 0) {
    return {
      status: 'invalid-input',
      message: 'Harga rencana beli dan target harga rata-rata harus lebih dari 0.',
      direction: 'neutral',
      effectiveBuyPrice,
      exactQty: 0,
      exactUnits: 0,
    };
  }

  if (Math.abs(safeTargetAvg - safeCurrentAvg) < 1e-9) {
    return {
      status: 'already-met',
      message: 'Target harga rata-rata sudah sama dengan rata-rata Anda saat ini.',
      direction: 'neutral',
      effectiveBuyPrice,
      exactQty: 0,
      exactUnits: 0,
    };
  }

  if (Math.abs(effectiveBuyPrice - safeCurrentAvg) < 1e-9) {
    return {
      status: 'unreachable',
      message:
        'Harga beli efektif sama dengan rata-rata saat ini sehingga tidak dapat mengubah harga rata-rata.',
      direction: 'neutral',
      effectiveBuyPrice,
      exactQty: 0,
      exactUnits: 0,
    };
  }

  const isAverageDown = effectiveBuyPrice < safeCurrentAvg;
  const direction = isAverageDown ? 'average-down' : 'average-up';

  if (isAverageDown) {
    if (safeTargetAvg > safeCurrentAvg) {
      return {
        status: 'wrong-direction',
        message:
          'Harga rencana beli lebih rendah daripada rata-rata saat ini (average down), sehingga target rata-rata harus di bawah rata-rata saat ini.',
        direction,
        effectiveBuyPrice,
        exactQty: 0,
        exactUnits: 0,
      };
    }
    if (safeTargetAvg <= effectiveBuyPrice) {
      const feeBlocked = feeEnabled && safeTargetAvg > safeBuyPrice;
      return {
        status: 'unreachable',
        message: feeBlocked
          ? `Setelah ditambah fee beli ${buyFeePercent}%, harga efektif beli menjadi lebih tinggi daripada target rata-rata sehingga target tidak mungkin tercapai secara matematis.`
          : 'Target rata-rata tidak dapat lebih rendah atau sama dengan harga rencana beli (karena Anda masih memegang posisi lama).',
        direction,
        effectiveBuyPrice,
        exactQty: 0,
        exactUnits: 0,
      };
    }
  } else {
    if (safeTargetAvg < safeCurrentAvg) {
      return {
        status: 'wrong-direction',
        message:
          'Harga rencana beli lebih tinggi daripada rata-rata saat ini (average up), sehingga target rata-rata harus di atas rata-rata saat ini.',
        direction,
        effectiveBuyPrice,
        exactQty: 0,
        exactUnits: 0,
      };
    }
    if (safeTargetAvg >= effectiveBuyPrice) {
      return {
        status: 'unreachable',
        message:
          'Target rata-rata (average up) tidak dapat menyentuh atau melampaui harga beli baru.',
        direction,
        effectiveBuyPrice,
        exactQty: 0,
        exactUnits: 0,
      };
    }
  }

  const exactUnits =
    (currentUnits * (safeCurrentAvg - safeTargetAvg)) /
    (safeTargetAvg - effectiveBuyPrice);
  const exactQty = exactUnits / lotSize;
  const currentCostNative = currentUnits * safeCurrentAvg;

  const buildOption = (qtyVal: number): TargetAverageOption => {
    const units = qtyVal * lotSize;
    const grossCostNative = units * safeBuyPrice;
    const feeCostNative = grossCostNative * feeRate;
    const netCostNative = grossCostNative + feeCostNative;
    const netCostIdr = Math.round(
      convertCurrencyAmount(netCostNative, priceCurrency, 'IDR', safeRate)
    );
    const totalUnits = currentUnits + units;
    const totalQty =
      assetMode === 'idx-lot'
        ? Math.round(totalUnits / lotSize)
        : roundTo(totalUnits, cfg.qtyDecimals);
    const totalEffectiveCostNative =
      currentCostNative + (feeEnabled ? netCostNative : grossCostNative);
    const totalEffectiveCostIdr = Math.round(
      convertCurrencyAmount(
        totalEffectiveCostNative,
        priceCurrency,
        'IDR',
        safeRate
      )
    );
    const resultingAvgPrice =
      totalUnits > 0 ? totalEffectiveCostNative / totalUnits : 0;
    const afterMarketValueNative = totalUnits * safeSpot;
    const afterPnlNative = afterMarketValueNative - totalEffectiveCostNative;
    const afterPnlIdr = Math.round(
      convertCurrencyAmount(afterPnlNative, priceCurrency, 'IDR', safeRate)
    );
    const afterPnlPercent =
      totalEffectiveCostNative > 0
        ? (afterPnlNative / totalEffectiveCostNative) * 100
        : 0;
    const afterBreakevenGainPercent =
      safeSpot > 0 && resultingAvgPrice > safeSpot
        ? ((resultingAvgPrice - safeSpot) / safeSpot) * 100
        : 0;

    return {
      qty: qtyVal,
      units,
      grossCostNative,
      feeCostNative,
      netCostNative,
      netCostIdr,
      resultingAvgPrice,
      totalQty,
      totalUnits,
      totalEffectiveCostNative,
      totalEffectiveCostIdr,
      afterPnlNative,
      afterPnlIdr,
      afterPnlPercent,
      afterBreakevenGainPercent,
    };
  };

  if (assetMode === 'idx-lot') {
    const ceilLots = Math.max(1, Math.ceil(exactQty - 1e-9));
    const floorLots = Math.floor(exactQty + 1e-9);
    const recommended = buildOption(ceilLots);
    const alternativeFloor =
      floorLots > 0 && floorLots < ceilLots ? buildOption(floorLots) : undefined;

    return {
      status: 'ok',
      message: 'Target rata-rata dapat dicapai.',
      direction,
      effectiveBuyPrice,
      exactQty,
      exactUnits,
      recommended,
      alternativeFloor,
    };
  }

  const minUnit = 10 ** -cfg.qtyDecimals;
  const roundedQty = Math.max(minUnit, roundTo(exactQty, cfg.qtyDecimals));
  return {
    status: 'ok',
    message: 'Target rata-rata dapat dicapai.',
    direction,
    effectiveBuyPrice,
    exactQty,
    exactUnits,
    recommended: buildOption(roundedQty),
  };
}

/**
 * Builds an atomic HoldingEntry patch to write the simulated/calculated position
 * back into the Rebalancer & Wealth & P&L tracker.
 */
export function buildHoldingPatchFromAverageResult(params: {
  asset: AssetDefinition;
  totalUnits: number;
  effectiveAvgPriceInCalcCurrency: number;
  totalEffectiveCostIdr: number;
  spotPriceInCalcCurrency: number;
  calcPriceCurrency: CurrencyCode;
  usdIdrRate: number;
}): Partial<HoldingEntry> {
  const {
    asset,
    totalUnits,
    effectiveAvgPriceInCalcCurrency,
    totalEffectiveCostIdr,
    spotPriceInCalcCurrency,
    calcPriceCurrency,
    usdIdrRate,
  } = params;

  const safeRate = Number.isFinite(usdIdrRate) && usdIdrRate > 0 ? usdIdrRate : 1;
  const spotInAssetCurr = convertCurrencyAmount(
    spotPriceInCalcCurrency,
    calcPriceCurrency,
    asset.currency,
    safeRate
  );
  const avgInAssetCurr = convertCurrencyAmount(
    effectiveAvgPriceInCalcCurrency,
    calcPriceCurrency,
    asset.currency,
    safeRate
  );

  const normalizedUnits =
    asset.lotSize === 100
      ? Math.max(0, Math.round(totalUnits))
      : roundTo(Math.max(0, totalUnits), asset.category === 'crypto' ? 8 : 4);

  const spotPriceIdr = convertCurrencyAmount(
    spotInAssetCurr,
    asset.currency,
    'IDR',
    safeRate
  );

  const formattedSpot =
    asset.currency === 'IDR'
      ? roundToIdxTick(spotInAssetCurr, 'nearest') || Math.round(spotInAssetCurr)
      : roundTo(spotInAssetCurr, spotInAssetCurr < 10 ? 4 : 2);

  const formattedAvg =
    asset.currency === 'IDR'
      ? Math.round(avgInAssetCurr)
      : roundTo(avgInAssetCurr, asset.category === 'crypto' ? 4 : 2);

  return {
    units: normalizedUnits,
    currentPrice: Math.max(0.000001, formattedSpot),
    currentValueIdr: Math.max(0, Math.round(normalizedUnits * spotPriceIdr)),
    avgBuyPrice: formattedAvg > 0 ? formattedAvg : undefined,
    costBasisIdr: Math.max(0, Math.round(totalEffectiveCostIdr)),
    shockPercent: 0,
  };
}
