/**
 * Pure derivations for the asset detail page.
 *
 * Canonical strings arrive from the API and are parsed to numbers only for
 * derived figures (variation, valuation, P&L). Display formatting stays in the
 * view so a rounded numeric is never shown as if it were the canonical amount.
 */

import type { PortfolioPosition } from '../../api/client'

/** Position row aggregated for one broker. */
export interface AssetPositionRow {
  broker: string
  category: string
  currency: string
  /** Canonical quantity string exactly as stored. */
  quantity: string
  /** Canonical weighted-average price string. */
  averagePrice: string
  /** Canonical current price, or `null` when the provider cannot quote it. */
  currentPrice: string | null
  /** Invested capital at the weighted average, in the quote currency. */
  invested: number
  /** Current market value, or `null` when the price is unavailable. */
  marketValue: number | null
  /** Unrealized profit and loss, or `null` when the price is unavailable. */
  pnl: number | null
  /** Unrealized variation percent, or `null` when it cannot be computed. */
  variationPercent: number | null
}

/** Whole-asset position summary for the page. */
export interface AssetPositionSummary {
  rows: AssetPositionRow[]
  /** Quote currency shared by every row, or `null` when the rows disagree. */
  currency: string | null
  totalQuantity: number
  invested: number
  /** Total market value, or `null` when any row is unpriced. */
  marketValue: number | null
  /** Total unrealized P&L, or `null` when any row is unpriced. */
  pnl: number | null
  /** Total unrealized variation percent, or `null` when unknown. */
  variationPercent: number | null
}

/** Price change between the last two closes. */
export interface PriceChange {
  absolute: number
  percent: number
}

/**
 * Read the ticker from an `/activo/<ticker>` pathname.
 *
 * @param pathname Current router pathname.
 * @returns The decoded, trimmed, upper-cased ticker, or an empty string when the
 *   path has no ticker segment.
 */
export function tickerFromPath(pathname: string): string {
  const raw = pathname.split('/')[2] ?? ''
  if (raw === '') return ''
  try {
    return decodeURIComponent(raw).trim().toUpperCase()
  } catch {
    return raw.trim().toUpperCase()
  }
}

/**
 * Compute the change between the last two closes of a series.
 *
 * @param series Chronological price points with canonical close strings.
 * @returns Absolute and percent change, or `null` with fewer than two usable
 *   closes.
 */
export function changeFromSeries(
  series: ReadonlyArray<{ close: string }>,
): PriceChange | null {
  if (series.length < 2) return null
  const last = Number(series[series.length - 1].close)
  const previous = Number(series[series.length - 2].close)
  if (!Number.isFinite(last) || !Number.isFinite(previous) || previous <= 0) {
    return null
  }
  return {
    absolute: last - previous,
    percent: ((last - previous) / previous) * 100,
  }
}

/**
 * Aggregate portfolio positions for one asset into per-broker rows and totals.
 *
 * @param positions Positions already filtered to the asset.
 * @param currentPrice Canonical current price, or `null` when unavailable.
 * @returns Rows in input order plus totals that stay `null` whenever a row is
 *   unpriced, so a partial quote is never presented as a complete valuation.
 */
export function summarizePositions(
  positions: PortfolioPosition[],
  currentPrice: string | null,
): AssetPositionSummary {
  const price = currentPrice === null ? Number.NaN : Number(currentPrice)
  const priced = Number.isFinite(price) && price > 0

  const rows: AssetPositionRow[] = positions.map((position) => {
    const quantity = Number(position.quantity)
    const average = Number(position.average_price)
    const safeQuantity = Number.isFinite(quantity) ? quantity : 0
    const safeAverage = Number.isFinite(average) ? average : 0
    const invested = safeQuantity * safeAverage
    const marketValue = priced ? safeQuantity * price : null
    const pnl = marketValue === null ? null : marketValue - invested
    const variationPercent =
      pnl === null || invested <= 0 ? null : (pnl / invested) * 100
    return {
      broker: position.broker,
      category: position.category,
      currency: position.currency,
      quantity: position.quantity,
      averagePrice: position.average_price,
      currentPrice,
      invested,
      marketValue,
      pnl,
      variationPercent,
    }
  })

  const currencies = [...new Set(rows.map((row) => row.currency))]
  const currency = currencies.length === 1 ? currencies[0] : null
  const totalQuantity = rows.reduce(
    (sum, row) => sum + (Number.isFinite(Number(row.quantity)) ? Number(row.quantity) : 0),
    0,
  )
  const invested = rows.reduce((sum, row) => sum + row.invested, 0)
  const allPriced = rows.length > 0 && rows.every((row) => row.marketValue !== null)
  const marketValue = allPriced
    ? rows.reduce((sum, row) => sum + (row.marketValue ?? 0), 0)
    : null
  const pnl = marketValue === null ? null : marketValue - invested
  const variationPercent =
    pnl === null || invested <= 0 ? null : (pnl / invested) * 100

  return {
    rows,
    currency,
    totalQuantity,
    invested,
    marketValue,
    pnl,
    variationPercent,
  }
}
