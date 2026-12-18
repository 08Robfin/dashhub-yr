"""Weather forecasts for DashHub, using MET Norway's Locationforecast API."""

import asyncio
import time
from collections import OrderedDict
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_DOWN
from email.utils import parsedate_to_datetime

import aiohttp
from aiohttp import web
from dashhub.api import Plugin, field

FORECAST = "https://api.met.no/weatherapi/locationforecast/2.0/complete"
PLACES = "https://api.kartverket.no/stedsnavn/v1/navn"
USER_AGENT = "DashHub-Yr/0.1.0 (https://github.com/08Robfin)"
TIMEOUT = aiohttp.ClientTimeout(total=8)
STALE_LIMIT = 6 * 3600
CACHE_SIZE = 64

METRICS = {
    "feels": "apparent_air_temperature",
    "humidity": "relative_humidity",
    "wind": "wind_speed",
    "gusts": "wind_speed_of_gust",
    "direction": "wind_from_direction",
    "pressure": "air_pressure_at_sea_level",
    "clouds": "cloud_area_fraction",
    "dew": "dew_point_temperature",
}


def widget(kind, icon, width, height, *fields):
    return {
        "type": f"yr.{kind}", "label": f"yr.{kind}", "icon": icon,
        "w": width, "h": height, "may": [], "fields": [
            field("place", "yr.place", kind="remote", url="/p/yr/places?q={query}",
                  min_chars=2, debounce=450, help="yr.place_help"),
            *fields,
        ],
    }


TEMPERATURE = field("temperature", "yr.temperature_unit", kind="select", default="c",
                    choices=[["c", "yr.celsius"], ["f", "yr.fahrenheit"]])


def coordinates(value):
    try:
        pair = [Decimal(part.strip()) for part in value.split(",")]
    except InvalidOperation:
        return None
    if len(pair) != 2 or not all(part.is_finite() for part in pair):
        return None
    if not (-90 <= pair[0] <= 90 and -180 <= pair[1] <= 180):
        return None
    # MET Norway requires at most four decimals and asks clients to truncate.
    rounded = [part.quantize(Decimal("0.0001"), rounding=ROUND_DOWN) for part in pair]
    return tuple(f"{part or Decimal(0):.4f}" for part in rounded)


def date_header(value, default):
    try:
        return parsedate_to_datetime(value).timestamp()
    except (ValueError, TypeError, OverflowError):
        return default


def retry_at(value, now):
    if value and value.isascii() and value.isdecimal() and len(value) <= 10:
        return max(now + 60, now + int(value))
    return max(now + 60, date_header(value, now + 300))


def normalize(payload):
    rows = []
    for entry in payload["properties"]["timeseries"]:
        data = entry["data"]
        instant = data["instant"]["details"]
        hour = data.get("next_1_hours", {})
        period = hour or data.get("next_6_hours", {})
        rows.append({
            "time": entry["time"],
            "temp": instant["air_temperature"],
            "symbol": period.get("summary", {}).get("symbol_code"),
            "amount": hour.get("details", {}).get("precipitation_amount"),
            "chance": hour.get("details", {}).get("probability_of_precipitation"),
            **{name: instant[source] for name, source in METRICS.items() if source in instant},
        })
    if not rows:
        raise ValueError("Empty Locationforecast response")
    return rows


@dataclass
class Forecast:
    rows: list | None = None
    expires: float = 0
    modified: str | None = None
    retry: float = 0


