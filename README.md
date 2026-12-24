# Frisco Weather Web App

This package combines the latest application, weather fixes, radar player, layer dashboard, request cache, and touchscreen design from the supplied project into a web app for desktop, tablet, and phone.

## Deploy with GitHub and Vercel

1. Unzip this package. Upload the **contents of Frisco-Weather-Webapp** to a new GitHub repository, so `package.json`, `vercel.json`, `public`, `api`, and `lib` are at the repository root.
2. In Vercel, import that GitHub repository. Select **Other** as the framework preset. The included configuration uses `npm run build` and `public` as the output directory. Use Node.js 24. No application dependencies need to be installed.
3. In Vercel Project Settings → Environment Variables, add `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET`, and `CARTO_API_KEY`. Enable them for the environments you intend to use. The supplied `.env.example` lists all settings.
4. Deploy. If you add or change settings after deploying, redeploy so the public basemap configuration is regenerated.
5. Open `/api/health` on the deployed site. `opensky: true` and `carto: true` mean settings are present. Turn on Aircraft and inspect the basemap to verify the providers accept them.

GitHub stores the source; Vercel serves the app and its API. A separate GitHub Pages deployment is optional.

## Local preview

Install Node.js 24 or later. Copy `.env.example` to `.env.local`, fill in your values, then run:

```text
npm run dev
```

Open http://localhost:3000. `.env.local` takes priority over `.env`; process environment variables take priority over both. Local preview uses the same API handlers as Vercel. The development server binds to localhost only.

For validation:

```text
npm run build
npm run check
npm test
```

## Environment settings

| Setting | Purpose | Browser receives value? |
| --- | --- | --- |
| `OPENSKY_CLIENT_ID` | OpenSky OAuth client ID | No |
| `OPENSKY_CLIENT_SECRET` | OpenSky OAuth secret | No |
| `CARTO_API_KEY` | CARTO Basemaps key, added by the tile API | No |
| `WX_PROXY_BASE` | `/api` for Vercel, or an HTTPS backend URL ending in `/api` | Yes |
| `WIND_DATA_URL` | Optional custom wind dataset URL with `{level}` | Yes |
| `ALLOWED_ORIGINS` | Comma separated origins for a separate frontend, such as `https://name.github.io` | No |
| `NWS_USER_AGENT` | Optional application identifier and contact for NWS | No |
| `CACHE_SECONDS` | OpenSky response reuse, 10 seconds by default | No |
| `MAX_AREA_SQDEG` | Aircraft query area, capped at 25 square degrees | No |
| `UPSTREAM_CACHE_MB` | Bounded weather response cache per warm server instance | No |

Filled environment files are ignored by Git. This export contains a blank template, with no credentials copied from the old project. On Vercel, enter the values in the project environment settings. Do not put secrets into GitHub variables, public configuration, HTML, or JavaScript. CARTO tiles pass through `/api/carto/...`; only that server request contains the key. A public tile endpoint still consumes your CARTO quota, so use provider limits and hosting controls as appropriate for your audience. Keep the visible CARTO and OpenStreetMap attribution.

Without a CARTO key, the map uses OpenStreetMap. Without OpenSky settings, Aircraft explains that its hosted connection needs configuration. Other weather functions remain available.

## Optional GitHub Pages frontend

GitHub Pages serves static files. For the complete experience it uses the API from a Vercel deployment of this package.

1. Deploy on Vercel as above.
2. In that Vercel project, set `ALLOWED_ORIGINS` to your Pages origin, for example `https://YOUR-USERNAME.github.io`. Use the origin only, without the repository path. Redeploy.
3. In GitHub repository Settings → Secrets and variables → Actions → Variables, set `WX_PROXY_BASE` to `https://YOUR-APP.vercel.app/api`. Set `CARTO_ENABLED` to `true` if that Vercel backend has a CARTO key. Optionally set `WIND_DATA_URL`.
4. In GitHub Settings → Pages, choose GitHub Actions. The supplied workflow checks the project, generates public configuration, and publishes **only `public`**.

The workflow deliberately fails with a useful message if the hosted API URL is missing. OpenSky and CARTO secrets belong in Vercel, never in the Pages build. Use your public production API URL; a backend requiring Vercel deployment login cannot serve an anonymous Pages frontend.

## Features

