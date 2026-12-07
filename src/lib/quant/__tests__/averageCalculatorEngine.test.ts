import { describe, it, expect } from 'vitest';
import { CORE_AND_EXPANDED_ASSETS } from '../../../data/presets';
import { HoldingEntry } from '../types';
import {
  AVG_CALC_MODE_CONFIG,
  buildHoldingPatchFromAverageResult,
  calculateMultiTrancheAverage,
  convertCurrencyAmount,
  extractInitialPositionFromHolding,
  getAssetAvgCalcMode,
  solveTargetAveragePosition,
} from '../averageCalculatorEngine';

const bbca = CORE_AND_EXPANDED_ASSETS.find((a) => a.id === 'BBCA')!;
const spy = CORE_AND_EXPANDED_ASSETS.find((a) => a.id === 'SPY')!;
const btc = CORE_AND_EXPANDED_ASSETS.find((a) => a.id === 'BTC')!;
const rdpt = CORE_AND_EXPANDED_ASSETS.find((a) => a.id === 'RDPT')!;

describe('Average Calculator Quant Engine', () => {
  it('maps asset definitions to the correct calculator instrument modes and defaults', () => {
    expect(getAssetAvgCalcMode(bbca)).toBe('idx-lot');
    expect(getAssetAvgCalcMode(spy)).toBe('us-equity');
    expect(getAssetAvgCalcMode(btc)).toBe('crypto');

    expect(AVG_CALC_MODE_CONFIG['idx-lot'].lotSize).toBe(100);
    expect(AVG_CALC_MODE_CONFIG['idx-lot'].defaultBuyFeePercent).toBe(0.15);
    expect(AVG_CALC_MODE_CONFIG['us-equity'].qtyDecimals).toBe(4);
    expect(AVG_CALC_MODE_CONFIG['us-equity'].defaultBuyFeePercent).toBe(0.1);
    expect(AVG_CALC_MODE_CONFIG.crypto.qtyDecimals).toBe(8);
    expect(AVG_CALC_MODE_CONFIG.crypto.allowPriceCurrencyToggle).toBe(true);
  });

  it('converts currency amounts cleanly between IDR and USD', () => {
    expect(convertCurrencyAmount(100, 'USD', 'IDR', 16_000)).toBe(1_600_000);
    expect(convertCurrencyAmount(1_600_000, 'IDR', 'USD', 16_000)).toBe(100);
    expect(convertCurrencyAmount(500, 'IDR', 'IDR', 16_000)).toBe(500);
  });

  describe('IHSG (idx-lot) Multi-Tranche Simulator', () => {
    it('calculates integer-lot weighted average, skips disabled tranches, and preserves Before/After Floating P&L and Breakeven Rally %', () => {
      const noFeeResult = calculateMultiTrancheAverage({
        assetMode: 'idx-lot',
        priceCurrency: 'IDR',
        entryMode: 'qty',
        currentQty: 10, // 1,000 shares
        currentAvgPrice: 10_000,
        spotPrice: 8_500,
        usdIdrRate: 16_000,
        feeEnabled: false,
        buyFeePercent: 0.15,
        tranches: [
          {
            id: 't1',
            label: 'Support 1',
            quantity: 10,
            price: 8_000,
            cashBudget: 0,
            cashCurrency: 'IDR',
            enabled: true,
          },
          {
            id: 't2',
            label: 'Skipped',
            quantity: 20,
            price: 7_500,
            cashBudget: 0,
            cashCurrency: 'IDR',
            enabled: false,
          },
          {
            id: 't3',
            label: 'Support 2',
            quantity: 5,
            price: 7_000,
            cashBudget: 0,
            cashCurrency: 'IDR',
            enabled: true,
          },
        ],
      });

      expect(noFeeResult.currentQty).toBe(10);
      expect(noFeeResult.currentUnits).toBe(1_000);
      expect(noFeeResult.currentCostNative).toBe(10_000_000);

      expect(noFeeResult.addedQty).toBe(15);
      expect(noFeeResult.addedUnits).toBe(1_500);
      expect(noFeeResult.addedGrossCostNative).toBe(11_500_000);
      expect(noFeeResult.addedFeeCostNative).toBe(0);
      expect(noFeeResult.totalQty).toBe(25);
      expect(noFeeResult.totalUnits).toBe(2_500);
      expect(noFeeResult.effectiveAvgPrice).toBeCloseTo(8_600, 6);

      // Before vs After Floating P&L & Breakeven Rally %
      expect(noFeeResult.beforePnlNative).toBe(-1_500_000);
      expect(noFeeResult.beforePnlPercent).toBeCloseTo(-15, 6);
      expect(noFeeResult.beforeBreakevenGainPercent).toBeCloseTo(
        ((10_000 - 8_500) / 8_500) * 100,
        6
      );

      expect(noFeeResult.afterMarketValueNative).toBe(21_250_000);
      expect(noFeeResult.afterPnlNative).toBe(-250_000);
      expect(noFeeResult.afterBreakevenGainPercent).toBeCloseTo(
        ((8_600 - 8_500) / 8_500) * 100,
        6
      );
      expect(noFeeResult.afterBreakevenGainPercent).toBeLessThan(
        noFeeResult.beforeBreakevenGainPercent
      );
      expect(noFeeResult.tranches[1].isActive).toBe(false);
    });

    it('applies 0.15% broker buy fee strictly to NEW planned tranches (never existing holdings)', () => {
      const feeResult = calculateMultiTrancheAverage({
        assetMode: 'idx-lot',
        priceCurrency: 'IDR',
        entryMode: 'qty',
        currentQty: 10, // 1,000 shares @ Rp 10,000 -> Rp 10,000,000 untouched
        currentAvgPrice: 10_000,
        spotPrice: 8_500,
        usdIdrRate: 16_000,
        feeEnabled: true,
        buyFeePercent: 0.15,
        tranches: [
          {
            id: 't1',
            quantity: 10,
            price: 8_000,
            cashBudget: 0,
            cashCurrency: 'IDR',
            enabled: true,
          },
          {
            id: 't2',
            quantity: 5,
            price: 7_000,
            cashBudget: 0,
            cashCurrency: 'IDR',
            enabled: true,
          },
        ],
      });

      expect(feeResult.currentCostNative).toBe(10_000_000);
      expect(feeResult.addedGrossCostNative).toBe(11_500_000);
      expect(feeResult.addedFeeCostNative).toBeCloseTo(17_250, 6);
      expect(feeResult.addedNetCostNative).toBeCloseTo(11_517_250, 6);
      expect(feeResult.totalGrossCostNative).toBe(21_500_000);
      expect(feeResult.totalNetCostNative).toBeCloseTo(21_517_250, 6);
      expect(feeResult.newAvgPriceGross).toBeCloseTo(8_600, 6);
      expect(feeResult.newAvgPriceNet).toBeCloseTo(8_606.9, 6);
      expect(feeResult.effectiveAvgPrice).toBeCloseTo(8_606.9, 6);
    });

    it('floors whole IDX lots in By Cash (Rp) mode and tracks unspent cash remainder cleanly', () => {
      const cashResult = calculateMultiTrancheAverage({
        assetMode: 'idx-lot',
        priceCurrency: 'IDR',
        entryMode: 'cash',
        currentQty: 0,
        currentAvgPrice: 0,
        spotPrice: 8_500,
        usdIdrRate: 16_000,
        feeEnabled: true,
        buyFeePercent: 0.15,
        tranches: [
          {
            id: 't1',
            quantity: 0,
            price: 8_500,
            cashBudget: 5_000_000,
            cashCurrency: 'IDR',
            enabled: true,
          },
        ],
      });

      // Cost per lot net = 8500 * 100 * 1.0015 = 851,275 -> floor(5,000,000 / 851,275) = 5 lots
      expect(cashResult.addedQty).toBe(5);
      expect(cashResult.addedUnits).toBe(500);
      expect(cashResult.addedGrossCostNative).toBe(4_250_000);
      expect(cashResult.addedFeeCostNative).toBeCloseTo(6_375, 6);
      expect(cashResult.addedNetCostNative).toBeCloseTo(4_256_375, 6);
      expect(cashResult.totalUnspentCashNative).toBeCloseTo(743_625, 6);
      expect(cashResult.totalUnspentCashIdr).toBe(743_625);
    });
  });

  describe('US Equity (SPY) and Crypto (BTC) Fractional & Cross-Currency Flows', () => {
    it('supports 4-decimal fractional shares in By Qty and By Cash for US stocks/ETFs', () => {
      const qtyResult = calculateMultiTrancheAverage({
        assetMode: 'us-equity',
        priceCurrency: 'USD',
        entryMode: 'qty',
        currentQty: 2.5,
        currentAvgPrice: 600,
        spotPrice: 550,
        usdIdrRate: 16_000,
        feeEnabled: false,
        buyFeePercent: 0.1,
        tranches: [
          {
            id: 't1',
            quantity: 1.12349,
            price: 550,
            cashBudget: 0,
            cashCurrency: 'USD',
            enabled: true,
          },
        ],
      });

      expect(qtyResult.addedQty).toBe(1.1235);
      expect(qtyResult.totalQty).toBe(3.6235);
      expect(qtyResult.effectiveAvgPrice).toBeCloseTo(
        (2.5 * 600 + 1.1235 * 550) / 3.6235,
        6
      );

      const cashResult = calculateMultiTrancheAverage({
        assetMode: 'us-equity',
        priceCurrency: 'USD',
        entryMode: 'cash',
        currentQty: 0,
        currentAvgPrice: 0,
        spotPrice: 550,
        usdIdrRate: 16_000,
        feeEnabled: true,
        buyFeePercent: 0.1,
        tranches: [
          {
            id: 't1',
            quantity: 0,
            price: 550,
            cashBudget: 1_000,
            cashCurrency: 'USD',
            enabled: true,
          },
        ],
      });

      // roundTo(1000 / (550 * 1.001), 4) = 1.8164
      expect(cashResult.addedQty).toBe(1.8164);
      expect(cashResult.totalUnspentCashNative).toBe(0);
    });

    it('supports 8-decimal Crypto precision with cross-currency IDR cash budget buying USD BTC and direct IDR quote mode', () => {
      const crossCurrencyResult = calculateMultiTrancheAverage({
        assetMode: 'crypto',
        priceCurrency: 'USD',
        entryMode: 'cash',
        currentQty: 0.1,
        currentAvgPrice: 90_000,
        spotPrice: 80_000,
        usdIdrRate: 16_000,
        feeEnabled: false,
        buyFeePercent: 0.15,
        tranches: [
          {
            id: 't1',
            quantity: 0,
            price: 80_000,
            cashBudget: 16_000_000, // Rp 16M == $1,000 at 16,000 FX
            cashCurrency: 'IDR',
            enabled: true,
          },
        ],
      });

      expect(crossCurrencyResult.addedQty).toBe(0.0125);
      expect(crossCurrencyResult.totalQty).toBe(0.1125);
      expect(crossCurrencyResult.effectiveAvgPrice).toBeCloseTo(10_000 / 0.1125, 6);

      const idrQuoteResult = calculateMultiTrancheAverage({
        assetMode: 'crypto',
        priceCurrency: 'IDR',
        entryMode: 'cash',
        currentQty: 0,
        currentAvgPrice: 0,
        spotPrice: 1_440_000_000,
        usdIdrRate: 16_000,
        feeEnabled: true,
        buyFeePercent: 0.15,
        tranches: [
          {
            id: 't1',
            quantity: 0,
            price: 1_440_000_000,
            cashBudget: 36_000_000,
            cashCurrency: 'IDR',
            enabled: true,
          },
        ],
      });

      // roundTo(36_000_000 / (1_440_000_000 * 1.0015), 8) = 0.02496256
      expect(idrQuoteResult.addedQty).toBe(0.02496256);
    });
  });

  describe('Reverse Target Average Solver', () => {
    it('solves averaging down with Ceil & Floor whole lots for IHSG (without and with buy fee)', () => {
      const noFee = solveTargetAveragePosition({
        assetMode: 'idx-lot',
        priceCurrency: 'IDR',
        currentQty: 10,
        currentAvgPrice: 10_000,
        spotPrice: 8_000,
        plannedBuyPrice: 8_000,
        targetAvgPrice: 8_600,
        feeEnabled: false,
        buyFeePercent: 0.15,
        usdIdrRate: 16_000,
      });

      expect(noFee.status).toBe('ok');
      expect(noFee.direction).toBe('average-down');
      expect(noFee.exactQty).toBeCloseTo(23.333333, 4);
      expect(noFee.recommended?.qty).toBe(24);
      expect(noFee.recommended?.resultingAvgPrice).toBeLessThanOrEqual(8_600);
      expect(noFee.alternativeFloor?.qty).toBe(23);
      expect(noFee.alternativeFloor?.resultingAvgPrice).toBeGreaterThan(8_600);

      const withFee = solveTargetAveragePosition({
        assetMode: 'idx-lot',
        priceCurrency: 'IDR',
        currentQty: 10,
        currentAvgPrice: 10_000,
        spotPrice: 8_000,
        plannedBuyPrice: 8_000,
        targetAvgPrice: 8_600,
        feeEnabled: true,
        buyFeePercent: 0.15,
        usdIdrRate: 16_000,
      });

      expect(withFee.status).toBe('ok');
      expect(withFee.effectiveBuyPrice).toBeCloseTo(8_012, 6);
      // 1000 * (10000 - 8600) / (8600 - 8012) = 2380.95238 shares => 23.80952 lots
      expect(withFee.exactQty).toBeCloseTo(23.809524, 4);
      expect(withFee.recommended?.qty).toBe(24);
      expect(withFee.alternativeFloor?.qty).toBe(23);
    });

    it('solves averaging up accurately for US / Crypto fractional assets', () => {
      const avgUp = solveTargetAveragePosition({
        assetMode: 'us-equity',
        priceCurrency: 'USD',
        currentQty: 10,
        currentAvgPrice: 100,
        spotPrice: 120,
        plannedBuyPrice: 120,
        targetAvgPrice: 110,
        feeEnabled: false,
        buyFeePercent: 0.1,
        usdIdrRate: 16_000,
      });

      expect(avgUp.status).toBe('ok');
      expect(avgUp.direction).toBe('average-up');
      expect(avgUp.exactQty).toBeCloseTo(10, 6);
      expect(avgUp.recommended?.qty).toBe(10);
      expect(avgUp.recommended?.resultingAvgPrice).toBeCloseTo(110, 6);
    });

    it('enforces all mathematical validation & unreachable guards including fee-induced unreachable targets', () => {
      expect(
        solveTargetAveragePosition({
          assetMode: 'idx-lot',
          priceCurrency: 'IDR',
          currentQty: 0,
          currentAvgPrice: 10_000,
          spotPrice: 8_000,
          plannedBuyPrice: 8_000,
          targetAvgPrice: 8_500,
          feeEnabled: false,
          buyFeePercent: 0.15,
          usdIdrRate: 16_000,
        }).status
      ).toBe('missing-current');

      expect(
        solveTargetAveragePosition({
          assetMode: 'idx-lot',
          priceCurrency: 'IDR',
          currentQty: 10,
          currentAvgPrice: 10_000,
          spotPrice: 8_000,
          plannedBuyPrice: 0,
          targetAvgPrice: 8_500,
          feeEnabled: false,
          buyFeePercent: 0.15,
          usdIdrRate: 16_000,
        }).status
      ).toBe('invalid-input');

      expect(
        solveTargetAveragePosition({
          assetMode: 'idx-lot',
          priceCurrency: 'IDR',
          currentQty: 10,
          currentAvgPrice: 10_000,
          spotPrice: 8_000,
          plannedBuyPrice: 8_000,
          targetAvgPrice: 10_000,
          feeEnabled: false,
          buyFeePercent: 0.15,
          usdIdrRate: 16_000,
        }).status
      ).toBe('already-met');

      expect(
        solveTargetAveragePosition({
          assetMode: 'idx-lot',
          priceCurrency: 'IDR',
          currentQty: 10,
          currentAvgPrice: 10_000,
          spotPrice: 8_000,
          plannedBuyPrice: 8_000,
          targetAvgPrice: 10_500,
          feeEnabled: false,
          buyFeePercent: 0.15,
          usdIdrRate: 16_000,
        }).status
      ).toBe('wrong-direction');

      expect(
        solveTargetAveragePosition({
          assetMode: 'idx-lot',
          priceCurrency: 'IDR',
          currentQty: 10,
          currentAvgPrice: 10_000,
          spotPrice: 11_000,
          plannedBuyPrice: 11_000,
          targetAvgPrice: 9_500,
          feeEnabled: false,
          buyFeePercent: 0.15,
          usdIdrRate: 16_000,
        }).status
      ).toBe('wrong-direction');

      expect(
        solveTargetAveragePosition({
          assetMode: 'idx-lot',
          priceCurrency: 'IDR',
          currentQty: 10,
          currentAvgPrice: 10_000,
          spotPrice: 8_000,
          plannedBuyPrice: 8_000,
          targetAvgPrice: 7_900,
          feeEnabled: false,
          buyFeePercent: 0.15,
          usdIdrRate: 16_000,
        }).status
      ).toBe('unreachable');

      // Fee-induced unreachable: plannedBuyPrice 8,000 + 0.15% = 8,012 > targetAvgPrice 8,005
      const feeBlocked = solveTargetAveragePosition({
        assetMode: 'idx-lot',
        priceCurrency: 'IDR',
        currentQty: 10,
        currentAvgPrice: 10_000,
        spotPrice: 8_000,
        plannedBuyPrice: 8_000,
        targetAvgPrice: 8_005,
        feeEnabled: true,
        buyFeePercent: 0.15,
        usdIdrRate: 16_000,
      });
      expect(feeBlocked.status).toBe('unreachable');
      expect(feeBlocked.message).toContain('0.15%');
    });
  });

  describe('Rebalancer Holding Load & Patch Bridge', () => {
    it('extracts initial position with strict precedence: avgBuyPrice > derived costBasisIdr > spotPrice', () => {
      const baseHolding: HoldingEntry = {
        assetId: 'BBCA',
        units: 1_000,
        currentPrice: 8_500,
        currentValueIdr: 8_500_000,
        avgBuyPrice: 9_800,
        costBasisIdr: 12_000_000, // ignored when avgBuyPrice is explicitly present
        shockPercent: 0,
      };

      const withExplicitAvg = extractInitialPositionFromHolding({
        asset: bbca,
        holding: baseHolding,
        inputMode: 'units',
        usdIdrRate: 16_000,
      });
      expect(withExplicitAvg.currentQty).toBe(10);
      expect(withExplicitAvg.currentUnits).toBe(1_000);
      expect(withExplicitAvg.currentAvgPrice).toBe(9_800);

      const withDerivedCostBasis = extractInitialPositionFromHolding({
        asset: bbca,
        holding: {
          ...baseHolding,
          avgBuyPrice: undefined,
          costBasisIdr: 9_500_000,
        },
        inputMode: 'units',
        usdIdrRate: 16_000,
      });
      expect(withDerivedCostBasis.currentAvgPrice).toBe(9_500);

      const fallbackToSpot = extractInitialPositionFromHolding({
        asset: bbca,
        holding: {
          ...baseHolding,
          avgBuyPrice: undefined,
          costBasisIdr: undefined,
        },
        inputMode: 'units',
        usdIdrRate: 16_000,
      });
      expect(fallbackToSpot.currentAvgPrice).toBe(8_500);

      const nominalAsset = extractInitialPositionFromHolding({
        asset: rdpt,
        holding: {
          assetId: 'RDPT',
          units: 10_000_000,
          currentPrice: 1,
          currentValueIdr: 10_000_000,
          shockPercent: 0,
        },
        inputMode: 'nominal',
        usdIdrRate: 16_000,
      });
      expect(nominalAsset.currentQty).toBe(0);
    });

    it('builds a clean HoldingEntry patch without isNominalOnly so App.handleUpdateHolding preserves units, price, and cost basis', () => {
      const patch = buildHoldingPatchFromAverageResult({
        asset: btc,
        totalUnits: 0.25,
        effectiveAvgPriceInCalcCurrency: 1_280_000_000, // e.g. calculated in IDR quote mode
        totalEffectiveCostIdr: 320_000_000,
        spotPriceInCalcCurrency: 1_440_000_000, // IDR spot -> $90,000 USD at 16,000 FX
        calcPriceCurrency: 'IDR',
        usdIdrRate: 16_000,
      });

      expect('isNominalOnly' in patch).toBe(false);
      expect(patch.units).toBe(0.25);
      expect(patch.currentPrice).toBe(90_000);
      expect(patch.currentValueIdr).toBe(360_000_000);
      expect(patch.avgBuyPrice).toBe(80_000);
      expect(patch.costBasisIdr).toBe(320_000_000);
      expect(patch.shockPercent).toBe(0);

      const idxPatch = buildHoldingPatchFromAverageResult({
        asset: bbca,
        totalUnits: 2_500,
        effectiveAvgPriceInCalcCurrency: 8_606.9,
        totalEffectiveCostIdr: 21_517_250,
        spotPriceInCalcCurrency: 8_500,
        calcPriceCurrency: 'IDR',
        usdIdrRate: 16_000,
      });

      expect('isNominalOnly' in idxPatch).toBe(false);
      expect(idxPatch.units).toBe(2_500);
      expect(idxPatch.currentPrice).toBe(8_500);
      expect(idxPatch.currentValueIdr).toBe(21_250_000);
      expect(idxPatch.avgBuyPrice).toBe(8_607);
      expect(idxPatch.costBasisIdr).toBe(21_517_250);
    });
  });
});
