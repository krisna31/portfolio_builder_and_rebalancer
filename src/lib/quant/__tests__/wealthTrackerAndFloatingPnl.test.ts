import { describe, it, expect } from 'vitest';
import { CORE_AND_EXPANDED_ASSETS } from '../../../data/presets';
import { HoldingEntry, RebalanceHistoryEntry } from '../types';
import {
  buildAvgPriceSyncPatch,
  buildCostBasisSyncPatch,
  buildWealthHistorySeries,
  computePortfolioWealthSummary,
  deriveAvgBuyPriceFromCostBasis,
  deriveCostBasisFromFloatingPnl,
  deriveCostBasisIdrFromAvgPrice,
  resolveHistoryEntryWealthMetrics,
  resolveHoldingCostBasisAndPnl,
} from '../wealthTracker';
import {
  applyRebalanceUndo,
  buildRebalanceCommitResult,
  calculateRebalancePlan,
} from '../rebalancerEngine';
import { parseBackupPayload } from '../textDataParser';

const rdpt = CORE_AND_EXPANDED_ASSETS.find((a) => a.id === 'RDPT')!;
const bbca = CORE_AND_EXPANDED_ASSETS.find((a) => a.id === 'BBCA')!;
const spy = CORE_AND_EXPANDED_ASSETS.find((a) => a.id === 'SPY')!;
const btc = CORE_AND_EXPANDED_ASSETS.find((a) => a.id === 'BTC')!;

