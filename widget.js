const { html, hooks, registerWidget, Icon, t, locale, now } = window.DashHub;
const { useEffect, useRef, useState } = hooks;
const HOUR = 3600;
const STALE_LIMIT = 6 * HOUR;

function useForecast(at) {
  const element = useRef(null);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!at) return;
    const controller = new AbortController();
    let visible = typeof IntersectionObserver === "undefined";
    let pending = false;

    async function load() {
      if (!visible || document.hidden || pending || controller.signal.aborted) return;
      pending = true;
      try {
        const response = await fetch(`/p/yr/forecast?${new URLSearchParams({ at })}`, {
          signal: controller.signal, cache: "no-store",
        });
        if (!response.ok) throw new Error("Forecast request failed");
        const data = await response.json();
        if (!controller.signal.aborted) setResult({ at, data, failed: false, clock: now() });
      } catch {
        if (!controller.signal.aborted) {
          setResult(previous => ({
            at, data: previous?.at === at ? previous.data : null, failed: true, clock: now(),
          }));
        }
      } finally {
        pending = false;
      }
    }

    const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) load();
    }) : null;
    if (element.current) observer?.observe(element.current);
    load();
    const timer = setInterval(load, 120_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      observer?.disconnect();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [at]);
  return [element, result?.at === at ? result : null];
}

function weather(symbol = "") {
  const [code, light] = (symbol || "").split("_");
  if (code.includes("thunder")) return ["thunder", "bolt"];
  if (code.includes("sleet")) return ["sleet", "snow"];
  if (code.includes("snow")) return ["snow", "snow"];
  if (code.includes("rain")) return ["rain", "rain"];
  if (code === "fog") return ["fog", "fog"];
  if (code === "cloudy") return ["cloudy", "cloud"];
  if (code === "partlycloudy" || code === "fair") {
    return ["partly_cloudy", light === "night" ? "moon" : "cloud-sun"];
  }
  if (code === "clearsky") return ["clear", light === "night" ? "moon" : "sun"];
  return ["unknown", "cloud"];
}

function Condition({ symbol, size }) {
  const [label, icon] = weather(symbol);
  return html`<span class="yr-condition" role="img" aria-label=${t(`yr.${label}`)}><${Icon} name=${icon} size=${size} /></span>`;
}

function format(value, digits = 0) {
  const number = Number(value);
  const display = Number(number.toFixed(digits)) === 0 ? 0 : number;
  return display.toLocaleString(locale(), { maximumFractionDigits: digits });
}
const temperature = (value, unit) => `${format(unit === "f" ? value * 9 / 5 + 32 : value)}°`;
const dateTime = (options, timeZone) => new Intl.DateTimeFormat(locale(), { ...options, timeZone });

function week(rows, timeZone) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" });
  const days = new Map();
  for (const row of rows) {
    const time = new Date(row.time);
    const key = date.format(time);
    const distance = Math.abs(Number(hour.format(time)) - 12);
    const day = days.get(key);
    if (!day) {
      if (days.size === 7) break;
      days.set(key, { time, low: row.temp, high: row.temp, symbol: row.symbol, distance });
    } else {
      day.low = Math.min(day.low, row.temp);
      day.high = Math.max(day.high, row.temp);
      if (row.symbol && (!day.symbol || distance < day.distance)) {
        day.symbol = row.symbol;
        day.distance = distance;
      }
    }
  }
  return [...days.values()];
}

function Wind({ reading }) {
  const direction = reading.direction;
  const cardinal = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];
  return html`<div class="yr-focus">
    <span class="yr-glyph"><${Icon} name="windy" size=${28} /></span>
    <div>
      <strong>${format(reading.wind, 1)} <small>m/s</small></strong>
      ${direction != null && html`<span>${t("yr.from", { direction: t(`yr.dir_${cardinal[Math.round(direction / 45) % 8]}`) })}</span>`}
      ${reading.gusts != null && html`<span>${t("yr.gust_value", { speed: format(reading.gusts, 1) })}</span>`}
    </div>
  </div>`;
}

function Details({ reading, unit }) {
  const values = {
    feels: value => `${temperature(value, unit)}${unit.toUpperCase()}`,
    humidity: value => `${format(value)}%`,
    clouds: value => `${format(value)}%`,
    pressure: value => `${format(value)} hPa`,
    dew: value => `${temperature(value, unit)}${unit.toUpperCase()}`,
    wind: value => `${format(value, 1)} m/s`,
    gusts: value => `${format(value, 1)} m/s`,
  };
  return html`<dl class="yr-details">
    ${Object.entries(values).filter(([key]) => reading[key] != null).map(([key, display]) => html`
      <div key=${key}><dt>${t(`yr.metric_${key}`)}</dt><dd>${display(reading[key])}</dd></div>`)}
  </dl>`;
}

