"""Versioned API endpoints for financial-agent use cases."""

from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query, Request, status
from sqlalchemy.exc import IntegrityError

from backend.app.api.schemas import (
    AcknowledgedResponse,
    AlertCheckResponse,
    AlertResponse,
    BibliographyCreateRequest,
    BibliographyItemResponse,
    ConfiguredResponse,
    CurrencyValuationResponse,
    DerivedTickerCreateRequest,
    DerivedTickerResponse,
    DollarRatesResponse,
    MarketAnalysisResponse,
    MutationResponse,
    PercentOfParTickersRequest,
    PercentOfParTickersResponse,
    PortfolioAlertRequest,
    PortfolioPositionResponse,
    PortfolioPositionUpdateRequest,
    PortfolioSnapshotResponse,
    PositionAlertCheckRequest,
    SplitProjectionRequest,
    SplitProjectionResponse,
    SnapshotCreateRequest,
    SnapshotEstimateRequest,
    SnapshotScheduleRequest,
    SnapshotScheduleResponse,
    TickerAliasCreateRequest,
    TickerAliasResponse,
    TickerMatchResponse,
    TransactionRequest,
    TransactionSummaryResponse,
    TriggeredAlertResponse,
    UpdatedResponse,
    WishlistAlertRequest,
    WishlistCreateRequest,
    WishlistHistoryResponse,
    WishlistItemResponse,
    WishlistTargetRequest,
)
from backend.app.domain.portfolio import PortfolioPosition
from backend.app.domain.tickers import (
    DEFAULT_SEARCH_RESULTS,
    MAX_SEARCH_RESULTS,
    MAX_TICKER_LENGTH,
    normalize_ticker,
)

router = APIRouter(prefix="/api/v1")

TickerPath = Annotated[str, Path(min_length=1, max_length=MAX_TICKER_LENGTH)]
TickerQuery = Annotated[str, Query(min_length=1, max_length=MAX_TICKER_LENGTH)]


def _services(request: Request):
    """Return the configured application services from the ASGI state."""
    return request.app.state.services


def _canonical_ticker(raw: str) -> str:
    """Return the canonical ticker symbol, or reject the request as invalid.

    Every ticker entering this API is normalized and validated here so that no
    use case, market provider, or repository can receive a symbol the domain
    would refuse.

    Args:
        raw: Ticker exactly as supplied by the caller.

    Returns:
        The canonical ticker symbol.

    Raises:
        HTTPException: 422 when the symbol is blank or longer than
            ``MAX_TICKER_LENGTH``.
    """
    try:
        return normalize_ticker(raw)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get(
    "/portfolio",
    response_model=list[PortfolioPositionResponse],
    tags=["portfolio"],
)
def list_portfolio(request: Request) -> list[PortfolioPosition]:
    """Return current portfolio positions without presentation-layer coupling."""
    return _services(request).portfolio.list_positions()


@router.put(
    "/portfolio/{ticker}",
    response_model=PortfolioPositionResponse | None,
    tags=["portfolio"],
)
def update_portfolio_position(
    ticker: TickerPath,
    payload: PortfolioPositionUpdateRequest,
    request: Request,
    broker: str = Query(min_length=1, max_length=120),
    category: str = Query(min_length=1, max_length=60),
):
    """Update broker or category for an existing position."""
    updated = _services(request).portfolio.update_position(
        ticker=_canonical_ticker(ticker),
        broker=broker,
        category=category,
        new_broker=payload.broker,
        new_category=payload.category,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="position not found")
    return updated


@router.post(
    "/transactions",
    response_model=PortfolioPositionResponse | None,
    status_code=status.HTTP_201_CREATED,
    tags=["transactions"],
)
def record_transaction(
    payload: TransactionRequest, request: Request
) -> PortfolioPosition | None:
    """Record a purchase or sale and return the resulting position."""
    services = _services(request)
    values = payload.model_dump(exclude={"operation_type"})
    try:
        if payload.operation_type == "BUY":
            return services.portfolio.record_purchase(**values)
        return services.portfolio.record_sale(**values)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get(
    "/transactions",
    response_model=list[TransactionSummaryResponse],
    tags=["transactions"],
)
def list_transactions(
    request: Request,
    ticker: TickerQuery | None = None,
    broker: str | None = Query(default=None, min_length=1, max_length=120),
    limit: int = Query(default=50, ge=1, le=200),
) -> list:
    """Return transaction history, or the newest operations across every asset.

    Supplying both `ticker` and `broker` returns that asset's chronological
    history, which is what a position drill-down needs. Supplying neither
    returns the most recent operations across the whole portfolio, newest
    first, so a dashboard can show recent activity without naming a ticker.
    """
    portfolio = _services(request).portfolio
    if ticker is None and broker is None:
        return portfolio.list_recent_transactions(limit)
    if ticker is None or broker is None:
        raise HTTPException(
            status_code=422,
            detail="ticker and broker must be provided together",
        )
    return portfolio.list_history(_canonical_ticker(ticker), broker)


