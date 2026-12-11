import { describe, expect, it } from 'vitest'

import type { PricePoint } from './series'
import { hasCandlestickData, toCandles, toClosePoints, toVolume } from './candles'

function point(over: Partial<PricePoint> & { date: string; close: string }): PricePoint {
  return { ...over }
}

describe('toCandles', () => {
  it('maps complete OHLC bars and skips incomplete or invalid ones', () => {
    const points: PricePoint[] = [
      point({ date: '2024-01-02', close: '10', open: '9', high: '10.5', low: '8.8' }),
      point({ date: '2024-01-03', close: '11', open: null, high: '11', low: '9' }), // no open
      point({ date: '2024-01-04', close: '12', open: '11', high: '9', low: '10' }), // high < low
      point({ date: '2024-01-05', close: '12' }), // close-only
    ]

    expect(toCandles(points)).toEqual([
      { time: '2024-01-02', open: 9, high: 10.5, low: 8.8, close: 10 },
    ])
  })
})

describe('toVolume', () => {
  it('maps non-negative volume, colors by direction, skips missing', () => {
    const points: PricePoint[] = [
      point({ date: '2024-01-02', close: '10', open: '9', volume: '1000' }), // up
      point({ date: '2024-01-03', close: '9', open: '10', volume: '500' }), // down
      point({ date: '2024-01-04', close: '9', open: '9', volume: '0' }), // flat, 0 kept
      point({ date: '2024-01-05', close: '9', volume: null }), // missing
      point({ date: '2024-01-06', close: '9', volume: 'nope' }), // invalid
    ]

    expect(toVolume(points)).toEqual([
      { time: '2024-01-02', value: 1000, color: '#46fa9c' },
      { time: '2024-01-03', value: 500, color: '#ff7f8b' },
      { time: '2024-01-04', value: 0, color: '#46fa9c' },
    ])
  })
})

describe('hasCandlestickData', () => {
  it('is true only when at least one complete candle exists', () => {
    expect(hasCandlestickData([point({ date: '2024-01-02', close: '10' })])).toBe(false)
    expect(
      hasCandlestickData([point({ date: '2024-01-02', close: '10', open: '9', high: '11', low: '8' })]),
    ).toBe(true)
  })
})

describe('toClosePoints', () => {
  it('maps valid closes to value bars, skipping invalid ones, without needing OHLC', () => {
    const points: PricePoint[] = [
      point({ date: '2024-01-02', close: '10' }), // close-only
      point({ date: '2024-01-03', close: '11.5', open: '9' }),
      point({ date: '2024-01-04', close: 'nope' }),
    ]

    expect(toClosePoints(points)).toEqual([
      { time: '2024-01-02', value: 10 },
      { time: '2024-01-03', value: 11.5 },
    ])
  })
})
