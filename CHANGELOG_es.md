# Registro de Cambios

Todos los cambios notables de este proyecto serán documentados en este archivo.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
y este proyecto adhiere a [Versionado Semántico](https://semver.org/spec/v2.0.0.html).

## [Unreleased] - 2026-11-06

### Agregado
- **Activos derivados**: Configuración → "Activos derivados" define símbolos sintéticos que no cotizan en ningún lado (por ejemplo `BTC-ARS`) valuados desde una referencia que sí cotiza (`BTC-USD`) × factor × fuente de cambio (`ccl`, `mep` o solo factor `none`), con vista previa en vivo antes de guardar (`GET/POST/DELETE /api/v1/derived-tickers`; la referencia debe cotizar al crear y no puede ser a su vez un derivado). Las definiciones persisten como JSON en `app_settings` (el patrón de los tickers cada 100 nominales, sin migración) y se resuelven en un `DerivedMarketDataProvider` backend que envuelve al compuesto, así tenencias, página del activo, valuaciones, alertas y wishlist tratan al derivado como un ticker más; sin cotización de la referencia o sin tipo de cambio no hay cotización, nunca un valor adivinado. La serie histórica se convierte con el cambio actual (los % quedan correctos; los niveles históricos son aproximados).
- **Gráfico de velas tipo TradingView + OHLCV**: `GET /api/v1/analysis/{ticker}` expone en cada barra histórica `open` (string canónico de moneda) y `volume` (string canónico no negativo), leídos de `Open`/`Volume` de yfinance; `open` recibe el mismo escalado por nominal 100 de bonos que `close`/`high`/`low`, `volume` nunca se escala, `0` se conserva, y los proveedores sin OHLCV (p. ej. PPI solo-close) devuelven `null`. El gráfico del activo unifica **Línea**, **Área** y **Velas** en **Lightweight Charts** v5 de TradingView: tema oscuro, ancho completo de la tarjeta, crosshair, zoom/pan, marcadores de transacciones, línea de último precio, panel de volumen; **Velas** renderiza velas diarias + volumen; solo datos reales, sin barras inventadas; cae a línea si falta OHLC. La misma forma OHLCV también fluye al historial de wishlist. Snapshot OpenAPI, tipos generados y mocks MSW sincronizados. **Nueva dependencia de runtime: `lightweight-charts`.**
- **Página de detalle por activo**: Al hacer clic en el ticker de una tenencia se abre una página dinámica en `/activo/<ticker>` con los datos reales de ese activo: precio actual y variación, rango de 52 semanas, medias móviles 50/200, máximo/mínimo de la última sesión, gráfico de precio con selector de período (`1mo`…`5y`) y de línea/área, señales técnicas, la posición por broker (cantidad, ponderado, valor, P&L, variación) con totales, y las transacciones del ticker. La ruta se resuelve por URL, funciona para cualquier símbolo incluidos los que llevan punto (`ALUA.BA`), se alcanza desde la tabla de tenencias y queda fuera de la navegación lateral. Solo se muestran los campos que el backend realmente expone; el market cap, P/E, beta, consenso de analistas y earnings del diseño de referencia se omiten en lugar de inventarse.
- **Análisis de Wishlist**: El workspace de wishlist ahora analiza cada ticker con un gráfico de historial de precios de 3/6/12 meses y la variación mensual y del período. `GET /api/v1/wishlist/{ticker}/history?period=<3mo|6mo|1y>` devuelve cierres cronológicos y porcentajes canónicos en texto, con 404 para tickers fuera de la wishlist. La tarjeta de análisis reutiliza los tokens de `QuickOrderCard` y `MarketChart`, con estados explícitos de carga, vacío y error; el snapshot de OpenAPI, los tipos generados y los mocks MSW quedan sincronizados.
- **Caché de consultas a yfinance**: `CompositeMarketDataProvider` ahora guarda en caché la información de cotizaciones, las cotizaciones y las series históricas durante 15 minutos, con TTL y reloj inyectables. Las consultas repetidas de un ticker reutilizan resultados exitosos y reintentan los fallos de inmediato, sin cambiar la prioridad de PPI ni el escalado por 100 de los bonos.
- **Correo de alertas y popup global**: Los cruces del precio objetivo ahora llegan al usuario por dos canales. El scheduler de fondo envía un correo SMTP por evento nuevo (puerto `AlertNotifierPort` con adaptador `smtplib` de la librería estándar; `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_USE_TLS`, `SMTP_TIMEOUT` y el opcional `ALERT_EMAIL_TO` en Compose/`.env.example`, con `AUTH_EMAIL` por defecto). La migración `a0009_alert_email_sent` agrega `emailed_at`, marca los eventos históricos como ya enviados y permite reintentar solo los envíos fallidos, sin duplicarlos ni detener el loop de evaluación. Con `SMTP_HOST` vacío el notificador no hace nada, así que los despliegues existentes no necesitan servidor de correo. El popup dentro de la app consulta el feed de eventos desde `WorkspaceShell` en cualquier workspace, marca como vistos los ids preexistentes, deduplica por id de evento y nunca hace acknowledge al cerrarlo. Un beep breve de WebAudio está activo por defecto, se puede desactivar en Configuración → "Alertas", se habilita con el primer clic y se omite sin sonido si el navegador lo bloquea. Todos los visuales del popup reutilizan los tokens de `QuickOrderCard`.
- **Eventos de Alertas Disparados**: Todo cruce detectado se persiste (`alert_event_records`, migración `a0008_alert_events`) y el workspace de Alertas lo lista — ticker, mensaje, precio observado y detección — con una acción de acknowledge por evento y el botón "Check now" que ejecuta una pasada mediante `POST /api/v1/alerts/evaluate`. Un scheduler de fondo evalúa todas las alertas cada 300 s dentro del proceso API, así los eventos quedan esperando en el workspace al usuario. Cada cruce persiste una sola vez; `GET /api/v1/alerts/events` lista los pendientes por detección más reciente y `POST /api/v1/alerts/events/{id}/acknowledge` marca uno como visto (404 si no existe), sin tocar la alerta ni su posición.
- **Guía de despliegue (dominio y TLS)**: [`docs/operations/deploy.md`](docs/operations/deploy.md) documenta cómo publicar el stack bajo un dominio real en Coolify: el diseño single-origin y por qué no hay que agregar CORS, las variables de entorno que importan (`VITE_API_BASE_URL` se fija en tiempo de build y exige rebuild, `COOKIE_SECURE=1`), la regla de que el dominio en Coolify apunta al puerto del contenedor (`80`), los requisitos de DNS para emitir el certificado, los comandos de verificación y las causas de un Bad Gateway en el dominio público. El README enlaza la guía desde ambas secciones de idioma.
- **Marca de tickers que cotizan cada 100 nominales**: Yahoo Finance reporta ONs argentinas como `YFCOO.BA` como `EQUITY` sin marcador de bono, así que la conversión por `quoteType == "BOND"` nunca se aplicaba y la posición se valuaba 100 veces más alta. Configuración ahora tiene una sección "Cotización cada 100 nominales" respaldada por `GET/PUT /api/v1/percent-of-par-tickers` (guardada en `app_settings`, sin migración). Los tickers marcados se dividen por 100 tanto en el proveedor yfinance como en el fallback del compuesto, para cotización actual y serie histórica. Los instrumentos que resuelve PPI no se ven afectados porque PPI ya reporta precios cada 100 divididos por 100.
- **Listado y Baja de Alertas**: `GET /api/v1/alerts` devuelve todas las alertas configuradas (`scope`, `ticker`, `broker`, `category`, `currency`, `target_price`, `intent`, `last_observed_price`) en orden estable: cartera primero, ticker A→Z. `DELETE /api/v1/portfolio/{ticker}/alert?broker=&category=` y `DELETE /api/v1/wishlist/{ticker}/alert` eliminan una alerta sin tocar la posición ni la entrada de la lista de deseos. El workspace de Alertas lista las alertas configuradas y precarga el panel con el objetivo y el tipo guardados.
- **Rendimiento Histórico Acumulado (Snapshots Diarios)**: `GET /api/v1/portfolio/snapshots` genera un rango de snapshots diarios en ARS (por defecto 30 días) valorados a precios de mercado actuales con conversión CCL para posiciones en USD. `POST /api/v1/portfolio/snapshots` crea el rango; `GET/PUT /api/v1/portfolio/snapshot/schedule` configura la hora y zona horaria del snapshot (por defecto 17 hs Argentina, UTC-3). La tarjeta `HistoricalChartCard` consume este endpoint en lugar de recalcular bajo demanda; sin línea de referencia, sin datos hardcodeados. Nuevas tablas: `portfolio_daily_snapshots` y `app_settings` (migración Alembic `a0007_daily_snapshot`).
- **Distribución de Activos real**: `AssetDistributionCard` ahora calcula la asignación desde posiciones reales valorizadas a precios de mercado actuales, agrupadas por categoría real y una sección por moneda (nunca sumadas entre monedas). Las posiciones sin precio se excluyen de los totales y se declaran. Desapareció el mock hardcodeado ($148,650.80, 62%/23%/10%/5%, Score 9.4/10, "Efectivo"); cada categoría muestra además el % de ganancia/pérdida vs capital invertido y una barra roja/verde con la proporción de activos en pérdida/ganancia.
- **Cotizaciones de ON y Letras (PPI)**: Obligaciones Negociables (`RUCDD`, `YMCJD`, etc.) y Letras del Tesoro (`S13N6`, etc.) ahora cotizan desde las páginas `/Cotizaciones/Ons` y `/Cotizaciones/Letras` de Portfolio Personal Inversiones, buscables como "Corporate Bond" y "Treasury Bill". Los precios se dividen por 100 (PPI los reporta cada 100 nominales), igual que los bonos. Los alias del usuario ahora se resuelven en un único pase final sobre toda la caché de cotizaciones: un mapeo puede apuntar un ticker en USD a su variante en ARS (`RUCDD -> RUCDO`) y la cotización del alias pisa a la directa.
- **Posiciones en Cartera**: Columnas Total y Variación con cotizaciones en vivo, más columna de P&L.
- **Registrar Transacción**: Selectores de broker y tipo de activo; precio editable manualmente.
- **Gestión de Tenencias**: Botón "Vender" para vender la posición completa al precio actual. La cartera inicia vacía en modo demo.
- **Edición de Posiciones**: Broker y tipo de activo editables en línea, con aplicación optimista y reversión si falla la actualización.
- **Catálogo de Cartera**: Brokers y tipos de activo configurables desde Configuración y persistidos localmente.
- **Filtros de Tenencias**: Filtrado por ticker, tipo de activo y broker, con contador de resultados y acción para limpiar.
- **Últimas Transacciones**: La tarjeta muestra las últimas tres operaciones registradas en lugar de datos de ejemplo.
- **API de Transacciones**: `GET /api/v1/transactions` acepta un `limit` opcional y, sin ticker, devuelve las operaciones más recientes de toda la cartera.
- **Alias de cotización**: Los símbolos de broker se vinculan al nombre oficial del instrumento en PPI desde Configuración. Los alias viven en la tabla `ticker_aliases` detrás de `GET/POST/DELETE /api/v1/ticker-aliases`, sin listas hardcodeadas en el proveedor. El editor ofrece solo los activos en cartera: elegís uno y escribís su alias.
- **Datos de Mercado Local (Proveedor PPI)**: Bonos Argentinos (`AE38`, `AL30`, `AL30D`, `GD30`, etc.) y Fondos Comunes de Inversión (`AL.DIVER.A` -> Allaria Diversificado Clase A) ahora cotizan desde las páginas públicas de Portfolio Personal Inversiones, con caché diaria. Para acciones, Cedears y cripto se sigue usando yfinance.
- **Header y Resumen de Portafolio Institucional**: El total muestra ARS (cartera en pesos + USD al CCL calculado por método RAVA: MEP = GD30/GD30D, CCL = Cedear AAPL 20:1 sobre AAPL, nuevo `GET /api/v1/fx/dollars`). TOTAL usa `gain_loss_percent` del backend; 24H es el movimiento diario ponderado por tenencia. Se eliminaron "Poder de Compra", el badge "Fixed Engine Online", "Trader Pro Institucional" y el buscador de activos del encabezado. La cinta SPX/NDX/BTC ahora es un ticker continuo (calesita) sin flechas y se configura en Configuración → "Cinta de Índices" reutilizando el buscador de activos de Registrar Transacción. Etiquetas: "Posiciones" y "Moneda".

### Eliminado
- **OpenSpec y verificaciones locales eliminadas**: se borró el árbol `openspec/` (60 archivos versionados de propuestas y specs superadas); ODD es el único flujo de trabajo y sus siete documentos de feature completados ahora están en `odd/archive/`. También se eliminó el directorio `verify/` (artefactos de revisión y un virtualenv local, ~118 MB), ignorado por git. Los comentarios de atribución de Tremor ya no apuntan al cambio eliminado y `.dockerignore` pierde la entrada obsoleta `openspec/`.
- **Interfaz Streamlit y runtime `finance.db` retirados**: se eliminó la app Streamlit de una página (`main.py`, `src/`), el esquema SQLite `finance.db` y sus scripts de migración, la suite `tests/` de la raíz, `requirements.txt`, `debug_wishlist.py` y `test.ipynb`. El runtime soportado es el stack en contenedores FastAPI + React documentado en el README. Una vez completada la migración a PostgreSQL, también se eliminó la fuente no trackeada `finance.db`; [`docs/operations/migration.md`](docs/operations/migration.md) conserva el procedimiento ejecutado como referencia histórica. La ruta yfinance ÷100 que vivía solo en `src/` ahora está implementada en los adapters del backend (ver Corregido).

### Cambiado
- **Ajustes de la página de activo y las tablas**: la tipografía base de la app pasa a JetBrains Mono (ya no se descarga Inter), mientras `h1`–`h6` conservan la display Plus Jakarta Sans. Todo `DataTable` centra los nombres de columna en `text-[10px]` (regla registrada en `AGENTS.md` §7). La tabla de posición del activo conserva solo Broker, Cantidad, P&L y Variación con celdas compactas y centradas, la tabla de Operaciones queda centrada y compacta, y la franja de métricas son tres cards (Precio actual, Invertido, Valor actual). `Precio spot` se alinea con el precio y el badge de variación se centra con la línea del precio, el gráfico mantiene su rango ajustado al redimensionar el contenedor para llenar siempre la tarjeta, y las listas de texto crudas de marcadores de transacciones y oportunidades bajo el gráfico se reemplazaron: los marcadores quedan sobre el gráfico y las señales se renderizan con los tokens del baseline.
- **Leyenda de equivalencia fraccionaria en alertas**: para posiciones fraccionarias (menos de una unidad), el panel de alerta conserva la configuración tradicional por unidad (presets porcentuales y precios tipeados sin cambios) y agrega una leyenda solo de lectura que traduce el objetivo elegido al monto tenído: elegir +23,4 % en una posición de 0,00019708 BTC muestra que equivale a ≈ ARS 20.000 para la fracción propia.
- **Posiciones fraccionarias muestran el monto tenído**: en la tabla de tenencias, las posiciones de menos de una unidad (por ejemplo 0,00019708 BTC) ahora muestran Ponderado y Actual multiplicados por la cantidad tenida —el valor de la fracción propia— en lugar del precio de la moneda entera. Las posiciones de una unidad o más no cambian.
- **Densidad del Centro de Wishlist**: "Agregar activo" ahora es una tarjeta compacta con el buscador compartido arriba y un botón a ancho completo debajo, y la grilla da más ancho a la tabla de entradas. El campo "Buscar activo" conserva su etiqueta y elimina el placeholder duplicado, con la misma tipografía mono y tamaño que "Filtrar activos". La celda "Objetivo" es un campo editable inline con su código de moneda y el placeholder "Sin objetivo", en lugar de la etiqueta apilada y el precio solo de lectura. Se quitó la columna "Tipo" de "Activos en Wishlist"; el tipo de alerta guardado no cambia y las alertas configuradas siguen mostrándolo.
- **Objetivos de alerta con moneda**: "Alertas configuradas" ahora muestra cada precio objetivo con el formato monetario global `$ 1.000,00 CÓDIGO`; las alertas de wishlist obtienen su moneda del proveedor de mercado (por ejemplo `$ 30.900,00 ARS`) y "Activos en Wishlist" usa el mismo formato. El origen de la wishlist ahora figura como "Wishlist" en lugar de `wishlist` en minúsculas. `WishlistItemResponse` expone la `currency` resuelta; cuando la cotización no informa una moneda reconocible, el campo queda vacío en lugar de adivinar.
- **Los objetivos de Wishlist crean alertas**: guardar un objetivo en "Activos en Wishlist" ahora registra de inmediato una alerta monitoreada. Un objetivo nuevo usa por defecto el tipo Compra; cambiar un objetivo existente conserva su dirección y solo actualiza el precio; limpiar el objetivo quita la alerta pero mantiene la entrada en la wishlist. `WishlistItemResponse` ahora expone el `alert_intent` guardado, con el snapshot de OpenAPI, los tipos generados y los mocks actualizados. Se retiró el botón de ámbito "Wishlist" de "Creación de alerta" porque el objetivo se configura desde la tarjeta de wishlist; "Otro activo" sigue creando alertas respaldadas por la wishlist para tickers fuera de la cartera. Ambas tarjetas comparten ahora el mismo diseño de tabla y las columnas Ticker, Origen, Tipo, Objetivo y Acción, y las alertas originadas en la wishlist muestran Origen = wishlist. Los objetivos guardados antes de que existiera el tipo se leen como alertas de Compra, por lo que aparecen en alertas configuradas sin migración de datos ni volver a guardarlos.
- **Línea de referencia del último cierre**: el gráfico del análisis de wishlist ahora dibuja una línea horizontal cian continua en el último cierre, etiquetada con la misma cadena de dinero canónica que se muestra en la cifra "Last close". La etiqueta queda justo fuera del área de dibujo, a la derecha, con margen reservado para que nunca se corte. `MarketChart` acepta las props opcionales `lastClosePrice`/`lastCloseLabel`, así los demás gráficos no se ven afectados.
- **Tipografía y ancho del gráfico de análisis**: el gráfico del análisis de wishlist mide ahora 800 px dentro de un contenedor con scroll horizontal, y las etiquetas de ambos ejes usan el mismo token JetBrains Mono 10 px `#869397` que la leyenda "Monthly variation". Los demás consumidores de `MarketChart` conservan su ancho de 640 px.
- **Franja diaria de máximo y mínimo**: los gráficos de precios ahora muestran una franja semitransparente entre el máximo y el mínimo de cada día, con la línea de cierre por encima, en lugar de la vista plana basada solo en cierres del análisis de wishlist. Los adapters de yfinance conservan `High`/`Low` de la historia del proveedor junto al cierre, con el mismo escalado que los bonos cotizados cada 100 nominales; `PricePointResponse` los expone como cadenas de dinero canónicas opcionales, así los proveedores sin extremos y los consumidores actuales de `/analysis/{ticker}` siguen siendo válidos. La franja se omite si alguno de los extremos falta o no es válido, y los tokens compartidos del gráfico mantienen la referencia visual del Centro de Alertas.
- **Diseño del Centro de Wishlist**: la wishlist ahora replica la UI del Centro de Alertas: un encabezado principal ("Centro de Wishlist"), una tarjeta fija para agregar activos con el `TickerSearch` compartido y una tarjeta "Activos en Wishlist" con barra de filtro y la tabla de entradas. La vista se dividió en `WishlistAddCard.tsx` y `WishlistEntriesCard.tsx`; se conservan todas las acciones de agregar, ajustar objetivo, limpiar, eliminar y analizar.
- **Simplificación del Centro de Alertas**: se retira el botón global "Evaluar ahora"; la evaluación sigue a cargo del scheduler de 300 s. "Alertas configuradas" ahora usa la misma tarjeta y el mismo `DataTable` que "Posiciones en Cartera", con columnas Ticker, Origen, Tipo, Objetivo y Acción, filtros por ámbito y la acción de eliminar existente. La vista se movió a `ConfiguredAlertsTable.tsx` y los helpers de presentación compartidos a `alerts.utils.ts`.
- **Etiquetas de creación de alertas y aumentos porcentuales**: la tarjeta "Creación Rápida de Alerta" ahora se llama "Creación de alerta" y perdió el badge "Configurador". El formulario de objetivo ofrece +25%, +50%, +75% y un porcentaje personalizado (con punto o coma decimal) que se suman a la cotización actual para calcular el precio objetivo; los atajos permanecen deshabilitados hasta que llega una cotización válida. Todas las etiquetas del workspace de Alertas están en español (Compra/Venta), y "Wishlist" se conserva sin traducir. El botón "Verificar alerta" por activo y su estado de verificación se retiran por ahora; siguen el scheduler de 300 s y la acción global "Evaluar ahora".
- **Regla de estilo UI**: la tarjeta "Registrar Transacciones" (`QuickOrderCard.tsx`) es ahora la referencia visual obligatoria para toda UI nueva o modificada, con sus tokens de espaciado y tipografía documentados en `AGENTS.md`. La tarjeta "Creación Rápida de Alerta" y su panel Target alert se alinearon a ese baseline: etiquetas mono de 10px, controles mono de 12px sobre `#1c2028`, control segmentado de scope y botón principal cian. `TextField`/`SelectField` recibieron una variante aditiva `density="compact"` para que los demás formularios conserven su escala actual.
- **Creación rápida de alertas**: el selector de scope ahora está dentro de la tarjeta "Creación Rápida de Alerta" como un control compacto. Cartera y Wishlist muestran solo sus propias posiciones; "Otro activo" reutiliza la búsqueda de activos de transacciones (`TickerSearch` con sugerencias del proveedor) en lugar de un ticker libre. La cotización actual se muestra al configurar el precio objetivo y lo precarga para activos sin alerta guardada.
- **Script de arranque**: `scripts/start.sh` reemplaza a `scripts/start-demo.sh` y levanta el servidor de desarrollo de Vite contra el backend real en lugar de los datos de demo (MSW).

### Corregido
- **Pausa al vender una posición**: vender una tenencia desde "Posiciones en Cartera" liberaba su botón en cuanto respondía el `POST /api/v1/transactions` y volvía a decir "Vender" mientras el refresco de posiciones seguía pendiente (la tabla saltaba visiblemente cuando llegaba), además de permitir vender otra posición en el medio —el bloqueo era solo por ticker—. La venta ahora mantiene un estado de pausa "Eliminando…", identificado por la posición completa, y toda acción de venta de la tabla permanece deshabilitada hasta que el refresco del padre se completa y la fila vendida desaparece efectivamente; el botón conserva un ancho mínimo fijo para que el cambio de etiqueta no mueva el layout. El formulario de venta a precio manual comparte el mismo bloqueo y deshabilita su campo de precio y el botón de cancelar mientras la venta está en curso.
- **Bloqueo al registrar transacciones y reflejo inmediato de la posición**: "Registrar Transacción" se liberaba en cuanto respondía el `POST /api/v1/transactions`, pero "Posiciones en Cartera" solo se actualizaba tras el refresco de valuaciones —que cotiza cada ticker en el backend—, así que un segundo envío rápido podía duplicar la orden contra tenencias viejas. La tarjeta ahora permanece bloqueada durante el refresco del padre ("Actualizando posiciones…", y la confirmación "¡Transacción Registrada!" también queda deshabilitada), la posición que devuelve el POST se integra en la tabla de inmediato (un resultado `null` elimina una posición cerrada por una venta) y posiciones/valuaciones cargan de forma independiente para que la pasada lenta de cotizaciones nunca bloquee la tabla de tenencias.
- **Venta de posiciones vencidas a precio manual**: una tenencia cuyo ticker dejó de cotizar (letras vencidas, símbolos dados de baja) dejaba el botón "Vender" en gris, sin forma de cerrarla desde el portafolio. La tabla de tenencias ahora vende a la cotización vigente cuando existe y, en caso contrario, abre un campo de precio inline; al confirmar registra una `SELL` normal al precio ingresado (acepta `1.234,56` o `1234.56`), así el historial y el P&L realizado quedan intactos. Los precios no positivos se rechazan en la UI y nunca llegan a la API.
- **Configuración de correo de alertas en despliegue**: `docs/operations/deploy.md` ahora lista las variables `SMTP_*` y `ALERT_EMAIL_TO` para Coolify y explica que `AUTH_EMAIL` es el remitente, por lo que debe ser un dominio verificado en el proveedor; un remitente de Gmail hace que Resend rechace el mensaje y deje los cruces encolados hasta un reintento posterior. El README (en ambos idiomas) y `.env.example` incluyen la misma nota. No cambió código en runtime.
- **Errores de tipos en el build de producción**: el build Docker del frontend fallaba en `npm run build` porque `TriggeredAlertEvent` referenciaba un schema generado inexistente (`TriggeredAlertEventResponse` en vez de `TriggeredAlertResponse`) y `AlertTarget.scope` incluía la opción `custom`, que es solo de UI aunque todo target se mapea a `portfolio` o `wishlist`. Ambas referencias ahora coinciden con el contrato generado; pasan `npm run build`, la suite completa y el lint.
- **ONs argentinas en Yahoo Finance (BOND ÷100)**: los adapters de yfinance (`YFinanceMarketDataProvider` y el fallback yfinance del proveedor compuesto) ahora dividen `currentPrice` / `regularMarketPrice` / `previousClose` y los cierres históricos por 100 cuando el instrumento reporta `quoteType == "BOND"`, igual que la vía PPI. Una ON cotizada como porcentaje del nominal (p. ej. `YFC00.BA` en 96,38) se trataba antes como un precio absoluto por unidad, inflando el cálculo de valor nominal 100 veces. Los instrumentos que no son bonos (p. ej. `EQUITY`) conservan el precio crudo. La serie histórica del proveedor compuesto también normaliza los timestamps de cierre `datetime` a `date`.
- **Scheduler del snapshot diario (Rendimiento Histórico)**: la API ahora escribe sola el snapshot diario del portafolio, así el gráfico de rendimiento histórico deja de estar vacío (base nueva) o congelado (última fila de hace días). Una tarea en segundo plano consulta cada hora y escribe la fila del día cuando ya pasó la `snapshot_hour` configurada en `snapshot_timezone` (por defecto 17 hs Argentina); es idempotente por fecha, así que reinicios y ticks repetidos nunca duplican ni reescriben el historial. Si la tabla de snapshots está vacía, en el primer tick reconstruye los últimos 30 días estimados, así un despliegue en Coolify muestra la curva de inmediato sin un `POST /api/v1/portfolio/snapshots` manual. Además, cada tick recupera los días faltantes de los últimos 7 días (por ejemplo un día perdido con el proceso apagado o el proveedor de precios fallando), escribiendo solo esos huecos y sin tocar las filas ya guardadas. Una cartera sin transacciones registra un warning y nunca voltea la API.
- **Lint y carga del portafolio**: Resueltos los errores de lint `react-hooks` en `HistoricalChartCard`, `PortfolioSummary` y `QuickOrderCard`; el gráfico histórico ya no se desborda de su tarjeta; el total del encabezado se muestra en USD al instante y pasa a ARS cuando llegan las tasas (las respuestas tardías se siguen aplicando). `scripts/start.sh` ahora levanta postgres y backend (publicado en `127.0.0.1:8000`) antes de Vite.
- **Build del Frontend (Distribución de Activos)**: Corregidos errores de TypeScript en `AssetDistributionCard.tsx` que rompían `npm run build` (y el despliegue en Coolify): el tipo acumulador por categoría ahora incluye `invested`, `greenCount` y `redCount`. Fix solo de tipos, sin cambio de lógica en runtime.
- **`lib/datetime` faltante en clones limpios**: `frontend/src/lib/datetime.ts` nunca se trackeó porque la regla `lib/` del `.gitignore` de Python coincidía con `frontend/src/lib/` a cualquier profundidad; local pasaba y CI/Coolify fallaba (`Cannot find module '../../lib/datetime'`). Se anclaron las reglas Python `lib/`/`lib64/` a la raíz (`/lib/`, `/lib64/`) y se trackeó el helper.
- **Tests de Frontend con Formato de Moneda**: Actualizados 13 tests viejos (`CurrencyAmount`, `AlertsPanel`, `PortfolioWorkspace`, `TransactionsWorkspace`) del formato US (`1900.00`) al formato global `$ 1.900,00`, y el test de filtros de tenencias ahora aserta sobre la celda de cantidad porque la celda del ticker muestra el nombre del alias cuando cargan los alias. La suite completa del frontend ahora pasa (28 archivos, 175 tests).
- **Autenticación de Usuario Único con 2FA**: Agregado login para el usuario único (`ecarracedo`) con contraseña hasheada scrypt creada desde variables `AUTH_*` (nunca en texto plano), cookies de sesión opacas y segundo factor TOTP opcional con secretos cifrados Fernet (`pyotp`, `cryptography`). Todas las rutas `/api/v1` ahora requieren sesión; `/health` y `/ready` quedan públicos. El frontend suma página de login (contraseña + paso TOTP), puerta de autenticación, cierre de sesión y configuración de TOTP en Configuración. Backend 215 tests y frontend 178 tests en verde.
- **Tabla de Posiciones**: Un broker o tipo de activo que ya no está en el catálogo se sigue mostrando en su selector en lugar de dejar el control vacío.
- **Catálogo de Cartera**: El memo del catálogo detecta cambios hechos en `localStorage` por otra vía, así que nunca sirve un catálogo viejo.
- **Alias de cotización**: Se agregaron pruebas de contrato de API para `GET/POST/DELETE /api/v1/ticker-aliases` (incluido upsert por ticker de broker) y una prueba del proveedor que demuestra que un alias guardado en la base de datos toma efecto tras invalidar el caché.

## [1.2.0] - 2025-12-18

### Agregado
- **Calculadora de Split**:
  - Nueva pestaña "🛠️ Herramientas" para utilidades.
  - Calculadora interactiva para splits directos e inversos.
  - Proyección instantánea de nueva cantidad y costo promedio ajustado.
- **Mejoras Arquitectónicas**:
  - Estructura modular del proyecto: `models/`, `services/`, `ui/`, `external/`, y `scripts/`.
  - Organización de código y mantenibilidad mejoradas.

### Corregido
- **Tabla de Tenencias**: Resuelto el error `TypeError` causado por un argumento de ancho incorrecto en `st.dataframe`.

## [1.1.0] - 2025-12-09

### Agregado
- **Pestaña de Gráficos Interactivos**:
  - Gráficos de pantalla completa impulsados por Plotly.
  - Opción para alternar entre vistas de **Velas Japonesas** y **Área/Línea**.
  - **Escala de Ejes Dinámica**: Agrega automáticamente un 40% de espacio vertical extra cuando el precio está cerca de máximos.
  - **Integración de Alertas de Precio**: Muestra los precios objetivo configurados (en Portafolio o Lista de Deseos) como líneas punteadas rojas en el gráfico.
  - Encabezado de precios en tiempo real con métricas de variación diaria.


### Cambiado
- **Auto-Actualización**: Se reemplazó la recarga completa de página por actualizaciones parciales usando `st.fragment` en la tabla de tenencias.
- **Interfaz (UI)**: Limpieza de métricas duplicadas en la barra lateral y corrección de títulos duplicados.

### Corregido
- **Error de Botón**: Corregido uso de parámetro obsoleto `width` en `st.button`.

## [1.0.0] - 2025-12-05

### Agregado
- **Sistema de Gestión de Portafolio**
  - Base de datos SQLite para almacenamiento persistente de datos del portafolio
  - Soporte para múltiples categorías de activos: Acciones, Cedears, Bonos, ONs, Cripto, FCI, Letras
  - Soporte multi-broker con seguimiento de posiciones separado por broker
  - Cálculo de precio promedio ponderado para tenencias

- **Gestión de Transacciones**
  - Registro de operaciones de Compra/Venta con fecha, precio, cantidad, broker y categoría
  - Vista de historial de transacciones con registro completo de auditoría
  - Eliminación de transacciones individuales con recálculo automático del portafolio
  - Reseteo automático de fecha al día actual después de registrar operaciones

- **Datos de Mercado en Tiempo Real**
  - Integración con yfinance para obtención de precios en vivo
  - Sistema de auto-actualización con intervalos configurables (1min, 5min, 15min, 30min, 1h)
  - Botón manual "Actualizar Ahora" con capacidad de forzar actualización
  - Caché de precios para minimizar llamadas a la API
  - Visualización de timestamp de última actualización

- **Visualización del Portafolio**
  - Gráficos interactivos mostrando composición del portafolio por categoría
  - Gráfico de torta de distribución de activos
  - Tabla detallada de tenencias con:
    - Precios actuales
    - Cálculo de valor total
    - Ganancia/Pérdida en dólares y porcentaje
    - Rendimiento codificado por colores (verde para ganancias, rojo para pérdidas)

- **Funcionalidad de Lista de Deseos**
  - Seguimiento de oportunidades de inversión potenciales
  - Validación de mercado para símbolos de ticker
  - Seguimiento separado para mercados de EE.UU. y Argentina (sufijo .BA)
  - Agregar/eliminar elementos de la lista de deseos

- **Gestión de Bibliografía**
  - Organizar recursos de aprendizaje financiero
  - Soporte para libros, artículos y videos
  - Categorización y seguimiento de metadatos

- **Interfaz de Usuario**
  - Interfaz web basada en Streamlit
  - Pestañas organizadas: Portafolio, Operaciones, Oportunidades, Lista de Deseos, Bibliografía
  - Diseño responsivo con actualizaciones en tiempo real
  - Validación de entrada y manejo de errores

- **Herramientas de Desarrollo**
  - Script de inicialización de base de datos (`src/create_empty_db.py`)
  - Suite de pruebas para cálculos de precio promedio
  - Scripts de verificación para integridad del portafolio

### Corregido
- Corregida la lógica de cálculo de precio promedio: vender acciones ya no afecta el precio promedio de las acciones restantes
- Reducción adecuada de cantidad al vender activos
- Manejo de errores al vender posiciones inexistentes
- Validación de mercado para prevenir errores de ticker entre mercados (ej. sufijo .BA en mercado de EE.UU.)
- Alias FCI corregidos (`FIMA.AH.P`, `AL.DIVER.A`, `SHC.PLUS.A`); formato moneda global `es-AR` aplicado (`$ 1.000,00`); input de precio acepta `,` decimal.

### Cambiado
- Reorganizada la estructura del proyecto:
  - Archivos de prueba movidos al directorio `tests/`
  - Scripts de verificación movidos al directorio `verify/`
  - Eliminados scripts de utilidad sin uso
- Actualizado README con instrucciones completas de configuración
- Mejorado formulario de transacciones con reseteo automático de campos

### Detalles Técnicos
- **Esquema de Base de Datos**: Tablas PortfolioItem, Transaction, WishlistItem, BibliographyItem
- **Dependencias**: Streamlit, yfinance, pandas, peewee, plotly
- **Versión de Python**: 3.13 recomendado

---

## Notas de la Versión

Esta es la primera versión estable (MVP) de la aplicación Agente Financiero. El sistema proporciona una solución completa para gestionar un portafolio de acciones con datos de mercado en tiempo real, seguimiento de transacciones y análisis de rendimiento.

**Aspectos Destacados:**
- ✅ Operaciones CRUD completas para gestión de portafolio
- ✅ Actualizaciones de precios en tiempo real con auto-actualización
- ✅ Seguimiento preciso de costo promedio ponderado
- ✅ Soporte multi-activo y multi-broker
- ✅ Historial de transacciones con capacidad de eliminación
- ✅ Seguimiento visual de rendimiento con ganancias/pérdidas codificadas por color

**Limitaciones Conocidas:**
- Los datos de precios dependen de la disponibilidad de la API de yfinance y pueden tener retrasos
- Sin autenticación de usuario (aplicación de usuario único)
- Sin funcionalidad de exportación de datos todavía

**Hoja de Ruta Futura:**
- Informes y análisis de rendimiento del portafolio
- Exportación de datos a CSV/Excel
- Gráficos avanzados e indicadores técnicos
- Soporte multi-moneda
