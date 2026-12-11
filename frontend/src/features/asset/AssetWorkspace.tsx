/**
 * Asset detail page: one dynamic page per portfolio asset.
 *
 * The ticker comes from the `/activo/<ticker>` URL, so the page is identical for
 * every symbol. It renders only data the backend actually exposes: the current
 * quote, the historical series, the technical metrics, the position held in the
 * portfolio and the ticker's transactions. Metrics the design reference shows
 * but the API does not provide stay absent instead of being invented.
 */

import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router'

import type { TransactionSummary } from '../../api/client'
import { describeApiError } from '../../api/errors'
import { EmptyState, ErrorState, LoadingState } from '../../components/AsyncStates'
import { CurrencyAmount } from '../../components/CurrencyAmount'
import type { Column } from '../../components/DataTable'
import { DataTable } from '../../components/DataTable'
import { formatCurrencyAmount } from '../../lib/money'
import { CandlestickChart } from '../market/CandlestickChart'
import type { ChartMode } from '../market/MarketChart'

import { hasCandlestickData } from '../market/candles'
import { MARKET_PERIODS } from '../market/marketApi'
import type { MarketPeriod } from '../market/marketApi'
import { OpportunityList } from '../market/OpportunityList'
import {
  changeFromSeries,
  summarizePositions,
  tickerFromPath,
} from './assetMetrics'
import type { AssetPositionRow } from './assetMetrics'
import { toChartSeries, toTransactionMarkers } from '../market/series'
import { useMarketAnalysis } from '../market/useMarketAnalysis'
import { useAssetData } from './useAssetData'

/** Short Spanish labels for the provider periods. */
const PERIOD_LABELS: Record<MarketPeriod, string> = {
  '1mo': '1M',
  '3mo': '3M',
  '6mo': '6M',
  '1y': '1A',
  '2y': '2A',
  '5y': '5A',
}

const PERCENT_FORMAT = {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
} as const

const NUMBER_FORMAT = {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
} as const

/** A page section using the shared card container tokens. */
function Section({ children }: { children: ReactNode }) {
  return (
    <div className="bg-[#181c24]/80 backdrop-blur-md rounded-xl p-6 shadow-md flex flex-col gap-4 border border-[#3d494c]/20">
      {children}
    </div>
  )
}

/** Section title with the shared headline icon. */
function SectionTitle({ icon, title }: { icon: string; title: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="material-symbols-outlined text-[20px] text-[#4cd7f6]">{icon}</span>
      <h3 className="text-base font-semibold font-headline text-white">{title}</h3>
    </div>
  )
}