@router.delete(
    "/transactions/{transaction_id}",
    response_model=MutationResponse,
    tags=["transactions"],
)
def delete_transaction(transaction_id: int, request: Request) -> dict[str, bool]:
    """Delete an operation and rebuild the affected position."""
    deleted = _services(request).portfolio.delete_transaction(transaction_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="transaction not found")
    return {"deleted": True}


@router.get(
    "/valuations",
    response_model=dict[str, CurrencyValuationResponse],
    tags=["portfolio"],
)
def value_portfolio(request: Request) -> dict[str, object]:
    """Return currency-grouped valuation totals."""
    return _services(request).analytics.value_portfolio()


@router.post(
    "/portfolio/snapshots",
    response_model=list[PortfolioSnapshotResponse],
    tags=["portfolio"],
)
def create_snapshot_estimate(
    request: Request, payload: SnapshotEstimateRequest | None = None
) -> list[object]:
    """Create an estimated ARS-denominated snapshot range for the last N days.

    Uses current market prices (provider quote, or average cost as fallback)
    and converts USD positions to ARS at the CCL rate. Defaults to 30 days.
    """
    days_back = payload.days_back if payload is not None else 30
    return _services(request).snapshots.create_estimated_range(days_back=days_back)


@router.get(
    "/portfolio/snapshots",
    response_model=list[PortfolioSnapshotResponse],
    tags=["portfolio"],
)
def list_snapshots(request: Request) -> list[object]:
    """Return all daily snapshots ordered by date, with cumulative return."""
    return _services(request).snapshots.list_snapshots()


@router.get(
    "/portfolio/snapshot/schedule",
    response_model=SnapshotScheduleResponse,
    tags=["portfolio"],
)
def get_snapshot_schedule(request: Request) -> dict[str, object]:
    """Return the configured snapshot hour and timezone."""
    return {
        "hour": _services(request).snapshots.get_snapshot_hour(),
        "timezone": _services(request).snapshots.get_snapshot_timezone(),
    }


@router.put(
    "/portfolio/snapshot/schedule",
    response_model=SnapshotScheduleResponse,
    tags=["portfolio"],
)
def set_snapshot_schedule(
    request: Request, payload: SnapshotScheduleRequest
) -> dict[str, object]:
    """Configure the snapshot hour and timezone."""
    _services(request).snapshots.set_snapshot_schedule(
        hour=payload.hour, timezone=payload.timezone
    )
    return {
        "hour": payload.hour,
        "timezone": payload.timezone,
    }


@router.get(
    "/fx/dollars",
    response_model=DollarRatesResponse,
    tags=["market"],
)
def get_dollar_rates(request: Request) -> dict[str, object]:
    """Return MEP and CCL implied by bond and Cedear pairs (RAVA method)."""
    return _services(request).analytics.get_dollar_rates()


@router.get(
    "/tickers/search",
    response_model=list[TickerMatchResponse],
    tags=["market"],
)
def search_tickers(
    request: Request,
    q: str = Query(min_length=1, max_length=64),
    limit: int = Query(default=DEFAULT_SEARCH_RESULTS, ge=1, le=MAX_SEARCH_RESULTS),
) -> list:
    """Return provider symbol matches for a free-text asset search."""
    return list(_services(request).analytics.search_symbols(q, limit))


@router.get(
    "/analysis/{ticker}",
    response_model=MarketAnalysisResponse,
    tags=["market"],
)
def analyze_ticker(
    ticker: TickerPath,
    request: Request,
    period: str = Query(default="1y", pattern=r"^(1mo|3mo|6mo|1y|2y|5y)$"),
):
    """Return market signals and explicit unknown states for unavailable data."""
    result = _services(request).analytics.analyze_ticker(
        _canonical_ticker(ticker), period
    )
    return result