| Area | Included behavior |
| --- | --- |
| Radar | Reflectivity, super resolution, composite, velocity, hydro class, echo tops, precipitation type |
| Playback | Recent radar history, Play, Pause, Resume, Live, frame count and time |
| Advanced radar | NEXRAD Level II REF, VEL, CC, ZDR in a Web Worker; HRRR forecast radar and precipitation type |
| Reading guides | Threshold scales and simulated-storm pictures for reflectivity, velocity, CC, ZDR and echo tops, in the Radar panel |
| Storm tracker | Mark one storm frame by frame, then see its heading, speed, forecast cone, and arrival time at the city limits or a line you draw |
| Storm scan | Checks each new Level II scan in the background, outlines possible hail, rotation and tornado debris, and raises a card that zooms to the pattern |
| Comparison | Two synchronized maps, each with its own radar product: any Live, Level II or Forecast type on either side |
| Weather | NWS current observations, nearest working station fallback, city search, device location, saved startup city |
| Alerts | NWS warnings and watches near the selected city or nationwide, alert radius, map polygons, full alert details and feed status |
| Weather overlays | Severe risk, fronts and pressure systems, animated surface wind and jet stream, lightning, earthquakes |
| Aircraft | OpenSky positions, filters, altitude colors, popup details, bounded query areas, paused polling in hidden tabs |
| Weather radio | 1,035 NOAA Weather Radio transmitters with frequency, coverage and status, and live audio where a volunteer streams it |
| Water | River gauges with flood category clustering, native stage and flow hydrographs, forecast, tables |
| Cameras | TxDOT district selection, search, clustered pins, selected snapshots and expanded images |
| Frisco tools | City boundaries, fire stations, fire districts, and sirens |
| Browser tools | Frisco, DFW, Texas, and USA view presets, fullscreen, app installation, optional nearby alert sound |
| Efficiency | Lazy optional layers, viewport radar images, cached history, request coalescing, conditional requests, bounded cache and provider cooldowns |

Optional overlays start off and request data when enabled. Existing automatic current weather and alert updates continue. Expanding an optional layer's settings does not turn it on. Shared weather caching and cooldowns apply within each warm server instance; serverless instances can restart or scale independently. They are not a durable global cache or a global rate limiter.

## Phone layout

Phones have their own stylesheet, `public/css/phone.css`. Its `<link>` in `index.html` decides what counts as a phone: up to 620px wide, or a touchscreen up to 500px tall. Tablets and desktops never load those rules, so phone changes go in that file. Scripts read the same rule through `AW.isPhone()`.

On a phone, pinch or double-tap replaces the + and − buttons, the storm result is one line that opens when tapped, and the Radar panel opens over part of the map and grows as you scroll.

Samsung Internet's dark mode can recolor any site. The reading-guide color scales are drawn as pictures so they keep the map's colors. For the rest of the page, turn on **Settings → Labs → Use website dark theme** in that browser.

## Storm tracker

1. Set the map so the storm and the area ahead of it are in view, then press **Track a storm** above the play button. If the loaded loop covers less than 20 minutes, it loads up to six frames spaced about 6 minutes apart instead.
2. Tap the same part of the storm in each frame. The leading edge gives the arrival of the leading edge; the core gives the arrival of the core. The next frame opens after each tap, and tapping a marked frame again moves its mark.
3. From the second mark on, the map shows the heading, the cone with clock times across it, and the arrival at the selected city's limits. **Draw line** adds a line of your own; drag its ends to adjust it.
4. **Done** closes the marking controls and keeps the cone. **Edit** opens them again, **Zoom to fit** frames the marks and cone, and **Clear** removes everything. Panning or zooming reloads the frames for the new view and keeps the marks.

The motion is a least-squares straight line through the marks from the 45 minutes before the newest one. The arrival is where that line crosses the target, and the likely range is where the edges of the cone cross it. The cone is sized to hold about two in three outcomes. It widens with marking error (0.6 mile, or the scatter of the marks if larger), with the short time between marks, and with storm change over time (7.4 miles on each axis at one hour, from published cell-tracking errors). It does not know about storms turning, splitting, growing or dying. NWS warnings take priority.

The constants are at the top of `public/js/wx/storm-math.js`.

## Reading guides

The Radar panel explains the selected product below its scale. The pictures come from one simulated storm in `public/js/wx/radar-guide-model.js`, painted with the Level II color tables. Echo top colors were read from the NWS legend.

