import { describe, expect, it } from 'vitest'

import type { PortfolioPosition } from '../../api/client'
import {
  changeFromSeries,
  summarizePositions,
  tickerFromPath,
} from './assetMetrics'

/** Minimal position fixture; every other field is irrelevant to the metrics. */
function position(overrides: Partial<PortfolioPosition>): PortfolioPosition {
  return {
    ticker: 'ALUA.BA',
    broker: 'ECO',
    category: 'Acciones',
    quantity: '10',
    average_price: '100.00',
    currency: 'ARS',
    ...overrides,
  } as PortfolioPosition
}

describe('tickerFromPath', () => {
  it('reads and normalizes the ticker from an asset path', () => {
    expect(tickerFromPath('/activo/ALUA.BA')).toBe('ALUA.BA')
    expect(tickerFromPath('/activo/%20aapl%20')).toBe('AAPL')
  })

  it('returns an empty string when the path has no ticker segment', () => {
    expect(tickerFromPath('/')).toBe('')
    expect(tickerFromPath('/portfolio')).toBe('')
    expect(tickerFromPath('/activo')).toBe('')
  })
})

describe('changeFromSeries', () => {
  it('computes the change between the last two closes', () => {
    expect(
      changeFromSeries([{ close: '100.00' }, { close: '110.00' }]),
    ).toEqual({ absolute: 10, percent: 10 })
  })

  it('returns null when there are fewer than two closes', () => {
    expect(changeFromSeries([])).toBeNull()
    expect(changeFromSeries([{ close: '100.00' }])).toBeNull()
  })

  it('returns null for a non-positive previous close', () => {
    expect(changeFromSeries([{ close: '0' }, { close: '10' }])).toBeNull()
  })
})

describe('summarizePositions', () => {
  it('aggregates per-broker rows and totals at the current price', () => {
    const summary = summarizePositions(
      [
        position({ broker: 'ECO', quantity: '10', average_price: '100.00' }),
        position({ broker: 'PPI', quantity: '5', average_price: '200.00' }),
      ],
      '150.00',
    )

    expect(summary.rows).toHaveLength(2)
    expect(summary.currency).toBe('ARS')
    expect(summary.totalQuantity).toBe(15)
    expect(summary.invested).toBe(2000)
    expect(summary.marketValue).toBe(2250)
    expect(summary.pnl).toBe(250)
    expect(summary.variationPercent).toBeCloseTo(12.5)
  })

  it('keeps the valuation unknown when the price is unavailable', () => {
    const summary = summarizePositions([position({})], null)

    expect(summary.rows[0].marketValue).toBeNull()
    expect(summary.rows[0].pnl).toBeNull()
    expect(summary.marketValue).toBeNull()
    expect(summary.pnl).toBeNull()
    expect(summary.variationPercent).toBeNull()
    // Invested capital is still known: it does not depend on a live quote.
    expect(summary.invested).toBe(1000)
  })

  it('reports no shared currency when the rows disagree', () => {
    const summary = summarizePositions(
      [
        position({ broker: 'ECO', currency: 'ARS' }),
        position({ broker: 'PPI', currency: 'USD' }),
      ],
      '150.00',
    )

    expect(summary.currency).toBeNull()
  })

  it('keeps totals unknown when any row is unpriced', () => {
    const summary = summarizePositions(
      [
        position({ broker: 'ECO', currency: 'ARS' }),
        position({ broker: 'PPI', currency: 'USD' }),
      ],
      null,
    )

    expect(summary.rows.every((row) => row.marketValue === null)).toBe(true)
    expect(summary.marketValue).toBeNull()
  })
})
