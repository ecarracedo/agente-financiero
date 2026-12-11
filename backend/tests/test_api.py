"""HTTP contract tests for the financial-agent API."""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool

from backend.app.adapters.persistence.models import Base
from backend.app.domain.analysis import PricePoint, QuoteSnapshot
from backend.app.main import create_app


def points(closes):
    """Build a chronological dated series for API contract tests."""
    return [
        PricePoint(date=date(2024, 1, 1) + timedelta(days=index), close=close)
        for index, close in enumerate(closes)
    ]


class FakeMarketDataProvider:
    """Provide deterministic quotes and dated series for API tests."""

    def __init__(self):
        self.prices = {}
        self.price_sequences = {}
        self.currencies = {}
        self.series = {}
        self.requested_periods = []

    def get_quote(self, ticker):
        """Return the next configured quote or a stable quote."""
        sequence = self.price_sequences.get(ticker)
        if sequence:
            return QuoteSnapshot(sequence.pop(0), self.currencies.get(ticker))
        price = self.prices.get(ticker)
        return None if price is None else QuoteSnapshot(price, self.currencies.get(ticker))

    def get_historical_series(self, ticker, period):
        """Return configured dated points and record the requested period."""
        self.requested_periods.append(period)
        return tuple(self.series.get(ticker, []))


@pytest.fixture
def api_client():
    """Provide a FastAPI client backed by an isolated SQLAlchemy database."""
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    market_data = FakeMarketDataProvider()
    application = create_app(
        database_engine=engine,
        market_data_provider=market_data,
        auth_enabled=False,
        snapshot_scheduler_enabled=False,
        alert_scheduler_enabled=False,
    )
    with TestClient(application) as client:
        yield client, market_data
    engine.dispose()


def operation(ticker, operation_type, quantity, price, day):
    """Build a valid transaction request payload."""
    return {
        "ticker": ticker,
        "broker": "Broker A",
        "category": "Acciones",
        "operation_type": operation_type,
        "quantity": str(quantity),
        "unit_price": str(price),
        "currency": "USD",
        "occurred_at": f"2024-01-{day:02d}T00:00:00",
    }


def test_transaction_endpoints_record_history_and_reject_oversale(api_client):
    """Transaction routes preserve business behavior and reject invalid sales."""
    client, _ = api_client

    purchase = client.post(
        "/api/v1/transactions", json=operation("AAPL", "BUY", 2, 10, 1)
    )
    sale = client.post(
        "/api/v1/transactions", json=operation("AAPL", "SELL", 1, 15, 2)
    )
    rejected = client.post(
        "/api/v1/transactions", json=operation("AAPL", "SELL", 5, 9, 3)
    )
    history = client.get(
        "/api/v1/transactions", params={"ticker": "AAPL", "broker": "Broker A"}
    )

    assert purchase.status_code == 201
    assert purchase.json()["quantity"] == "2"
    assert purchase.json()["currency"] == "USD"
    assert sale.status_code == 201
    assert sale.json()["quantity"] == "1"
    assert sale.json()["average_price"] == "10"
    assert rejected.status_code == 422
    assert len(history.json()) == 2
    assert history.json()[1]["unit_price"] == "15"


def test_recent_transactions_endpoint_returns_newest_first_across_assets(api_client):
    """Listing without a ticker returns the newest operations across the portfolio."""
    client, _ = api_client

    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 2, 10, 1))
    client.post(
        "/api/v1/transactions",
        json={**operation("MSFT", "BUY", 1, 20, 2), "broker": "Broker B"},
    )
    client.post("/api/v1/transactions", json=operation("AAPL", "SELL", 1, 15, 3))

    recent = client.get("/api/v1/transactions", params={"limit": 2})
    limited = client.get("/api/v1/transactions")
    partial = client.get("/api/v1/transactions", params={"ticker": "AAPL"})

    assert recent.status_code == 200
    assert [(row["ticker"], row["operation_type"]) for row in recent.json()] == [
        ("AAPL", "SELL"),
        ("MSFT", "BUY"),
    ]
    assert len(limited.json()) == 3
    assert partial.status_code == 422