| Sign | Reflectivity | Velocity | CC | ZDR |
| --- | --- | --- | --- | --- |
| Tornado debris | over 30 dBZ | tight rotation, found first | check under 0.90, usual under 0.80 | near 0, adds confidence |
| Hail over 2 inches | over 55 dBZ | not used | under 0.90 | 0 or less |
| Hail around 1 inch | over 55 dBZ | not used | 0.93 to 0.97 | under 1 when dry, over 1 when mixed with rain |

Rotation strength is half the difference between the two peaks: 30 kt for a warning in a favorable setting, 40 with debris or 50 without for a strong tornado, and 70 with confirmed debris for the highest level. Sources: the NWS Warning Decision Training Division [warning methodology](https://training.weather.gov/wdtd/courses/rac/documentation/rac-warn-method.pdf) and [echo top guide](https://vlab.noaa.gov/web/wdtd/-/xx-dbz-echo-top-e-1), the NWS [dual-pol reference](https://www.weather.gov/media/crp/DualPol_OnePager.pdf), [NWS Jackson](https://www.weather.gov/jan/dualpolupgrade-applications), and the [NSSL Doppler guide](https://nssl.noaa.gov/publications/dopplerguide/chapter4.php).

## Alerts

The app loads one national list of NWS warnings and watches every minute and sorts it by distance from the selected city, so changing city updates the list, badges and alert sound at once. **Nationwide** lists every one, most serious first. **Warnings** and **Watches** draw them all on the map.

- **Types covered:** tornado, severe thunderstorm, flash flood, flood, hurricane, tropical storm, special marine, winter storm, blizzard and ice storm warnings, and the matching watches. `WATCHED_WARNING_TYPES` and `WATCHED_WATCH_TYPES` in `public/js/app.js` hold the list. Advisories, high wind, extreme cold, heat, fire and coastal flood products are not included.
- **Shapes:** winter, hurricane and watch products arrive as a list of zones with no polygon. Their shapes come from the [NWS watch/warning map service](https://mapservices.weather.noaa.gov/eventdriven/rest/services/WWA/watch_warn_adv/MapServer), or whole counties if that service is behind.
- **Size:** the national list can pass 6 MB, more than Vercel lets a function return. `lib/alerts-slim.cjs` drops the fields the app never shows and the server compresses the rest.
- **When NWS is slow:** the last national list is kept for up to 5 minutes, minus alerts that have ended. After that the app loads the selected state only and says so.

## Storm scan

Turn on **Storm scan** in Layers. A second web worker asks for the newest file from the selected radar every 75 seconds while the tab is visible, downloads only the lowest beam when it changes (1 to 4 MB), and looks for three patterns. The choice is remembered on that device. If Level II is on the map, both share one download.

| Pattern | Rule | Alerts |
| --- | --- | --- |
| Tornado debris | CC below 0.80, 35 dBZ or more, ZDR between −1.5 and 1 dB, over at least 0.75 km², within 2.5 km of rotation of 30 kt or more | At once |
| Rotation | Counterclockwise couplet no wider than 4 km with rotational velocity of 30 kt or more, in rain, 10 to 125 km from the radar | At once from 40 kt, otherwise after a second scan |
| Hail | 55 dBZ or more with ZDR of 1 dB or less (2 dB from 60 dBZ) and CC of 0.80 to 0.97, over at least 4 km² | At once from 60 dBZ and 8 km², otherwise after a second scan |

The rotation, debris and hail values follow NWS Warning Decision Training Division guides ([warning methodology](https://training.weather.gov/wdtd/courses/rac/documentation/rac-warn-method.pdf), [hail](https://training.weather.gov/wdtd/courses/rac/documentation/infographic-hail.pdf)). The sizes, clutter checks and alert rules are this project's own. They are in `RULES` in `public/js/wx/storm-detect.js` and `confirmed` in `storm-scan-model.js`.

Velocity is unfolded first, because folded velocity looks like rotation. That step agrees with Py-ART's region-based method on more than 99% of neighboring gates in every file with a storm in it.

**What it was tried on.** 58 low scans from 33 archived files. It marked debris in the May 20, 2013 Moore, Oklahoma scan and in all four scans of the March 5, 2022 Winterset, Iowa tornado, plus rotation on that day's Garden Grove to Humeston tornado. It also marked 30 to 32 kt rotation in a Mississippi squall line and in Hurricane Harvey's eyewall, which were not checked against tornado reports. The other 25 files, which include winter, clear-air and mountain clutter, gave nothing. That is a small sample: treat hit and false alarm rates as unknown.

**Limits.** Public files arrive after a radar finishes its full volume, so an outline is roughly 5 to 10 minutes old. Outlines disappear when the scan is over 20 minutes old. It uses one radar and one beam, which is over a mile up at 75 miles away. It cannot see small or distant tornadoes. It is not a warning system.

**Replay.** **Try it on a past tornado** loads two Winterset scans. Any archived scans can be replayed, oldest first, by adding their names to the address, for example `?replay=KFWS20191021_020710,KFWS20191021_021306` for the October 20, 2019 Dallas tornado. Names come from the `unidata-nexrad-level2` public bucket.

## Comparing two radar products

Open **More → Compare radar**. Each map has its own product button, and the Radar panel opens over the opposite map so the one you are changing stays in view. A switch at the top of the panel moves it to the other map. The maps sit side by side, or one above the other when the window is taller than it is wide.

- The two maps pan and zoom together and share one radar station. Level II on both maps uses one download.
- Play runs every map that has recent frames. The first map sets the clock and the second shows its scan closest to each frame. Level II and Forecast have no recent frames, so they hold still; their button shows the scan or forecast time instead.
- Forecast keeps a separate product and hour for each map.
- Overlays from Layers, station markers and storm marking are on the first map. The second map repeats the city outline and the storm cone.

## Weather radio

Turn on **Weather radio** in Layers. Green pins can be heard online; press **Listen** in the pin or in the list of stations closest to the selected city. Audio keeps playing while you use the map, and the bar under the product button stops it. One station plays at a time. A dropped stream is retried three times.

| Feed | Used for | Server cache |
| --- | --- | --- |
| `https://transmitters.weatherradio.org/` | Location, frequency, power, counties and status | 6 hours |
| `https://icestats.weatherradio.org/` | Which stations are streaming now | 2 minutes |

Both feeds pass through `/api/upstream`. If one is unavailable, the app uses `public/stations/weather-radio.json`, saved December 22, 2026, and says so. Audio goes straight from `wxr.gwes-cdn.net` to the browser, so it uses no hosting bandwidth. Streams come from volunteers through [weatherradio.org](https://weatherradio.org/), run behind the broadcast and can stop without notice. They are not a replacement for a weather radio receiver.

## Browser and data limits

Live weather requires internet. The app shell is cached, but weather data is never presented as a fresh offline feed. Map rendering also uses the external Leaflet CDN; a first visit requires access to it. Wind animation loads its existing libraries on demand. Browser sound requires a user gesture and an open, running page; this package does not include a push notification service for closed apps. Initial alerts establish a baseline so sound only reacts to newly received nearby warning and watch IDs after that baseline.

The web app contains no operating system installers, boot services, display routing, local input drivers, hardware buttons, LED controls, or direct radio receiver integration. Internet aircraft data comes from OpenSky. The supplied code did not include a separate news player or an internet NOAA radio stream, so this package does not invent either.

NEXRAD uses the public data bucket directly where possible and a streaming API relay when needed. Provider availability, CORS rules, credits, data volume, and hosting execution limits can affect individual layers. The existing TxDOT camera service remains an external dependency at `mapmaker.frisco-em2.workers.dev`. Frisco GIS, NWS/NOAA, USGS, OpenSky, Open-Meteo, Iowa Environmental Mesonet, CARTO, and OpenStreetMap remain the respective data sources. Open-Meteo's free endpoint is intended for noncommercial use; review its terms before commercial deployment.

## Package layout

| Path | Contents |
| --- | --- |
| `public/` | Browser app and installable app shell |
| `api/index.mjs` | Vercel function entry point |
| `lib/` | Hosted API handlers and bounded weather cache |
| `scripts/` | Public config build, localhost preview and project checks |
| `tests/` | Hosting, secrets, cache, weather fallback, radar and playback checks |
| `.env.example` | Blank environment template |
| `vercel.json` | Build settings, API rewrites and HTTP headers |
| `.github/workflows/` | Optional GitHub Pages frontend deployment |

The original supplied project and update folders are unchanged.

## Hosting references

* [Vercel Node.js Functions](https://vercel.com/docs/functions/runtimes/node-js)
* [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json)
* [Vercel function limits](https://vercel.com/docs/functions/limitations)
* [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
* [CARTO Basemaps keys](https://carto.com/basemaps/apikey/)
