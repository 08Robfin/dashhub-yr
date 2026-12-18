# Yr for DashHub

Weather widgets for DashHub powered by MET Norway, the forecast provider behind Yr. Choose a location for each widget to show weather for several places on the same dashboard.

## Requirements

DashHub **0.4.2 or later** and an internet connection on the computer running DashHub. No account, API key, or additional dependencies are required.

## Widgets

| Widget | Shows |
| --- | --- |
| Yr conditions | Temperature and conditions for the current forecast hour. |
| Yr hourly forecast | Temperatures and conditions over the next 12 hours. Scroll horizontally for later hours on smaller tiles. |
| Yr seven-day forecast | Daily low and high estimates from forecast temperatures, starting with the rest of today, and a weather symbol near local noon. |
| Yr weather details | Feels-like temperature, humidity, cloud cover, pressure, dew point, wind and gusts where available. |
| Yr wind | Wind speed, the direction it comes from, and gusts where available. |
| Yr precipitation | Expected precipitation in millimetres, with probability when supplied, for up to six hours. |

The conditions tile shows a forecast for the current hour. Temperatures support Celsius and Fahrenheit. Wind is shown in metres per second, and precipitation is shown in millimetres of water equivalent, including during snowfall.

## Screenshots

Yr widgets showing MET Norway forecasts for Trondheim in DashHub 0.4.2.

### Dark dashboard

![Six Yr widgets in the dark DashHub theme](docs/screenshots/dashboard-dark.png)

### Light dashboard

![Six Yr widgets in the light DashHub theme](docs/screenshots/dashboard-light.png)

### Portrait phone layout

![Yr widgets in the light DashHub theme on a phone](docs/screenshots/phone-light.png)

## Install and set up

1. Download `dashhub-yr.zip` from the [latest GitHub release](https://github.com/08Robfin/dashhub-yr/releases/latest).
2. In the DashHub editor, open **Extensions → Get from the marketplace → Install from a .zip** and choose the downloaded ZIP.
3. Enable **Yr** in **Extensions** if prompted. Search for **Yr** in the widget library and add a widget.
4. Select the widget and open **Location** in the Content panel. Search for a Norwegian place such as **Trondheim** or enter decimal coordinates with latitude first, such as `59.9139, 10.7522`. Select the matching option.

For manual installation, extract the ZIP and place the `yr` folder in the DashHub `extensions` directory. Restart the DashHub server after copying the folder.

| System | Extensions directory |
| --- | --- |
| Windows | `%APPDATA%\com.dashhub.desktop\extensions` |
| macOS | `~/Library/Application Support/com.dashhub.desktop/extensions` |
| Linux | `~/.local/share/com.dashhub.desktop/extensions` |

Widget and editor text follow DashHub's language. The extension includes English and Norwegian Bokmål. Times for Norwegian search results use Norway's time zone. Times for manually entered coordinates use the dashboard device's time zone.

## Data and attribution

The DashHub host sends the text typed into the location picker to [Kartverket's place-name service](https://api.kartverket.no/stedsnavn/v1/) when searching by name. Forecast requests send the selected coordinates, truncated to four decimal places, to [MET Norway's Locationforecast API](https://api.met.no/weatherapi/locationforecast/2.0/documentation). Saved locations are part of the DashHub deck and are visible to authorized screens.

Widgets for the same coordinates share a forecast cache on the DashHub host. The extension respects MET Norway's expiry and conditional request headers. During a service outage, it can show the last forecast for up to six hours after it expires, marked **Out of date**.

Forecast data © the Norwegian Meteorological Institute, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The extension adapts the forecast data for DashHub, including temperature rounding and daily summaries. Norwegian place names are from Kartverket. Yr for DashHub is an independent community extension. The extension code is available under the [MIT License](LICENSE).