def test_delete_transaction_endpoint_rebuilds_position(api_client):
    """Deleting a sale replays remaining history and restores the holding."""
    client, _ = api_client
    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 2, 10, 1))
    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 2, 20, 2))
    client.post("/api/v1/transactions", json=operation("AAPL", "SELL", 1, 15, 3))
    history = client.get(
        "/api/v1/transactions", params={"ticker": "AAPL", "broker": "Broker A"}
    ).json()

    response = client.delete(f"/api/v1/transactions/{history[-1]['id']}")
    portfolio = client.get("/api/v1/portfolio").json()

    assert response.status_code == 200
    assert response.json() == {"deleted": True}
    assert portfolio[0]["quantity"] == "4"
    assert portfolio[0]["average_price"] == "15"


def test_ticker_alias_endpoints_support_create_list_delete(api_client):
    """A user alias round-trips and upserts by broker ticker."""
    client, _ = api_client

    created = client.post(
        "/api/v1/ticker-aliases",
        json={"broker_ticker": "shc.plus.a", "official_name": "Schroder Renta Plus Clase A"},
    )
    assert created.status_code == 201
    assert created.json()["broker_ticker"] == "SHC.PLUS.A"

    updated = client.post(
        "/api/v1/ticker-aliases",
        json={"broker_ticker": "SHC.PLUS.A", "official_name": "Schroder Renta Plus Clase B"},
    )
    assert updated.status_code == 201
    listed = client.get("/api/v1/ticker-aliases").json()
    assert len(listed) == 1
    assert listed[0]["official_name"] == "Schroder Renta Plus Clase B"

    deleted = client.delete(f"/api/v1/ticker-aliases/{listed[0]['id']}")
    assert deleted.status_code == 200
    assert client.get("/api/v1/ticker-aliases").json() == []


def test_percent_of_par_tickers_endpoint_round_trips(api_client):
    """Flagged per-100-nominal tickers are normalized, replaced and listed."""
    client, _ = api_client

    empty = client.get("/api/v1/percent-of-par-tickers")
    assert empty.status_code == 200
    assert empty.json() == {"tickers": []}

    saved = client.put(
        "/api/v1/percent-of-par-tickers",
        json={"tickers": [" yfcoo.ba ", "S13N6.BA"]},
    )
    assert saved.status_code == 200
    assert saved.json() == {"tickers": ["YFCOO.BA", "S13N6.BA"]}
    assert client.get("/api/v1/percent-of-par-tickers").json() == {
        "tickers": ["YFCOO.BA", "S13N6.BA"]
    }

    replaced = client.put("/api/v1/percent-of-par-tickers", json={"tickers": []})
    assert replaced.status_code == 200
    assert replaced.json() == {"tickers": []}


def test_percent_of_par_tickers_endpoint_rejects_invalid_values(api_client):
    """An invalid ticker is rejected and nothing is stored."""
    client, _ = api_client

    response = client.put(
        "/api/v1/percent-of-par-tickers", json={"tickers": ["bad ticker"]}
    )

    assert response.status_code == 422
    assert client.get("/api/v1/percent-of-par-tickers").json() == {"tickers": []}


def test_derived_ticker_creation_converts_the_reference_price(api_client):
    """BTC-ARS derives from BTC-USD times the CCL rate (AAPL pair)."""
    client, market_data = api_client
    market_data.prices["BTC-USD"] = Decimal("60000")
    market_data.currencies["BTC-USD"] = "USD"
    market_data.prices["AAPL"] = Decimal("200")
    market_data.prices["AAPL.BA"] = Decimal("13650")
    market_data.series["BTC-USD"] = points([Decimal("60000")])

    created = client.post(
        "/api/v1/derived-tickers",
        json={
            "ticker": "BTC-ARS",
            "source_ticker": "BTC-USD",
            "currency": "ARS",
            "fx_source": "ccl",
            "factor": "1",
        },
    )

    assert created.status_code == 201
    assert created.json() == {
        "ticker": "BTC-ARS",
        "source_ticker": "BTC-USD",
        "currency": "ARS",
        "fx_source": "ccl",
        "factor": "1",
    }
    assert client.get("/api/v1/derived-tickers").json() == [created.json()]

    analysis = client.get("/api/v1/analysis/BTC-ARS").json()
    assert Decimal(analysis["current_price"]) == Decimal("81900000")
    assert analysis["currency"] == "ARS"


def test_derived_ticker_creation_rejects_a_non_quoting_source(api_client):
    """A reference with no quote is rejected and nothing is stored."""
    client, _ = api_client

    response = client.post(
        "/api/v1/derived-tickers",
        json={
            "ticker": "FOO-ARS",
            "source_ticker": "FOO-USD",
            "currency": "ARS",
            "fx_source": "none",
            "factor": "1",
        },
    )

    assert response.status_code == 422
    assert client.get("/api/v1/derived-tickers").json() == []