class Yr(Plugin):
    id = "yr"
    name = "yr.name"
    description = "yr.description"
    icon = "cloud-sun"
    scope = "network"
    opt_in = True
    widgets = [
        widget("now", "cloud-sun", 4, 3, TEMPERATURE),
        widget("hours", "clock", 8, 3, TEMPERATURE),
        widget("week", "list", 4, 6, TEMPERATURE),
        widget("details", "thermometer", 4, 5, TEMPERATURE),
        widget("wind", "windy", 4, 3),
        widget("precip", "rain", 4, 5),
    ]

    def __init__(self, host, folder):
        super().__init__(host, folder)
        self.forecasts = OrderedDict()
        self.places = OrderedDict()
        self.locks = [asyncio.Lock() for _ in range(16)]
        self.met_retry = 0

    def routes(self):
        return [("GET", "places", self.places_route), ("GET", "forecast", self.forecast_route)]

    async def places_route(self, request):
        query = " ".join(request.query.get("q", "").split())
        if len(query) < 2 or len(query) > 90:
            return web.json_response([])
        pair = coordinates(query)
        if pair is not None:
            value = ",".join(pair)
            return web.json_response([{"value": "c:" + value, "label": ", ".join(pair)}])
        if not any(char.isalpha() for char in query):
            return web.json_response([])

        key = query.casefold()
        async with self.locks[hash(key) % len(self.locks)]:
            cached = self.places.get(key)
            if cached and cached[0] > time.monotonic():
                self.places.move_to_end(key)
                return web.json_response(cached[1])
            try:
                async with self.http.get(
                    PLACES, params={"sok": query.replace("*", "").replace("?", "") + "*",
                                    "treffPerSide": 15, "utkoordsys": 4258},
                    headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT, allow_redirects=False,
                ) as response:
                    response.raise_for_status()
                    places = (await response.json())["navn"]
            except (aiohttp.ClientError, TimeoutError, ValueError, KeyError):
                return web.json_response([], status=502)
            results = {}
            for place in places:
                point = place.get("representasjonspunkt") or {}
                pair = coordinates(f"{point.get('nord')},{point.get('øst')}")
                name = place.get("skrivemåte")
                if not name or pair is None:
                    continue
                municipality = (place.get("kommuner") or [{}])[0].get("kommunenavn")
                kind = place.get("navneobjekttype")
                value = "n:" + ",".join(pair)
                label = " · ".join(part for part in (name, municipality, kind) if part)
                results.setdefault(value, {"value": value, "label": label})
            options = list(results.values())
            self.places[key] = (time.monotonic() + 3600, options)
            if len(self.places) > CACHE_SIZE:
                self.places.popitem(last=False)
            return web.json_response(options)

    async def forecast(self, pair):
        async with self.locks[hash(pair) % len(self.locks)]:
            entry = self.forecasts.get(pair)
            if entry is None:
                entry = self.forecasts[pair] = Forecast()
                if len(self.forecasts) > CACHE_SIZE:
                    self.forecasts.popitem(last=False)
            self.forecasts.move_to_end(pair)
            now = time.time()
            if now < max(entry.expires, entry.retry, self.met_retry):
                return entry
            headers = {"User-Agent": USER_AGENT}
            if entry.modified:
                headers["If-Modified-Since"] = entry.modified
            try:
                async with self.http.get(
                    FORECAST, params={"lat": pair[0], "lon": pair[1]}, headers=headers,
                    timeout=TIMEOUT, allow_redirects=False,
                ) as response:
                    if response.status in (429, 503):
                        self.met_retry = retry_at(response.headers.get("Retry-After"), time.time())
                        entry.retry = self.met_retry
                        return entry
                    if response.status == 200:
                        entry.rows = normalize(await response.json())
                        entry.modified = response.headers.get("Last-Modified")
                    elif response.status != 304 or entry.rows is None:
                        entry.retry = time.time() + 300
                        return entry
                    now = time.time()
                    entry.expires = max(now + 60, date_header(response.headers.get("Expires"), now + 900))
                    entry.retry = 0
            except (aiohttp.ClientError, TimeoutError, ValueError, KeyError, TypeError):
                entry.retry = time.time() + 300
            return entry

    async def forecast_route(self, request):
        value = request.query.get("at", "")
        pair = coordinates(value) if len(value) <= 48 else None
        if pair is None:
            return web.json_response({"error": "yr.invalid_place"}, status=400)
        entry = await self.forecast(pair)
        now = time.time()
        if entry.rows is None or now >= entry.expires + STALE_LIMIT:
            return web.json_response({"error": "yr.unavailable"}, status=503)
        return web.json_response({"rows": entry.rows, "expires": entry.expires},
                                 headers={"Cache-Control": "no-store"})
