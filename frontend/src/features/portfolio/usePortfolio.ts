/**
 * Data-fetching hook for the portfolio workspace.
 *
 * Positions and valuations load independently on purpose: listing positions
 * is a plain database read, while valuing them quotes every ticker on the
 * provider and can take seconds. Gating the table on valuations kept
 * "Posiciones en Cartera" stale after a transaction and invited duplicate
 * submissions, so positions render (and update) as soon as they arrive and
 * valuations land whenever the quotes finish. A valuations failure leaves
 * the last known valuations in place instead of blanking the workspace.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import type { CurrencyValuation, PortfolioPosition } from '../../api/client'
import { api } from '../../api/client'

/** Combined portfolio payload rendered by the workspace. */
export interface PortfolioData {
  positions: PortfolioPosition[]
  valuations: CurrencyValuation[]
}

export type PortfolioStatus = 'loading' | 'ready' | 'error'

/** Business identity of one position: ticker plus broker and category. */
export interface PortfolioIdentity {
  ticker: string
  broker: string
  category: string
}

export interface PortfolioResult {
  status: PortfolioStatus
  data: PortfolioData | null
  error: unknown
  /**
   * Refetch positions and resolve once that fetch has settled (successfully
   * or not), so callers can keep a transaction form locked until the new
   * position is reflected. Valuations refresh in the background and never
   * reject this promise.
   */
  reload: () => Promise<void>
  /**
   * Merge the position returned by `POST /api/v1/transactions` into the
   * current positions immediately, without waiting for any fetch. A `null`
   * result means the sale closed the position, so the identity is removed.
   */
  applyCreatedPosition: (created: PortfolioPosition | null, identity: PortfolioIdentity) => void
}

/** Stable key for one position identity. */
function positionKey(position: PortfolioIdentity): string {
  return `${position.ticker}|${position.broker}|${position.category}`
}

/**
 * Load positions and valuations together, but settle them independently.
 *
 * @param refreshToken External counter: any change triggers a refetch, letting
 *   the shell re-sync holdings after a mutation in another workspace.
 */
export function usePortfolio(refreshToken = 0): PortfolioResult {
  const [positions, setPositions] = useState<PortfolioPosition[] | null>(null)
  const [valuations, setValuations] = useState<CurrencyValuation[]>([])
  const [error, setError] = useState<unknown>(null)
  const positionsRef = useRef<PortfolioPosition[] | null>(null)
  const positionsSeqRef = useRef(0)
  const valuationsSeqRef = useRef(0)

  const applyPositions = useCallback((fetched: PortfolioPosition[]) => {
    positionsRef.current = fetched
    setError(null)
    setPositions(fetched)
  }, [])

  const applyPositionsError = useCallback((caught: unknown) => {
    // Only a first-load failure blanks the workspace; a failed refetch
    // keeps the last known positions on screen.
    if (positionsRef.current === null) {
      setError(caught)
    }
  }, [])

  const applyValuations = useCallback((fetched: CurrencyValuation[]) => {
    setValuations(fetched)
  }, [])

  useEffect(() => {
    let active = true
    const positionsSeq = ++positionsSeqRef.current
    const valuationsSeq = ++valuationsSeqRef.current
    api
      .listPortfolio()
      .then((fetched) => {
        if (active && positionsSeqRef.current === positionsSeq) applyPositions(fetched)
      })
      .catch((caught: unknown) => {
        if (active && positionsSeqRef.current === positionsSeq) applyPositionsError(caught)
      })
    api
      .getValuations()
      .then((fetched) => {
        if (active && valuationsSeqRef.current === valuationsSeq) applyValuations(fetched)
      })
      .catch(() => {
        // Valuations are presentation totals: keep the last known values (or
        // the empty initial ones) and never block or blank the positions.
      })
    return () => {
      active = false
    }
  }, [refreshToken, applyPositions, applyPositionsError, applyValuations])

  const reload = useCallback(async (): Promise<void> => {
    const positionsSeq = ++positionsSeqRef.current
    try {
      const fetched = await api.listPortfolio()
      if (positionsSeqRef.current === positionsSeq) applyPositions(fetched)
    } catch (caught) {
      if (positionsSeqRef.current === positionsSeq) applyPositionsError(caught)
    }
    const valuationsSeq = ++valuationsSeqRef.current
    void api
      .getValuations()
      .then((fetched) => {
        if (valuationsSeqRef.current === valuationsSeq) applyValuations(fetched)
      })
      .catch(() => {
        // Keep the last known valuations; positions already settled above.
      })
  }, [applyPositions, applyPositionsError, applyValuations])

  const applyCreatedPosition = useCallback(
    (created: PortfolioPosition | null, identity: PortfolioIdentity) => {
      const current = positionsRef.current
      if (current === null) {
        if (created !== null) {
          positionsRef.current = [created]
          setPositions([created])
        }
        return
      }
      let next: PortfolioPosition[]
      if (created === null) {
        const key = positionKey(identity)
        next = current.filter((position) => positionKey(position) !== key)
      } else {
        const key = positionKey(created)
        const index = current.findIndex((position) => positionKey(position) === key)
        next =
          index >= 0
            ? current.map((position, positionIndex) => (positionIndex === index ? created : position))
            : [...current, created]
      }
      positionsRef.current = next
      setPositions(next)
    },
    [],
  )

  const status: PortfolioStatus =
    positions !== null ? 'ready' : error !== null ? 'error' : 'loading'
  const data: PortfolioData | null = positions === null ? null : { positions, valuations }

  return { status, data, error, reload, applyCreatedPosition }
}