def test_derived_ticker_delete_round_trips(api_client):
    """Deleting a derived ticker removes it; a second delete is a 404."""
    client, market_data = api_client
    market_data.prices["BTC-USD"] = Decimal("60000")
    client.post(
        "/api/v1/derived-tickers",
        json={
            "ticker": "BTC-ARS",
            "source_ticker": "BTC-USD",
            "currency": "ARS",
            "fx_source": "none",
            "factor": "1",
        },
    )

    deleted = client.delete("/api/v1/derived-tickers/BTC-ARS")
    assert deleted.status_code == 200
    assert client.get("/api/v1/derived-tickers").json() == []
    assert client.delete("/api/v1/derived-tickers/BTC-ARS").status_code == 404


def test_valuation_and_analysis_endpoints_preserve_currency(api_client):
    """Valuation and analysis routes return currency-grouped Decimal data."""
    client, market_data = api_client
    market_data.prices["AAPL"] = Decimal("15")
    market_data.series["AAPL"] = points(
        [Decimal("10")] * 199 + [Decimal("20")]
    )
    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 2, 10, 1))

    valuations = client.get("/api/v1/valuations")
    analysis = client.get("/api/v1/analysis/AAPL", params={"period": "1y"})

    assert valuations.status_code == 200
    assert valuations.json()["USD"]["market_value"] == "30"
    assert analysis.status_code == 200
    assert analysis.json()["high_52_week"] == "20"
    assert "ABOVE_200_DAY_AVERAGE" in analysis.json()["signals"]


def test_analysis_endpoint_reports_the_quote_currency(api_client):
    """The analysis response names the currency the instrument trades in."""
    client, market_data = api_client
    market_data.prices["PAMP.BA"] = Decimal("4802.5")
    market_data.currencies["PAMP.BA"] = "ARS"
    market_data.series["PAMP.BA"] = points([Decimal("4000"), Decimal("4802.5")])

    response = client.get("/api/v1/analysis/PAMP.BA", params={"period": "1mo"})

    assert response.status_code == 200
    assert response.json()["currency"] == "ARS"
    assert response.json()["current_price"] == "4802.5"


def test_analysis_endpoint_reports_an_unknown_currency_as_null(api_client):
    """A provider without a recognizable currency leaves the field unknown."""
    client, market_data = api_client
    market_data.prices["AAPL"] = Decimal("20")
    market_data.series["AAPL"] = points([Decimal("10"), Decimal("20")])

    response = client.get("/api/v1/analysis/AAPL", params={"period": "1mo"})

    assert response.status_code == 200
    assert response.json()["currency"] is None


def test_analysis_endpoint_exposes_a_chronological_canonical_series(api_client):
    """The analysis response carries dated closes as canonical money strings."""
    client, market_data = api_client
    market_data.prices["AAPL"] = Decimal("20")
    market_data.series["AAPL"] = points(
        [Decimal("10"), Decimal("11.5"), Decimal("20")]
    )

    response = client.get("/api/v1/analysis/AAPL", params={"period": "3mo"})

    assert response.status_code == 200
    assert response.json()["series"] == [
        {"date": "2024-01-01", "close": "10", "high": None, "low": None, "open": None, "volume": None},
        {"date": "2024-01-02", "close": "11.5", "high": None, "low": None, "open": None, "volume": None},
        {"date": "2024-01-03", "close": "20", "high": None, "low": None, "open": None, "volume": None},
    ]
    assert market_data.requested_periods == ["3mo"]


def test_analysis_endpoint_returns_empty_series_for_unknown_ticker(api_client):
    """An unavailable ticker keeps its unknown status and carries no series."""
    client, _ = api_client

    response = client.get("/api/v1/analysis/ZZZZ", params={"period": "6mo"})

    body = response.json()
    assert response.status_code == 200
    assert body["status"] == "UNKNOWN"
    assert body["reason"] == "No current market price"
    assert body["series"] == []


def test_analysis_endpoint_returns_no_series_without_history(api_client):
    """A current quote without history stays unknown with an empty series."""
    client, market_data = api_client
    market_data.prices["AAPL"] = Decimal("20")

    body = client.get("/api/v1/analysis/AAPL").json()

    assert body["status"] == "UNKNOWN"
    assert body["reason"] == "No historical data"
    assert body["current_price"] == "20"
    assert body["series"] == []


