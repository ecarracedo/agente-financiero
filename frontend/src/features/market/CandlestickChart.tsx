/**
 * Unified TradingView-style chart for the asset page.
 *
 * Built on TradingView Lightweight Charts (v5). Línea / Área / Velas all share
 * the same rendering engine: price series + volume pane, dark theme, crosshair,
 * zoom/pan, transaction markers, and an optional last-close price line. Only
 * real data is drawn; bars missing required fields are omitted. Rendering never
 * throws when a canvas context is unavailable (e.g. non-DOM test envs) — the
 * container is still mounted.
 */

import { useEffect, useRef } from 'react'

import {
  AreaSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
} from 'lightweight-charts'
import type { IChartApi, SeriesMarker } from 'lightweight-charts'

import type { PricePoint, TransactionMarker } from './series'
import { toCandles, toVolume } from './candles'
import { toClosePoints } from './candles'

/** Chart rendering style. */
export type ChartRenderMode = 'line' | 'area' | 'candles'

/** App palette shared with `QuickOrderCard` / `MarketChart`. */
const COLORS = {
  background: '#181c24',
  text: '#869397',
  grid: '#3d494c',
  up: '#46fa9c',
  down: '#ff7f8b',
  border: '#3d494c',
  accent: '#4cd7f6',
  blue: '#2563eb',
  blueSoft: '#93c5fd',
  neutral: '#869397',
} as const

export interface CandlestickChartProps {
  /** Chronological price points (with optional `open`/`volume`). */
  series: PricePoint[]
  /** Line, area, or candlestick rendering. Defaults to `line`. */
  mode?: ChartRenderMode
  /** Container width in pixels. */
  width?: number
  /** Container height in pixels. */
  height?: number
  /** Transaction markers for the selected position. */
  markers?: TransactionMarker[]
  /** Last observed close to mark with a horizontal reference line. */
  lastClosePrice?: number | null
  /** Canonical last-close label rendered beside that line. */
  lastCloseLabel?: string | null
}

/** Shared empty default so a re-render keeps the same `markers` identity. */
const NO_MARKERS: TransactionMarker[] = []

/** Map app transaction markers to Lightweight Charts series markers. */
function toSeriesMarkers(markers: TransactionMarker[]): SeriesMarker<string>[] {
  return markers
    .filter((marker) => marker.date.trim() !== '')
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((marker) => {
      const isBuy = marker.operationType.toUpperCase() === 'BUY'
      return {
        time: marker.date,
        position: isBuy ? 'belowBar' : 'aboveBar',
        shape: isBuy ? 'arrowUp' : 'arrowDown',
        color: isBuy ? COLORS.up : COLORS.down,
        id: String(marker.id),
        text: marker.operationType,
      }
    })
}

/**
 * Render a Línea / Área / Velas chart with volume. Pure data mapping lives in
 * `candles.ts`; this component only owns the Lightweight Charts lifecycle.
 */
export function CandlestickChart({
  series,
  mode = 'line',
  width = 800,
  height = 380,
  markers = NO_MARKERS,
  lastClosePrice = null,
  lastCloseLabel = null,
}: CandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    // Skip chart creation entirely when a 2d canvas context is unavailable
    // (non-DOM test envs, blocked canvas): render the container only.
    const hasCanvas = (() => {
      try {
        return document.createElement('canvas').getContext('2d') !== null
      } catch {
        return false
      }
    })()
    if (!hasCanvas) return

    let chart: IChartApi | undefined
    try {
      chart = createChart(container, {
        // Fill the card's available width; `width`/`height` stay as fallbacks.
        autoSize: true,
        width,
        height,
        layout: {
          background: { color: COLORS.background },
          textColor: COLORS.text,
          fontFamily: "'JetBrains Mono', monospace",
          panes: { separatorColor: COLORS.border, separatorHoverColor: COLORS.border },
        },
        grid: {
          vertLines: { color: COLORS.grid, style: 3 },
          horzLines: { color: COLORS.grid, style: 3 },
        },
        rightPriceScale: { borderColor: COLORS.border },
        // Keep the fitted visible range across container resizes: without it,
        // the chart grows while bar spacing stays fixed and the extra width
        // becomes an empty gap on the left of the data.
        timeScale: { borderColor: COLORS.border, lockVisibleTimeRangeOnResize: true },
        crosshair: { mode: 1 },
      })

      const priceSeries =
        mode === 'candles'
          ? chart.addSeries(CandlestickSeries, {
              upColor: COLORS.up,
              downColor: COLORS.down,
              borderUpColor: COLORS.up,
              borderDownColor: COLORS.down,
              wickUpColor: COLORS.up,
              wickDownColor: COLORS.down,
            })
          : mode === 'area'
            ? chart.addSeries(AreaSeries, {
                lineColor: COLORS.blue,
                topColor: COLORS.blueSoft,
                bottomColor: 'rgba(147, 197, 253, 0)',
                lineWidth: 2,
              })
            : chart.addSeries(LineSeries, {
                color: COLORS.blue,
                lineWidth: 2,
              })

      if (mode === 'candles') {
        priceSeries.setData(toCandles(series))
      } else {
        priceSeries.setData(toClosePoints(series))
      }

      // Last observed close as a horizontal reference line.
      if (lastClosePrice !== null && Number.isFinite(lastClosePrice)) {
        priceSeries.createPriceLine({
          price: lastClosePrice,
          color: COLORS.accent,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title:
            lastCloseLabel !== null && lastCloseLabel.trim() !== ''
              ? lastCloseLabel
              : undefined,
        })
      }

      // Transaction markers.
      const seriesMarkers = toSeriesMarkers(markers)
      if (seriesMarkers.length > 0) {
        createSeriesMarkers(priceSeries, seriesMarkers)
      }

      // Volume pane, shared across all rendering styles.
      const volume = toVolume(series)
      if (volume.length > 0) {
        const volumeSeries = chart.addSeries(
          HistogramSeries,
          { color: COLORS.grid, priceFormat: { type: 'volume' }, priceScaleId: '' },
          1,
        )
        volumeSeries.setData(volume)
        const volumePane = chart.panes()[1]
        if (volumePane) {
          volumePane.setHeight(Math.max(60, Math.round(height * 0.22)))
          volumePane
            .priceScale('')
            .applyOptions({ scaleMargins: { top: 0.1, bottom: 0 } })
        }
      }

      chart.timeScale().fitContent()
    } catch {
      // A non-DOM or canvas-less environment must not break rendering.
    }

    return () => {
      try {
        chart?.remove()
      } catch {
        /* already disposed */
      }
      container.replaceChildren()
    }
  }, [series, mode, width, height, markers, lastClosePrice, lastCloseLabel])

  return (
    <div
      ref={containerRef}
      data-testid="candlestick-chart"
      style={{ width: '100%', height }}
      className="w-full"
    />
  )
}
