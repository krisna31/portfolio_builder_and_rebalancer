import React, { useId, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowLeft,
  Download,
  History,
  LineChart as LineChartIcon,
  RotateCcw,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  AssetDefinition,
  CurrencyCode,
  HoldingEntry,
  RebalanceHistoryEntry,
} from '../../lib/quant/types';
import {
  buildWealthHistorySeries,
  PortfolioWealthSummary,
  resolveHistoryEntryWealthMetrics,
  WealthHistoryPoint,
} from '../../lib/quant/wealthTracker';
import {
  THEME_CHART_VARIABLES,
  THEME_COLOR_VARIABLES,
} from '../../lib/quant/themeChartColors';
import { formatIdr, formatUsd, idrToUsd } from '../../lib/formatters';
import {
  CurrencyAmount,
  formatRebalancerMoney,
  formatRebalancerMoneyWithIdr,
} from './CurrencyAmount';

export interface WealthTrackerPanelProps {
  allAssets: AssetDefinition[];
  holdings: Record<string, HoldingEntry>;
  rebalanceHistory: RebalanceHistoryEntry[];
  inputMode: 'nominal' | 'units';
  usdIdrRate: number;
  activeCurrency: CurrencyCode;
  ignoreAvgBuyPrice: boolean;
  wealthSummary: PortfolioWealthSummary;
  onSwitchToRebalancer: () => void;
  onExportHistoryCsv: () => void;
  onDeleteHistoryEntry: (id: string) => void;
  onRequestUndoHistoryEntry?: (entry: RebalanceHistoryEntry) => void;
}

type WealthChartMode = 'networth-vs-modal' | 'floating-pnl';
type PnlMetricMode = 'amount' | 'percent';

