/**
 * Settings workspace: user preferences for the trading terminal.
 *
 * Preferences live in `localStorage` (see `refreshInterval.ts` and
 * `catalogSettings.ts`), so they are per-browser and take effect immediately
 * without a backend round-trip.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router'

import { api } from '../../api/client'
import type { DerivedTickerResponse, PortfolioPosition, TickerAliasResponse } from '../../api/client'
import { ApiError } from '../../api/http'
import { TickerSearch } from '../../components/TickerSearch'
import type { TickerSuggestion } from '../../components/TickerSearch'
import {
  DEFAULT_ALERT_SOUND,
  readAlertSound,
  subscribeAlertSound,
  writeAlertSound,
} from '../alerts/alertSoundSettings'
import { marketApi } from '../market/marketApi'
import { TotpSettings } from './TotpSettings'
import {
  readTapeSymbols,
  subscribeTapeSymbols,
  tapeLabel,
  writeTapeSymbols,
} from './tapeSettings'
import {
  readBrokers,
  readCategories,
  subscribeCatalog,
  writeBrokers,
  writeCategories,
} from './catalogSettings'
import {
  DEFAULT_REFRESH_MINUTES,
  REFRESH_INTERVAL_OPTIONS,
  readRefreshMinutes,
  subscribeRefreshMinutes,
  writeRefreshMinutes,
} from './refreshInterval'

/** Options for the derived-ticker FX source selector. */
type DerivedFxSource = 'ccl' | 'mep' | 'none'

/**
 * Parse a positive factor typed by the user.
 *
 * Accepts both `1.234,56` and `1234.56`, mirroring the manual sell price in
 * the holdings table, and returns `null` for anything else so the preview
 * and the save action can refuse non-positive factors locally.
 */
function parseDerivedFactor(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const normalized = trimmed.includes(',')
    ? trimmed.replaceAll('.', '').replace(',', '.')
    : trimmed
  const value = Number(normalized)
  return Number.isFinite(value) && value > 0 ? value : null
}

/**
 * Editable list of values.
 *
 * Each list is stored as a whole array, so adding and removing always writes a
 * complete catalog instead of mutating a shared one.
 */
interface CatalogEditorProps {
  /** Field label shown above the list. */
  label: string
  /** Current values, in display order. */
  values: string[]
  /** Persist a new complete list. */
  onChange: (values: string[]) => void
  /** Placeholder for the add input. */
  placeholder: string
}

function CatalogEditor({ label, values, onChange, placeholder }: CatalogEditorProps) {
  const [draft, setDraft] = useState('')
  const trimmed = draft.trim()
  const canAdd = trimmed.length > 0 && !values.includes(trimmed)

  function add() {
    if (!canAdd) return
    onChange([...values, trimmed])
    setDraft('')
  }

  return (
    <div className="flex flex-col gap-3">
      <span className="text-sm text-[#dfe2ee]">{label}</span>
      <ul className="flex flex-wrap gap-2">
        {values.map((value) => (
          <li
            key={value}
            className="flex items-center gap-1.5 rounded-lg bg-[#1c2028] border border-[#3d494c]/40 px-2.5 py-1 text-xs font-mono text-[#bcc9cd]"
          >
            {value}
            <button
              type="button"
              aria-label={`Quitar ${value}`}
              onClick={() => onChange(values.filter((entry) => entry !== value))}
              className="text-[#869397] hover:text-[#ff7f8b] transition-colors"
            >
              <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                close
              </span>
            </button>
          </li>
        ))}
        {values.length === 0 ? (
          <li className="text-xs text-[#869397]">Sin valores. Se usarán los del sistema.</li>
        ) : null}
      </ul>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              add()
            }
          }}
          placeholder={placeholder}
          aria-label={`Agregar ${label}`}
          className="bg-[#1c2028] px-3 py-1.5 rounded-lg border border-[#3d494c]/40 text-sm text-white placeholder-[#869397] focus:outline-none focus:border-[#4cd7f6]"
        />
        <button
          type="button"
          onClick={add}
          disabled={!canAdd}
          className="px-3 py-1.5 rounded-lg bg-[#4cd7f6]/10 border border-[#4cd7f6]/30 text-xs font-mono text-[#4cd7f6] hover:bg-[#4cd7f6]/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          Agregar
        </button>
      </div>
    </div>
  )
}

