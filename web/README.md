# GeoMata site

Free satellite maps of any place on Earth: drag the map freely, compare two dates with a slider, and get
a report in hectares for a box. The visitor's browser reads open data directly, so there is no server,
no API key and no running cost.

```bash
cd web
npm install
npm run dev     # local site
npm test        # unit tests
npm run build   # type check and build to web/dist
```

Pushing to `main` publishes it. GitHub Pages must be set once to **Deploy from a branch**,
branch **gh-pages**, folder **/ (root)**, under Settings > Pages.

## Data

| What | Source |
|---|---|
| Street map | OpenFreeMap, OpenMapTiles, OpenStreetMap contributors |
| Satellite images | Copernicus Sentinel-2 L2A, 10 m, `sentinel-cogs` bucket on AWS (Element 84) |
| Radar images | Copernicus Sentinel-1 RTC (VV), 10 m, [Microsoft Planetary Computer](https://planetarycomputer.microsoft.com/dataset/sentinel-1-rtc), CC BY 4.0. No account or key |
| List of images | Earth Search by Element 84, free and without a key |
| Land cover | Impact Observatory, Microsoft and Esri, 10 m, yearly from 2017, CC BY 4.0, `io-10m-annual-lulc` bucket on AWS |
| Tree loss, for My plots | Hansen Global Forest Change 2000-2025 v1.13, University of Maryland, about 30 m, CC BY 4.0 |
| Elevation, slope | Terrain Tiles on AWS (SRTM and others), about 30 m |
| Place search | OpenStreetMap Nominatim, at most one request per second |

## How the map works

- `src/explore.ts` is the page. `src/satellite.ts` is the draggable photo, and `src/tiles.worker.ts` downloads
  and paints its pieces outside the page, so dragging stays smooth.
- **Only what is on screen:** each piece reads just its part of the files, from the copy with the right detail.
  A coarse picture comes first, then the sharp one. A map such as Vegetation loads when it is chosen.
- **First picture:** images since 2025 have a `preview.jpg` of 343 dots of 320 m in the archive, in the colours of the
  colour file. It shows until the coarse picture is there. Older previews have other colours and are not used, nor is one
  of thick smoke, which it cannot hold.
- **Starting early:** the worker starts before the map. It opens 12 connections and asks for what the first view needs.
- **No waiting in line:** Chrome lets pieces of one file wait for each other when its cache takes part, so pieces are
  fetched with `cache: 'no-store'`. `saved.ts` keeps them instead. Only the start of a file uses the browser's cache.
- **Neighbours:** a piece does not wait for the lists of the next squares when the first ones cover it (`filesSoon`).
- **Lists made once a day:** `scripts/prepare.ts` runs on GitHub every night. For each archive square over Indonesia it
  keeps the images of the last 12 months: how clear and how hazy each 2.5 km cell is, and where the pieces are inside
  the photo and class files. `src/lib/daily.ts` reads them, so the best date is known at once (`findListed`). The chosen
  image is still checked in full. Elsewhere, for older dates, or without lists, all is asked as before. They are in the
  `lists` branch, which keeps no history, and are copied to `daily/` on the site.
- **Clearest date elsewhere:** the catalogue's cloud share decides which images are checked first, and two days further away count
  as 1% more cloud. One that is clear over the area shows while haze is still checked, and changes only if it fails.
- **Loading ahead:** half a second after all on screen is sharp, the page loads the ground just outside the screen and
  the next zoom of its middle, nearest first, by the same rules as the pieces themselves. At most 4 MB each, and 60 MB
  per visit. On phones 2 MB and 20 MB. Nothing is loaded ahead in data-saving mode, on very slow connections, while
  two dates are compared, or for land cover, height, slope, change and custom maps. It stops when the map needs something.
- **Two addresses:** browsers allow six downloads at a time per address. The archive has two, and neighbouring pieces of
  one file take turns between them.
- **Saved on the device:** `src/lib/saved.ts` keeps the downloaded pieces in IndexedDB, up to about 200 MB, or 50 MB on
  phones. The longest unused go first. Only the draggable map saves. "Clear saved images" under More (…) removes them,
  and so does "Forget my plots", because the images could show where the plots were.
- **The date never changes by itself.** Dragging loads the neighbours of the same day. Where that day has no
  image or is cloudy, the page offers another date.
- **Comparing** lays a second map over the first and cuts it at the slider. What the slider hides stays coarse
  until it is uncovered. Closing the comparison stops its downloads.
- **Zoomed out** past about 150 m per pixel, one screen would need too many files, so the street map shows.
- **All examples** start with ready-made pictures in `public/opening/`, taken from this same map. Make new
  ones when an example's date, place or zoom changes, and raise the number after `.webp?` in `explore.ts` and `index.html`, so
  browsers do not show the old ones.
- **Layout:** one row of buttons, each showing the current choice: place, date, layer, Analyse, Copy link and More. On a phone
  date, layer and Analyse are at the bottom, and all open from below. Only one menu is open at a time (`menu` in
  `explore.ts`). The reports open in a panel beside or under the map. The examples in `src/examples.ts` are the cards
  under Explore, with small pictures in `public/thumbs/`.
- **Most cloud allowed:** 10, 20 or 40% takes the nearest image within six months with no more cloud than that over the
  middle 10 km, and no haze (`findWithin`). When there is none, the page says so and offers the best one. Auto weighs clear
  against near, as below.
- Loading times show on the page when the address has `?speed`.

## Links

`#at=lat,lon&zoom=&date=&near=&compare=&comparenear=&layer=&track=&year=&box=lat,lon,km`. Fire view is `layer=fire`. `near` is the date someone
asked for when the clearest image near it was found. Links of the first version (`km=`, `image=`, `with=`)
still open, with the same box, images and numbers. `site.html` and `explore.html` only pass old links on.

A custom map adds `formula=`, `range=` (the two ends of its colours) and `above=` (the value hectares are counted
above, only when it was changed). A formula from a link is read by the same strict reader as a typed one, and is never
run as code. When it does not work, the photo opens and the formula box says what is wrong.

## Languages and the first line

- Every text is in `src/lang/en.ts` and `src/lang/id.ts`, with the same keys (`tests/text.test.ts` checks that). Code uses
  `tx.key` from `lib/text.ts`. The HTML holds the English words, and `fill.ts` replaces them by the key in `data-t`.
- `src/main.ts` is the start file. It loads one language, then the map. A small plugin in `vite.config.ts` names both in the
  page, so they load at the same time. Workers send keys, never words.
- Indonesian when the browser is Indonesian, else English. ID / EN remembers the choice and opens the page again at the same
  place. Plots go along once through IndexedDB and are deleted there, unless they are remembered.
- Dates and numbers follow the language. Coordinates keep a point, and column names in files stay English.
- The line with the name has its own place above the map (`--top` in `style.css`).
- `about.html` explains how it works and how accurate it is. Keep its numbers equal to this file.
- **Place search:** when nothing is found, it tries again without words such as desa, kelurahan, kecamatan and kabupaten.

## The street map

The layer "Map" is OpenStreetMap data in the coloured "Liberty" style of OpenFreeMap. It shares its data, letters and icons
with the pale map under the photos, so choosing it loads one small file (about 43 KB) and no satellite image. The place and
the dates stay as they were, and reports go on using photos.

## Radar

Radar sees through cloud and smoke, by day and night. The layer shows the echo strength (VV, gamma0, -21 to -1 dB).

- **Dates:** radar flies on other days than the photo satellite, so the layer has its own dates. It takes the image nearest
  to the date on show. Going back to a photo layer brings back the photo dates. When there are none, the page asks first:
  find the clearest photo, keep the date (if a photo was taken that day) or choose one. It asks the same when going from a
  map of the ground, such as land cover, to a photo.
- **Comparing:** both dates come from the same path (`track` in the link) where possible, so that the satellite looks from
  the same side. If not, the legend says so.
- **Reading it:** calm water and flooded land are dark blue. Wet fields, runways and smooth bare ground can be dark too, and
  wind makes water brighter. Flood under trees is often not visible. It is a picture, not a flood map.
- **Reports** use photos for all numbers. When Radar is ticked they add the radar
  images on the map, or else the one nearest to each photo, at most 15 days away.
- **Possible fires** always use photos, never radar.
- **Files:** they need a short-lived token, which the browser gets from Microsoft without an account (`src/lib/radar.ts`).

The example "Flood 2025" shows Aceh Utara on 16 and 28 November 2025, before and after Cyclone Senyar came ashore.

## The report

- **The visitor ticks what goes in it** before it is made (`src/choose.ts`, list in `src/lib/parts.ts`). Photo, Vegetation,
  Land cover, Tree loss and, with two dates, Change are ticked at first. The page, the PDF and the CSV hold the ticked parts only, whatever layer is on the map. What could not be loaded
  is named in the PDF. "Choose again" goes back to the list. Ticks stay until the page is closed. They are not in the link.
- There is one full report (`src/full.ts`), the same for a box, an uploaded plot and a drawn one, and for one date, two
  dates and several. All can hold the same parts. Change needs two dates.
- With a boundary, every picture shows only the land inside it, and is cut to the plot with a small margin (`lib/crop.ts`).
  This holds for the page, the PDF, the saved image, multiple dates and the timelapse. Data is still loaded, and haze judged,
  over a square of at least 2 km. Plots under about 430 m wide are drawn as plain squares, one for each pixel, without smoothing.
- A plot starts with **one plain sentence** (`lib/answer.ts`), made from the same numbers and rules as the list (`measure.ts`).
  With one date it says what is there now, and offers to compare with the end of 2020. It never judges a law or rule.
- Only the land itself is counted. With a boundary, pixels count when their middle is inside (`maskOn` in `lib/shape.ts`),
  and this holds for the numbers, the trend, the map files and the colours of a fitted map. Pictures show the outline, with
  the surroundings faded.
- `src/ask.ts` is the page that asks how many dates and which layers. There is one, and it moves to the panel that needs
  it, so a box, a drawn plot and an uploaded plot always offer the same. It takes the dates that are on the map. A drawn
  plot, or a file with one plot, opens there directly. The check of many plots stays in the list.
- `src/area.ts` is the box, 1 to 10 km a side. `src/plots.ts` is the list of plots, and tapping one opens its report.
  `src/data.ts` loads the data and works out the numbers, apart from the pieces on the map, so moving or zooming the map
  never changes a number.
- **Multiple dates:** the visitor chooses the period and ticks the layers first. Nothing is searched or loaded before the
  button is pressed, and above 100 MB the page asks. Every ticked layer is then a row of pictures, oldest left. Change
  compares the first and the last clear date. Land cover shows the years of the period. Radar takes one path of the
  satellite and the image nearest to each date (`radarSeries` in `lib/radar.ts`). The timelapse is of one of these layers.
  Maps have 10 m pixels where the whole report stays under 100 MB, and else 20 m.
- `src/series.ts` reads the pictures and fires, also for one or two dates (`fixed`).
- Moving the box or changing a date clears the numbers until a new report is made.
- Both dates come from one 110 km square of the archive, so their pixels match.

## How an image is chosen

- **Cloud** is judged over the middle 10 km of the screen with ESA's scene classification (SCL), not over
  the whole 110 km scene. The nearest good image to the date wins. After 45 days either side, the search widens
  to 180 days, starting with the scenes that have the least cloud overall.
- **Haze:** SCL misses thin haze. Plants are dark in blue light, so if even the darkest plant pixels
  reflect over 5% in B02, the image is avoided, and flagged when picked by hand.
- **Brightness shift:** ESA added 1000 to pixel values from baseline 04.00 (2022). Most files have it
  removed. When a file says otherwise, the darkest 1% of B02, B04 and B11 decide: just above 1000 in
  all three means the shift is there, lower in any band means it is not. Bright desert or ice can fit
  neither. Such images are avoided, and flagged when picked by hand.
- **Zone edges:** a place near a UTM zone edge can be stored under the neighbouring zone (Siak is under
  47, not 48), so both are tried.
- Boxes over 5 km use 20 m pixels to keep the download small.
- **Speed:** the class map is small, so it is read first, for 6 images and then 12 at a time. The haze check
  reads colour bands of several MB, so it runs only on images clear enough to win. The same pixels then make
  the first, coarse picture while the sharp one loads.
- **Which images exist** comes from Element 84's open catalogue (Earth Search) in one request, instead of a
  hundred small files. If it does not answer within 2.5 s, the archive folders are read as before.
- **The photo** is made from ESA's colour file (TCI), under half the size of the three bands. It is pure white
  above a reflectance of 0.25, so where the brightness range goes higher, as in thick smoke, desert or snow,
  the full bands are used. All index maps, reports and trends always use the full bands.
- **Quick haze check:** the search reads haze from the same colour file. Close calls and places with snow
  get the full check, so the chosen date stays the same.

- **Brightness between squares:** ESA corrects haze for each 110 km square on its own. In some older images two
  neighbours differ a little, which shows as a straight edge in the photo (Nusantara 2019, about 0.07 NDVI).
  The opening view stays south of that edge (`top` in `examples.ts`), further on taller screens. It also stays east of the
  edge of the 2019 image (`left`), so wider screens open further east.

## How the numbers are made

- Areas are pixel counts in hectares, with two decimals under 1 ha. Ground hidden by cloud or shadow is left out of image numbers.
- **Missed cloud:** ESA's class map (SCL) sometimes calls a thick cloud bare ground. So a pixel is also hidden when blue light (B02) is above
  0.15, it is not clearly reddish (B04 is at most 1.2 x B02), and B11 is darker than B08 (`isMissedCloud` in `lib/scenes.ts`). This
  holds for My plots, for reports of one or two dates, for the change in reports of many dates, for the trend and for the map files. Snow and
  water keep their own class. The photo and Fire view are not changed, nor are the layers on the map.
- **Why not blue light alone:** pale dry soil, roofs and land under thin smoke are bright too. In squares of 2 to 4 km it would have hidden
  87% of the clearing near Merauke on 27 November 2026, 32% of Surabaya and 8% of Jakarta. Drops of water swallow B11, and dry ground does not:
  B11 was darker than B08 in 98% or more of the missed cloud near Siak, and in 4% of the bright ground near Merauke.
- **Thin cloud and shadow, with two dates** (`lib/doubt.ts`): clearing makes land brighter in B11, and these do not. A pixel that lost green is hidden
  in the later image when it is
  - thin cloud: more than 0.02 brighter in B02, but less than 0.05 brighter in B11, with an NDVI fall under 0.45, or
  - shadow: B08 under 0.17 and B11 under 0.12, with a cloud within about 4 km.

  Burned land (B12 at least 0.65 x B11, low NBR, dark in B08) and land that became water are never hidden by this.
  Tried on squares of 160 m, where a loss within weeks on a cloudy day is mostly false: 626 alarms became 260, and 93 became 42 on another date pair that
  was not used to choose the limits. Of 4,999 squares flagged on cleared land, 4,941 stayed, and of 704 in oil palm near Dumai, 640. Hiding a margin of 100 m around all
  cloud was left out, because it lost a quarter of the cleared land. The Change map uses the same rules. The maps of one date use ESA's classes alone,
  and the NDVI of multiple dates also leaves out missed cloud.
- **Green vegetation:** NDVI over 0.4. **Average NDVI** leaves open water out.
- **Open water:** NDWI over 0, and SCL says water, and the slope is 8° or less. Any one test alone also
  counts shadows and wet tarmac.
- **Land cover** compares the first and last year. Files stop at UTM zone edges, so a site can read two.
- **Terrain** leaves water out, because the elevation data holds sea-floor depths offshore.

## How two dates are compared

- Change is NDVI on the later date minus the earlier one. A move of more than 0.2 counts as less green or
  greener. Smaller shifts are often light, thin haze or season.
- Only ground visible on both dates counts. Snow on either date is left out, and so is ground that is open
  water on both. Land that became water stays in.
- The site warns when either image is hazy, or when the dates are more than 60 days apart in the year.
- When a day has two images and neither shows clear ground, the one that covers more is used.
- An image picked by hand opens however cloudy it is. Thick smoke is classed as cloud, and it can be the
  thing someone wants to see.

## How the trend is made

- One and two years use one image a month. Five years uses one every two months.
- In each period the images are tried from the least cloudy scene on, up to 15. The first group with one
  that shows at least 90% of the site wins, otherwise the clearest found, down to 60%.
- Hazy images are left out. So are snow, cloud, shadow and water within an image. Snow in mountain shade is
  often labelled as dark ground, so where ESA maps snow on at least 5% of the site, bright
  ground with NDVI below 0 is treated as snow too.
- The line is the average NDVI of the land and the band runs from the 10th to the 90th percentile. A period
  without a usable image is skipped and drawn dashed, never filled in.
- Pixels are averaged to 40, 80 or 160 m depending on the site size. On 18 real images this moved the
  average by 0.03 at most.

## My plots

People add their own plot boundaries and see, for each plot, what is there now and what changed. Everything happens in
the browser. The result is supporting evidence from open satellite data, not a legal or compliance decision, and the
site must never say otherwise.

- **Files:** KML, KMZ, GeoJSON and zipped Shapefile, also in UTM or another system that its `.prj` describes. Up to 200
  plots per file, each at most 9 km wide and high. Boundaries are never moved or repaired: a boundary that crosses
  itself, swapped coordinates or a missing coordinate system are explained instead. Lines and empty shapes are listed as
  "Needs a boundary". The readers load only when a file is added: `@tmcw/togeojson` (BSD-2), `but-unzip` (Apache-2.0) and
  `parsedbf` (MIT), about 4 KB together. The `.shp` part is read by `lib/plotfile.ts` itself.
- **Points:** the EU deforestation rule allows a single point for plots under 4 ha. The page asks once for the size, 2 ha unless
  changed, or takes it from a clear area column. A circle of exactly that size is checked and labelled "Approximate area around a
  point, not the real boundary" everywhere. GeoJSON keeps the point as `geomata_original_point`. From 4 ha on, a boundary is needed.
- **Hectares** come from the boundary on the WGS 84 ellipsoid (`lib/shape.ts`), minus holes. A pixel counts when its
  centre is inside. Under 0.5 ha the plot says that its numbers are rough.
- **Images** are chosen by the same code as the report (`imagesFor` in `lib/scenes.ts`). Neighbours are checked together
  in squares of up to 10 km that stay inside one block of the image files, so nothing is loaded twice. Both dates of a
  plot come from the same Sentinel-2 square. Clear is judged
  over the square. A plot that stays unclear gets one more search, for an image in which the plot itself is in sight, also by the rule for
  missed cloud. In the report of one plot, where the visitor chose the date, a button offers that search.
- **The image before** is the clear one nearest to 31 December 2020, the EU cut-off date (`lib/cutoff.ts`): 60 days on both sides
  first, then up to 180. Its real date always shows, with a warning above 60 days. Visitors can choose another date.
- **A worker** (`plots.worker.ts`) does the reading: one square at a time on a phone, two on a computer. It never gets
  the names. "Stop" ends it.

| Result | Rule |
|---|---|
| Look closer | At least 10% of the plot and at least 0.3 ha became less green (NDVI down by more than 0.2), or lost trees from 2021 to 2025 |
| Not enough clear data | Less than 70% of the plot is in sight on both dates, an image is hazy, or thin haze alone can explain the loss of green |
| No clear change | Everything else. The plot may have become greener |

These limits were tried on squares of 1 km, with the image before nearest to 31 December 2020:

| Place | Images | Less green | Not in sight | Result |
|---|---|---|---|---|
| Forest, Leuser | 27 Dec 2020, 28 Aug 2026 | 0% | 1% | No clear change |
| Forest, Kerinci | 4 Dec 2020, 15 Aug 2026 | 0% | 0% | No clear change |
| Forest, Kerinci | 4 Dec 2020, 3 Dec 2026 | 1% | 39%, thin cloud | Not enough clear data |
| Forest, Kayan | 10 Jan 2021, 9 Aug 2026 | 0% | 11% | No clear change |
| Forest, Bukit Tigapuluh | 6 Nov 2020, 5 Dec 2026 | 0% | 16% | No clear change |
| Forest, Gunung Palung | 15 Feb 2021, 8 Aug 2026 | 0% | 0% | No clear change |
| Forest, Tanjung Puting | 24 Dec 2020, 20 Aug 2026 | 0% | 10% | No clear change |
| Forest, Bukit Tigapuluh | 6 Nov 2020, 14 Aug 2026 (2 Aug is too cloudy) | 0% | 24% | No clear change |
| Forest near Siak, 31 ha | 1 Dec 2020, 22 Aug 2026 | 2% | 1% | No clear change |
| Cleared, near Siak, 31 ha | 18 Apr 2021, 15 Aug 2026 | 94% | 0% | Look closer |
| Cleared, Nusantara | 13 Nov 2020, 16 Aug 2026 | 82% | 7% | Look closer |
| Cleared, Merauke | 18 Dec 2020, 27 Nov 2026 | 100% | 8% | Look closer |
| Cleared, Merauke | 18 Dec 2020, 4 Aug 2026 | 8% | 7% | No clear change: **missed**, the land was green again that day |
| Oil palm near Dumai | 22 Feb 2021, 15 Aug 2026 | 36% | 27% | Look closer |
| Under a cloud, 2 ha near Siak | 1 Dec 2020, 30 Dec 2026 | none counted | 100% | Not enough clear data |
| The same plot, after the second search | 21 Dec 2020, 22 Aug 2026 | 3% | 2% | Look closer, only for 1.5 ha of mapped tree loss |

With the earlier default, the same season in 2020, the same forests lost green on 0 to 5% of their area. So untouched forest is
not flagged more often with the new one, and no limit was changed. A search that always asked only for a clear plot, not a clear
square, was tried and left out: it took a hazier image at Bukit Tigapuluh, where forest then seemed 17% less green, and showed less of the clearing at Nusantara.

A loss of green is not trusted when the later image is more than 0.02 brighter in blue over plants, unless NDVI fell by 0.3 or
more, which thin haze cannot do.

The plot of 2 ha (0.75, 102.05) was once reported as 100% less green, because of a cloud. Its real pixels are now a test
(`tests/cloud.test.ts`), and so are those of a plot in the shadow of a cloud nearby (`tests/doubt.test.ts`). Of 49 plots of 2 ha around it on
that same day, 26 are hidden for more than 30%. One of the others lost green only on that day and not on 22 August 2026: a field that was really bare.
Some thin cloud and shadow still pass, and can look like clearing. "Greener" never leads to "Look closer", because forests seemed up to 20% greener where the older image had thin cloud. Rice
fields change with their season, so they can say "Look closer" without any lasting change.

**Tree loss** counts the values 21 to 25 of the Hansen map (`lib/treeloss.ts`), each pixel with its true size at that
latitude. Tree loss can also be replanting or harvest of oil palm, rubber or timber. It ends in 2025.

**Multiple dates** of a plot follow the same rules: the worker gets the boundary but no name. Pictures, reports and
timelapses show the outline and name, and are only saved on the device.

**Privacy:** files are read in the browser and never sent. The archives only see which parts of which public files are
read, and the image catalogue a rounded point near the plots. Plots are gone when the page closes, unless "Remember on
this device" is ticked, which keeps them in IndexedDB until "Forget my plots". Links never hold plots or names. Names are
treated as untrusted text on the page and in every download. The example plots are invented and belong to nobody.

## Multiple dates

`src/series.ts` is the panel that finds, reads and shows many dates of a plot or a box.
`src/series.worker.ts` does the reading, and `src/lib/series.ts` holds the rules.

- **Which dates:** every day with an image, one per day. When a day has two files, the one that covers more of the place
  is used, then the clearer one. Files without data there are left out. Nothing is hidden because of cloud or smoke.
- **One square:** all dates come from the same Sentinel-2 square, the one that shows the whole place on most days. So
  every date has the same pixels.
- **Clear** is the share that ESA's cloud map (SCL) calls clear. That map calls thin smoke a cloud, and sometimes calls
  thick smoke bare ground. So a second number is used for the label: the share where blue light (B02) is at most 0.15,
  which means that the ground can be seen. At the test fire, 9 August 2026 is 0% clear, but the ground is visible.
- **Clearest of each month** needs 60% clear, no haze, and 60% visible ground. Other months stay empty.
- **Reading:** oldest date first, two at a time on a phone and four on a computer. Each result is kept as small JPEG
  pictures and numbers, and the pixels are let go. Numbers of plants, water and fire use 20 m pixels here. The full report
  uses 10 m for plots and for boxes up to 5 km, so its numbers can differ a little. "Stop" keeps what was read.
- **Same colours:** one brightness for all dates, from the clearest one, with some room at the bright end for smoke. When
  smoke or cloud hides everything on all dates, a usual brightness is taken.
- **NDVI** leaves out cloud, snow and water. Dates that are not clear get an open grey dot and no line. With under 10%
  in sight there is no number.
- **GeoTIFFs** are made after loading, from the original bands, so the images are read again. They match the originals.
- **Timelapse:** MP4 (H.264) made by the browser itself through WebCodecs, 10 frames a second, 960 x 1140. The library
  `mediabunny` (MPL-2.0, 54 KB compressed) only wraps it as a file. Where a browser cannot make H.264, a GIF is made with
  `gifenc` (MIT, 4 KB). Both load only when a timelapse is made.
  Tested in Chrome on a Mac only. Still to test: an iPhone, an Android phone, Safari, Firefox and sending it in WhatsApp.

Measured for 4 x 4 km with 44 dates (1 July to 23 December 2026), all outputs: 333 MB. It took 88 s on a computer, and
127 s on phone size with the processor slowed four times. The page never stood still for more than a tenth of a second
there, and the whole tab used about 0.7 GB at most. This was not measured on a real phone.

## Fire view and possible fires

**Fire view** shows B12, B8A and B04 as red, green and blue, from 0 to 0.5, 0.5 and 0.25, on every date the same. Cloud
and smoke are not removed.

As long as a visitor has not chosen a place or date, Fire view opens near Palangka Raya on 1 October 2026 (`FIRE_PLACE` in
`examples.ts`), from a ready-made picture. The Palangka Raya button followed by Fire view does the same. Fires are only
searched when asked for. In Fire view, the date box shows the very day that is picked, as the clearest image would skip smoke.

**Possible active fire** (`src/lib/fire.ts`), on 20 m pixels with reflectance from 0 to 1:

- B12 is at least 1.4 x B11, at least 1.4 x B8A and at least 0.15. Or B11 is at least 2 x B8A, and B11 and B12 are both
  at least 0.5.
- Touching pixels form a group, also over corners. Groups of one pixel are left out.
- The cloud map is not used, because it calls most burning land under smoke a cloud.
- A group is **uncertain** within 8 pixels (160 m) of built-up land, or when the same place (within 3 pixels) was hot
  before. On the map that means the two least cloudy images from 20 to 150 days earlier. In a series it means any earlier
  date, unless the land burned in between, since a fire leaves burned land behind and a roof does not.

| Test | Groups of 2 or more | Not within 2 pixels of buildings | Listed as possible fire |
|---|---|---|---|
| Palangka Raya, 1 October 2026 | 288 | 288 | 283 |
| Palangka Raya, 20 July 2026 | 11 | 4 | 3 |
| Surabaya, 9 September 2026 | 56 | 9 | 6 |
| Jakarta, 9 July 2026 | 100 | 1 | 0 |
| Berlin, 13 August 2026 | 45 | 1 | 1 |
| Alps with snow, 11 dates in February 2026 | 0 | 0 | 0 |

Areas are 40 to 60 km wide. All four fires known beforehand were found, 6 to 104 m from their given position. It is not known
which of the six near Surabaya are real.

Where it is wrong: a real fire within 160 m of a building only shows under "uncertain". On 20 July 2026 one such place near
Palangka Raya (-2.1461, 113.8226) may be a real fire. Factories, gas flares and hot roofs that the land cover map misses can
be listed. Fires that are small, short, or under very thick smoke are missed.

**Possibly burned** (`src/lib/burn.ts`), compared with the last clear date of each pixel. All of this has to be true:

- NBR, (B8A - B12) / (B8A + B12), fell by 0.27 or more, and is now below 0.2.
- The ground is dark: B8A is at most 0.25, and B12 is at least 0.65 x B11. Charcoal does that. Dry plants, straw and
  bright bare soil do not.
- It is not water: B11 is at least 0.08, and SCL does not say water. This keeps flooded land out.
- At least 5 pixels (0.2 ha) touch.

Blue light above 0.15 counts as cloud or thick smoke, and nothing is measured there. Cloud shadow and snow are left out.
A date sets what later dates are compared with only where blue light is at most 0.1 and SCL is clear.

| Test, every date of the period | Marked as burned at least once |
|---|---|
| Test fire, 4 km box, July to December 2026 | 854 of 1,600 ha, nothing before 12 August |
| Oil palm near Siak, May to November 2026 | 5 of 3,600 ha |
| Clearing at Nusantara, February to September 2026 | 9 of 3,600 ha |
| Clearing near Merauke, March to September 2026 | 46 of 3,600 ha |
| Rice near Subang, March to August 2026 | 180 of 3,600 ha |

On 15 December 2026, 650 ha of the test fire box was dark water, and 8 ha was counted as newly burned. The total for the
test fire depends on the limits: with other reasonable ones it was 700 to 930 ha. Rice is the weak spot, about 5% of the fields:
wet, dark soil after harvest looks like charcoal. Some of it can also be burned straw. The marks can also come late, because
smoke hides the ground for weeks.

Every list, file and report says: "Shows what the satellite saw when it passed. It does not show who or what started a fire.
Many fires are missed between passes or under thick smoke." The site never says who or what caused a fire.

## What can be saved

- **PDF report:** the browser's own print window. A separate page, `#print`, shows only on paper.
- **Image:** the current layer as PNG, with name, dates, scale bar, legend and credits. Two pictures while comparing.
- **CSV:** the numbers of the report without rounding, those of every date, and the trend if it was loaded. `report.ts` collects them
  while it draws the page, so page, PDF and CSV cannot disagree.
- **Map files (GeoTIFF):** real values for QGIS or ArcGIS, one file per map and date. `src/mapfiles.ts` is the list
  to tick, `src/lib/geotiff.ts` writes the files, uncompressed. The `geotiff` package can also write, but no colour
  table, band names or licence.
  - They hold the same pixels as the report, in the UTM zone that was measured, so hectares counted from them agree.
  - NDVI, NDWI, NDBI, NBR, change, elevation and slope have decimals, with -9999 for no data. Fire view has B12, B8A and
    B04 as reflectance x 10000, also under cloud. The photo has B04, B03, B02
    and B08 as reflectance x 10,000, with 0 for no data, and keeps its clouds. Land cover has class numbers with
    colours, and their names in a small `.aux.xml` file that QGIS reads by itself.
  - Boxes over 5 km can also be saved at 10 m. That loads the data once more on a finer grid, through the same code.
    Hectares then differ a little from the report. Elevation and slope always have 30 m pixels.
  - More than one file goes into a zip (`src/lib/zip.ts`), because phones often block several downloads at once.
    A text file inside explains each map and holds the sources and licences, which are in each GeoTIFF too.
- **Custom maps:** when ticked, the report adds its average, lowest and highest value and the hectares above
  a value you can change, for each date. They go into the PDF, image, CSV and GeoTIFF too. Cloud and shadow are left
  out, water is counted. Only when the colours of a plant index (NDRE, NDMI, EVI, SAVI) are fitted is water left out,
  as its values would stretch them. `SiteData.custom()` in `src/data.ts` works them out with `runFormula`, as the map does.
- The name typed in the report stays in the browser. It is not part of the link.
