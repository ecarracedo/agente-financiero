# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased] - 2026-11-06

### Security
- **API No Longer Published**: The backend API no longer publishes a host port. It answers only on the Compose network, through the frontend proxy, closing the unauthenticated-public-API exposure in single-user mode (task 1.1, design D1). `API_PORT` is no longer interpolated and direct-API access requires a future authentication decision. Dev/local flows (Vite proxy, `generate:api:live`) keep their local `localhost:8000` targets.

### Added
- **Derived Tickers**: Configuración → "Activos derivados" defines synthetic symbols that quote nowhere (for example `BTC-ARS`) priced from a quoting reference (`BTC-USD`) × factor × FX source (`ccl`, `mep`, or factor-only `none`), with a live price preview before saving (`GET/POST/DELETE /api/v1/derived-tickers`; the reference must quote at creation and cannot itself be derived). Definitions persist as JSON in `app_settings` (the percent-of-par pattern, no migration) and resolve in a backend `DerivedMarketDataProvider` wrapping the composite provider, so holdings, the asset page, valuations, alerts and wishlist treat the derived ticker like any other; a missing reference quote or missing FX rate yields no quote instead of a guess. Historical series convert with the current FX rate (percentage moves stay correct; historical levels are approximate).
- **TradingView-style Candlestick Chart + OHLCV**: `GET /api/v1/analysis/{ticker}` historical bars now expose optional `open` (canonical money string) and `volume` (canonical non-negative quantity string), read from yfinance `Open`/`Volume`; `open` gets the same per-100-nominal bond scaling as `close`/`high`/`low`, `volume` is never scaled, `0` volume is kept, and providers without OHLCV (e.g. PPI close-only) keep `null`. The asset page's chart unifies **Línea**, **Área** and **Velas** on TradingView **Lightweight Charts** v5: shared dark theme, full card width, crosshair, zoom/pan, transaction markers, last-close line, volume pane; **Velas** renders daily candles + volume; real data only, no invented bars; falls back to line when OHLC is insufficient. Same OHLCV shape also flows to wishlist history. OpenAPI snapshot, generated types, and MSW mocks stay in sync. **New runtime dependency: `lightweight-charts`.**
- **Per-Asset Detail Page**: Clicking a holding's ticker opens a dynamic page at `/activo/<ticker>` with that asset's real data: current price and variation, 52-week range, moving averages 50/200, last-session high/low, a price chart with period (`1mo`…`5y`) and line/area selectors, technical signals, the per-broker position (quantity, weighted average, value, P&L, variation) with totals, and the ticker's transactions. The route is URL-driven, works for any symbol including dotted ones (`ALUA.BA`), is reached from the holdings table and stays out of the sidebar navigation. Only fields the backend actually exposes are shown; the reference design's market cap, P/E, beta, analyst consensus and earnings are omitted rather than invented.
- **Wishlist Analysis**: The wishlist workspace now analyzes each ticker with a 3M/6M/12M price-history chart and monthly/period variation. `GET /api/v1/wishlist/{ticker}/history?period=<3mo|6mo|1y>` returns chronological closes and canonical string percentages, with 404 for tickers outside the wishlist. The analysis card reuses `QuickOrderCard` tokens and `MarketChart`, with explicit loading, empty and error states; the OpenAPI snapshot, generated types and MSW mocks stay in sync.
- **Cached yfinance Lookups**: `CompositeMarketDataProvider` now caches quote info, quotes and historical series for 15 minutes, with injectable TTL and clock. Repeated ticker lookups reuse successful results and retry failures immediately, while PPI-first routing and per-100 bond scaling stay unchanged.
- **Alert Email and Global Popup**: Target-price crossings now reach the user through two channels. The background scheduler sends one SMTP email per new event (`AlertNotifierPort` with a stdlib `smtplib` adapter; `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_USE_TLS`, `SMTP_TIMEOUT` and optional `ALERT_EMAIL_TO` in Compose/`.env.example`, defaulting to `AUTH_EMAIL`). Migration `a0009_alert_email_sent` adds `emailed_at`, backfills historical rows as already sent, and lets the scheduler retry only failed sends without duplicating or stopping the evaluation loop. An empty `SMTP_HOST` builds a no-op notifier, so existing deployments need no mail server. The in-app popup polls the event feed from `WorkspaceShell` on any workspace, seeds pre-existing ids as seen, deduplicates by event id, and never acknowledges on close. A short WebAudio beep is on by default, toggleable in Configuración → "Alertas", unlocked by the first click and silently skipped when audio is blocked. All popup visuals reuse the `QuickOrderCard` tokens.
- **Triggered Alert Events**: Every detected crossing is persisted (`alert_event_records`, migration `a0008_alert_events`) and the alerts workspace lists it — ticker, message, observed price and detection time — with an Acknowledge action per event and a "Check now" button that runs a pass through `POST /api/v1/alerts/evaluate`. A background scheduler evaluates every alert every 300 s inside the API process, so the events wait for the user in the workspace. Each crossing persists once; `GET /api/v1/alerts/events` lists pending events newest first and `POST /api/v1/alerts/events/{id}/acknowledge` marks one as seen (404 otherwise) without touching the alert or its position.
- **Deployment Guide (Domain and TLS)**: [`docs/operations/deploy.md`](docs/operations/deploy.md) documents publishing the stack under a real domain in Coolify: the single-origin design and why CORS must not be added, the environment variables that matter (`VITE_API_BASE_URL` is a build-time value and needs a rebuild, `COOKIE_SECURE=1`), the rule that a Coolify domain must point at the container port (`80`), DNS requirements for certificate issuance, verification commands, and the causes behind a Bad Gateway on the public domain. The README links to it from both language sections.
- **Per-100-Nominal Ticker Flag**: Yahoo Finance reports Argentine ONs such as `YFCOO.BA` as `EQUITY` with no bond marker, so the `quoteType == "BOND"` conversion never fired and positions were valued 100x too high. Configuración now has a "Cotización cada 100 nominales" section backed by `GET/PUT /api/v1/percent-of-par-tickers` (stored in `app_settings`, no migration). Flagged tickers are divided by 100 in both the yfinance provider and the composite fallback, for current quotes and historical series. PPI-served instruments are unaffected because PPI already reports per-100 prices divided by 100.
- **Alert Listing and Removal**: `GET /api/v1/alerts` returns every configured alert (`scope`, `ticker`, `broker`, `category`, `currency`, `target_price`, `intent`, `last_observed_price`) in a stable order: portfolio first, ticker A→Z. `DELETE /api/v1/portfolio/{ticker}/alert?broker=&category=` and `DELETE /api/v1/wishlist/{ticker}/alert` remove one alert without touching the position or the wishlist entry. The Alerts workspace lists configured alerts and prefills the panel with the saved target and type.
- **Accumulated Performance (Snapshots)**: `GET /api/v1/portfolio/snapshots` builds an ARS-denominated daily snapshot range (default 30 days) valued at current market prices with CCL conversion for USD positions. `POST /api/v1/portfolio/snapshots` creates the range; `GET/PUT /api/v1/portfolio/snapshot/schedule` configures the snapshot hour/timezone (default 17 hs Argentina, UTC-3). The `HistoricalChartCard` consumes this endpoint instead of recalculating on demand; no benchmark line, no hardcoded data. New tables: `portfolio_daily_snapshots` and `app_settings` (Alembic migration `a0007_daily_snapshot`).
- **Header + Portfolio Rework**: Portfolio total now shows in ARS (USD market value at CCL); new `GET /api/v1/fx/dollars` endpoint computes MEP (GD30/GD30D) and CCL (AAPL Cedear 20:1 over AAPL) with the RAVA methodology from own providers. TOTAL uses the backend `gain_loss_percent`; 24H is the holdings-weighted daily move from each position's series (no more hardcoded percentages). Header drops the asset search and the Trader Pro block; the SPX/NDX/BTC tape is now a continuous ticker that scrolls the configured symbols without navigation arrows. Tape configuration moved to the Configuración workspace ("Cinta de índices" section) reusing the transaction asset search (`TickerSearch`). Labels renamed: Posiciones, Moneda; Poder de Compra and Fixed Engine badge removed.
- **Real Asset Distribution**: `AssetDistributionCard` now computes the allocation from real portfolio positions valued at current market prices, grouped by real category and one section per currency (never summed across currencies). Positions without a price are excluded from totals and declared. The previous hardcoded mock ($148,650.80, 62%/23%/10%/5%, Score 9.4/10, "Efectivo") is gone.
- **ON and Letras Quotes (PPI)**: Obligaciones Negociables (`RUCDD`, `YMCJD`, etc.) and Letras del Tesoro (`S13N6`, etc.) now quote from the Portfolio Personal Inversiones `/Cotizaciones/Ons` and `/Cotizaciones/Letras` pages, searchable as "Corporate Bond" and "Treasury Bill". Prices are divided by 100 (PPI reports per 100 nominal), like bonds. User aliases now resolve in a single final pass over the full quote cache: a mapping can point a USD ticker at its ARS variant (`RUCDD -> RUCDO`) and the alias quote wins over the direct one.
- **Portfolio Positions**: Added Total and Variación columns to positions table with live quotes; added P&L column.
- **Quick Order**: Added broker selector (ECO, PPI, BINANCE) and asset type selector (Acciones, ETF, Bono, FCI, Cripto). Allow manual price editing. Removed SHS label.
- **Holdings Management**: Added "Vender" button to sell entire position at current price. Positions start empty in demo.
- **Editable Positions**: Broker and asset type are editable inline and are applied optimistically, reverting if the update fails.
- **Portfolio Catalog**: Brokers and asset types are configurable from the settings workspace and persisted locally.
- **Holdings Filters**: Filter holdings by ticker, asset type and broker, with a result counter and a clear action.
- **Recent Transactions**: "Últimas Transacciones" now lists the last three recorded operations instead of demo data.
- **Transactions API**: `GET /api/v1/transactions` accepts an optional `limit` and, when no ticker is given, returns the newest operations across the portfolio.
- **Local Market Data (PPI Provider)**: Argentine Bonds (`AE38`, `AL30`, `AL30D`, `GD30`, etc.) and Mutual Funds (`AL.DIVER.A` -> Allaria Diversificado Clase A) now quote from Portfolio Personal Inversiones public pages, cached daily. Falls back to yfinance for stocks/CEDEARs/crypto. Search autocomplete now includes bonds and FCIs. FCI prices scaled x1000 (PPI reports per 1000 cuotapartes). Bond prices divided by 100 (PPI reports per 100 nominal).
- **Ticker Aliases**: Broker symbols are mapped to the official PPI instrument name from Configuración. Mappings live in the `ticker_aliases` table behind `GET/POST/DELETE /api/v1/ticker-aliases`, with no hardcoded list in the provider. The editor offers only the assets held in the portfolio: pick one and type its alias.