/**
 * Ticker tape editor: pick indices/assets with the same asset search used by
 * the transaction form, so the header carousel shows what the user wants.
 */
function TickerTapeEditor({ symbols }: { symbols: string[] }) {
  const [draft, setDraft] = useState('')

  function addSuggestion(suggestion: TickerSuggestion) {
    if (!symbols.includes(suggestion.symbol)) {
      writeTapeSymbols([...symbols, suggestion.symbol])
    }
    setDraft('')
  }

  return (
    <div className="flex flex-col gap-3">
      <span className="text-sm text-[#dfe2ee]">Índices y activos del encabezado</span>
      <ul className="flex flex-wrap gap-2">
        {symbols.map((symbol) => (
          <li
            key={symbol}
            className="flex items-center gap-1.5 rounded-lg bg-[#1c2028] border border-[#3d494c]/40 px-2.5 py-1 text-xs font-mono text-[#bcc9cd]"
          >
            {tapeLabel(symbol)}
            <button
              type="button"
              aria-label={`Quitar ${symbol}`}
              onClick={() => writeTapeSymbols(symbols.filter((entry) => entry !== symbol))}
              className="text-[#869397] hover:text-[#ff7f8b] transition-colors"
            >
              <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                close
              </span>
            </button>
          </li>
        ))}
      </ul>
      <TickerSearch
        label="Agregar índice o activo"
        value={draft}
        onChange={setDraft}
        onSelect={addSuggestion}
        search={marketApi.searchTickers}
      />
      <p className="text-xs text-[#869397]">
        Se muestran de a 4 en el encabezado y rotan automáticamente si hay más.
      </p>
    </div>
  )
}

