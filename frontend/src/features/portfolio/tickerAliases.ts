/**
 * Ticker alias lookup shared by the portfolio and the asset page.
 *
 * Aliases are cosmetic: the canonical ticker is always the asset identity, and
 * a user-defined alias only replaces it when one exists. The lookup accepts both
 * directions because a position may store either the broker ticker or the
 * official name.
 */

import type { TickerAliasResponse } from '../../api/client'

/**
 * Resolve the display name for a ticker from the alias list.
 *
 * @param aliases User-defined aliases from `GET /api/v1/ticker-aliases`.
 * @param ticker Canonical ticker to resolve.
 * @returns The alias official name when one matches (by broker ticker or by
 *   official name), otherwise the ticker unchanged.
 */
export function displayTicker(aliases: TickerAliasResponse[], ticker: string): string {
  const normalized = ticker.trim().toUpperCase()
  const byBroker = aliases.find(
    (alias) => alias.broker_ticker.toUpperCase() === normalized,
  )
  if (byBroker) return byBroker.official_name
  const byOfficial = aliases.find(
    (alias) => alias.official_name.toUpperCase() === normalized,
  )
  return byOfficial ? byOfficial.official_name : ticker
}