function Precipitation({ rows, time }) {
  const hours = rows.filter(row => row.amount != null).slice(0, 6);
  if (!hours.length) return html`<p class="yr-message">${t("yr.no_hourly_precip")}</p>`;
  const maximum = Math.max(1, ...hours.map(row => row.amount));
  return html`<ul class="yr-precip-list">
    ${hours.map(row => html`<li key=${row.time}>
      <time dateTime=${row.time}>${time.format(new Date(row.time))}</time>
      <span class="yr-bar" aria-hidden="true"><span style=${{ width: `${row.amount / maximum * 100}%` }} /></span>
      <b>${format(row.amount, 1)} mm</b>
      ${row.chance != null && html`<span class="yr-chance" title=${t("yr.precip_chance")}>${format(row.chance)}%</span>`}
    </li>`)}
  </ul>`;
}

function ForecastBody({ kind, rows, unit, timeZone }) {
  const reading = rows[0];
  const time = dateTime({ hour: "numeric", minute: "2-digit" }, timeZone);
  const weekday = dateTime({ weekday: "short" }, timeZone);
  switch (kind) {
    case "now":
      return html`<div class="yr-focus">
        <span class="yr-glyph"><${Condition} symbol=${reading.symbol} size=${30} /></span>
        <div><strong>${temperature(reading.temp, unit)}<small>${unit.toUpperCase()}</small></strong>
          <span>${t(`yr.${weather(reading.symbol)[0]}`)}</span>
        </div>
      </div>`;
    case "hours":
      return html`<ul class="yr-hours">
        ${rows.filter(row => Date.parse(row.time) - Date.parse(reading.time) < 12 * HOUR * 1000).map(row => html`<li key=${row.time}>
          <time dateTime=${row.time}>${time.format(new Date(row.time))}</time>
          <${Condition} symbol=${row.symbol} size=${19} />
          <b>${temperature(row.temp, unit)}</b>
        </li>`)}
      </ul>`;
    case "week":
      return html`<ul class="yr-week">
        ${week(rows, timeZone).map(day => html`<li key=${day.time.toISOString()}>
          <span>${weekday.format(day.time)}</span>
          <${Condition} symbol=${day.symbol} size=${19} />
          <span class="yr-range" aria-label=${t("yr.range", {
            low: temperature(day.low, unit), high: temperature(day.high, unit),
          })}>${temperature(day.low, unit)} <b>${temperature(day.high, unit)}</b></span>
        </li>`)}
      </ul>`;
    case "details":
      return html`<${Details} reading=${reading} unit=${unit} />`;
    case "wind":
      return reading.wind == null ? html`<p class="yr-message">${t("yr.unavailable")}</p>` : html`<${Wind} reading=${reading} />`;
    case "precip":
      return html`<${Precipitation} rows=${rows} time=${time} />`;
  }
}

function Tile({ w, kind }) {
  const [source, at] = (typeof w.place === "string" ? w.place : "").split(":");
  const [element, result] = useForecast(at);
  const timeZone = source === "n" ? "Europe/Oslo" : undefined;
  const place = w.place_label || at;
  const data = result?.data;
  const clock = result?.clock ?? now();
  const stale = data && data.expires <= clock;
  const rows = data && clock < data.expires + STALE_LIMIT
    ? data.rows.filter(row => Date.parse(row.time) / 1000 > clock - HOUR)
    : [];
  const message = !at ? "yr.choose_place" : !result ? "yr.loading" : "yr.unavailable";
  return html`<section class=${`yr-tile yr-kind-${kind}`} ref=${element} aria-label=${t(`yr.${kind}`)}>
    <header class="yr-header">
      <span class="yr-place" title=${place}>${place?.split(" · ")[0] || t("yr.name")}</span>
      <span class="yr-caption">${t(`yr.heading_${kind}`)}</span>
    </header>
    ${rows.length ? html`<${ForecastBody} kind=${kind} rows=${rows}
                        unit=${w.temperature === "f" ? "f" : "c"} timeZone=${timeZone} />`
      : html`<p class="yr-message" role="status">${t(message)}</p>`}
    <footer class="yr-footer">
      <a href="https://api.met.no/doc/License" target="_blank" rel="noopener noreferrer"
        title=${t("yr.attribution_title")}>MET Norway · CC BY 4.0</a>
      ${rows.length > 0 && (stale || result.failed) && html`<span role="status">${t("yr.stale")}</span>`}
    </footer>
  </section>`;
}

for (const kind of ["now", "hours", "week", "details", "wind", "precip"]) {
  registerWidget(`yr.${kind}`, ({ w }) => html`<${Tile} w=${w} kind=${kind} />`);
}
