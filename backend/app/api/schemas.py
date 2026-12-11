"""Pydantic request and response contracts for the versioned API."""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from backend.app.api.serialization import (
    MoneyString,
    OptionalMoneyString,
    QuantityString,
)
from backend.app.domain.alerts import AlertIntent, AlertScope


class TransactionRequest(BaseModel):
    """Validate a portfolio purchase or sale request."""

    model_config = ConfigDict(extra="forbid")

    ticker: str = Field(min_length=1, max_length=32)
    broker: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=80)
    operation_type: Literal["BUY", "SELL"]
    quantity: Decimal = Field(gt=0)
    unit_price: Decimal = Field(gt=0)
    currency: str = Field(pattern=r"^[A-Za-z]{3}$")
    occurred_at: datetime


class PortfolioAlertRequest(BaseModel):
    """Configure target price and intent for a portfolio position."""

    model_config = ConfigDict(extra="forbid")

    broker: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=80)
    target_price: Decimal = Field(gt=0)
    intent: AlertIntent


class PositionAlertCheckRequest(BaseModel):
    """Identify a broker/category position whose alert should be evaluated."""

    model_config = ConfigDict(extra="forbid")

    broker: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=80)


class WishlistCreateRequest(BaseModel):
    """Validate a ticker added to the wishlist."""

    model_config = ConfigDict(extra="forbid")

    ticker: str = Field(min_length=1, max_length=32)


class WishlistTargetRequest(BaseModel):
    """Set or clear a wishlist target price."""

    model_config = ConfigDict(extra="forbid")

    target_price: Decimal | None = Field(default=None, gt=0)


class WishlistAlertRequest(BaseModel):
    """Configure target price and intent for a wishlist entry."""

    model_config = ConfigDict(extra="forbid")

    target_price: Decimal = Field(gt=0)
    intent: AlertIntent


class BibliographyCreateRequest(BaseModel):
    """Validate a bibliography resource and optional metadata."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=300)
    author: str = Field(min_length=1, max_length=200)
    year: int | None = Field(default=None, ge=1900, le=2100)
    category: str = Field(default="General", max_length=80)
    link: str | None = Field(default=None, max_length=2000)
    description: str | None = None


class SplitProjectionRequest(BaseModel):
    """Validate a forward or reverse split projection request."""

    model_config = ConfigDict(extra="forbid")

    quantity: Decimal = Field(gt=0)
    average_price: Decimal = Field(gt=0)
    new_shares: int = Field(gt=0)
    old_shares: int = Field(gt=0)


class PortfolioPositionResponse(BaseModel):
    """Expose one portfolio position with canonical string amounts."""

    model_config = ConfigDict(from_attributes=True)

    ticker: str
    broker: str
    category: str
    quantity: QuantityString
    average_price: MoneyString
    currency: str


class PortfolioPositionUpdateRequest(BaseModel):
    broker: str | None = None
    category: str | None = None


class TransactionSummaryResponse(BaseModel):
    """Expose one transaction with canonical string amounts."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    ticker: str
    broker: str
    category: str
    operation_type: str
    quantity: QuantityString
    unit_price: MoneyString
    currency: str
    occurred_at: datetime


class CurrencyValuationResponse(BaseModel):
    """Expose a currency-grouped valuation with optional market-derived amounts."""

    model_config = ConfigDict(from_attributes=True)

    currency: str
    invested_value: MoneyString
    market_value: OptionalMoneyString
    gain_loss: OptionalMoneyString
    gain_loss_percent: OptionalMoneyString
    unpriced_tickers: list[str]


class DollarRatesResponse(BaseModel):
    """Expose MEP and CCL implied by bond and Cedear pairs, or null."""

    mep: OptionalMoneyString
    ccl: OptionalMoneyString


class PricePointResponse(BaseModel):
    """Expose one dated price bar with canonical money strings.

    ``high``, ``low`` and ``open`` are optional so close-only providers and
    existing callers stay valid; each defaults to ``None`` when the source has
    no data. ``volume`` is a canonical non-negative quantity string, never
    money-scaled, and ``None`` when unavailable.
    """

    model_config = ConfigDict(from_attributes=True)

    date: date
    close: MoneyString
    high: OptionalMoneyString = None
    low: OptionalMoneyString = None
    open: OptionalMoneyString = None
    volume: QuantityString | None = None


class TickerMatchResponse(BaseModel):
    """Expose one asset search result with its provider labels."""

    model_config = ConfigDict(from_attributes=True)

    symbol: str
    name: str
    exchange: str
    quote_type: str


class MarketAnalysisResponse(BaseModel):
    """Expose technical analysis metrics, the quote currency, and unknown states."""

    model_config = ConfigDict(from_attributes=True)

    ticker: str
    status: str
    reason: str | None
    current_price: OptionalMoneyString
    currency: str | None
    high_52_week: OptionalMoneyString
    low_52_week: OptionalMoneyString
    moving_average_50: OptionalMoneyString
    moving_average_200: OptionalMoneyString
    signals: list[str]
    series: list[PricePointResponse]