def test_target_alert_endpoints_configure_and_emit_once(api_client):
    """Alert routes persist intent and suppress repeated crossings."""
    client, market_data = api_client
    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 2, 10, 1))
    market_data.price_sequences["AAPL"] = [Decimal("11"), Decimal("10"), Decimal("9")]

    configured = client.put(
        "/api/v1/portfolio/AAPL/alert",
        json={
            "broker": "Broker A",
            "category": "Acciones",
            "target_price": "10",
            "intent": "BUY",
        },
    )
    first = client.post(
        "/api/v1/portfolio/AAPL/alert/check",
        json={"broker": "Broker A", "category": "Acciones"},
    )
    crossed = client.post(
        "/api/v1/portfolio/AAPL/alert/check",
        json={"broker": "Broker A", "category": "Acciones"},
    )
    repeated = client.post(
        "/api/v1/portfolio/AAPL/alert/check",
        json={"broker": "Broker A", "category": "Acciones"},
    )

    assert configured.status_code == 200
    assert first.json()["event"] is None
    assert crossed.json()["event"]["intent"] == "BUY"
    assert crossed.json()["event"]["message"] == "Precio objetivo de compra alcanzado."
    assert repeated.json()["event"] is None


def test_wishlist_alert_endpoint_adds_a_missing_wishlist_entry(api_client):
    """Configuring an alert for a ticker outside the wishlist adds it, then configures it."""
    client, _ = api_client

    response = client.put(
        "/api/v1/wishlist/NVDA/alert",
        json={"target_price": "500", "intent": "BUY"},
    )
    wishlist = client.get("/api/v1/wishlist").json()

    assert response.status_code == 200
    assert response.json() == {"configured": True}
    assert [item["ticker"] for item in wishlist] == ["NVDA"]
    assert wishlist[0]["target_price"] == "500"


def test_alert_listing_reports_every_configured_alert(api_client):
    """Listing returns configured portfolio and wishlist alerts in a stable order."""
    client, _ = api_client
    client.post("/api/v1/transactions", json=operation("MSFT", "BUY", 1, 100, 1))
    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 1, 100, 1))

    client.put(
        "/api/v1/portfolio/AAPL/alert",
        json={
            "broker": "Broker A",
            "category": "Acciones",
            "target_price": "150",
            "intent": "BUY",
        },
    )
    client.put(
        "/api/v1/portfolio/MSFT/alert",
        json={
            "broker": "Broker A",
            "category": "Acciones",
            "target_price": "300",
            "intent": "SELL",
        },
    )
    client.put(
        "/api/v1/wishlist/NVDA/alert",
        json={"target_price": "500", "intent": "BUY"},
    )

    response = client.get("/api/v1/alerts")

    assert response.status_code == 200
    alerts = response.json()
    assert [(alert["scope"], alert["ticker"]) for alert in alerts] == [
        ("portfolio", "AAPL"),
        ("portfolio", "MSFT"),
        ("wishlist", "NVDA"),
    ]
    assert alerts[0]["intent"] == "BUY"
    assert alerts[0]["target_price"] == "150"
    assert alerts[0]["broker"] == "Broker A"
    assert alerts[0]["category"] == "Acciones"
    assert alerts[0]["currency"] == "USD"
    assert alerts[0]["last_observed_price"] is None
    assert alerts[1]["intent"] == "SELL"
    assert alerts[2]["broker"] is None
    assert alerts[2]["category"] is None
    assert alerts[2]["currency"] is None


def test_deleting_a_portfolio_alert_keeps_the_position(api_client):
    """Deleting an alert stops monitoring it and leaves the holding untouched."""
    client, _ = api_client
    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 2, 10, 1))
    client.put(
        "/api/v1/portfolio/AAPL/alert",
        json={
            "broker": "Broker A",
            "category": "Acciones",
            "target_price": "10",
            "intent": "BUY",
        },
    )

    deleted = client.delete(
        "/api/v1/portfolio/AAPL/alert",
        params={"broker": "Broker A", "category": "Acciones"},
    )
    repeated = client.delete(
        "/api/v1/portfolio/AAPL/alert",
        params={"broker": "Broker A", "category": "Acciones"},
    )

    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True}
    assert repeated.status_code == 404
    assert client.get("/api/v1/alerts").json() == []
    positions = client.get("/api/v1/portfolio").json()
    assert [position["ticker"] for position in positions] == ["AAPL"]
    assert positions[0]["quantity"] == "2"