describe('Wealth Tracker & Floating Profit/Loss Engine', () => {
  it('derives cost basis cleanly from current value and signed Floating P&L', () => {
    // Profit +2M on 12M current value => 10M modal
    expect(deriveCostBasisFromFloatingPnl(12_000_000, 2_000_000)).toBe(10_000_000);
    // Loss -2M on 8M current value => 10M modal
    expect(deriveCostBasisFromFloatingPnl(8_000_000, -2_000_000)).toBe(10_000_000);
    // Profit > current value clamps cost basis safely to 0
    expect(deriveCostBasisFromFloatingPnl(5_000_000, 8_000_000)).toBe(0);
    // Zero or non-positive current value returns 0
    expect(deriveCostBasisFromFloatingPnl(0, 1_000_000)).toBe(0);
  });

  it('tracks Floating P&L for nominal-only (RDPT) and auto-recalculates when current value changes', () => {
    const costBasis = deriveCostBasisFromFloatingPnl(31_500_000, 1_500_000);
    expect(costBasis).toBe(30_000_000);

    const month1 = resolveHoldingCostBasisAndPnl({
      asset: rdpt,
      holding: {
        assetId: 'RDPT',
        currentValueIdr: 31_500_000,
        units: 31_500_000,
        currentPrice: 1,
        shockPercent: 0,
        isNominalOnly: true,
        costBasisIdr: costBasis,
      },
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      ignoreAvgBuyPrice: true,
    });

    expect(month1.hasExplicitPnl).toBe(true);
    expect(month1.source).toBe('cost-basis');
    expect(month1.floatingPnlIdr).toBe(1_500_000);
    expect(month1.floatingPnlPercent).toBe(5);

    // Next month value rises to 33M with same anchored costBasisIdr => P&L auto-updates to +3M (+10%)
    const month2 = resolveHoldingCostBasisAndPnl({
      asset: rdpt,
      holding: {
        assetId: 'RDPT',
        currentValueIdr: 33_000_000,
        units: 33_000_000,
        currentPrice: 1,
        shockPercent: 0,
        isNominalOnly: true,
        costBasisIdr: costBasis,
      },
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      ignoreAvgBuyPrice: true,
    });

    expect(month2.floatingPnlIdr).toBe(3_000_000);
    expect(month2.floatingPnlPercent).toBe(10);
  });

  it('resolves USD asset P&L in units mode, respects avgBuyPrice fallback, and guards 0 value', () => {
    // 2 units SPY @ $550 at Rp 18,000/$ = Rp 19,800,000, with +$100 (+Rp 1,800,000) profit => 18M modal
    const spyCost = deriveCostBasisFromFloatingPnl(19_800_000, 1_800_000);
    const spyRes = resolveHoldingCostBasisAndPnl({
      asset: spy,
      holding: {
        assetId: 'SPY',
        currentValueIdr: 19_800_000,
        units: 2,
        currentPrice: 550,
        shockPercent: 0,
        costBasisIdr: spyCost,
      },
      inputMode: 'units',
      usdIdrRate: 18_000,
      ignoreAvgBuyPrice: true,
    });

    expect(spyRes.currentValueIdr).toBe(19_800_000);
    expect(spyRes.costBasisIdr).toBe(18_000_000);
    expect(spyRes.floatingPnlIdr).toBe(1_800_000);
    expect(spyRes.floatingPnlPercent).toBe(10);

    // avgBuyPrice fallback when costBasisIdr is undefined
    const avgRes = resolveHoldingCostBasisAndPnl({
      asset: bbca,
      holding: {
        assetId: 'BBCA',
        currentValueIdr: 10_000_000,
        units: 1_000,
        currentPrice: 10_000,
        avgBuyPrice: 8_000,
        shockPercent: 0,
      },
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      ignoreAvgBuyPrice: false,
    });
    expect(avgRes.hasExplicitPnl).toBe(true);
    expect(avgRes.source).toBe('avg-price');
    expect(avgRes.floatingPnlIdr).toBe(2_000_000);
    expect(avgRes.costBasisIdr).toBe(8_000_000);

    // Zero currentValueIdr guard prevents phantom -100% loss even if stale costBasisIdr exists
    const zeroRes = resolveHoldingCostBasisAndPnl({
      asset: bbca,
      holding: {
        assetId: 'BBCA',
        currentValueIdr: 0,
        units: 0,
        currentPrice: 10_000,
        costBasisIdr: 5_000_000,
        shockPercent: 0,
      },
      inputMode: 'nominal',
      usdIdrRate: 18_000,
    });
    expect(zeroRes.hasExplicitPnl).toBe(false);
    expect(zeroRes.floatingPnlIdr).toBe(0);
    expect(zeroRes.floatingPnlPercent).toBeUndefined();
  });

  it('maintains Net Worth - Modal = Floating P&L invariant with partial asset annotation', () => {
    const holdings: Record<string, HoldingEntry> = {
      RDPT: {
        assetId: 'RDPT',
        currentValueIdr: 33_000_000,
        units: 33_000_000,
        currentPrice: 1,
        costBasisIdr: 30_000_000, // +3M explicit
        shockPercent: 0,
        isNominalOnly: true,
      },
      BBCA: {
        assetId: 'BBCA',
        currentValueIdr: 20_000_000,
        units: 2_000,
        currentPrice: 10_000,
        // no costBasisIdr -> assumed breakeven (20M)
        shockPercent: 0,
      },
    };

    const summary = computePortfolioWealthSummary({
      assets: [rdpt, bbca],
      holdings,
      targetWeights: { RDPT: 50, BBCA: 50 },
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      ignoreAvgBuyPrice: true,
    });

    expect(summary.totalCurrentValueIdr).toBe(53_000_000);
    expect(summary.totalCostBasisIdr).toBe(50_000_000);
    expect(summary.totalFloatingPnlIdr).toBe(3_000_000);
    expect(summary.totalCurrentValueIdr - summary.totalCostBasisIdr).toBe(
      summary.totalFloatingPnlIdr
    );
    expect(summary.totalFloatingPnlPercent).toBe(6);
    expect(summary.trackedAssetCount).toBe(1);
    expect(summary.activeAssetCount).toBe(2);
    expect(summary.hasAnyExplicitPnl).toBe(true);
  });

  it('protects underwater costBasisIdr holdings in selective-profit-trim and keeps pre-shock P&L stable', () => {
    const holdings: Record<string, HoldingEntry> = {
      BBCA: {
        assetId: 'BBCA',
        currentValueIdr: 70_000_000,
        units: 7_000,
        currentPrice: 10_000,
        costBasisIdr: 85_000_000, // -15M floating loss
        shockPercent: -50,
      },
      RDPT: {
        assetId: 'RDPT',
        currentValueIdr: 30_000_000,
        units: 30_000_000,
        currentPrice: 1,
        costBasisIdr: 28_000_000, // +2M floating profit on nominal-only
        shockPercent: 0,
        isNominalOnly: true,
      },
    };

    const plan = calculateRebalancePlan({
      assets: [bbca, rdpt],
      targetWeights: { BBCA: 50, RDPT: 50 },
      holdings,
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      cashInjectionIdr: 0,
      rebalanceMode: 'selective-profit-trim',
      driftThresholdAbsolutePercent: 3,
      ignoreAvgBuyPrice: true,
    });

    const bbcaItem = plan.items.find((i) => i.assetId === 'BBCA')!;
    const rdptItem = plan.items.find((i) => i.assetId === 'RDPT')!;

    // Underwater BBCA must be protected from profit-trimming even when avgBuyPrice is ignored
    expect(bbcaItem.unrealizedGainIdr).toBe(-15_000_000);
    expect(bbcaItem.pnlSource).toBe('cost-basis');
    // Nominal-only RDPT exposes Floating P&L cleanly
    expect(rdptItem.unrealizedGainIdr).toBe(2_000_000);
    expect(rdptItem.costBasisIdr).toBe(28_000_000);
    expect(rdptItem.pnlSource).toBe('cost-basis');

    // Verify with shockPercent = 0: BBCA is overweight (70% vs 50%) yet protected from SELL because it is at a loss
    const unshockedPlan = calculateRebalancePlan({
      assets: [bbca, rdpt],
      targetWeights: { BBCA: 50, RDPT: 50 },
      holdings: {
        ...holdings,
        BBCA: { ...holdings.BBCA, shockPercent: 0 },
      },
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      cashInjectionIdr: 0,
      rebalanceMode: 'selective-profit-trim',
      driftThresholdAbsolutePercent: 3,
      ignoreAvgBuyPrice: true,
    });
    expect(unshockedPlan.items.find((i) => i.assetId === 'BBCA')!.action).toBe('HOLD');
  });

  it('updates costBasisIdr accurately on BUY/SELL/liquidation commits, stamps wealth snapshot, and restores on Undo', () => {
    const initialHoldings: Record<string, HoldingEntry> = {
      BBCA: {
        assetId: 'BBCA',
        currentValueIdr: 60_000_000,
        units: 6_000,
        currentPrice: 10_000,
        costBasisIdr: 48_000_000, // +12M (+25%)
        shockPercent: 0,
      },
      RDPT: {
        assetId: 'RDPT',
        currentValueIdr: 40_000_000,
        units: 40_000_000,
        currentPrice: 1,
        costBasisIdr: 38_000_000, // +2M
        shockPercent: 0,
        isNominalOnly: true,
      },
      BTC: {
        assetId: 'BTC',
        currentValueIdr: 0,
        units: 0,
        currentPrice: 100_000,
        shockPercent: 0,
      },
    };

    const targetWeights = { BBCA: 40, RDPT: 40, BTC: 20 };
    const plan = calculateRebalancePlan({
      assets: [bbca, rdpt, btc],
      targetWeights,
      holdings: initialHoldings,
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      cashInjectionIdr: 0,
      rebalanceMode: 'sell-and-buy',
      driftThresholdAbsolutePercent: 3,
      enableIdxLotRounding: true,
      sweepRemainderToDefensive: true,
    });

    const bbcaOrder = plan.items.find((i) => i.assetId === 'BBCA')!;
    const rdptOrder = plan.items.find((i) => i.assetId === 'RDPT')!;
    const btcOrder = plan.items.find((i) => i.assetId === 'BTC')!;

    expect(bbcaOrder.action).toBe('SELL');
    expect(btcOrder.action).toBe('BUY');

    const commit = buildRebalanceCommitResult({
      allAssets: [bbca, rdpt, btc],
      holdings: initialHoldings,
      plan,
      activeWeights: targetWeights,
      rebalanceHistory: [],
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      rebalanceMode: 'sell-and-buy',
      cashInjectionIdr: 0,
      isFixedBudgetMode: false,
      fixedTotalBudgetIdr: 0,
      hasManualTableEdits: false,
      preserveAvgBuyPrice: true,
      now: new Date('2026-12-01T10:00:00Z'),
    });

    // Partial SELL reduces BBCA cost basis proportionally (retaining ~25% unrealized return on remaining position)
    const sellRatio = Math.abs(bbcaOrder.tradeAmountIdr) / 60_000_000;
    const expectedBbcaCost = Math.round(48_000_000 * (1 - sellRatio));
    expect(commit.nextHoldings.BBCA.costBasisIdr).toBe(expectedBbcaCost);

    // Brand-new BUY on BTC initializes costBasisIdr to executed value since portfolio already tracks P&L
    expect(commit.nextHoldings.BTC.costBasisIdr).toBe(btcOrder.targetValueIdr);

    // RDPT adjustment updates costBasisIdr accordingly
    if (rdptOrder.action === 'BUY') {
      expect(commit.nextHoldings.RDPT.costBasisIdr).toBe(38_000_000 + rdptOrder.tradeAmountIdr);
    }

    // History entry captures totalCostBasisAfterIdr & totalFloatingPnlAfterIdr
    expect(commit.newEntry.totalCostBasisAfterIdr).toBeDefined();
    expect(commit.newEntry.totalFloatingPnlAfterIdr).toBe(
      commit.newEntry.totalValueAfterIdr - commit.newEntry.totalCostBasisAfterIdr!
    );
    expect(commit.newEntry.trackedPnlAssetCount).toBe(3);

    // Undo restores exact prior costBasisIdr
    const undo = applyRebalanceUndo({
      id: commit.newEntry.id,
      rebalanceHistory: [commit.newEntry],
      currentHoldings: commit.nextHoldings,
      currentCashInjectionIdr: commit.leftoverCash,
    });
    expect(undo.found).toBe(true);
    expect(undo.nextHoldings.BBCA.costBasisIdr).toBe(48_000_000);
    expect(undo.nextHoldings.RDPT.costBasisIdr).toBe(38_000_000);
    expect(undo.nextHoldings.BTC.costBasisIdr).toBeUndefined();

    // Full liquidation clears costBasisIdr to undefined
    const fullSellPlan = calculateRebalancePlan({
      assets: [bbca, rdpt],
      targetWeights: { BBCA: 0, RDPT: 100 },
      holdings: {
        BBCA: initialHoldings.BBCA,
        RDPT: initialHoldings.RDPT,
      },
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      cashInjectionIdr: 0,
      rebalanceMode: 'sell-and-buy',
      driftThresholdAbsolutePercent: 3,
      enableIdxLotRounding: true,
      sweepRemainderToDefensive: true,
    });
    const fullLiquidateCommit = buildRebalanceCommitResult({
      allAssets: [bbca, rdpt],
      holdings: {
        BBCA: initialHoldings.BBCA,
        RDPT: initialHoldings.RDPT,
      },
      plan: fullSellPlan,
      activeWeights: { BBCA: 0, RDPT: 100 },
      rebalanceHistory: [],
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      rebalanceMode: 'sell-and-buy',
      cashInjectionIdr: 0,
      isFixedBudgetMode: false,
      fixedTotalBudgetIdr: 0,
      hasManualTableEdits: false,
    });
    expect(fullLiquidateCommit.nextHoldings.BBCA.currentValueIdr).toBe(0);
    expect(fullLiquidateCommit.nextHoldings.BBCA.costBasisIdr).toBeUndefined();
  });

  it('preserves user costBasisIdr on direct table edit commits and handles legacy history entries gracefully', () => {
    const editedHoldings: Record<string, HoldingEntry> = {
      RDPT: {
        assetId: 'RDPT',
        currentValueIdr: 55_000_000,
        units: 55_000_000,
        currentPrice: 1,
        costBasisIdr: 50_000_000,
        shockPercent: 0,
        isNominalOnly: true,
      },
    };
    const plan = calculateRebalancePlan({
      assets: [rdpt],
      targetWeights: { RDPT: 100 },
      holdings: editedHoldings,
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      cashInjectionIdr: 0,
      rebalanceMode: 'buy-only-dca',
      driftThresholdAbsolutePercent: 3,
    });

    const directCommit = buildRebalanceCommitResult({
      allAssets: [rdpt],
      holdings: editedHoldings,
      plan,
      activeWeights: { RDPT: 100 },
      rebalanceHistory: [],
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      rebalanceMode: 'buy-only-dca',
      cashInjectionIdr: 0,
      isFixedBudgetMode: false,
      fixedTotalBudgetIdr: 0,
      hasManualTableEdits: true,
      now: new Date('2026-12-02T10:00:00Z'),
    });

    expect(directCommit.nextHoldings.RDPT.costBasisIdr).toBe(50_000_000);
    expect(directCommit.newEntry.totalValueAfterIdr).toBe(55_000_000);
    expect(directCommit.newEntry.totalCostBasisAfterIdr).toBe(50_000_000);
    expect(directCommit.newEntry.totalFloatingPnlAfterIdr).toBe(5_000_000);
    expect(directCommit.newEntry.floatingPnlPercentAfter).toBe(10);

    // Legacy entry without costBasisIdr never drops Modal to 0
    const legacyEntry: RebalanceHistoryEntry = {
      id: 'reb-legacy-1',
      timestamp: '01 Nov 2026',
      note: 'Legacy Rebalance',
      totalValueBeforeIdr: 40_000_000,
      cashInjectedIdr: 0,
      totalValueAfterIdr: 40_000_000,
      totalBuyIdr: 0,
      totalSellIdr: 0,
      tradesSummary: [],
      weightsAfter: { RDPT: 100 },
    };

    const legacyResolved = resolveHistoryEntryWealthMetrics(legacyEntry, [rdpt], 18_000);
    expect(legacyResolved.hasRecordedPnl).toBe(false);
    expect(legacyResolved.costBasisIdr).toBe(40_000_000);
    expect(legacyResolved.floatingPnlIdr).toBe(0);

    // Series orders oldest -> newest and appends trailing live "Saat Ini" point
    const currentHoldings: Record<string, HoldingEntry> = {
      RDPT: {
        ...editedHoldings.RDPT,
        currentValueIdr: 58_000_000,
        units: 58_000_000,
      },
    };
    const seriesIdr = buildWealthHistorySeries({
      rebalanceHistory: [directCommit.newEntry, legacyEntry], // newest first
      assets: [rdpt],
      currentHoldings,
      inputMode: 'nominal',
      usdIdrRate: 18_000,
      currency: 'IDR',
      ignoreAvgBuyPrice: true,
    });

    expect(seriesIdr).toHaveLength(3);
    expect(seriesIdr[0].id).toBe('reb-legacy-1');
    expect(seriesIdr[0].hasRecordedPnl).toBe(false);
    expect(seriesIdr[1].id).toBe(directCommit.newEntry.id);
    expect(seriesIdr[1].floatingPnlIdr).toBe(5_000_000);
    expect(seriesIdr[2].isLiveCurrent).toBe(true);
    expect(seriesIdr[2].netWorthIdr).toBe(58_000_000);
    expect(seriesIdr[2].costBasisIdr).toBe(50_000_000);
    expect(seriesIdr[2].floatingPnlIdr).toBe(8_000_000);
    expect(seriesIdr[2].floatingPnlDisplay).toBe(8); // Juta Rp

    // USD conversion
    const seriesUsd = buildWealthHistorySeries({
      rebalanceHistory: [directCommit.newEntry],
      assets: [rdpt],
      currentHoldings,
      inputMode: 'nominal',
      usdIdrRate: 20_000,
      currency: 'USD',
      ignoreAvgBuyPrice: true,
    });
    expect(seriesUsd[0].netWorthDisplay).toBe(2750); // 55M / 20k
    expect(seriesUsd[0].costBasisDisplay).toBe(2500); // 50M / 20k
    expect(seriesUsd[0].floatingPnlDisplay).toBe(250); // +5M / 20k
  });

  it('roundtrips costBasisIdr, showFloatingPnl, and history P&L fields in v2 backup payload', () => {
    const payload = {
      version: 2,
      app: 'QuantPorto',
      exportedAt: '2026-12-07T00:00:00.000Z',
      data: {
        menu1_builder: { activeWeights: { RDPT: 50, BBCA: 50 } },
        menu2_rebalancer: {
          holdings: {
            RDPT: {
              assetId: 'RDPT',
              currentValueIdr: 55_000_000,
              units: 55_000_000,
              currentPrice: 1,
              costBasisIdr: 50_000_000,
              shockPercent: 0,
              isNominalOnly: true,
            },
          },
          rebalanceHistory: [
            {
              id: 'reb-1',
              timestamp: '07 Des 2026',
              note: 'Rebalance Q4',
              totalValueBeforeIdr: 50_000_000,
              cashInjectedIdr: 0,
              totalValueAfterIdr: 55_000_000,
              totalBuyIdr: 0,
              totalSellIdr: 0,
              tradesSummary: [],
              weightsAfter: { RDPT: 100 },
              totalCostBasisAfterIdr: 50_000_000,
              totalFloatingPnlAfterIdr: 5_000_000,
              floatingPnlPercentAfter: 10,
              trackedPnlAssetCount: 1,
            },
          ],
          showFloatingPnl: false,
        },
        menu3_simulator: {},
        global: { usdIdrRate: 18_000, savedPortfolios: [] },
      },
    };

    const parsed = parseBackupPayload(JSON.stringify(payload));
    expect(parsed.success).toBe(true);
    expect(parsed.data?.data.menu2_rebalancer.showFloatingPnl).toBe(false);
    expect(parsed.data?.data.menu2_rebalancer.holdings.RDPT.costBasisIdr).toBe(50_000_000);
    expect(
      parsed.data?.data.menu2_rebalancer.rebalanceHistory[0].totalFloatingPnlAfterIdr
    ).toBe(5_000_000);
  });

  describe('2-Way Avg Price <-> Cost Basis / Floating P&L Sync', () => {
    const rate = 16_000;

    it('derives exact costBasisIdr from avgBuyPrice for IDR, USD ETF, and Crypto in both nominal and units modes, and clears both cleanly', () => {
      // IDR Stock: BBCA 1,000 shares @ currentPrice 8,500 (Rp 8,500,000), avgBuyPrice 10,000 => costBasisIdr = Rp 10,000,000
      const bbcaHolding: HoldingEntry = {
        assetId: 'BBCA',
        currentValueIdr: 8_500_000,
        units: 1_000,
        currentPrice: 8_500,
        shockPercent: 0,
      };
      const bbcaPatchNominal = buildAvgPriceSyncPatch({
        asset: bbca,
        holding: bbcaHolding,
        avgBuyPrice: 10_000,
        inputMode: 'nominal',
        usdIdrRate: rate,
      });
      expect(bbcaPatchNominal).toEqual({
        avgBuyPrice: 10_000,
        costBasisIdr: 10_000_000,
      });

      // US ETF: SPY 2 shares @ $550, avgBuyPrice $500 => 2 * 500 * 16,000 = Rp 16,000,000
      const spyHolding: HoldingEntry = {
        assetId: 'SPY',
        currentValueIdr: 2 * 550 * rate,
        units: 2,
        currentPrice: 550,
        shockPercent: 0,
      };
      expect(
        buildAvgPriceSyncPatch({
          asset: spy,
          holding: spyHolding,
          avgBuyPrice: 500,
          inputMode: 'units',
          usdIdrRate: rate,
        })
      ).toEqual({
        avgBuyPrice: 500,
        costBasisIdr: 16_000_000,
      });

      // Crypto: BTC 0.25 BTC @ $90,000, avgBuyPrice $80,000 => 0.25 * 80,000 * 16,000 = Rp 320,000,000
      const btcHolding: HoldingEntry = {
        assetId: 'BTC',
        currentValueIdr: 0.25 * 90_000 * rate,
        units: 0.25,
        currentPrice: 90_000,
        shockPercent: 0,
      };
      expect(
        buildAvgPriceSyncPatch({
          asset: btc,
          holding: btcHolding,
          avgBuyPrice: 80_000,
          inputMode: 'nominal',
          usdIdrRate: rate,
        })
      ).toEqual({
        avgBuyPrice: 80_000,
        costBasisIdr: 320_000_000,
      });

      // Clearing avgBuyPrice clears both avgBuyPrice and costBasisIdr
      expect(
        buildAvgPriceSyncPatch({
          asset: bbca,
          holding: bbcaHolding,
          avgBuyPrice: undefined,
          inputMode: 'nominal',
          usdIdrRate: rate,
        })
      ).toEqual({
        avgBuyPrice: undefined,
        costBasisIdr: undefined,
      });
    });

    it('keeps avgBuyPrice when holding balance is zero with undefined costBasisIdr (ready for auto-seed)', () => {
      const zeroHolding: HoldingEntry = {
        assetId: 'BBCA',
        currentValueIdr: 0,
        units: 0,
        currentPrice: 8_500,
        shockPercent: 0,
      };
      const patch = buildAvgPriceSyncPatch({
        asset: bbca,
        holding: zeroHolding,
        avgBuyPrice: 9_200,
        inputMode: 'nominal',
        usdIdrRate: rate,
      });
      expect(patch.avgBuyPrice).toBe(9_200);
      expect(patch.costBasisIdr).toBeUndefined();
    });

    it('reverse-syncs avgBuyPrice from costBasisIdr for unit assets, preserves nominal-only assets without avgBuyPrice, and clears cleanly', () => {
      const bbcaHolding: HoldingEntry = {
        assetId: 'BBCA',
        currentValueIdr: 8_500_000,
        units: 1_000,
        currentPrice: 8_500,
        shockPercent: 0,
      };
      // Floating loss -1,500,000 -> costBasisIdr 10,000,000 -> avgBuyPrice 10,000
      expect(
        buildCostBasisSyncPatch({
          asset: bbca,
          holding: bbcaHolding,
          costBasisIdr: 10_000_000,
          inputMode: 'nominal',
          usdIdrRate: rate,
        })
      ).toEqual({
        costBasisIdr: 10_000_000,
        avgBuyPrice: 10_000,
      });

      // 100% profit case (costBasisIdr = 0) preserves valid costBasisIdr: 0
      expect(
        buildCostBasisSyncPatch({
          asset: bbca,
          holding: bbcaHolding,
          costBasisIdr: 0,
          inputMode: 'nominal',
          usdIdrRate: rate,
        })
      ).toEqual({
        costBasisIdr: 0,
        avgBuyPrice: undefined,
      });

      // Crypto reverse sync: 0.25 BTC, costBasisIdr Rp 320,000,000 => $80,000
      const btcHolding: HoldingEntry = {
        assetId: 'BTC',
        currentValueIdr: 0.25 * 90_000 * rate,
        units: 0.25,
        currentPrice: 90_000,
        shockPercent: 0,
      };
      expect(
        buildCostBasisSyncPatch({
          asset: btc,
          holding: btcHolding,
          costBasisIdr: 320_000_000,
          inputMode: 'units',
          usdIdrRate: rate,
        })
      ).toEqual({
        costBasisIdr: 320_000_000,
        avgBuyPrice: 80_000,
      });

      // Nominal-only asset (RDPT) never sets avgBuyPrice
      const rdptHolding: HoldingEntry = {
        assetId: 'RDPT',
        currentValueIdr: 31_500_000,
        units: 31_500_000,
        currentPrice: 1,
        shockPercent: 0,
        isNominalOnly: true,
      };
      const rdptPatch = buildCostBasisSyncPatch({
        asset: rdpt,
        holding: rdptHolding,
        costBasisIdr: 30_000_000,
        inputMode: 'nominal',
        usdIdrRate: rate,
      });
      expect(rdptPatch).toEqual({ costBasisIdr: 30_000_000 });
      expect('avgBuyPrice' in rdptPatch).toBe(false);

      // Clearing costBasisIdr on unit asset clears both costBasisIdr and avgBuyPrice
      expect(
        buildCostBasisSyncPatch({
          asset: bbca,
          holding: bbcaHolding,
          costBasisIdr: undefined,
          inputMode: 'nominal',
          usdIdrRate: rate,
        })
      ).toEqual({
        costBasisIdr: undefined,
        avgBuyPrice: undefined,
      });
    });

    it('preserves exact 2-way round-trip fidelity (Avg -> P&L -> Avg, P&L -> Avg -> P&L, and zero P&L at breakeven price)', () => {
      const spyHolding: HoldingEntry = {
        assetId: 'SPY',
        currentValueIdr: 4 * 550 * rate,
        units: 4,
        currentPrice: 550,
        shockPercent: 0,
      };
      const derivedCost = deriveCostBasisIdrFromAvgPrice({
        asset: spy,
        holding: spyHolding,
        avgBuyPrice: 485.25,
        inputMode: 'units',
        usdIdrRate: rate,
      })!;
      const recoveredAvg = deriveAvgBuyPriceFromCostBasis({
        asset: spy,
        holding: spyHolding,
        costBasisIdr: derivedCost,
        inputMode: 'units',
        usdIdrRate: rate,
      });
      expect(recoveredAvg).toBe(485.25);

      // Breakeven exactness: avgBuyPrice === currentPrice yields exact 0 Floating P&L
      const bbcaHolding: HoldingEntry = {
        assetId: 'BBCA',
        currentValueIdr: 17_000_000,
        units: 2_000,
        currentPrice: 8_500,
        shockPercent: 0,
      };
      const breakevenPatch = buildAvgPriceSyncPatch({
        asset: bbca,
        holding: bbcaHolding,
        avgBuyPrice: 8_500,
        inputMode: 'nominal',
        usdIdrRate: rate,
      });
      const res = resolveHoldingCostBasisAndPnl({
        asset: bbca,
        holding: { ...bbcaHolding, ...breakevenPatch },
        inputMode: 'nominal',
        usdIdrRate: rate,
      });
      expect(res.floatingPnlIdr).toBe(0);
      expect(res.costBasisIdr).toBe(17_000_000);
    });

    it('reflects updated Saldo immediately against anchored Modal (Rp) in Mode Nominal', () => {
      const initialHolding: HoldingEntry = {
        assetId: 'BBCA',
        currentValueIdr: 8_500_000,
        units: 1_000,
        currentPrice: 8_500,
        shockPercent: 0,
      };
      const syncPatch = buildAvgPriceSyncPatch({
        asset: bbca,
        holding: initialHolding,
        avgBuyPrice: 9_000,
        inputMode: 'nominal',
        usdIdrRate: rate,
      });
      expect(syncPatch.costBasisIdr).toBe(9_000_000);

      // User later updates currentValueIdr in Mode Nominal from Rp 8.5M to Rp 9.5M while Modal (Rp 9M) remains anchored
      const updatedHolding: HoldingEntry = {
        ...initialHolding,
        ...syncPatch,
        currentValueIdr: 9_500_000,
      };
      const res = resolveHoldingCostBasisAndPnl({
        asset: bbca,
        holding: updatedHolding,
        inputMode: 'nominal',
        usdIdrRate: rate,
      });
      expect(res.costBasisIdr).toBe(9_000_000);
      expect(res.floatingPnlIdr).toBe(500_000);
      expect(res.source).toBe('cost-basis');
    });
  });
});