### Removed
- **OpenSpec and Local Verification Scratch Removed**: the unused `openspec/` tree (60 tracked files of superseded proposals and specs) was deleted; ODD is the single workflow and its seven completed feature documents now live in `odd/archive/`. The gitignored `verify/` scratch directory (review artifacts plus a local virtualenv, ~118 MB) was also removed. Vendored Tremor attribution comments no longer point at the deleted change, and `.dockerignore` drops the stale `openspec/` entry.
- **Streamlit UI and `finance.db` Runtime Retired**: the legacy single-page Streamlit app (`main.py`, `src/`), its SQLite `finance.db` schema and migration scripts, the root `tests/` suite, `requirements.txt`, `debug_wishlist.py`, and `test.ipynb` were removed. The supported runtime is the containerized FastAPI + React stack documented in the README. After the migration to PostgreSQL was completed, the untracked `finance.db` source was also deleted; [`docs/operations/migration.md`](docs/operations/migration.md) keeps the executed procedure as a historical reference. The dead yfinance ÷100 path that lived only in `src/` is now implemented in the backend adapters (see Fixed).

### Changed
- **Asset Page and Table Polish**: the app-wide body face is now JetBrains Mono (Inter is no longer downloaded) while `h1`–`h6` keep the Plus Jakarta Sans display face. Every `DataTable` centers its column labels in `text-[10px]` (recorded as a UI rule in `AGENTS.md` §7). The per-asset position table keeps Broker, Cantidad, P&L and Variación with compact centered cells, the Operaciones table is centered and compact, and the metric strip is three cards (Precio actual, Invertido, Valor actual). `Precio spot` aligns with the price and the change badge centers on the price line, the chart keeps its fitted range when the container resizes so it always fills the card, and the raw transaction-marker and opportunities text lists under the chart were replaced: markers stay on the chart and signals render as a token-styled list.
- **Fractional Equivalence Legend in Alerts**: for fractional positions (below one unit), the alert panel keeps the traditional per-unit configuration (percentage presets and typed prices unchanged) and adds a display-only legend translating the chosen target to the held amount: choosing +23.4% on a 0.00019708 BTC position shows it is worth ≈ ARS 20,000 for the fraction owned.
- **Fractional Positions Show Their Held Amount**: in the holdings table, positions held below one unit (for example 0.00019708 BTC) now show Ponderado and Actual multiplied by the held quantity — the value of the fraction owned — instead of the whole-coin price. Whole-unit positions are unchanged.
- **Wishlist Workspace Density**: "Agregar activo" is now a compact card with the shared ticker search above a full-width button, and the wishlist grid gives more width to the entries table. The "Buscar activo" field keeps its label and drops the duplicate placeholder, using the same mono typography and size as "Filtrar activos". The "Objetivo" cell is an inline editable field with its currency code and a "Sin objetivo" placeholder, replacing the stacked label plus read-only price. The "Tipo" column was removed from "Activos en Wishlist"; the stored alert intent is unchanged and configured alerts keep showing it.
- **Currency-Aware Alert Targets**: "Alertas configuradas" now formats every target price as `$ 1.000,00 CODE` using the global money shape; wishlist alerts resolve their currency from the market provider (for example `$ 30.900,00 ARS`), and the same formatting is used in "Activos en Wishlist". The wishlist origin label is now "Wishlist" instead of lowercase `wishlist`. `WishlistItemResponse` exposes the resolved `currency`; a quote with no recognizable currency stays unset instead of being guessed.
- **Wishlist Targets Create Alerts**: saving a target in "Activos en Wishlist" now registers a monitored alert immediately. A new target uses a buy intent by default; changing an existing target keeps its direction and only updates the price; clearing the target removes the alert while keeping the wishlist entry. `WishlistItemResponse` now exposes the stored `alert_intent`, with the OpenAPI snapshot, generated types and mocks regenerated. The "Wishlist" scope button was removed from "Creación de alerta" because targets are configured from the wishlist card; "Otro activo" still creates wishlist-backed alerts for tickers outside the portfolio. Both cards now share the same table layout and Ticker/Origen/Tipo/Objetivo/Acción columns, and wishlist-sourced alerts report Origen = wishlist. Wishlist targets saved before intents existed are read as buy alerts, so existing targets appear in configured alerts without a data migration or re-save.
- **Last-Close Reference Line**: the wishlist analysis chart now draws a solid cyan horizontal line at the latest close, labelled with the same canonical money string shown in the "Last close" figure. The label sits just outside the plotting area on the right, with reserved chart margin so it is never clipped. `MarketChart` accepts optional `lastClosePrice`/`lastCloseLabel` props, so other charts are unaffected.
- **Analysis Chart Typography and Width**: the wishlist analysis chart is 800 px wide inside a horizontally scrollable container, and both axis labels use the same JetBrains Mono 10 px `#869397` token as the "Monthly variation" caption. Other `MarketChart` consumers keep their existing 640 px width.
- **Daily High-Low Band**: price charts now show a translucent band between each day's high and low, with the close line drawn on top, replacing the flat close-only view in the wishlist analysis. The yfinance adapters keep `High`/`Low` from the provider history alongside the close, scaled the same way as bonds quoted per 100 nominales; `PricePointResponse` exposes them as optional canonical money strings, so close-only providers and existing `/analysis/{ticker}` callers stay valid. The band is skipped when either extreme is missing or invalid, and shared chart tokens keep the Alert Center visual baseline.
- **Wishlist Center Layout**: the wishlist now mirrors the Alert Center UI: a hero header ("Centro de Wishlist"), a sticky add-ticker card using the shared `TickerSearch`, and an "Activos en Wishlist" card with a filter toolbar and the entries table. The view was split into `WishlistAddCard.tsx` and `WishlistEntriesCard.tsx`; all add, retarget, clear, remove and analysis actions are preserved.
- **Alert Center Simplification**: the global "Evaluar ahora" button is removed; alert evaluation stays on the 300 s scheduler. "Alertas configuradas" now uses the same card and `DataTable` layout as "Posiciones en Cartera", with Ticker, Origen, Tipo, Objetivo and Acción columns, scope filters and the existing remove action. The view moved to `ConfiguredAlertsTable.tsx`, and the shared display helpers to `alerts.utils.ts`.
- **Alert Creation Labels and Percentage Shortcuts**: the "Creación Rápida de Alerta" card is now "Creación de alerta" and its "Configurador" badge is gone. The target form offers +25%, +50%, +75% and a custom percentage (dot or comma decimals) that add to the live quote to compute the target price; the shortcuts stay disabled until a usable quote arrives. Alerts-workspace labels are now Spanish (Compra/Venta), with "Wishlist" left unchanged. The per-asset "Verificar alerta" button and its check state are removed for now; the 300 s scheduler and the global "Evaluar ahora" action remain.
- **UI Baseline Rule**: the "Registrar Transacciones" card (`QuickOrderCard.tsx`) is now the mandatory visual reference for new and modified UI, with its spacing and typography tokens recorded in `AGENTS.md`. The "Creación Rápida de Alerta" card and its Target alert panel were aligned to that baseline: 10px mono labels, 12px mono controls on `#1c2028`, the segmented scope control, and the cyan primary button. Shared `TextField`/`SelectField` gained an additive `density="compact"` variant so other forms keep their existing scale.
- **Alerts Quick Creation**: the scope selector now lives inside the "Creación Rápida de Alerta" card as a compact control. Cartera and Wishlist show only their own positions; "Otro activo" reuses the transaction asset search (`TickerSearch` with provider suggestions) instead of a free-text ticker. The current quote is shown while configuring the target price and prefills it for assets without a saved alert.
- **Alert Types Reduced to Buy/Sell**: an alert is now asset + target price + type. `AlertIntent` exposes only `BUY` and `SELL`; `NEUTRAL` and `STOP_LOSS` were removed, and the form label "Intent" is now "Type". Alerts stored with a removed value stay inactive and are no longer listed — no schema migration was needed because `alert_intent` is a free-text column.
- **Dev Start Script**: `scripts/start.sh` replaces `scripts/start-demo.sh` and runs the Vite dev server against the real backend instead of the MSW demo fixtures.
- **Currency Handling**: Currency now follows the instrument's quote currency (ARS for .BA, USD for others). Fallback to USD if unavailable.
- **UI Polish**: Removed constant pulsing/loading effects. Narrowed sidebar and shrunk typography. Reordered columns (Broker after Variación). Hid currency suffix in Precio Promedio/Precio Actual. Total shows currency only as indicator. Removed ticker abbreviation badge.
- **Quick Order Labels**: "Precio / Acción" → "Precio", "Monto Total Estimado" → "Total", removed "Comisión FIX".