export const WealthTrackerPanel: React.FC<WealthTrackerPanelProps> = ({
  allAssets,
  holdings,
  rebalanceHistory,
  inputMode,
  usdIdrRate,
  activeCurrency,
  ignoreAvgBuyPrice,
  wealthSummary,
  onSwitchToRebalancer,
  onExportHistoryCsv,
  onDeleteHistoryEntry,
  onRequestUndoHistoryEntry,
}) => {
  const isUsdMode = activeCurrency === 'USD';
  const [chartMode, setChartMode] = useState<WealthChartMode>('networth-vs-modal');
  const [pnlMetricMode, setPnlMetricMode] = useState<PnlMetricMode>('amount');
  const rawUid = useId().replace(/:/g, '');
  const pnlFillGradientId = `wealth-pnl-fill-${rawUid}`;
  const pnlStrokeGradientId = `wealth-pnl-stroke-${rawUid}`;

  const historyPoints = useMemo(
    () =>
      buildWealthHistorySeries({
        rebalanceHistory,
        assets: allAssets,
        currentHoldings: holdings,
        inputMode,
        usdIdrRate,
        currency: activeCurrency,
        ignoreAvgBuyPrice,
      }),
    [
      rebalanceHistory,
      allAssets,
      holdings,
      inputMode,
      usdIdrRate,
      activeCurrency,
      ignoreAvgBuyPrice,
    ]
  );

  // Zero-split gradient offset for Floating P&L chart
  const pnlZeroSplitOffset = useMemo(() => {
    const vals = historyPoints.map((p) =>
      pnlMetricMode === 'percent' ? p.floatingPnlPercent : p.floatingPnlDisplay
    );
    if (vals.length === 0) return 0.5;
    const maxVal = Math.max(...vals);
    const minVal = Math.min(...vals);
    if (maxVal <= 0) return 0;
    if (minVal >= 0) return 1;
    return maxVal / (maxVal - minVal);
  }, [historyPoints, pnlMetricMode]);

  const breakdownChartData = useMemo(() => {
    return wealthSummary.items
      .filter((item) => item.hasExplicitPnl || item.currentValueIdr > 0)
      .map((item) => {
        const displayPnl = isUsdMode
          ? Number(idrToUsd(item.floatingPnlIdr, usdIdrRate).toFixed(2))
          : Number((item.floatingPnlIdr / 1_000_000).toFixed(3));
        return {
          assetId: item.assetId,
          symbol: item.symbol,
          name: item.name,
          isNominalOnly: item.isNominalOnly,
          floatingPnlIdr: item.floatingPnlIdr,
          floatingPnlDisplay: displayPnl,
          floatingPnlPercent: item.floatingPnlPercent ?? 0,
          costBasisIdr: item.costBasisIdr,
          currentValueIdr: item.currentValueIdr,
          hasExplicitPnl: item.hasExplicitPnl,
        };
      });
  }, [wealthSummary.items, isUsdMode, usdIdrRate]);

  // Earliest recorded snapshot for net worth progression KPI
  const earliestEntry =
    rebalanceHistory.length > 0
      ? rebalanceHistory[rebalanceHistory.length - 1]
      : null;
  const deltaSinceFirstIdr = earliestEntry
    ? wealthSummary.totalCurrentValueIdr - earliestEntry.totalValueAfterIdr
    : 0;

  const formatAxisCurrency = (val: number): string => {
    if (isUsdMode) {
      return formatUsd(val, true);
    }
    return `${val >= 0 ? '' : '-'}${Math.abs(val).toLocaleString('id-ID', {
      maximumFractionDigits: 1,
    })}Jt`;
  };

  const renderWealthTooltip = ({ active, payload }: any) => {
    if (!active || !payload || payload.length === 0) return null;
    const point = payload[0]?.payload as WealthHistoryPoint | undefined;
    if (!point) return null;

    const pnlSign = point.floatingPnlIdr > 0 ? '+' : '';
    const pnlPctSign = point.floatingPnlPercent > 0 ? '+' : '';
    const isLoss = point.floatingPnlIdr < 0;

    return (
      <div
        className="rounded-lg border p-3 text-xs shadow-md space-y-1.5 max-w-xs"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-main)',
        }}
      >
        <div className="border-b ui-border pb-1">
          <div className="font-bold ui-text-main">{point.dateLabel}</div>
          <div className="text-[11px] ui-text-muted truncate">{point.note}</div>
        </div>
        <div className="space-y-1 font-mono tabular-nums">
          <div className="flex items-center justify-between gap-4">
            <span className="ui-text-muted font-sans">Nilai Portofolio:</span>
            <span className="font-bold ui-text-main">
              {formatRebalancerMoneyWithIdr(
                point.netWorthIdr,
                activeCurrency,
                usdIdrRate
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="ui-text-muted font-sans">Modal (Cost Basis):</span>
            <span className="font-semibold ui-text-secondary">
              {formatRebalancerMoneyWithIdr(
                point.costBasisIdr,
                activeCurrency,
                usdIdrRate
              )}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 pt-1 border-t ui-border">
            <span className="ui-text-muted font-sans">Floating P&amp;L:</span>
            <span
              className={`font-bold ${
                !point.hasRecordedPnl
                  ? 'ui-text-muted'
                  : isLoss
                    ? 'text-rose-600 dark:text-rose-400'
                    : point.floatingPnlIdr > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'ui-text-main'
              }`}
            >
              {point.hasRecordedPnl
                ? `${pnlSign}${formatRebalancerMoney(
                    point.floatingPnlIdr,
                    activeCurrency,
                    usdIdrRate
                  )} (${pnlPctSign}${point.floatingPnlPercent.toFixed(2)}%)`
                : 'Belum dicatat'}
            </span>
          </div>
          {isUsdMode && point.hasRecordedPnl && (
            <div className="text-right text-[10px] ui-text-muted">
              ≈ {pnlSign}
              {formatIdr(point.floatingPnlIdr)}
            </div>
          )}
        </div>
        {!point.hasRecordedPnl && (
          <div className="text-[10px] italic ui-text-muted pt-0.5">
            {point.isLiveCurrent
              ? 'Catatan Floating P&L belum diisi'
              : 'P&L belum dicatat pada entri lama'}
          </div>
        )}
      </div>
    );
  };

  const renderAssetBarTooltip = ({ active, payload }: any) => {
    if (!active || !payload || payload.length === 0) return null;
    const item = payload[0]?.payload;
    if (!item) return null;
    const isLoss = item.floatingPnlIdr < 0;
    const sign = item.floatingPnlIdr > 0 ? '+' : '';

    return (
      <div
        className="rounded-lg border p-2.5 text-xs shadow-md space-y-1"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-main)',
        }}
      >
        <div className="font-bold ui-text-main">
          {item.symbol} <span className="font-normal ui-text-muted">• {item.name}</span>
        </div>
        <div className="font-mono tabular-nums space-y-0.5 text-[11px]">
          <div className="flex justify-between gap-3">
            <span className="ui-text-muted font-sans">Nilai Kini:</span>
            <span className="font-semibold">
              {formatRebalancerMoneyWithIdr(
                item.currentValueIdr,
                activeCurrency,
                usdIdrRate
              )}
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="ui-text-muted font-sans">Modal:</span>
            <span>
              {formatRebalancerMoneyWithIdr(
                item.costBasisIdr,
                activeCurrency,
                usdIdrRate
              )}
            </span>
          </div>
          <div className="flex justify-between gap-3 border-t ui-border pt-1">
            <span className="ui-text-muted font-sans">Floating P&amp;L:</span>
            <span
              className={`font-bold ${
                !item.hasExplicitPnl
                  ? 'ui-text-muted'
                  : isLoss
                    ? 'text-rose-600 dark:text-rose-400'
                    : item.floatingPnlIdr > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'ui-text-main'
              }`}
            >
              {item.hasExplicitPnl
                ? `${sign}${formatRebalancerMoney(
                    item.floatingPnlIdr,
                    activeCurrency,
                    usdIdrRate
                  )} (${sign}${item.floatingPnlPercent.toFixed(1)}%)`
                : 'Belum dicatat'}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const isPnlPositive = wealthSummary.totalFloatingPnlIdr >= 0;

  return (
    <div className="space-y-6">
      {/* ROW 1: 4 SUMMARY KPI CARDS */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="ui-card rounded-xl p-4">
          <div className="ui-text-muted text-xs font-medium flex items-center justify-between">
            <span>Total Nilai Portofolio</span>
            <Wallet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="ui-text-main mt-1 font-mono text-xl font-bold tabular-nums">
            <CurrencyAmount
              amountIdr={wealthSummary.totalCurrentValueIdr}
              currency={activeCurrency}
              usdIdrRate={usdIdrRate}
            />
          </div>
          <div className="mt-1 text-xs ui-text-muted">
            {wealthSummary.activeAssetCount} aset aktif di portofolio
          </div>
        </div>

        <div className="ui-card rounded-xl p-4">
          <div className="ui-text-muted text-xs font-medium">
            Total Modal (Cost Basis)
          </div>
          <div className="ui-text-main mt-1 font-mono text-xl font-bold tabular-nums">
            <CurrencyAmount
              amountIdr={wealthSummary.totalCostBasisIdr}
              currency={activeCurrency}
              usdIdrRate={usdIdrRate}
            />
          </div>
          <div className="mt-1 text-xs ui-text-muted font-mono tabular-nums">
            {wealthSummary.trackedAssetCount}/{wealthSummary.activeAssetCount} aset
            tercatat P&amp;L
          </div>
        </div>

        <div className="ui-card rounded-xl p-4">
          <div className="ui-text-muted text-xs font-medium flex items-center justify-between">
            <span>Total Floating Profit / Loss</span>
            {wealthSummary.hasAnyExplicitPnl &&
              (isPnlPositive ? (
                <TrendingUp className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <TrendingDown className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
              ))}
          </div>
          {wealthSummary.hasAnyExplicitPnl ? (
            <>
              <div
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  wealthSummary.totalFloatingPnlIdr > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : wealthSummary.totalFloatingPnlIdr < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'ui-text-main'
                }`}
              >
                <CurrencyAmount
                  amountIdr={wealthSummary.totalFloatingPnlIdr}
                  prefix={wealthSummary.totalFloatingPnlIdr > 0 ? '+' : ''}
                  currency={activeCurrency}
                  usdIdrRate={usdIdrRate}
                />
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-xs">
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                    wealthSummary.totalFloatingPnlIdr > 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : wealthSummary.totalFloatingPnlIdr < 0
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'ui-subtle ui-text-muted'
                  }`}
                >
                  {wealthSummary.totalFloatingPnlPercent > 0 ? '+' : ''}
                  {wealthSummary.totalFloatingPnlPercent.toFixed(2)}%
                </span>
                <span className="ui-text-muted text-[11px]">terhadap modal</span>
              </div>
            </>
          ) : (
            <>
              <div className="ui-text-muted mt-1 font-mono text-lg font-bold">
                Belum Dicatat
              </div>
              <button
                type="button"
                onClick={onSwitchToRebalancer}
                className="mt-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline text-left"
              >
                Catat P&amp;L di tabel Rebalancer &rarr;
              </button>
            </>
          )}
        </div>

        <div className="ui-card rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="ui-text-muted text-xs font-medium">
              Riwayat Rebalance
            </div>
            <div className="ui-text-main mt-1 font-mono text-xl font-bold tabular-nums">
              {rebalanceHistory.length} Snapshot
            </div>
            {earliestEntry && (
              <div className="mt-0.5 text-[11px] ui-text-muted font-mono tabular-nums">
                Vs awal:{' '}
                <span
                  className={
                    deltaSinceFirstIdr >= 0
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-rose-600 dark:text-rose-400 font-semibold'
                  }
                >
                  {deltaSinceFirstIdr > 0 ? '+' : ''}
                  {formatRebalancerMoney(
                    deltaSinceFirstIdr,
                    activeCurrency,
                    usdIdrRate,
                    true
                  )}
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onSwitchToRebalancer}
            className="mt-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 text-xs font-semibold transition shadow-2xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Update Posisi &amp; P&amp;L</span>
          </button>
        </div>
      </section>

      {/* ROW 2: FULL-WIDTH DUAL-MODE WEALTH GRAPH */}
      <section className="ui-card rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b ui-border pb-3">
          <div>
            <h3 className="ui-text-main text-sm font-bold flex items-center gap-2">
              <LineChartIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>Grafik Kekayaan (Wealth Graph) &amp; Floating P&amp;L</span>
            </h3>
            <p className="ui-text-muted text-xs mt-0.5">
              Bandingkan pertumbuhan nilai portofolio terhadap total modal yang disetor maupun kurva Floating P&amp;L dari waktu ke waktu.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Primary Chart Mode Toggle */}
            <div
              role="group"
              aria-label="Mode Grafik Wealth"
              className="ui-subtle inline-flex rounded-lg p-0.5 border ui-border text-xs"
            >
              <button
                type="button"
                aria-pressed={chartMode === 'networth-vs-modal'}
                onClick={() => setChartMode('networth-vs-modal')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  chartMode === 'networth-vs-modal'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'ui-text-secondary hover:ui-text-main'
                }`}
              >
                Net Worth vs Modal
              </button>
              <button
                type="button"
                aria-pressed={chartMode === 'floating-pnl'}
                onClick={() => setChartMode('floating-pnl')}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  chartMode === 'floating-pnl'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'ui-text-secondary hover:ui-text-main'
                }`}
              >
                Floating P&amp;L
              </button>
            </div>

            {/* Secondary Metric Toggle for Floating P&L */}
            {chartMode === 'floating-pnl' && (
              <div
                role="group"
                aria-label="Satuan Floating P&L"
                className="ui-subtle inline-flex rounded-lg p-0.5 border ui-border text-xs font-mono"
              >
                <button
                  type="button"
                  aria-pressed={pnlMetricMode === 'amount'}
                  onClick={() => setPnlMetricMode('amount')}
                  className={`rounded-md px-2 py-1 font-bold transition ${
                    pnlMetricMode === 'amount'
                      ? 'ui-card ui-text-main shadow-2xs'
                      : 'ui-text-muted hover:ui-text-main'
                  }`}
                >
                  {isUsdMode ? '$' : 'Rp'}
                </button>
                <button
                  type="button"
                  aria-pressed={pnlMetricMode === 'percent'}
                  onClick={() => setPnlMetricMode('percent')}
                  className={`rounded-md px-2 py-1 font-bold transition ${
                    pnlMetricMode === 'percent'
                      ? 'ui-card ui-text-main shadow-2xs'
                      : 'ui-text-muted hover:ui-text-main'
                  }`}
                >
                  %
                </button>
              </div>
            )}
          </div>
        </div>

        {historyPoints.length === 0 ? (
          <div className="ui-subtle rounded-xl border ui-border p-8 text-center space-y-3">
            <div className="ui-text-main text-sm font-bold">
              Belum Ada Data Portofolio untuk Ditampilkan
            </div>
            <p className="ui-text-muted text-xs max-w-md mx-auto leading-relaxed">
              Isi saldo aset dan catatan Floating Profit/Loss Anda di tab Rebalancer Portofolio, lalu klik{' '}
              <strong className="ui-text-main">&ldquo;Catat &amp; Terapkan Rebalance Ini&rdquo;</strong>{' '}
              untuk merekam titik kurva pertama.
            </p>
            <button
              type="button"
              onClick={onSwitchToRebalancer}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-semibold transition shadow-xs"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Ke Tab Rebalancer Portofolio</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {rebalanceHistory.length === 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-700 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Baru menampilkan posisi live <strong>Saat Ini</strong>. Klik{' '}
                  <strong>&ldquo;Catat &amp; Terapkan Rebalance Ini&rdquo;</strong> di tab Rebalancer setiap kali mengeksekusi order untuk membangun riwayat kurva dari waktu ke waktu.
                </span>
                <button
                  type="button"
                  onClick={onSwitchToRebalancer}
                  className="font-semibold underline hover:opacity-80 shrink-0"
                >
                  Buka Rebalancer &rarr;
                </button>
              </div>
            )}

            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'networth-vs-modal' ? (
                  <ComposedChart
                    data={historyPoints}
                    margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid
                      stroke="var(--border-subtle)"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      stroke={THEME_COLOR_VARIABLES.textMuted}
                      fontSize={11}
                    />
                    <YAxis
                      stroke={THEME_COLOR_VARIABLES.textMuted}
                      fontSize={11}
                      tickFormatter={formatAxisCurrency}
                    />
                    <Tooltip content={renderWealthTooltip} />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Area
                      type="monotone"
                      dataKey="netWorthDisplay"
                      name={`Nilai Portofolio (${isUsdMode ? 'USD' : 'Juta Rp'})`}
                      stroke={THEME_COLOR_VARIABLES.accentPrimary}
                      strokeWidth={2.5}
                      fill={THEME_COLOR_VARIABLES.accentPrimary}
                      fillOpacity={0.18}
                      dot={{ r: 4, strokeWidth: 2 }}
                      activeDot={{ r: 6 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="costBasisDisplay"
                      name={`Total Modal / Cost Basis (${isUsdMode ? 'USD' : 'Juta Rp'})`}
                      stroke={THEME_CHART_VARIABLES[3]}
                      strokeWidth={2}
                      strokeDasharray="5 4"
                      dot={{ r: 3 }}
                      activeDot={{ r: 5 }}
                    />
                  </ComposedChart>
                ) : (
                  <AreaChart
                    data={historyPoints}
                    margin={{ top: 10, right: 16, left: 0, bottom: 4 }}
                  >
                    <defs>
                      <linearGradient id={pnlFillGradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset={pnlZeroSplitOffset}
                          stopColor={THEME_COLOR_VARIABLES.statusSuccess}
                          stopOpacity={0.28}
                        />
                        <stop
                          offset={pnlZeroSplitOffset}
                          stopColor={THEME_COLOR_VARIABLES.statusDanger}
                          stopOpacity={0.28}
                        />
                      </linearGradient>
                      <linearGradient id={pnlStrokeGradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset={pnlZeroSplitOffset}
                          stopColor={THEME_COLOR_VARIABLES.statusSuccess}
                          stopOpacity={1}
                        />
                        <stop
                          offset={pnlZeroSplitOffset}
                          stopColor={THEME_COLOR_VARIABLES.statusDanger}
                          stopOpacity={1}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      stroke="var(--border-subtle)"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      stroke={THEME_COLOR_VARIABLES.textMuted}
                      fontSize={11}
                    />
                    <YAxis
                      stroke={THEME_COLOR_VARIABLES.textMuted}
                      fontSize={11}
                      tickFormatter={(v) =>
                        pnlMetricMode === 'percent'
                          ? `${Number(v).toFixed(1)}%`
                          : formatAxisCurrency(Number(v))
                      }
                    />
                    <ReferenceLine
                      y={0}
                      stroke={THEME_COLOR_VARIABLES.textMuted}
                      strokeDasharray="4 4"
                    />
                    <Tooltip content={renderWealthTooltip} />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Area
                      type="monotone"
                      dataKey={
                        pnlMetricMode === 'percent'
                          ? 'floatingPnlPercent'
                          : 'floatingPnlDisplay'
                      }
                      name={
                        pnlMetricMode === 'percent'
                          ? 'Floating P&L (%)'
                          : `Floating P&L (${isUsdMode ? 'USD' : 'Juta Rp'})`
                      }
                      stroke={`url(#${pnlStrokeGradientId})`}
                      strokeWidth={2.5}
                      fill={`url(#${pnlFillGradientId})`}
                      dot={{ r: 4, strokeWidth: 2 }}
                      activeDot={{ r: 6 }}
                    />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </section>

      {/* ROW 3: PER-ASSET FLOATING P&L BREAKDOWN */}
      <section className="ui-card rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b ui-border pb-3">
          <div>
            <h3 className="ui-text-main text-sm font-bold">
              Rincian Floating Profit / Loss Per Aset
            </h3>
            <p className="ui-text-muted text-xs mt-0.5">
              Kontribusi profit/loss tiap aset saat ini, termasuk instrumen nominal seperti RDPT &amp; RDPU.
            </p>
          </div>
          {wealthSummary.hasAnyExplicitPnl && (
            <span className="ui-subtle ui-text-secondary rounded-md px-2.5 py-1 font-mono text-xs font-semibold tabular-nums">
              {wealthSummary.trackedAssetCount} Aset Tercatat
            </span>
          )}
        </div>

        {!wealthSummary.hasAnyExplicitPnl ? (
          <div className="ui-subtle rounded-xl border ui-border p-6 text-center space-y-2.5">
            <div className="ui-text-main text-xs sm:text-sm font-semibold">
              Belum ada aset dengan catatan Floating P&amp;L
            </div>
            <p className="ui-text-muted text-xs max-w-lg mx-auto leading-relaxed">
              Aktifkan atau isi kolom <strong className="ui-text-main">P&amp;L (+/-)</strong> pada tiap aset di tabel Rebalancer untuk melacak modal beli dan performa masing-masing instrumen.
            </p>
            <button
              type="button"
              onClick={onSwitchToRebalancer}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 px-3.5 py-1.5 text-xs font-semibold transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Catat Floating P&amp;L per Aset</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* Diverging Horizontal Bar Chart */}
            <div className="ui-subtle rounded-xl border ui-border p-3.5 lg:col-span-5">
              <div className="ui-text-main text-xs font-semibold mb-2">
                P&amp;L Bersih Per Aset ({isUsdMode ? 'USD' : 'Juta Rp'})
              </div>
              <div
                style={{
                  height: `${Math.max(220, breakdownChartData.length * 36)}px`,
                }}
                className="w-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    layout="vertical"
                    data={breakdownChartData}
                    margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid
                      stroke="var(--border-subtle)"
                      strokeDasharray="3 3"
                      horizontal={false}
                    />
                    <XAxis
                      type="number"
                      stroke={THEME_COLOR_VARIABLES.textMuted}
                      fontSize={10}
                      tickFormatter={formatAxisCurrency}
                    />
                    <YAxis
                      type="category"
                      dataKey="symbol"
                      stroke={THEME_COLOR_VARIABLES.textMuted}
                      fontSize={11}
                      width={56}
                    />
                    <ReferenceLine
                      x={0}
                      stroke={THEME_COLOR_VARIABLES.textMuted}
                      strokeWidth={1.5}
                    />
                    <Tooltip content={renderAssetBarTooltip} />
                    <Bar dataKey="floatingPnlDisplay" radius={[4, 4, 4, 4]}>
                      {breakdownChartData.map((entry) => (
                        <Cell
                          key={entry.assetId}
                          fill={
                            !entry.hasExplicitPnl
                              ? THEME_COLOR_VARIABLES.textMuted
                              : entry.floatingPnlIdr >= 0
                                ? THEME_COLOR_VARIABLES.statusSuccess
                                : THEME_COLOR_VARIABLES.statusDanger
                          }
                          fillOpacity={entry.hasExplicitPnl ? 0.88 : 0.35}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Compact Breakdown Table */}
            <div className="lg:col-span-7 overflow-x-auto rounded-lg border ui-border">
              <table className="w-full border-separate border-spacing-0 text-left text-xs">
                <thead className="ui-subtle text-[11px] font-semibold uppercase">
                  <tr>
                    <th scope="col" className="ui-border border-b px-3 py-2">
                      Instrumen
                    </th>
                    <th scope="col" className="ui-border border-b px-3 py-2 text-right">
                      Nilai Kini
                    </th>
                    <th scope="col" className="ui-border border-b px-3 py-2 text-right">
                      Modal
                    </th>
                    <th scope="col" className="ui-border border-b px-3 py-2 text-right">
                      Floating P&amp;L
                    </th>
                    <th scope="col" className="ui-border border-b px-3 py-2 text-right">
                      Return %
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {wealthSummary.items.map((item) => (
                    <tr key={item.assetId} className="hover:bg-zinc-500/5">
                      <th scope="row" className="ui-border border-b px-3 py-2 font-normal">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: item.color }}
                          />
                          <div>
                            <div className="ui-text-main font-bold">{item.symbol}</div>
                            <div className="ui-text-muted text-[10px]">
                              {item.weightPercent.toFixed(1)}% porto
                              {item.isNominalOnly ? ' • Nominal' : ''}
                            </div>
                          </div>
                        </div>
                      </th>
                      <td className="ui-border border-b px-3 py-2 text-right font-mono tabular-nums ui-text-main font-semibold">
                        <CurrencyAmount
                          amountIdr={item.currentValueIdr}
                          currency={activeCurrency}
                          usdIdrRate={usdIdrRate}
                          className="items-end"
                        />
                      </td>
                      <td className="ui-border border-b px-3 py-2 text-right font-mono tabular-nums ui-text-secondary">
                        <CurrencyAmount
                          amountIdr={item.costBasisIdr}
                          currency={activeCurrency}
                          usdIdrRate={usdIdrRate}
                          className="items-end"
                        />
                      </td>
                      <td
                        className={`ui-border border-b px-3 py-2 text-right font-mono tabular-nums font-bold ${
                          !item.hasExplicitPnl
                            ? 'ui-text-muted font-normal'
                            : item.floatingPnlIdr > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : item.floatingPnlIdr < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'ui-text-main'
                        }`}
                      >
                        {item.hasExplicitPnl ? (
                          <CurrencyAmount
                            amountIdr={item.floatingPnlIdr}
                            prefix={item.floatingPnlIdr > 0 ? '+' : ''}
                            currency={activeCurrency}
                            usdIdrRate={usdIdrRate}
                            className="items-end"
                          />
                        ) : (
                          <span className="text-[11px]">Belum dicatat</span>
                        )}
                      </td>
                      <td className="ui-border border-b px-3 py-2 text-right font-mono tabular-nums">
                        {item.hasExplicitPnl && item.floatingPnlPercent !== undefined ? (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${
                              item.floatingPnlIdr > 0
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : item.floatingPnlIdr < 0
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                  : 'ui-subtle ui-text-muted'
                            }`}
                          >
                            {item.floatingPnlPercent > 0 ? '+' : ''}
                            {item.floatingPnlPercent.toFixed(1)}%
                          </span>
                        ) : (
                          <span className="ui-text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* ROW 4: REBALANCE & WEALTH HISTORY TABLE */}
      <section className="ui-card rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b ui-border pb-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="ui-text-main text-sm font-bold">
              Jurnal Snapshot Rebalance &amp; Riwayat P&amp;L
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span className="ui-subtle ui-text-secondary rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums">
              {rebalanceHistory.length} Snapshot
            </span>
            {rebalanceHistory.length > 0 && (
              <button
                type="button"
                onClick={onExportHistoryCsv}
                className="ui-subtle ui-text-secondary flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium hover:ui-text-main transition shadow-2xs"
                title="Unduh seluruh riwayat rebalancing & P&L sebagai CSV"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh CSV</span>
              </button>
            )}
          </div>
        </div>

        {rebalanceHistory.length === 0 ? (
          <div className="ui-subtle ui-text-muted rounded-lg p-6 text-center text-xs">
            Belum ada snapshot riwayat rebalance. Gunakan tombol{' '}
            <strong className="ui-text-main">
              &ldquo;Catat &amp; Terapkan Rebalance Ini&rdquo;
            </strong>{' '}
            di tab Rebalancer Portofolio untuk merekam riwayat pertama Anda.
          </div>
        ) : (
          <div className="ui-border overflow-x-auto rounded-lg border">
            <table className="w-full border-separate border-spacing-0 text-left text-xs">
              <thead className="ui-subtle text-[11px] font-semibold uppercase">
                <tr>
                  <th scope="col" className="ui-border border-b px-3 py-2">
                    Tanggal
                  </th>
                  <th scope="col" className="ui-border border-b px-3 py-2">
                    Catatan
                  </th>
                  <th scope="col" className="ui-border border-b px-3 py-2 text-right">
                    Nilai Porto
                  </th>
                  <th scope="col" className="ui-border border-b px-3 py-2 text-right">
                    Modal (Cost Basis)
                  </th>
                  <th scope="col" className="ui-border border-b px-3 py-2 text-right">
                    Floating P&amp;L
                  </th>
                  <th scope="col" className="ui-border border-b px-3 py-2">
                    Ringkasan Eksekusi
                  </th>
                  <th scope="col" className="ui-border border-b px-2 py-2 text-center">
                    Aksi
                  </th>
                </tr>
              </thead>
              <tbody>
                {rebalanceHistory.map((h) => {
                  const metrics = resolveHistoryEntryWealthMetrics(
                    h,
                    allAssets,
                    usdIdrRate
                  );
                  return (
                    <tr key={h.id} className="hover:bg-zinc-500/5">
                      <td className="ui-border ui-text-secondary border-b px-3 py-2 font-mono whitespace-nowrap">
                        {h.timestamp}
                      </td>
                      <td className="ui-border border-b px-3 py-2">
                        <div className="ui-text-main font-semibold">{h.note}</div>
                        <div className="ui-text-muted text-[10px] font-mono tabular-nums">
                          Top-Up:{' '}
                          {formatRebalancerMoney(
                            h.cashInjectedIdr,
                            activeCurrency,
                            usdIdrRate,
                            true
                          )}{' '}
                          • Beli:{' '}
                          {formatRebalancerMoney(
                            h.totalBuyIdr,
                            activeCurrency,
                            usdIdrRate,
                            true
                          )}
                        </div>
                      </td>
                      <td className="ui-border border-b px-3 py-2 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap tabular-nums">
                        <CurrencyAmount
                          amountIdr={metrics.netWorthIdr}
                          currency={activeCurrency}
                          usdIdrRate={usdIdrRate}
                          className="items-end"
                        />
                      </td>
                      <td className="ui-border border-b px-3 py-2 text-right font-mono ui-text-secondary whitespace-nowrap tabular-nums">
                        {metrics.hasRecordedPnl ? (
                          <CurrencyAmount
                            amountIdr={metrics.costBasisIdr}
                            currency={activeCurrency}
                            usdIdrRate={usdIdrRate}
                            className="items-end"
                          />
                        ) : (
                          <span className="ui-text-muted text-[11px]">—</span>
                        )}
                      </td>
                      <td className="ui-border border-b px-3 py-2 text-right font-mono whitespace-nowrap tabular-nums">
                        {metrics.hasRecordedPnl ? (
                          <div className="inline-flex flex-col items-end">
                            <span
                              className={`font-bold ${
                                metrics.floatingPnlIdr > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : metrics.floatingPnlIdr < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'ui-text-main'
                              }`}
                            >
                              <CurrencyAmount
                                amountIdr={metrics.floatingPnlIdr}
                                prefix={metrics.floatingPnlIdr > 0 ? '+' : ''}
                                currency={activeCurrency}
                                usdIdrRate={usdIdrRate}
                                className="items-end"
                              />
                            </span>
                            <span
                              className={`text-[10px] font-semibold ${
                                metrics.floatingPnlIdr > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : metrics.floatingPnlIdr < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'ui-text-muted'
                              }`}
                            >
                              ({metrics.floatingPnlPercent > 0 ? '+' : ''}
                              {metrics.floatingPnlPercent.toFixed(1)}%)
                            </span>
                          </div>
                        ) : (
                          <span className="ui-text-muted text-[11px]">
                            Belum dicatat
                          </span>
                        )}
                      </td>
                      <td className="ui-border border-b px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {h.tradesSummary.slice(0, 4).map((t, idx) => (
                            <span
                              key={idx}
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                t.startsWith('BUY')
                                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {t}
                            </span>
                          ))}
                          {h.tradesSummary.length === 0 && (
                            <span className="ui-text-muted text-[10px]">
                              Posisi sudah seimbang (Hold)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="ui-border border-b px-2 py-2 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {onRequestUndoHistoryEntry && h.holdingsBefore && (
                            <button
                              type="button"
                              onClick={() => onRequestUndoHistoryEntry(h)}
                              className="ui-text-muted hover:text-amber-500 p-1.5 rounded transition"
                              title="Kembalikan (Undo) posisi portfolio ke sebelum rebalance ini"
                              aria-label={`Kembalikan rebalance ${h.timestamp}`}
                            >
                              <RotateCcw className="mx-auto h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteHistoryEntry(h.id)}
                            className="ui-text-muted hover:text-rose-600 p-1.5 rounded transition"
                            title="Hapus log ini dari riwayat"
                            aria-label={`Hapus log rebalance ${h.timestamp}`}
                          >
                            <Trash2 className="mx-auto h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