/** Format a percent with sign and comma decimal, e.g. `+8,57%`. */
function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toLocaleString('es-AR', PERCENT_FORMAT)}%`
}

/** Format a computed number as `$ 1.000,00 CODE`, or `—` when unknown. */
function formatMoney(value: number | null, currency: string | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const sign = value < 0 ? '-' : ''
  const amount = Math.abs(value).toLocaleString('es-AR', NUMBER_FORMAT)
  return `${sign}$ ${amount}${currency ? ` ${currency}` : ''}`
}

/** Format a computed gain/loss as `+ $ 1.000,00 CODE`, or `—` when unknown. */
function formatSignedMoney(value: number | null, currency: string | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  const amount = Math.abs(value).toLocaleString('es-AR', NUMBER_FORMAT)
  return `${sign}$ ${amount}${currency ? ` ${currency}` : ''}`
}

/** Format a canonical amount, or `—` when it is missing. */
function formatCanonical(
  amount: string | null | undefined,
  currency: string | null,
): string {
  if (amount === null || amount === undefined || amount.trim() === '') return '—'
  return formatCurrencyAmount(amount, currency)
}

/** Format a canonical quantity without monetary formatting. */
function formatQuantity(quantity: string): string {
  const parsed = Number(quantity)
  if (!Number.isFinite(parsed)) return quantity
  return parsed.toLocaleString('es-AR', { maximumFractionDigits: 6 })
}

/** One labelled metric figure. */
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-[#1c2028]/70 p-3 rounded-lg flex flex-col gap-1 border border-[#3d494c]/20">
      <span className="text-[10px] font-mono text-[#869397] uppercase">{label}</span>
      <span className="text-xs font-bold font-mono text-white">{value}</span>
    </div>
  )
}

/** Segmented control for the analysis period. */
function PeriodSelector({
  period,
  onChange,
}: {
  period: MarketPeriod
  onChange: (period: MarketPeriod) => void
}) {
  return (
    <div className="flex items-center gap-1 bg-[#1c2028] p-1 rounded-lg" aria-label="Período">
      {MARKET_PERIODS.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === period}
          onClick={() => onChange(option)}
          className={`py-1 px-3 text-xs font-mono uppercase rounded font-bold transition-colors ${
            option === period
              ? 'bg-[#06b6d4] text-[#003640]'
              : 'text-[#869397] hover:text-white'
          }`}
        >
          {PERIOD_LABELS[option]}
        </button>
      ))}
    </div>
  )
}

/** Chart styles: simple line/area plus TradingView-style candles. */
type AssetChartMode = ChartMode | 'candles'

const MODE_OPTIONS: ReadonlyArray<{ value: AssetChartMode; label: string }> = [
  { value: 'line', label: 'Línea' },
  { value: 'area', label: 'Área' },
  { value: 'candles', label: 'Velas' },
]

/** Segmented control for the chart style. */
function ModeToggle({
  mode,
  onChange,
}: {
  mode: AssetChartMode
  onChange: (mode: AssetChartMode) => void
}) {
  return (
    <div className="flex items-center gap-1 bg-[#1c2028] p-1 rounded-lg" aria-label="Tipo de gráfico">
      {MODE_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={mode === option.value}
          onClick={() => onChange(option.value)}
          className={`py-1 px-3 text-xs font-mono uppercase rounded font-bold transition-colors ${
            mode === option.value ? 'bg-[#06b6d4] text-[#003640]' : 'text-[#869397] hover:text-white'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** Columns for the per-broker position table. */
function positionColumns(currency: string | null): Column<AssetPositionRow>[] {
  return [
    { key: 'broker', header: 'Broker', align: 'center', render: (row) => row.broker },
    {
      key: 'quantity',
      header: 'Cantidad',
      align: 'center',
      render: (row) => formatQuantity(row.quantity),
    },
    {
      key: 'pnl',
      header: 'P&L',
      align: 'center',
      render: (row) => (
        <span
          className={
            row.pnl === null
              ? 'text-[#869397]'
              : row.pnl >= 0
                ? 'text-[#46fa9c]'
                : 'text-[#ff7f8b]'
          }
        >
          {formatSignedMoney(row.pnl, row.currency || currency)}
        </span>
      ),
    },
    {
      key: 'variation',
      header: 'Variación',
      align: 'center',
      render: (row) => (
        <span
          className={
            row.variationPercent === null
              ? 'text-[#869397]'
              : row.variationPercent >= 0
                ? 'text-[#46fa9c]'
                : 'text-[#ff7f8b]'
          }
        >
          {formatPercent(row.variationPercent)}
        </span>
      ),
    },
  ]
}

/** Columns for the ticker's transaction history. */
function transactionColumns(): Column<TransactionSummary>[] {
  return [
    {
      key: 'date',
      header: 'Fecha',
      align: 'center',
      render: (transaction) => transaction.occurred_at.slice(0, 10),
    },
    {
      key: 'operation',
      header: 'Tipo',
      align: 'center',
      render: (transaction) => transaction.operation_type,
    },
    {
      key: 'broker',
      header: 'Broker',
      align: 'center',
      render: (transaction) => transaction.broker,
    },
    {
      key: 'quantity',
      header: 'Cantidad',
      align: 'center',
      render: (transaction) => formatQuantity(transaction.quantity),
    },
    {
      key: 'unit_price',
      header: 'Precio',
      align: 'center',
      render: (transaction) => (
        <CurrencyAmount amount={transaction.unit_price} currency={transaction.currency} />
      ),
    },
  ]
}

/** Render one dynamic asset page for the ticker in the URL. */
export function AssetWorkspace() {
  const { pathname } = useLocation()
  const ticker = tickerFromPath(pathname)
  const [period, setPeriod] = useState<MarketPeriod>('1y')
  const [mode, setMode] = useState<AssetChartMode>('line')

  const asset = useAssetData(ticker)
  const analysisResult = useMarketAnalysis(ticker, period)
  const analysis = analysisResult.analysis

  // Stable identities: the chart effect recreates the whole chart when `series`
  // or `markers` change identity, so derive them once per data change instead
  // of on every render (which would reset the user's zoom/pan).
  const series = useMemo(() => (analysis ? toChartSeries(analysis.series) : []), [analysis])
  const markers = useMemo(
    () => toTransactionMarkers(asset.transactions),
    [asset.transactions],
  )

  if (ticker === '') {
    return (
      <section aria-labelledby="asset-empty-heading">
        <h2 id="asset-empty-heading" className="sr-only">
          Activo
        </h2>
        <EmptyState message="Seleccioná un activo desde el portfolio para ver su página." />
      </section>
    )
  }

  const lastPoint = analysis && analysis.series.length > 0 ? analysis.series[analysis.series.length - 1] : null
  const lastClose = lastPoint?.close ?? null
  const lastCloseValue = lastClose === null ? null : Number(lastClose)
  const lastClosePrice =
    lastCloseValue !== null && Number.isFinite(lastCloseValue) ? lastCloseValue : null
  const change = changeFromSeries(analysis?.series ?? [])
  const positionSummary = summarizePositions(asset.positions, analysis?.current_price ?? null)
  const currency = analysis?.currency ?? positionSummary.currency
  const hasUsableSeries =
    analysis !== null && analysis.status === 'OK' && series.length > 0
  const currentPrice = analysis?.current_price ?? null
  const canShowCandles =
    analysis !== null && hasCandlestickData(analysis.series)

  return (
    <section aria-labelledby="asset-heading" className="space-y-6">
      {/* Asset identity and live quote */}
      <Section>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="w-12 h-12 rounded-xl bg-[#1c2028] border border-[#3d494c]/30 flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px] text-[#4cd7f6]">
                candlestick_chart
              </span>
            </span>
            <div className="flex flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="asset-heading" className="text-2xl font-bold font-mono text-white tracking-tight">
                  {ticker}
                </h2>
                {positionSummary.rows[0] ? (
                  <span className="bg-[#4cd7f6]/10 text-[#4cd7f6] border border-[#4cd7f6]/30 px-2 py-0.5 rounded text-[10px] font-mono uppercase">
                    {positionSummary.rows[0].category}
                  </span>
                ) : null}
              </div>
              {asset.displayName && asset.displayName !== ticker ? (
                <span className="text-xs text-[#869397] font-mono">{asset.displayName}</span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col items-start">
            <span className="text-[10px] font-mono uppercase text-[#869397]">Precio spot</span>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-3xl font-bold font-mono text-white tracking-tight">
                {formatCanonical(currentPrice, currency)}
              </span>
              {change !== null ? (
                <div
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border ${
                    change.percent >= 0
                      ? 'bg-[#46fa9c]/10 border-[#46fa9c]/20 text-[#46fa9c]'
                      : 'bg-[#ff7f8b]/10 border-[#ff7f8b]/20 text-[#ff7f8b]'
                  }`}
                >
                  <span aria-hidden="true">{change.percent >= 0 ? '▲' : '▼'}</span>
                  <span className="text-xs font-mono font-semibold">
                    {formatSignedMoney(change.absolute, currency)}
                  </span>
                  <span className="text-xs font-mono">({formatPercent(change.percent)})</span>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          <Metric label="Máx 52 sem" value={formatCanonical(analysis?.high_52_week, currency)} />
          <Metric label="Mín 52 sem" value={formatCanonical(analysis?.low_52_week, currency)} />
          <Metric label="Media 50" value={formatCanonical(analysis?.moving_average_50, currency)} />
          <Metric label="Media 200" value={formatCanonical(analysis?.moving_average_200, currency)} />
          <Metric label="Máx sesión" value={formatCanonical(lastPoint?.high, currency)} />
          <Metric label="Mín sesión" value={formatCanonical(lastPoint?.low, currency)} />
        </dl>
      </Section>

      {/* Price history */}
      <Section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionTitle icon="ssid_chart" title="Evolución de precio" />
          <div className="flex flex-wrap items-center gap-2">
            <PeriodSelector period={period} onChange={setPeriod} />
            <ModeToggle mode={mode} onChange={setMode} />
          </div>
        </div>

        {analysisResult.status === 'loading' ? (
          <LoadingState label="Cargando datos del activo…" />
        ) : null}
        {analysisResult.status === 'error' ? (
          <ErrorState message={describeApiError(analysisResult.error)} />
        ) : null}
        {analysisResult.status === 'ready' && !hasUsableSeries ? (
          <p className="text-xs font-mono text-[#869397]">
            No disponible{analysis?.reason ? `: ${analysis.reason}` : ''}
          </p>
        ) : null}
        {hasUsableSeries ? (
          <>
            <div className="w-full">
              <CandlestickChart
                series={analysis!.series}
                mode={mode === 'candles' && !canShowCandles ? 'line' : mode}
                width={800}
                lastClosePrice={lastClosePrice}
                lastCloseLabel={
                  lastClose === null ? null : formatCanonical(lastClose, currency)
                }
                markers={markers}
              />
            </div>
            <OpportunityList signals={analysis?.signals ?? []} />
          </>
        ) : null}
      </Section>

      {asset.status === 'error' ? (
        <ErrorState message={describeApiError(asset.error)} />
      ) : null}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Position */}
        <Section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle icon="account_balance_wallet" title={`Posición en ${ticker}`} />
            {positionSummary.rows.length > 0 ? (
              <span className="bg-[#262a33] text-[10px] font-mono uppercase text-[#bcc9cd] px-2 py-0.5 rounded">
                {positionSummary.rows.length} {positionSummary.rows.length === 1 ? 'broker' : 'brokers'}
              </span>
            ) : null}
          </div>

          {asset.status === 'loading' ? <LoadingState label="Cargando posición…" /> : null}
          {asset.status === 'ready' ? (
            <DataTable
              caption={`Posición en ${ticker}`}
              captionHidden
              cellTextSize="xs"
              columns={positionColumns(currency)}
              rows={positionSummary.rows}
              getRowKey={(row) => `${row.broker}|${row.category}`}
              emptyMessage="Este activo no está en tu portfolio."
            />
          ) : null}

          {asset.status === 'ready' && positionSummary.rows.length > 0 ? (
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2 border-t border-[#3d494c]/20 pt-3">
              <Metric label="Precio actual" value={formatCanonical(currentPrice, currency)} />
              <Metric label="Invertido" value={formatMoney(positionSummary.invested, currency)} />
              <Metric label="Valor actual" value={formatMoney(positionSummary.marketValue, currency)} />
            </dl>
          ) : null}
        </Section>

        {/* Transactions */}
        <Section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle icon="receipt_long" title="Operaciones" />
            {asset.status === 'ready' && asset.transactions.length > 0 ? (
              <span className="bg-[#262a33] text-[10px] font-mono uppercase text-[#bcc9cd] px-2 py-0.5 rounded">
                {asset.transactions.length} movimientos
              </span>
            ) : null}
          </div>

          {asset.status === 'loading' ? <LoadingState label="Cargando operaciones…" /> : null}
          {asset.status === 'ready' ? (
            <DataTable
              caption={`Operaciones de ${ticker}`}
              captionHidden
              cellTextSize="xs"
              columns={transactionColumns()}
              rows={asset.transactions}
              getRowKey={(transaction) => transaction.id}
              emptyMessage="Sin operaciones registradas para este activo."
            />
          ) : null}
        </Section>
      </div>
    </section>
  )
}