def test_deleting_a_wishlist_alert_keeps_the_wishlist_entry(api_client):
    """Deleting a wishlist alert keeps the entry and reports a missing alert."""
    client, _ = api_client
    client.put(
        "/api/v1/wishlist/NVDA/alert",
        json={"target_price": "500", "intent": "BUY"},
    )

    deleted = client.delete("/api/v1/wishlist/NVDA/alert")
    repeated = client.delete("/api/v1/wishlist/NVDA/alert")
    wishlist = client.get("/api/v1/wishlist").json()

    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True}
    assert repeated.status_code == 404
    assert [item["ticker"] for item in wishlist] == ["NVDA"]
    assert wishlist[0]["target_price"] is None


def test_resource_and_split_endpoints_are_exposed_in_openapi(api_client):
    """Resource CRUD and split routes appear in OpenAPI and execute successfully."""
    client, _ = api_client

    wishlist = client.post("/api/v1/wishlist", json={"ticker": " aapl "})
    bibliography = client.post(
        "/api/v1/bibliography",
        json={"title": "Market Structure", "author": "A. Author"},
    )
    split = client.post(
        "/api/v1/splits",
        json={
            "quantity": "100",
            "average_price": "10",
            "new_shares": 2,
            "old_shares": 1,
        },
    )
    routes = client.get("/openapi.json").json()["paths"]

    assert wishlist.status_code == 201
    assert wishlist.json()["ticker"] == "AAPL"
    assert bibliography.status_code == 201
    assert bibliography.json()["title"] == "Market Structure"
    assert split.status_code == 200
    assert split.json()["quantity"] == "200"
    assert "/api/v1/transactions" in routes
    assert "/api/v1/portfolio/{ticker}/alert" in routes
    assert "/api/v1/valuations" in routes
    assert "/api/v1/splits" in routes


def test_analysis_endpoint_rejects_an_invalid_ticker(api_client):
    """A blank or over-long analysis ticker is a client error, not a server error."""
    client, _ = api_client

    blank = client.get("/api/v1/analysis/%20")
    over_long = client.get(f"/api/v1/analysis/{'A' * 33}")

    assert blank.status_code == 422
    assert over_long.status_code == 422


def test_wishlist_write_endpoints_reject_an_invalid_ticker(api_client):
    """No wishlist path may create a row for a blank or over-long ticker."""
    client, _ = api_client
    alert = {"target_price": "10", "intent": "BUY"}

    blank_create = client.post("/api/v1/wishlist", json={"ticker": "   "})
    blank_alert = client.put("/api/v1/wishlist/%20/alert", json=alert)
    over_long_alert = client.put(f"/api/v1/wishlist/{'A' * 33}/alert", json=alert)

    assert blank_create.status_code == 422
    assert blank_alert.status_code == 422
    assert over_long_alert.status_code == 422
    assert client.get("/api/v1/wishlist").json() == []


def test_wishlist_item_endpoints_reject_an_invalid_ticker(api_client):
    """Target and removal endpoints validate before reporting a missing item."""
    client, _ = api_client

    blank_target = client.put(
        "/api/v1/wishlist/%20/target", json={"target_price": "10"}
    )
    over_long_target = client.put(
        f"/api/v1/wishlist/{'A' * 33}/target", json={"target_price": "10"}
    )
    blank_delete = client.delete("/api/v1/wishlist/%20")

    assert blank_target.status_code == 422
    assert over_long_target.status_code == 422
    assert blank_delete.status_code == 422


def test_alert_check_endpoints_reject_an_invalid_ticker(api_client):
    """An invalid ticker is a client error, never an unavailable market price."""
    client, _ = api_client

    portfolio = client.post(
        "/api/v1/portfolio/%20/alert/check",
        json={"broker": "Broker A", "category": "Acciones"},
    )
    wishlist = client.post("/api/v1/wishlist/%20/alert/check")

    assert portfolio.status_code == 422
    assert wishlist.status_code == 422
    assert portfolio.json()["detail"] != "market price unavailable"
    assert wishlist.json()["detail"] != "market price unavailable"