class WishlistItemResponse(BaseModel):
    """Expose a wishlist entry with its target and stored alert direction."""

    model_config = ConfigDict(from_attributes=True)

    ticker: str
    target_price: OptionalMoneyString
    alert_intent: str | None = None
    currency: str | None = None


class WishlistHistoryResponse(BaseModel):
    """Expose a wishlist ticker's dated closes with canonical variation strings."""

    model_config = ConfigDict(from_attributes=True)

    ticker: str
    period: str
    points: list[PricePointResponse]
    monthly_variation_percent: OptionalMoneyString
    period_variation_percent: OptionalMoneyString


class BibliographyItemResponse(BaseModel):
    """Expose a bibliography resource and its optional metadata."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    author: str
    year: int | None
    category: str
    link: str | None
    description: str | None


class TickerAliasResponse(BaseModel):
    """Expose a user-defined ticker alias."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    broker_ticker: str
    official_name: str
    provider: str


class TickerAliasCreateRequest(BaseModel):
    """Body for creating a ticker alias."""

    broker_ticker: str
    official_name: str
    provider: str = "ppi"


class PercentOfParTickersResponse(BaseModel):
    """Expose the tickers flagged as quoted per 100 nominal units."""

    tickers: list[str]


class PercentOfParTickersRequest(BaseModel):
    """Body replacing the flagged per-100-nominal ticker list."""

    model_config = ConfigDict(extra="forbid")

    tickers: list[str]


class DerivedTickerResponse(BaseModel):
    """Expose one user-defined derived ticker definition."""

    ticker: str
    source_ticker: str
    currency: str
    fx_source: str
    factor: str


class DerivedTickerCreateRequest(BaseModel):
    """Body defining a derived ticker priced from a quoting reference."""

    model_config = ConfigDict(extra="forbid")

    ticker: str
    source_ticker: str
    currency: str
    fx_source: str = "ccl"
    factor: Decimal = Decimal("1")


class TargetAlertEventResponse(BaseModel):
    """Expose one intent-specific target crossing notification."""

    model_config = ConfigDict(from_attributes=True)

    intent: AlertIntent
    message: str


class AlertCheckResponse(BaseModel):
    """Expose an alert evaluation with its canonical observed price."""

    current_price: MoneyString
    event: TargetAlertEventResponse | None


class AlertResponse(BaseModel):
    """Expose one configured alert with the identity of the asset it watches."""

    model_config = ConfigDict(from_attributes=True)

    scope: AlertScope
    ticker: str
    broker: str | None
    category: str | None
    currency: str | None
    target_price: MoneyString
    intent: AlertIntent
    last_observed_price: OptionalMoneyString


class TriggeredAlertResponse(BaseModel):
    """Expose one persisted crossing with the asset it fired for."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    scope: AlertScope
    ticker: str
    broker: str | None
    category: str | None
    currency: str | None
    target_price: MoneyString
    intent: AlertIntent
    observed_price: MoneyString
    message: str
    triggered_at: datetime
    acknowledged_at: datetime | None


class AcknowledgedResponse(BaseModel):
    """Acknowledge that a triggered event was marked as seen."""

    acknowledged: bool


class SplitProjectionResponse(BaseModel):
    """Expose a split projection with canonical string amounts."""

    quantity: QuantityString
    average_price: MoneyString
    ratio: QuantityString


class PortfolioSnapshotResponse(BaseModel):
    """Expose one daily portfolio snapshot with cumulative return."""

    model_config = ConfigDict(from_attributes=True)

    date: date
    value: MoneyString
    cumulative_return: str


class SnapshotCreateRequest(BaseModel):
    """Request to create a snapshot for a specific date."""

    model_config = ConfigDict(extra="forbid")

    date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class SnapshotEstimateRequest(BaseModel):
    """Request to build an estimated ARS-denominated snapshot range."""

    model_config = ConfigDict(extra="forbid")

    days_back: int = Field(default=30, ge=1, le=365)


class SnapshotScheduleRequest(BaseModel):
    """Request to configure the daily snapshot hour and timezone."""

    model_config = ConfigDict(extra="forbid")

    hour: int = Field(ge=0, le=23)
    timezone: str = Field(min_length=1, max_length=64)


class SnapshotScheduleResponse(BaseModel):
    """Expose the configured daily snapshot schedule."""

    hour: int
    timezone: str


class MutationResponse(BaseModel):
    """Acknowledge a successful delete operation."""

    deleted: bool


class ConfiguredResponse(BaseModel):
    """Acknowledge a successful alert configuration."""

    configured: bool


class UpdatedResponse(BaseModel):
    """Acknowledge a successful update operation."""

    updated: bool