@router.get(
    "/alerts",
    response_model=list[AlertResponse],
    tags=["alerts"],
)
def list_alerts(request: Request) -> tuple:
    """Return every configured portfolio and wishlist alert."""
    return _services(request).alerts.list_alerts()


@router.get(
    "/alerts/events",
    response_model=list[TriggeredAlertResponse],
    tags=["alerts"],
)
def list_alert_events(
    request: Request,
    include_acknowledged: bool = Query(default=False),
) -> tuple:
    """Return triggered crossings newest first, hiding acknowledged by default."""
    return _services(request).alerts.list_events(
        include_acknowledged=include_acknowledged
    )


@router.post(
    "/alerts/events/{event_id}/acknowledge",
    response_model=AcknowledgedResponse,
    tags=["alerts"],
)
def acknowledge_alert_event(event_id: int, request: Request) -> dict[str, bool]:
    """Mark one triggered crossing as seen without touching its alert."""
    acknowledged = _services(request).alerts.acknowledge_event(event_id)
    if not acknowledged:
        raise HTTPException(status_code=404, detail="alert event not found")
    return {"acknowledged": True}


@router.post(
    "/alerts/evaluate",
    response_model=list[TriggeredAlertResponse],
    tags=["alerts"],
)
def evaluate_alerts(request: Request) -> tuple:
    """Run one evaluation pass and return the crossings it just recorded."""
    return _services(request).monitor.evaluate_all()


