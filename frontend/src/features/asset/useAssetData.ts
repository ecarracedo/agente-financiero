/**
 * Data-fetching hook for one asset's page.
 *
 * Loads the portfolio rows that hold the ticker, the ticker alias used as a
 * display name, and the transaction history across every broker that holds it.
 * Status is derived from the request key so a ticker change reports `loading`
 * until its own request settles, without writing state from the effect body.
 */

import { useCallback, useEffect, useState } from 'react'

import type {
  PortfolioPosition,
  TransactionSummary,
} from '../../api/client'
import { api } from '../../api/client'
import { displayTicker } from '../portfolio/tickerAliases'

export type AssetDataStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface AssetDataResult {
  status: AssetDataStatus
  /** Alias name when one exists, otherwise the ticker itself. */
  displayName: string
  /** Positions that hold this asset. */
  positions: PortfolioPosition[]
  /** Transactions for the ticker across every holding broker, newest first. */
  transactions: TransactionSummary[]
  error: unknown
  reload: () => void
}

interface ResolvedAsset {
  key: string
  displayName: string
  positions: PortfolioPosition[]
  transactions: TransactionSummary[]
}

interface FailedAsset {
  key: string
  error: unknown
}

/** Newest first; the id breaks ties inside the same timestamp. */
function byNewest(a: TransactionSummary, b: TransactionSummary): number {
  const byDate = b.occurred_at.localeCompare(a.occurred_at)
  return byDate !== 0 ? byDate : b.id - a.id
}

/**
 * Load everything the asset page needs for one ticker.
 *
 * @param ticker Canonical ticker; an empty value performs no request and
 *   returns `idle`.
 */
export function useAssetData(ticker: string): AssetDataResult {
  const [reloadToken, setReloadToken] = useState(0)
  const [resolved, setResolved] = useState<ResolvedAsset | null>(null)
  const [failure, setFailure] = useState<FailedAsset | null>(null)

  const key = `${ticker}|${reloadToken}`
  const idle = ticker === ''

  useEffect(() => {
    if (ticker === '') return

    let active = true
    const requestKey = `${ticker}|${reloadToken}`

    void (async () => {
      try {
        const [allPositions, aliases] = await Promise.all([
          api.listPortfolio(),
          api.listTickerAliases(),
        ])
        const positions = allPositions.filter(
          (position) => position.ticker.trim().toUpperCase() === ticker,
        )
        const brokers = [...new Set(positions.map((position) => position.broker))]
        const history = brokers.length
          ? (
              await Promise.all(
                brokers.map((broker) => api.listTransactions(ticker, broker)),
              )
            )
              .flat()
              .sort(byNewest)
          : []
        if (!active) return
        setResolved({
          key: requestKey,
          displayName: displayTicker(aliases, ticker),
          positions,
          transactions: history,
        })
        setFailure(null)
      } catch (error: unknown) {
        if (!active) return
        setFailure({ key: requestKey, error })
      }
    })()

    return () => {
      active = false
    }
  }, [ticker, reloadToken])

  const reload = useCallback(() => setReloadToken((token) => token + 1), [])

  if (idle) {
    return {
      status: 'idle',
      displayName: '',
      positions: [],
      transactions: [],
      error: null,
      reload,
    }
  }
  if (failure !== null && failure.key === key) {
    return {
      status: 'error',
      displayName: ticker,
      positions: [],
      transactions: [],
      error: failure.error,
      reload,
    }
  }
  if (resolved !== null && resolved.key === key) {
    return {
      status: 'ready',
      displayName: resolved.displayName,
      positions: resolved.positions,
      transactions: resolved.transactions,
      error: null,
      reload,
    }
  }
  return {
    status: 'loading',
    displayName: ticker,
    positions: [],
    transactions: [],
    error: null,
    reload,
  }
}
