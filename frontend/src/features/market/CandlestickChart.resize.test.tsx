import { render } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { CandlestickChart } from './CandlestickChart'
import type { PricePoint, TransactionMarker } from './series'

/** Chart options captured from the mocked Lightweight Charts module. */
const captured = vi.hoisted(() => ({ options: [] as Array<Record<string, unknown>> }))

vi.mock('lightweight-charts', () => {
  const chart = {
    addSeries: () => ({ setData: () => undefined, createPriceLine: () => undefined }),
    timeScale: () => ({ fitContent: () => undefined }),
    panes: () => [],
    remove: () => undefined,
  }
  return {
    AreaSeries: 'AreaSeries',
    CandlestickSeries: 'CandlestickSeries',
    HistogramSeries: 'HistogramSeries',
    LineSeries: 'LineSeries',
    LineStyle: { Dashed: 1 },
    createChart: (_container: unknown, options: unknown) => {
      captured.options.push(options as Record<string, unknown>)
      return chart
    },
    createSeriesMarkers: () => ({ setMarkers: () => undefined }),
  }
})

const SERIES: PricePoint[] = [
  { date: '2024-01-01', close: '10', high: '11', low: '9', open: '9.5', volume: '100' },
  { date: '2024-01-02', close: '11', high: '12', low: '10', open: '10', volume: '200' },
]

const MARKERS: TransactionMarker[] = []

describe('CandlestickChart sizing', () => {
  // jsdom has no canvas backend; a truthy stub lets the effect run so the
  // mocked createChart receives the real options object.
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = (() =>
      ({})) as unknown as typeof HTMLCanvasElement.prototype.getContext
  })

  it('locks the visible time range on resize so the data always fills the width', () => {
    render(<CandlestickChart series={SERIES} mode="candles" />)

    const options = captured.options.at(-1) as
      | { timeScale?: { lockVisibleTimeRangeOnResize?: boolean } }
      | undefined
    expect(options?.timeScale?.lockVisibleTimeRangeOnResize).toBe(true)
  })

  it('does not recreate the chart when re-rendered with the same props', () => {
    const { rerender } = render(<CandlestickChart series={SERIES} markers={MARKERS} />)
    const created = captured.options.length

    rerender(<CandlestickChart series={SERIES} markers={MARKERS} />)

    expect(captured.options.length).toBe(created)
  })
})