@router.put(
    "/portfolio/{ticker}/alert",
    response_model=ConfiguredResponse,
    tags=["alerts"],
)
def configure_portfolio_alert(
    ticker: TickerPath, payload: PortfolioAlertRequest, request: Request
) -> dict[str, bool]:
    """Configure a target intent on a portfolio holding."""
    services = _services(request)
    canonical_ticker = _canonical_ticker(ticker)
    try:
        services.alerts.configure_portfolio_alert(
            canonical_ticker,
            payload.broker,
            payload.category,
            payload.target_price,
            payload.intent,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return {"configured": True}


@router.post(
    "/portfolio/{ticker}/alert/check",
    response_model=AlertCheckResponse,
    tags=["alerts"],
)
def check_portfolio_alert(
    ticker: TickerPath, payload: PositionAlertCheckRequest, request: Request
) -> dict[str, object]:
    """Evaluate a stored portfolio alert against the current quote."""
    services = _services(request)
    canonical_ticker = _canonical_ticker(ticker)
    current_price = services.analytics.get_current_price(canonical_ticker)
    if current_price is None:
        raise HTTPException(status_code=503, detail="market price unavailable")
    event = services.alerts.evaluate_portfolio_alert(
        canonical_ticker, payload.broker, payload.category, current_price
    )
    return {"current_price": current_price, "event": event}


@router.delete(
    "/portfolio/{ticker}/alert",
    response_model=MutationResponse,
    tags=["alerts"],
)
def delete_portfolio_alert(
    ticker: TickerPath,
    request: Request,
    broker: str = Query(min_length=1, max_length=120),
    category: str = Query(min_length=1, max_length=80),
) -> dict[str, bool]:
    """Remove a portfolio alert without deleting the position."""
    deleted = _services(request).alerts.delete_portfolio_alert(
        _canonical_ticker(ticker), broker, category
    )
    if not deleted:
        raise HTTPException(status_code=404, detail="alert not found")
    return {"deleted": True}


@router.get(
    "/wishlist",
    response_model=list[WishlistItemResponse],
    tags=["wishlist"],
)
def list_wishlist(request: Request) -> list:
    """Return current wishlist entries."""
    return _services(request).resources.list_wishlist()


@router.post(
    "/wishlist",
    response_model=WishlistItemResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["wishlist"],
)
def add_wishlist_item(
    payload: WishlistCreateRequest, request: Request
):
    """Add a ticker to the wishlist."""
    ticker = _canonical_ticker(payload.ticker)
    try:
        return _services(request).resources.add_wishlist_item(ticker)
    except IntegrityError as error:
        raise HTTPException(status_code=409, detail="wishlist item already exists") from error


@router.get(
    "/wishlist/{ticker}/history",
    response_model=WishlistHistoryResponse,
    tags=["wishlist"],
)
def get_wishlist_history(
    ticker: TickerPath,
    request: Request,
    period: str = Query(default="1y", pattern=r"^(3mo|6mo|1y)$"),
):
    """Return dated closes and monthly/period variation for a wishlist ticker."""
    services = _services(request)
    canonical_ticker = _canonical_ticker(ticker)
    tracked = {item.ticker for item in services.resources.list_wishlist()}
    if canonical_ticker not in tracked:
        raise HTTPException(status_code=404, detail="wishlist item not found")
    return services.analytics.get_wishlist_history(canonical_ticker, period)


@router.put(
    "/wishlist/{ticker}/target",
    response_model=UpdatedResponse,
    tags=["wishlist"],
)
def update_wishlist_target(
    ticker: TickerPath, payload: WishlistTargetRequest, request: Request
) -> dict[str, bool]:
    """Set or clear a wishlist target price."""
    updated = _services(request).resources.update_wishlist_target(
        _canonical_ticker(ticker), payload.target_price
    )
    if not updated:
        raise HTTPException(status_code=404, detail="wishlist item not found")
    return {"updated": True}


@router.delete(
    "/wishlist/{ticker}",
    response_model=MutationResponse,
    tags=["wishlist"],
)
def remove_wishlist_item(ticker: TickerPath, request: Request) -> dict[str, bool]:
    """Remove a ticker from the wishlist."""
    removed = _services(request).resources.remove_wishlist_item(
        _canonical_ticker(ticker)
    )
    if not removed:
        raise HTTPException(status_code=404, detail="wishlist item not found")
    return {"deleted": True}


@router.put(
    "/wishlist/{ticker}/alert",
    response_model=ConfiguredResponse,
    tags=["alerts"],
)
def configure_wishlist_alert(
    ticker: TickerPath, payload: WishlistAlertRequest, request: Request
) -> dict[str, bool]:
    """Configure a target intent, adding the ticker to the wishlist when absent."""
    _services(request).alerts.configure_wishlist_alert(
        _canonical_ticker(ticker), payload.target_price, payload.intent
    )
    return {"configured": True}


@router.post(
    "/wishlist/{ticker}/alert/check",
    response_model=AlertCheckResponse,
    tags=["alerts"],
)
def check_wishlist_alert(ticker: TickerPath, request: Request) -> dict[str, object]:
    """Evaluate a stored wishlist alert against the current quote."""
    services = _services(request)
    canonical_ticker = _canonical_ticker(ticker)
    current_price = services.analytics.get_current_price(canonical_ticker)
    if current_price is None:
        raise HTTPException(status_code=503, detail="market price unavailable")
    event = services.alerts.evaluate_wishlist_alert(canonical_ticker, current_price)
    return {"current_price": current_price, "event": event}


@router.delete(
    "/wishlist/{ticker}/alert",
    response_model=MutationResponse,
    tags=["alerts"],
)
def delete_wishlist_alert(ticker: TickerPath, request: Request) -> dict[str, bool]:
    """Remove a wishlist alert without deleting the wishlist entry."""
    deleted = _services(request).alerts.delete_wishlist_alert(_canonical_ticker(ticker))
    if not deleted:
        raise HTTPException(status_code=404, detail="alert not found")
    return {"deleted": True}


@router.get(
    "/bibliography",
    response_model=list[BibliographyItemResponse],
    tags=["bibliography"],
)
def list_bibliography(request: Request) -> list:
    """Return bibliography resources."""
    return _services(request).resources.list_bibliography()


@router.post(
    "/bibliography",
    response_model=BibliographyItemResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["bibliography"],
)
def add_bibliography_item(
    payload: BibliographyCreateRequest, request: Request
):
    """Create a bibliography resource."""
    return _services(request).resources.add_bibliography_item(**payload.model_dump())


@router.delete(
    "/bibliography/{item_id}",
    response_model=MutationResponse,
    tags=["bibliography"],
)
def delete_bibliography_item(item_id: int, request: Request) -> dict[str, bool]:
    """Delete a bibliography resource."""
    deleted = _services(request).resources.delete_bibliography_item(item_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="bibliography item not found")
    return {"deleted": True}


@router.get(
    "/ticker-aliases",
    response_model=list[TickerAliasResponse],
    tags=["market"],
)
def list_ticker_aliases(request: Request) -> list:
    """Return user-defined ticker aliases."""
    return _services(request).resources.list_ticker_aliases()


@router.post(
    "/ticker-aliases",
    response_model=TickerAliasResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["market"],
)
def add_ticker_alias(
    payload: TickerAliasCreateRequest, request: Request
) -> TickerAliasResponse:
    """Create a ticker alias."""
    result = _services(request).resources.add_ticker_alias(
        payload.broker_ticker, payload.official_name, payload.provider
    )
    _services(request).analytics.invalidate_ppi_cache()
    return result


@router.delete(
    "/ticker-aliases/{alias_id}",
    response_model=MutationResponse,
    tags=["market"],
)
def delete_ticker_alias(alias_id: int, request: Request) -> dict[str, bool]:
    """Delete a ticker alias."""
    deleted = _services(request).resources.remove_ticker_alias(alias_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="ticker alias not found")
    _services(request).analytics.invalidate_ppi_cache()
    return {"deleted": True}


@router.get(
    "/percent-of-par-tickers",
    response_model=PercentOfParTickersResponse,
    tags=["market"],
)
def list_percent_of_par_tickers(request: Request) -> PercentOfParTickersResponse:
    """Return the tickers the user flagged as quoted per 100 nominal units."""
    return PercentOfParTickersResponse(
        tickers=_services(request).percent_of_par.list_tickers()
    )


@router.put(
    "/percent-of-par-tickers",
    response_model=PercentOfParTickersResponse,
    tags=["market"],
)
def set_percent_of_par_tickers(
    payload: PercentOfParTickersRequest, request: Request
) -> PercentOfParTickersResponse:
    """Replace the flagged per-100-nominal ticker list after validation."""
    try:
        tickers = _services(request).percent_of_par.set_tickers(payload.tickers)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return PercentOfParTickersResponse(tickers=tickers)


def _derived_response(entry) -> DerivedTickerResponse:
    """Map one derived definition to its API representation."""
    return DerivedTickerResponse(
        ticker=entry.ticker,
        source_ticker=entry.source_ticker,
        currency=entry.currency,
        fx_source=entry.fx_source,
        factor=str(entry.factor),
    )


@router.get(
    "/derived-tickers",
    response_model=list[DerivedTickerResponse],
    tags=["market"],
)
def list_derived_tickers(request: Request) -> list[DerivedTickerResponse]:
    """Return the user-defined derived tickers."""
    return [
        _derived_response(entry)
        for entry in _services(request).derived_tickers.list_tickers()
    ]


@router.post(
    "/derived-tickers",
    response_model=DerivedTickerResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["market"],
)
def add_derived_ticker(
    payload: DerivedTickerCreateRequest, request: Request
) -> DerivedTickerResponse:
    """Define a derived ticker from a reference that currently quotes.

    The reference must quote right now and must not itself be a derived
    ticker (conversion is one level deep), so a definition can never be
    created against a symbol that yields no price.
    """
    services = _services(request)
    known = {entry.ticker for entry in services.derived_tickers.list_tickers()}
    if payload.source_ticker.strip().upper() in known:
        raise HTTPException(
            status_code=422,
            detail="source ticker must be a quoting ticker, not a derived one",
        )
    if services.analytics.get_current_price(payload.source_ticker) is None:
        raise HTTPException(
            status_code=422, detail="source ticker does not quote"
        )
    try:
        entries = services.derived_tickers.add_ticker(
            ticker=payload.ticker,
            source_ticker=payload.source_ticker,
            currency=payload.currency,
            fx_source=payload.fx_source,
            factor=payload.factor,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    created = next(
        entry for entry in entries if entry.ticker == payload.ticker.strip().upper()
    )
    return _derived_response(created)


@router.delete(
    "/derived-tickers/{ticker}",
    response_model=MutationResponse,
    tags=["market"],
)
def delete_derived_ticker(ticker: str, request: Request) -> dict[str, bool]:
    """Delete a derived ticker definition."""
    if not _services(request).derived_tickers.remove_ticker(ticker):
        raise HTTPException(status_code=404, detail="derived ticker not found")
    return {"deleted": True}


@router.post(
    "/splits",
    response_model=SplitProjectionResponse,
    tags=["portfolio"],
)
def calculate_split(
    payload: SplitProjectionRequest, request: Request
) -> dict[str, Decimal]:
    """Return a forward or reverse split projection."""
    quantity, average_price, ratio = _services(request).resources.calculate_split(
        payload.quantity,
        payload.average_price,
        new_shares=payload.new_shares,
        old_shares=payload.old_shares,
    )
    return {"quantity": quantity, "average_price": average_price, "ratio": ratio}