### Fixed
- **Sell Position Pause State**: selling a holding from "Posiciones en Cartera" released its button as soon as the `POST /api/v1/transactions` answered, flipping back to "Vender" while the positions refetch was still pending (the table visibly jumped when it landed) and letting another position be sold in the meantime — the lock was per ticker only. A sale now holds a paused "Eliminando…" state, keyed by the full position identity, and every sell action in the table stays disabled until the parent refresh settles and the sold row is effectively gone; the button keeps a fixed minimum width so the label swap does not shift the layout. The manual-price sell form shares the same lock and disables its price input and cancel button while the sale is in flight.
- **Transaction Registration Lock and Instant Position Reflection**: "Registrar Transacción" released as soon as `POST /api/v1/transactions` answered, while "Posiciones en Cartera" only updated after the valuations refetch — which quotes every ticker on the backend — so a fast second submit could duplicate the order against stale holdings. The card now stays locked through the parent refresh ("Actualizando posiciones…", and the "¡Transacción Registrada!" confirmation stays disabled too), the position returned by the POST is merged into the table immediately (a `null` result removes a position closed by a sale), and positions/valuations now load independently so the slow quote pass never gates the holdings table.
- **Sell Expired Positions at a Manual Price**: a holding whose ticker stopped quoting (matured letras, delisted symbols) left "Vender" greyed out, with no way to close it from the portfolio. The holdings table now sells at the live quote when one exists, and otherwise opens an inline price field; confirming records a normal `SELL` at the typed price (accepting `1.234,56` or `1234.56`), so history and realized P&L stay intact. Non-positive prices are rejected in the UI and never reach the API.
- **Alert Email Deployment Settings**: `docs/operations/deploy.md` now lists the `SMTP_*` and `ALERT_EMAIL_TO` variables for Coolify and explains that `AUTH_EMAIL` is the sender, so it must be a verified domain with the provider; a Gmail sender makes Resend reject the message and leaves crossings queued until a later retry succeeds. The README (both languages) and `.env.example` carry the same note. No runtime code changed.
- **Production Build Type Errors**: the frontend Docker build failed on `npm run build` because `TriggeredAlertEvent` referenced a generated schema name that does not exist (`TriggeredAlertEventResponse` instead of `TriggeredAlertResponse`), and `AlertTarget.scope` was typed with the UI-only `custom` choice even though every target maps to `portfolio` or `wishlist`. Both references now match the generated contract; `npm run build`, the full test suite and lint pass.
- **Argentine ONs via Yahoo Finance (BOND ÷100)**: the yfinance market-data adapters (`YFinanceMarketDataProvider` and the composite provider's yfinance fallback) now divide `currentPrice` / `regularMarketPrice` / `previousClose` and historical closes by 100 when the instrument reports `quoteType == "BOND"`, matching the PPI path. A corporate bond quoted as a percentage of par (e.g. `YFC00.BA` at 96.38) was previously treated as an absolute per-unit price, inflating nominal-value calculations by 100x. Non-bond instruments (e.g. `EQUITY`) keep raw prices. The composite historical series also normalizes `datetime` close stamps to `date`.
- **Daily Snapshot Scheduler (Historical Performance)**: the API now writes the daily portfolio snapshot by itself, so the historical performance chart is no longer empty (fresh database) or frozen (last row days old). A background task polls once an hour and writes today's row when the configured `snapshot_hour` in `snapshot_timezone` (default 17 hs Argentina) has passed; it is idempotent per date, so restarts and repeated ticks never duplicate or rewrite history. When the snapshot table is empty the scheduler backfills the last 30 estimated days on the first tick, so a Coolify deployment shows the curve right away without a manual `POST /api/v1/portfolio/snapshots`. Every tick also recovers the missing days of the last 7 days (e.g. a day lost while the process was down or the market data provider was failing) writing only those gaps and leaving saved rows untouched. A portfolio without transactions logs a warning and never crashes the API.
- **Portfolio Lint and Loading**: Resolved the `react-hooks` lint errors in `HistoricalChartCard`, `PortfolioSummary` and `QuickOrderCard`; the historical chart no longer overflows its card; the header total shows USD immediately and upgrades to ARS when the exchange rates arrive (late responses are still applied). `scripts/start.sh` now starts postgres and backend (published on `127.0.0.1:8000` via the local-only `compose.local.yaml`) before Vite.
- **Frontend Build (Asset Distribution)**: Fixed TypeScript errors in `AssetDistributionCard.tsx` that broke `npm run build` (and the Coolify deployment): the per-category accumulator type now includes `invested`, `greenCount` and `redCount`. Type-only fix, no runtime logic change.
- **Missing `lib/datetime` in Fresh Clones**: `frontend/src/lib/datetime.ts` was never tracked because the Python `.gitignore` rule `lib/` matched `frontend/src/lib/` at any depth, so local builds passed while CI/Coolify (`Cannot find module '../../lib/datetime'`) failed. Anchored the Python `lib/`/`lib64/` rules to the repo root (`/lib/`, `/lib64/`) and tracked the helper.
- **Frontend Tests Currency Format**: Updated 13 stale frontend tests (`CurrencyAmount`, `AlertsPanel`, `PortfolioWorkspace`, `TransactionsWorkspace`) from US format (`1900.00`) to the global `$ 1.900,00` format, and made the holdings filter test assert on the quantity cell because the ticker cell shows the alias display name once aliases load. Full frontend suite now passes (28 files, 175 tests).
- **Single-User Authentication with 2FA**: Added login for the single user (`ecarracedo`) with a scrypt-hashed password seeded from `AUTH_*` env vars (never stored in plain text), opaque session cookies, and optional TOTP second factor with Fernet-encrypted secrets (`pyotp`, `cryptography`). All `/api/v1` routes now require a session; `/health` and `/ready` stay public. Frontend adds a login page (password + TOTP step), an auth gate, logout, and TOTP setup in Configuración. Backend 215 tests and frontend 178 tests pass.
- **Positions Table**: A broker or asset type that is no longer in the catalog now stays visible in its selector instead of leaving the control blank.
- **Portfolio Catalog**: The catalog memo now notices a `localStorage` change made by another path, so an edited catalog is never served stale.
- **Ticker aliases**: Fixed `FIMA.AH.P`, `AL.DIVER.A`, `SHC.PLUS.A` alias mapping; DB-backed alias reload after cache invalidation; alias editor now uses `broker_ticker` (official PPI name) in dropdown.
- **Currency format**: All monetary amounts now use global `es-AR` format (`$ 1.000,00`, space after symbol, point thousands, comma decimal).
- **Quick Order price input**: Accepts `,` decimal separator (`parseFloat` with `,` → `.` substitution) and sends normalized value to backend.
- **Ticker Aliases**: Added API contract tests for `GET/POST/DELETE /api/v1/ticker-aliases` (including alias upsert by broker ticker) and a provider test proving a DB-backed alias takes effect after cache invalidation.
- **Demo**: Fixed ticker search in demo mode, added Pampa tickers to fixtures.
- **Lint/Build**: Resolved React hooks and TypeScript issues.

## [1.2.0] - 2025-12-18

### Added
- **Split Calculator Tool**:
  - New "🛠️ Herramientas" tab for utility tools.
  - Interactive calculator for forward and reverse stock splits.
  - Instant projection of new quantity and adjusted average cost.
- **Architectural Improvements**:
  - Modular project structure: `models/`, `services/`, `ui/`, `external/`, and `scripts/`.
  - Improved code organization and maintainability.

### Fixed
- **Holdings Table**: Resolved `TypeError` caused by incorrect `st.dataframe` width argument.

## [1.1.0] - 2025-12-09

### Added
- **Interactive Stock Charts Tab**:
  - Full-screen interactive charts powered by Plotly.
  - Toggle between **Candlestick** (Velas) and **Area/Line** views.
  - **Dynamic Axis Scaling**: Automatically adds 40% vertical headroom when price is near period highs for better trend visualization.
  - **Price Alerts Integration**: Displays configured target prices (from Portfolio or Wishlist) as visible red dashed lines on the chart.
  - Real-time price header with daily change metrics.


### Changed
- **Auto-Refresh**: Replaced full page reload with partial updates using `st.fragment` for the holdings table.
- **UI**: Cleaned up sidebar metrics and fixed duplicate headers.

### Fixed
- **Button Error**: Fixed `st.button` argument error (deprecated `width` parameter).

## [1.0.0] - 2025-12-05

### Added
- **Portfolio Management System**
  - SQLite database for persistent storage of portfolio data
  - Support for multiple asset categories: Acciones, Cedears, Bonos, ONs, Cripto, FCI, Letras
  - Multi-broker support with separate position tracking per broker
  - Weighted average price calculation for holdings

- **Transaction Management**
  - Buy/Sell operation recording with date, price, quantity, broker, and category
  - Transaction history view with complete audit trail
  - Individual transaction deletion with automatic portfolio recalculation
  - Automatic date reset to current day after recording operations

- **Real-time Market Data**
  - Integration with yfinance for live price fetching
  - Auto-refresh system with configurable intervals (1min, 5min, 15min, 30min, 1h)
  - Manual "Actualizar Ahora" button with force refresh capability
  - Price caching to minimize API calls
  - Last update timestamp display

- **Portfolio Visualization**
  - Interactive charts showing portfolio composition by category
  - Asset allocation pie chart
  - Detailed holdings table with:
    - Current prices
    - Total value calculation
    - Gain/Loss in dollars and percentage
    - Color-coded performance (green for gains, red for losses)

- **Wishlist Feature**
  - Track potential investment opportunities
  - Market validation for ticker symbols
  - Separate tracking for US and Argentine markets (.BA suffix)
  - Add/remove wishlist items

- **Bibliography Management**
  - Organize financial learning resources
  - Support for books, articles, and videos
  - Categorization and metadata tracking

- **User Interface**
  - Streamlit-based web interface
  - Organized tabs: Portfolio, Operations, Opportunities, Wishlist, Bibliography
  - Responsive design with real-time updates
  - Input validation and error handling

- **Development Tools**
  - Database initialization script (`src/create_empty_db.py`)
  - Test suite for average price calculations
  - Verification scripts for portfolio integrity

### Fixed
- Corrected average price calculation logic: selling shares no longer affects the average price of remaining shares
- Proper quantity reduction when selling assets
- Error handling for selling non-existent positions
- Market validation to prevent cross-market ticker errors (e.g., .BA suffix on US market)

### Changed
- Reorganized project structure:
  - Test files moved to `tests/` directory
  - Verification scripts moved to `verify/` directory
  - Removed unused utility scripts
- Updated README with comprehensive setup instructions
- Improved transaction form with automatic field reset

### Technical Details
- **Database Schema**: PortfolioItem, Transaction, WishlistItem, BibliographyItem tables
- **Dependencies**: Streamlit, yfinance, pandas, peewee, plotly
- **Python Version**: 3.13 recommended

---

## Release Notes

This is the first stable release (MVP) of the Financial Agent application. The system provides a complete solution for managing a stock portfolio with real-time market data, transaction tracking, and performance analytics.

**Key Highlights:**
- ✅ Full CRUD operations for portfolio management
- ✅ Real-time price updates with auto-refresh
- ✅ Accurate weighted average cost tracking
- ✅ Multi-asset and multi-broker support
- ✅ Transaction history with deletion capability
- ✅ Visual performance tracking with color-coded gains/losses

**Known Limitations:**
- Price data depends on yfinance API availability and may have delays
- No user authentication (single-user application)
- No data export functionality yet

**Future Roadmap:**
- Portfolio performance reports and analytics
- Data export to CSV/Excel
- Advanced charting and technical indicators
- Multi-currency support