/** Render the preferences available to the user. */
export function SettingsPage() {
  const refreshMinutes = useSyncExternalStore(
    subscribeRefreshMinutes,
    readRefreshMinutes,
    () => DEFAULT_REFRESH_MINUTES,
  )
  const brokers = useSyncExternalStore(subscribeCatalog, readBrokers, readBrokers)
  const categories = useSyncExternalStore(subscribeCatalog, readCategories, readCategories)
  const tapeSymbols = useSyncExternalStore(subscribeTapeSymbols, readTapeSymbols, readTapeSymbols)
  const alertSound = useSyncExternalStore(
    subscribeAlertSound,
    readAlertSound,
    () => DEFAULT_ALERT_SOUND,
  )

  const [positions, setPositions] = useState<PortfolioPosition[]>([])
  const [aliases, setAliases] = useState<TickerAliasResponse[]>([])
  const [aliasTarget, setAliasTarget] = useState('')
  // A pending edit, tagged with the asset it belongs to. Keeping the tag means a
  // selection change can never write an old draft onto a different asset.
  const [aliasDraft, setAliasDraft] = useState<{ ticker: string; value: string } | null>(
    null,
  )
  const [aliasSaving, setAliasSaving] = useState(false)
  const [perHundred, setPerHundred] = useState<string[]>([])
  const [perHundredDraft, setPerHundredDraft] = useState('')
  const [perHundredSaving, setPerHundredSaving] = useState(false)
  const [derivedTickers, setDerivedTickers] = useState<DerivedTickerResponse[]>([])
  const [derivedDraft, setDerivedDraft] = useState('')
  const [derivedSource, setDerivedSource] = useState('')
  const [derivedCurrency, setDerivedCurrency] = useState('ARS')
  const [derivedFxSource, setDerivedFxSource] = useState<DerivedFxSource>('ccl')
  const [derivedFactor, setDerivedFactor] = useState('1')
  const [derivedPreview, setDerivedPreview] = useState<string | null>(null)
  const [derivedSaving, setDerivedSaving] = useState(false)
  const [derivedError, setDerivedError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([api.listPortfolio(), api.listTickerAliases()])
      .then(([portfolio, aliasList]) => {
        if (!active) return
        setPositions(portfolio)
        setAliases(aliasList)
      })
      .catch(() => {
        // The editor stays empty when the data source is unavailable.
      })
    return () => {
      active = false
    }
  }, [])

  // Every workspace stays mounted behind the router shell, so the flagged list
  // is fetched only when the user actually opens Configuración. Loading it on
  // every mount would add a request to every other workspace's test too.
  const location = useLocation()
  const settingsVisible = location.pathname.startsWith('/configuracion')
  useEffect(() => {
    if (!settingsVisible) return
    let active = true
    api
      .listPercentOfParTickers()
      .then((response) => {
        if (active) setPerHundred(response.tickers)
      })
      .catch(() => {
        // Keep the empty list when the settings source is unavailable.
      })
    api
      .listDerivedTickers()
      .then((response) => {
        if (active) setDerivedTickers(response)
      })
      .catch(() => {
        // Keep the empty list when the settings source is unavailable.
      })
    return () => {
      active = false
    }
  }, [settingsVisible])

  // Live preview of a derived price: reference quote × factor × FX. Debounced
  // so typing a reference ticker does not fire a request per keystroke.
  useEffect(() => {
    const source = derivedSource.trim().toUpperCase()
    const factor = parseDerivedFactor(derivedFactor)
    if (!source || factor === null) {
      setDerivedPreview(null)
      return
    }
    let active = true
    const timer = setTimeout(() => {
      Promise.all([marketApi.getAnalysis(source, '1mo'), api.getDollarRates()])
        .then(([analysis, rates]) => {
          if (!active) return
          const sourcePrice = analysis.current_price ? Number(analysis.current_price) : null
          const fxRaw = derivedFxSource === 'none' ? '1' : rates[derivedFxSource]
          const fx = fxRaw ? Number(fxRaw) : null
          if (
            sourcePrice === null ||
            !Number.isFinite(sourcePrice) ||
            fx === null ||
            !Number.isFinite(fx)
          ) {
            setDerivedPreview(null)
            return
          }
          const currency = derivedCurrency.trim().toUpperCase() || 'ARS'
          const value = sourcePrice * factor * fx
          setDerivedPreview(
            `$ ${value.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`,
          )
        })
        .catch(() => {
          if (active) setDerivedPreview(null)
        })
    }, 400)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [derivedSource, derivedFxSource, derivedFactor, derivedCurrency])

  const aliasByTicker = new Map(
    aliases.map((alias) => [alias.broker_ticker.toUpperCase(), alias]),
  )

  /** Assets actually held, using alias broker_ticker (official name) when available, else raw ticker. */
  const heldTickers = Array.from(
    new Set(
      positions.map((position) => {
        const alias = aliasByTicker.get(position.ticker.toUpperCase())
        return alias ? alias.broker_ticker.toUpperCase() : position.ticker.toUpperCase()
      }),
    ),
  ).sort()

  /** What the input shows: the pending edit, else what is stored for the target. */
  const storedName =
    aliasTarget === '' ? '' : (aliasByTicker.get(aliasTarget)?.official_name ?? '')
  const draftValue =
    aliasDraft !== null && aliasDraft.ticker === aliasTarget ? aliasDraft.value : storedName

  async function saveAlias() {
    if (aliasTarget === '') return
    const stored = aliasByTicker.get(aliasTarget)
    const officialName = draftValue.trim()
    setAliasSaving(true)
    try {
      if (officialName === '') {
        if (!stored) return
        await api.deleteTickerAlias(stored.id)
        setAliases((prev) => prev.filter((alias) => alias.id !== stored.id))
        return
      }
      const saved = await api.createTickerAlias({
        broker_ticker: aliasTarget,
        official_name: officialName,
        provider: 'ppi',
      })
      setAliases((prev) => [
        ...prev.filter(
          (alias) => alias.broker_ticker.toUpperCase() !== aliasTarget,
        ),
        saved,
      ])
      setAliasDraft(null)
    } catch {
      // Keep the previous state when the write fails.
    } finally {
      setAliasSaving(false)
    }
  }

  async function removeAlias(alias: TickerAliasResponse) {
    try {
      await api.deleteTickerAlias(alias.id)
      setAliases((prev) => prev.filter((entry) => entry.id !== alias.id))
    } catch {
      // Keep the row when the delete fails.
    }
  }

  /**
   * Persist the flagged per-100-nominal ticker list.
   *
   * Returns whether the backend accepted the write so the caller can clear its
   * draft only on success.
   */
  async function savePercentOfPar(next: string[]): Promise<boolean> {
    setPerHundredSaving(true)
    try {
      const saved = await api.setPercentOfParTickers({ tickers: next })
      setPerHundred(saved.tickers)
      return true
    } catch {
      // Keep the previous list when the write fails.
      return false
    } finally {
      setPerHundredSaving(false)
    }
  }

  async function addPercentOfPar() {
    const candidate = perHundredDraft.trim().toUpperCase()
    if (candidate === '' || perHundred.includes(candidate)) return
    if (await savePercentOfPar([...perHundred, candidate])) {
      setPerHundredDraft('')
    }
  }

  async function removePercentOfPar(ticker: string) {
    await savePercentOfPar(perHundred.filter((entry) => entry !== ticker))
  }

  /**
   * Create or replace a derived ticker from the form data.
   *
   * Client-side checks mirror the API rules (non-empty tickers, ISO currency,
   * positive factor) so mistakes surface inline; the backend detail is shown
   * when it rejects the definition (for example a reference that does not
   * quote).
   */
  async function saveDerived() {
    const ticker = derivedDraft.trim().toUpperCase()
    const sourceTicker = derivedSource.trim().toUpperCase()
    const currency = derivedCurrency.trim().toUpperCase()
    const factor = parseDerivedFactor(derivedFactor)
    if (!ticker || !sourceTicker) {
      setDerivedError('Completá el ticker creado y la referencia.')
      return
    }
    if (ticker === sourceTicker) {
      setDerivedError('El ticker creado debe ser distinto de la referencia.')
      return
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
      setDerivedError('La moneda debe tener 3 letras (ej.: ARS).')
      return
    }
    if (factor === null) {
      setDerivedError('El factor debe ser un número positivo.')
      return
    }
    setDerivedSaving(true)
    setDerivedError(null)
    try {
      const saved = await api.createDerivedTicker({
        ticker,
        source_ticker: sourceTicker,
        currency,
        fx_source: derivedFxSource,
        factor: String(factor),
      })
      setDerivedTickers((prev) => [
        ...prev.filter((entry) => entry.ticker.toUpperCase() !== ticker),
        saved,
      ])
      setDerivedDraft('')
      setDerivedSource('')
      setDerivedFactor('1')
    } catch (caught) {
      setDerivedError(
        caught instanceof ApiError && typeof caught.detail === 'string'
          ? caught.detail
          : 'No se pudo crear el activo derivado.',
      )
    } finally {
      setDerivedSaving(false)
    }
  }

  async function removeDerived(ticker: string) {
    try {
      await api.deleteDerivedTicker(ticker)
      setDerivedTickers((prev) => prev.filter((entry) => entry.ticker !== ticker))
    } catch {
      // Keep the row when the delete fails.
    }
  }

  return (
    <section aria-labelledby="settings-heading" className="space-y-6">
      <header>
        <h1 id="settings-heading" className="text-xl font-semibold text-white font-headline">
          Configuración
        </h1>
        <p className="text-sm text-[#869397] mt-1">Preferencias del terminal</p>
      </header>

      <div className="bg-[#181c24]/80 backdrop-blur-md rounded-xl border border-[#3d494c]/30 overflow-hidden">
        <div className="px-6 py-4 border-b border-[#3d494c]/20">
          <h2 className="text-sm font-semibold text-white">Precios de cartera</h2>
          <p className="text-xs text-[#869397] mt-1">
            Cada cuánto se vuelven a consultar las cotizaciones de las posiciones abiertas.
          </p>
        </div>
        <div className="px-6 py-4 flex items-center justify-between gap-6">
          <label htmlFor="refresh-interval" className="flex flex-col">
            <span className="text-sm text-[#dfe2ee]">Intervalo de actualización</span>
            <span className="text-xs text-[#869397]">
              Se aplica a la tabla de posiciones en cartera.
            </span>
          </label>
          <select
            id="refresh-interval"
            value={refreshMinutes}
            onChange={(event) => writeRefreshMinutes(Number(event.target.value))}
            className="bg-[#1c2028] px-3 py-1.5 rounded-lg border border-[#3d494c]/40 text-sm text-white focus:outline-none focus:border-[#4cd7f6]"
          >
            {REFRESH_INTERVAL_OPTIONS.map((minutes) => (
              <option key={minutes} value={minutes} className="bg-[#181c24] text-white">
                Cada {minutes} {minutes === 1 ? 'minuto' : 'minutos'}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="bg-[#181c24]/80 backdrop-blur-md rounded-xl border border-[#3d494c]/30 overflow-hidden">
        <div className="px-6 py-4 border-b border-[#3d494c]/20">
          <h2 className="text-sm font-semibold text-white">Alertas</h2>
          <p className="text-xs text-[#869397] mt-1">
            Sonido que acompaña al popup cuando se dispara una alerta de precio.
          </p>
        </div>
        <div className="px-6 py-4 flex items-center justify-between gap-6">
          <label htmlFor="alert-sound" className="flex flex-col">
            <span className="text-sm text-[#dfe2ee]">Sonido de alertas</span>
            <span className="text-xs text-[#869397]">
              El navegador habilita el audio recién después de la primera interacción.
            </span>
          </label>
          <input
            id="alert-sound"
            type="checkbox"
            checked={alertSound}
            onChange={(event) => writeAlertSound(event.target.checked)}
            className="w-4 h-4 accent-[#06b6d4] cursor-pointer"
          />
        </div>
      </div>

      <div className="bg-[#181c24]/80 backdrop-blur-md rounded-xl border border-[#3d494c]/30 overflow-hidden">
        <div className="px-6 py-4 border-b border-[#3d494c]/20">
          <h2 className="text-sm font-semibold text-white">Catálogo de cartera</h2>
          <p className="text-xs text-[#869397] mt-1">
            Valores disponibles en los selectores de broker y activo de "Posiciones en Cartera"
            y de "Registrar Transacciones".
          </p>
        </div>
        <div className="px-6 py-4 flex flex-col gap-6">
          <CatalogEditor
            label="Brokers"
            values={brokers}
            onChange={writeBrokers}
            placeholder="Ej.: COCOS"
          />
          <CatalogEditor
            label="Tipos de activo"
            values={categories}
            onChange={writeCategories}
            placeholder="Ej.: Obligación Negociable"
          />
        </div>
      </div>

      <div className="relative z-10 bg-[#181c24]/80 backdrop-blur-md rounded-xl border border-[#3d494c]/30">
        <div className="px-6 py-4 border-b border-[#3d494c]/20 rounded-t-xl">
          <h2 className="text-sm font-semibold text-white">Cinta de índices</h2>
          <p className="text-xs text-[#869397] mt-1">
            Índices y activos que rotan en el encabezado de la aplicación.
          </p>
        </div>
        <div className="px-6 py-4">
          <TickerTapeEditor symbols={tapeSymbols} />
        </div>
      </div>

      <div className="bg-[#181c24]/80 backdrop-blur-md rounded-xl border border-[#3d494c]/30 overflow-hidden">
        <div className="px-6 py-4 border-b border-[#3d494c]/20">
          <h2 className="text-sm font-semibold text-white">Alias de cotización</h2>
          <p className="text-xs text-[#869397] mt-1">
            Elegí uno de tus activos en cartera y definí con qué nombre lo publica el
            proveedor de datos (PPI).
          </p>
        </div>
        <div className="px-6 py-4 flex flex-col gap-4">
          {heldTickers.length === 0 ? (
            <p className="text-xs text-[#869397]">
              No hay activos registrados en la cartera.
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <label htmlFor="alias-asset" className="text-xs text-[#869397]">
                  Activo a configurar
                </label>
                <select
                  id="alias-asset"
                  aria-label="Activo a configurar"
                  value={aliasTarget}
                  onChange={(event) => {
                    setAliasTarget(event.target.value)
                    setAliasDraft(null)
                  }}
                  className="bg-[#1c2028] px-3 py-1.5 rounded-lg border border-[#3d494c]/40 text-sm text-white focus:outline-none focus:border-[#4cd7f6]"
                >
                  <option value="" className="bg-[#181c24] text-white">
                    Elegí un activo…
                  </option>
                  {heldTickers.map((ticker) => (
                    <option key={ticker} value={ticker} className="bg-[#181c24] text-white">
                      {ticker}
                    </option>
                  ))}
                </select>
              </div>

              {aliasTarget === '' ? null : (
                <div className="flex flex-col gap-1">
                  <label htmlFor="alias-name" className="text-xs text-[#869397]">
                    Alias de {aliasTarget}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="alias-name"
                      aria-label={`Alias de ${aliasTarget}`}
                      type="text"
                      value={draftValue}
                      onChange={(event) =>
                        setAliasDraft({ ticker: aliasTarget, value: event.target.value })
                      }
                      placeholder="Ej.: Delta Recursos Naturales Clase A"
                      className="flex-1 bg-[#1c2028] px-3 py-1.5 rounded-lg border border-[#3d494c]/40 text-sm text-white placeholder-[#869397] focus:outline-none focus:border-[#4cd7f6]"
                    />
                    <button
                      type="button"
                      onClick={() => void saveAlias()}
                      disabled={aliasSaving}
                      className="px-3 py-1.5 rounded-lg bg-[#4cd7f6]/10 border border-[#4cd7f6]/30 text-xs font-mono text-[#4cd7f6] hover:bg-[#4cd7f6]/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      Guardar alias
                    </button>
                  </div>
                  <p className="text-[11px] text-[#869397]">
                    Nombre exacto del instrumento en PPI. Vacío = se cotiza con el propio
                    ticker.
                  </p>
                </div>
              )}
            </>
          )}

          <div className="flex flex-col gap-2 pt-2 border-t border-[#3d494c]/20">
            <span className="text-[10px] font-mono uppercase tracking-wide text-[#869397]">
              Alias configurados
            </span>
            {aliases.length === 0 ? (
              <p className="text-xs text-[#869397]">Sin alias configurados.</p>
            ) : (
              aliases.map((alias) => (
                <div
                  key={alias.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#1c2028] border border-[#3d494c]/40 px-3 py-2 text-xs font-mono text-[#bcc9cd]"
                >
                  <span>
                    <span className="text-[#4cd7f6]">{alias.broker_ticker}</span>
                    <span className="text-[#869397] mx-2">→</span>
                    {alias.official_name}
                  </span>
                  <button
                    type="button"
                    aria-label={`Quitar alias ${alias.broker_ticker}`}
                    onClick={() => void removeAlias(alias)}
                    className="text-[#869397] hover:text-[#ff7f8b] transition-colors"
                  >
                    <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                      close
                    </span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="bg-[#181c24]/80 backdrop-blur-md rounded-xl border border-[#3d494c]/30 overflow-hidden">
        <div className="px-6 py-4 border-b border-[#3d494c]/20">
          <h2 className="text-sm font-semibold text-white">Cotización cada 100 nominales</h2>
          <p className="text-xs text-[#869397] mt-1">
            Las ONs y letras de BYMA cotizan por cada 100 nominales y Yahoo no lo informa:
            marcá acá los tickers que deben dividirse por 100 para que el valor de la
            posición sea correcto.
          </p>
        </div>
        <div className="px-6 py-4 flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="per-hundred-ticker" className="text-xs text-[#869397]">
              Ticker a marcar
            </label>
            <div className="flex items-center gap-2">
              <input
                id="per-hundred-ticker"
                aria-label="Ticker cotizado cada 100 nominales"
                type="text"
                value={perHundredDraft}
                onChange={(event) => setPerHundredDraft(event.target.value)}
                placeholder="Ej.: YFCOO.BA"
                className="flex-1 bg-[#1c2028] px-3 py-1.5 rounded-lg border border-[#3d494c]/40 text-sm text-white placeholder-[#869397] focus:outline-none focus:border-[#4cd7f6]"
              />
              <button
                type="button"
                aria-label="Agregar ticker"
                onClick={() => void addPercentOfPar()}
                disabled={perHundredSaving}
                className="px-3 py-1.5 rounded-lg bg-[#4cd7f6]/10 border border-[#4cd7f6]/30 text-xs font-mono text-[#4cd7f6] hover:bg-[#4cd7f6]/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Agregar
              </button>
            </div>
            <p className="text-[11px] text-[#869397]">
              Aplica a la cotización actual y al histórico. Los instrumentos que ya
              resuelve PPI no se ven afectados.
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-2 border-t border-[#3d494c]/20">
            <span className="text-[10px] font-mono uppercase tracking-wide text-[#869397]">
              Tickers marcados
            </span>
            {perHundred.length === 0 ? (
              <p className="text-xs text-[#869397]">Ningún ticker marcado.</p>
            ) : (
              perHundred.map((ticker) => (
                <div
                  key={ticker}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#1c2028] border border-[#3d494c]/40 px-3 py-2 text-xs font-mono text-[#bcc9cd]"
                >
                  <span className="text-[#4cd7f6]">{ticker}</span>
                  <button
                    type="button"
                    aria-label={`Quitar ticker ${ticker}`}
                    onClick={() => void removePercentOfPar(ticker)}
                    className="text-[#869397] hover:text-[#ff7f8b] transition-colors"
                  >
                    <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                      close
                    </span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="bg-[#181c24]/80 backdrop-blur-md rounded-xl border border-[#3d494c]/30 overflow-hidden">
        <div className="px-6 py-4 border-b border-[#3d494c]/20">
          <h2 className="text-sm font-semibold text-white">Activos derivados</h2>
          <p className="text-xs text-[#869397] mt-1">
            Creá un ticker que no cotiza en ningún lado (por ejemplo BTC-ARS) y valualo
            desde una referencia que sí cotiza (BTC-USD), multiplicada por el factor y
            el tipo de cambio elegidos.
          </p>
        </div>
        <div className="px-6 py-4 flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="derived-ticker"
                className="text-[10px] font-mono text-[#869397] uppercase"
              >
                Ticker creado
              </label>
              <input
                id="derived-ticker"
                type="text"
                value={derivedDraft}
                onChange={(event) => setDerivedDraft(event.target.value)}
                placeholder="Ej.: BTC-ARS"
                className="bg-[#1c2028] px-2.5 py-1.5 rounded-lg border border-[#3d494c]/30 text-xs font-mono text-white placeholder-[#869397] focus:outline-none focus:border-[#4cd7f6]"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label
                htmlFor="derived-currency"
                className="text-[10px] font-mono text-[#869397] uppercase"
              >
                Moneda
              </label>
              <input
                id="derived-currency"
                type="text"
                value={derivedCurrency}
                onChange={(event) => setDerivedCurrency(event.target.value)}
                placeholder="ARS"
                maxLength={3}
                className="bg-[#1c2028] px-2.5 py-1.5 rounded-lg border border-[#3d494c]/30 text-xs font-mono text-white placeholder-[#869397] focus:outline-none focus:border-[#4cd7f6]"
              />
            </div>
          </div>

          <TickerSearch
            id="derived-source"
            label="Ticker de referencia"
            value={derivedSource}
            onChange={setDerivedSource}
            search={marketApi.searchTickers}
            placeholder="Buscar activo que sí cotiza…"
            density="compact"
          />

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="derived-fx-source"
                className="text-[10px] font-mono text-[#869397] uppercase"
              >
                Fuente de cambio
              </label>
              <select
                id="derived-fx-source"
                value={derivedFxSource}
                onChange={(event) =>
                  setDerivedFxSource(event.target.value as DerivedFxSource)
                }
                className="bg-[#1c2028] px-2.5 py-1.5 rounded-lg border border-[#3d494c]/30 text-xs font-mono text-white focus:outline-none focus:border-[#4cd7f6]"
              >
                <option value="ccl">CCL</option>
                <option value="mep">MEP</option>
                <option value="none">Solo factor</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label
                htmlFor="derived-factor"
                className="text-[10px] font-mono text-[#869397] uppercase"
              >
                Factor
              </label>
              <input
                id="derived-factor"
                type="text"
                inputMode="decimal"
                value={derivedFactor}
                onChange={(event) => setDerivedFactor(event.target.value)}
                placeholder="1"
                className="bg-[#1c2028] px-2.5 py-1.5 rounded-lg border border-[#3d494c]/30 text-xs font-mono text-white placeholder-[#869397] focus:outline-none focus:border-[#4cd7f6]"
              />
            </div>
          </div>

          {derivedPreview ? (
            <p className="text-xs font-mono text-[#bcc9cd]">
              Precio derivado estimado:{' '}
              <span className="text-white font-bold">{derivedPreview}</span>
            </p>
          ) : (
            <p className="text-[11px] text-[#869397]">
              La vista previa se calcula con la cotización y el tipo de cambio actuales.
              El histórico del gráfico se convierte con el cambio de hoy.
            </p>
          )}

          {derivedError ? (
            <p role="alert" className="text-xs font-mono text-[#ffb4ab]">
              {derivedError}
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => void saveDerived()}
            disabled={derivedSaving}
            className="w-full py-2 bg-[#06b6d4] hover:bg-[#4cd7f6] text-[#003640] text-xs font-semibold rounded-lg shadow-md disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {derivedSaving ? 'Guardando…' : 'Crear activo derivado'}
          </button>

          <div className="flex flex-col gap-2 pt-2 border-t border-[#3d494c]/20">
            <span className="text-[10px] font-mono uppercase tracking-wide text-[#869397]">
              Activos derivados configurados
            </span>
            {derivedTickers.length === 0 ? (
              <p className="text-xs text-[#869397]">Ningún activo derivado configurado.</p>
            ) : (
              derivedTickers.map((entry) => (
                <div
                  key={entry.ticker}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#1c2028] border border-[#3d494c]/40 px-3 py-2 text-xs font-mono text-[#bcc9cd]"
                >
                  <span>
                    <span className="text-[#4cd7f6]">{entry.ticker}</span>
                    {` desde ${entry.source_ticker} · ${entry.currency} · ${entry.fx_source.toUpperCase()} · factor ${entry.factor}`}
                  </span>
                  <button
                    type="button"
                    aria-label={`Quitar activo derivado ${entry.ticker}`}
                    onClick={() => void removeDerived(entry.ticker)}
                    className="text-[#869397] hover:text-[#ff7f8b] transition-colors"
                  >
                    <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                      close
                    </span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <TotpSettings />
    </section>
  )
}
