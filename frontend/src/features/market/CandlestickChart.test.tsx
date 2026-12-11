import { render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it } from 'vitest'

import { CandlestickChart } from './CandlestickChart'
import type { PricePoint, TransactionMarker } from './series'

// jsdom has no canvas backend; provide a no-op 2d context so Lightweight Charts
// skips cleanly. No canvas drawing is asserted. In our environment `getContext`
// returns null anyway; stubbing keeps output quiet and deterministic.
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
})

const OHLCV: PricePoint[] = [
  { date: '2024-01-01', close: '10', high: '11', low: '9', open: '9.5', volume: '100' },
  { date: '2024-01-02', close: '11', high: '12', low: '10', open: '10', volume: '200' },
]

const CLOSE_ONLY: PricePoint[] = [
  { date: '2024-01-01', close: '10' },
  { date: '2024-01-02', close: '11' },
]

const MARKERS: TransactionMarker[] = [
  {
    id: 1,
    date: '2024-01-01',
    timestamp: Date.parse('2024-01-01'),
    price: 10,
    priceLabel: '10',
    operationType: 'BUY',
    currency: 'USD',
  },
]

describe('CandlestickChart', () => {
  it.each(['line', 'area', 'candles'] as const)(
    'mounts in %s mode without throwing in a non-canvas env',
    (mode) => {
      render(<CandlestickChart series={OHLCV} mode={mode} />)

      expect(screen.getByTestId('candlestick-chart')).toBeInTheDocument()
    },
  )

  it('renders close-only series (no OHLCV) in line/area without throwing', () => {
    render(<CandlestickChart series={CLOSE_ONLY} mode="area" />)

    expect(screen.getByTestId('candlestick-chart')).toBeInTheDocument()
  })

  it('does not render a marker debug list under the chart', () => {
    render(<CandlestickChart series={OHLCV} mode="candles" markers={MARKERS} />)

    expect(screen.getByTestId('candlestick-chart')).toBeInTheDocument()
    expect(
      screen.queryByRole('list', { name: 'Transaction markers' }),
    ).not.toBeInTheDocument()
  })

  it('mounts with a last-close reference value', () => {
    render(<CandlestickChart series={OHLCV} mode="candles" lastClosePrice={11} lastCloseLabel="$ 11" />)

    expect(screen.getByTestId('candlestick-chart')).toBeInTheDocument()
  })
})
