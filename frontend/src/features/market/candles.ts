/**
 * Pure mapping from canonical price points to Lightweight Charts geometry.
 *
 * Monetary strings are parsed to numbers ONLY for chart positioning; no value
 * is invented. A candle is emitted only when open, high, low and close are all
 * present and valid, and volume only when it is a finite non-negative number.
 */

import type { PricePoint } from './series'

/** One candlestick bar for a daily timeframe (`YYYY-MM-DD`). */
export interface CandleBar {
  time: string
  open: number
  high: number
  low: number
  close: number
}

/** One volume histogram bar with a direction color. */
export interface VolumeBar {
  time: string
  value: number
  color: string
}

/** Up/down colors shared with the rest of the app. */
export const VOLUME_UP_COLOR = '#46fa9c'
export const VOLUME_DOWN_COLOR = '#ff7f8b'
export const VOLUME_NEUTRAL_COLOR = '#869397'

/** Parse a canonical money/quantity string to a finite number, or `null`. */
function toFiniteNumber(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Map price points to validated candlesticks, skipping incomplete bars. */
export function toCandles(points: PricePoint[]): CandleBar[] {
  const candles: CandleBar[] = []
  for (const point of points) {
    const open = toFiniteNumber(point.open)
    const high = toFiniteNumber(point.high)
    const low = toFiniteNumber(point.low)
    const close = toFiniteNumber(point.close)
    if (open === null || high === null || low === null || close === null) continue
    if (high < low) continue
    candles.push({ time: point.date, open, high, low, close })
  }
  return candles
}

/** Map price points to a volume histogram, skipping bars without volume. */
export function toVolume(points: PricePoint[]): VolumeBar[] {
  const bars: VolumeBar[] = []
  for (const point of points) {
    const value = toFiniteNumber(point.volume)
    if (value === null || value < 0) continue
    const open = toFiniteNumber(point.open)
    const close = toFiniteNumber(point.close)
    const color =
      open === null || close === null
        ? VOLUME_NEUTRAL_COLOR
        : close >= open
          ? VOLUME_UP_COLOR
          : VOLUME_DOWN_COLOR
    bars.push({ time: point.date, value, color })
  }
  return bars
}


/** One close-only bar (`value` = close) for line/area rendering. */
export interface CloseBar {
  time: string
  value: number
}

/** Map price points to close-only bars, skipping invalid closes. */
export function toClosePoints(points: PricePoint[]): CloseBar[] {
  const bars: CloseBar[] = []
  for (const point of points) {
    const value = toFiniteNumber(point.close)
    if (value === null) continue
    bars.push({ time: point.date, value })
  }
  return bars
}

/** Whether any usable candlestick can be drawn from these points. */
export function hasCandlestickData(points: PricePoint[]): boolean {
  return toCandles(points).length > 0
}
