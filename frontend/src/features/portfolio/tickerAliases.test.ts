import { describe, expect, it } from 'vitest'

import type { TickerAliasResponse } from '../../api/client'
import { displayTicker } from './tickerAliases'

const aliases: TickerAliasResponse[] = [
  {
    id: 1,
    broker_ticker: 'AAPL',
    official_name: 'Apple Inc.',
    provider: 'ppi',
  },
]

describe('displayTicker', () => {
  it('resolves an alias by broker ticker, case-insensitively', () => {
    expect(displayTicker(aliases, 'aapl')).toBe('Apple Inc.')
  })

  it('resolves an alias by its official name', () => {
    expect(displayTicker(aliases, 'APPLE INC.')).toBe('Apple Inc.')
  })

  it('falls back to the canonical ticker when no alias matches', () => {
    expect(displayTicker(aliases, 'ALUA.BA')).toBe('ALUA.BA')
    expect(displayTicker([], 'ALUA.BA')).toBe('ALUA.BA')
  })
})