def test_transaction_ticker_inputs_share_the_canonical_rule(api_client):
    """Body and query tickers report the same canonical rejection."""
    client, _ = api_client

    blank_body = client.post(
        "/api/v1/transactions", json=operation("   ", "BUY", 1, 10, 1)
    )
    blank_query = client.get(
        "/api/v1/transactions", params={"ticker": "   ", "broker": "Broker A"}
    )

    assert blank_body.status_code == 422
    assert blank_body.json()["detail"] == "ticker is required"
    assert blank_query.status_code == 422
    assert blank_query.json()["detail"] == "ticker is required"
    assert client.get("/api/v1/portfolio").json() == []


def test_valid_path_and_query_tickers_reach_the_domain_normalized(api_client):
    """A valid ticker keeps working and is normalized before use."""
    client, market_data = api_client
    market_data.prices["AAPL"] = Decimal("15")
    market_data.series["AAPL"] = points([Decimal("10"), Decimal("15")])
    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 2, 10, 1))

    analysis = client.get("/api/v1/analysis/aapl")
    history = client.get(
        "/api/v1/transactions", params={"ticker": " aapl ", "broker": "Broker A"}
    )

    assert analysis.status_code == 200
    assert analysis.json()["ticker"] == "AAPL"
    assert history.status_code == 200
    assert len(history.json()) == 1


def test_padded_tickers_beyond_the_raw_bound_are_rejected(api_client):
    """Padding cannot slip a symbol past the declared contract bound.

    The contract bound measures the raw string, so a symbol whose normalized
    form fits inside the column is still a client error when its unpadded
    length exceeds the bound, and nothing is persisted.
    """
    client, _ = api_client
    alert = {"target_price": "10", "intent": "BUY"}
    padded_path = "%20%20%20%20" + "A" * 30 + "%20%20%20%20"
    padded_query = " " * 4 + "A" * 30 + " " * 4

    path_write = client.put(f"/api/v1/wishlist/{padded_path}/alert", json=alert)
    path_read = client.get(f"/api/v1/analysis/{padded_path}")
    query_read = client.get(
        "/api/v1/transactions", params={"ticker": padded_query, "broker": "Broker A"}
    )

    assert path_write.status_code == 422
    assert path_read.status_code == 422
    assert query_read.status_code == 422
    assert client.get("/api/v1/wishlist").json() == []


def test_alert_events_are_listed_evaluated_and_acknowledged(api_client):
    """A pass persists the crossing, and acknowledging hides it from the list."""
    client, market_data = api_client
    client.post("/api/v1/transactions", json=operation("AAPL", "BUY", 2, 10, 1))
    configured = client.put(
        "/api/v1/portfolio/AAPL/alert",
        json={
            "broker": "Broker A",
            "category": "Acciones",
            "target_price": "10",
            "intent": "BUY",
        },
    )
    market_data.prices["AAPL"] = Decimal("11")
    first_pass = client.post("/api/v1/alerts/evaluate")
    market_data.prices["AAPL"] = Decimal("10")
    second_pass = client.post("/api/v1/alerts/evaluate")

    assert configured.status_code == 200
    assert first_pass.status_code == 200
    assert first_pass.json() == []
    assert second_pass.status_code == 200
    fired = second_pass.json()
    assert len(fired) == 1
    assert fired[0]["ticker"] == "AAPL"
    assert fired[0]["scope"] == "portfolio"
    assert fired[0]["target_price"] == "10"
    assert fired[0]["observed_price"] == "10"
    assert fired[0]["message"]

    listed = client.get("/api/v1/alerts/events")
    assert [event["id"] for event in listed.json()] == [fired[0]["id"]]

    acknowledged = client.post(
        f"/api/v1/alerts/events/{fired[0]['id']}/acknowledge"
    )
    assert acknowledged.status_code == 200
    assert acknowledged.json() == {"acknowledged": True}
    assert client.get("/api/v1/alerts/events").json() == []
    including = client.get(
        "/api/v1/alerts/events", params={"include_acknowledged": True}
    )
    assert len(including.json()) == 1
    assert including.json()[0]["acknowledged_at"] is not None
    assert len(client.get("/api/v1/alerts").json()) == 1


def test_acknowledging_an_unknown_event_reports_not_found(api_client):
    """An unknown event id answers 404 and records nothing."""
    client, _ = api_client

    response = client.post("/api/v1/alerts/events/999/acknowledge")

    assert response.status_code == 404
