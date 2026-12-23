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
| List of images | Earth Search by Element 84, free and without a key |
| Land cover | Impact Observatory, Microsoft and Esri, 10 m, yearly from 2017, CC BY 4.0, `io-10m-annual-lulc` bucket on AWS |
| Elevation, slope | Terrain Tiles on AWS (SRTM and others), about 30 m |
| Place search | OpenStreetMap Nominatim, one request per search |

## How the map works

- `src/explore.ts` is the page. `src/satellite.ts` is the draggable photo, and `src/tiles.worker.ts` downloads
  and paints its pieces outside the page, so dragging stays smooth.
- **Only what is on screen:** each piece reads just its part of the files, from the copy with the right detail.
  A coarse picture comes first, then the sharp one. A map such as Vegetation loads when it is chosen.
- **The date never changes by itself.** Dragging loads the neighbours of the same day. Where that day has no
  image or is cloudy, the page offers another date.
- **Comparing** lays a second map over the first and cuts it at the slider. What the slider hides stays coarse
  until it is uncovered. Closing the comparison stops its downloads.
- **Zoomed out** past about 150 m per pixel, one screen would need too many files, so the street map shows.
- **Example comparisons** start with ready-made pictures in `public/opening/`, taken from this same map. Make new
  ones when an example's date, place or zoom changes, and raise the number after `.webp?` in `explore.ts` and `index.html`, so
  browsers do not show the old ones.
- Loading times show on the page when the address has `?speed`.

## Links

`#at=lat,lon&zoom=&date=&near=&compare=&comparenear=&layer=&year=&box=lat,lon,km`. `near` is the date someone
asked for when the clearest image near it was found. Links of the first version (`km=`, `image=`, `with=`)
still open, with the same box, images and numbers. `site.html` and `explore.html` only pass old links on.

A custom map adds `formula=`, `range=` (the two ends of its colours) and `above=` (the value hectares are counted
above, only when it was changed). A formula from a link is read by the same strict reader as a typed one, and is never
run as code. When it does not work, the photo opens and the formula box says what is wrong.

## The report

- `src/area.ts` is the box, 1 to 10 km a side. `src/data.ts` loads its data and works out the numbers, apart
  from the pieces on the map, so moving or zooming the map never changes a number.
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
  The opening view stays south of that edge (`top` in `examples.ts`), further on taller screens.

## How the numbers are made

- Areas are pixel counts in hectares. Ground hidden by cloud or shadow is left out of image numbers.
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

## What can be saved

- **PDF report:** the browser's own print window. A separate page, `#print`, shows only on paper.
- **Image:** the current layer as PNG, with name, dates, scale bar, legend and credits. Two pictures while comparing.
- **CSV:** the numbers of the report without rounding, plus the trend if it was loaded. `report.ts` collects them
  while it draws the page, so page, PDF and CSV cannot disagree.
- **Map files (GeoTIFF):** real values for QGIS or ArcGIS, one file per map and date. `src/mapfiles.ts` is the list
  to tick, `src/lib/geotiff.ts` writes the files, uncompressed. The `geotiff` package can also write, but no colour
  table, band names or licence.
  - They hold the same pixels as the report, in the UTM zone that was measured, so hectares counted from them agree.
  - NDVI, NDWI, NDBI, change, elevation and slope have decimals, with -9999 for no data. The photo has B04, B03, B02
    and B08 as reflectance x 10,000, with 0 for no data, and keeps its clouds. Land cover has class numbers with
    colours, and their names in a small `.aux.xml` file that QGIS reads by itself.
  - Boxes over 5 km can also be saved at 10 m. That loads the data once more on a finer grid, through the same code.
    Hectares then differ a little from the report. Elevation and slope always have 30 m pixels.
  - More than one file goes into a zip (`src/lib/zip.ts`), because phones often block several downloads at once.
    A text file inside explains each map and holds the sources and licences, which are in each GeoTIFF too.
- **Custom maps:** while one is on show, the report adds its average, lowest and highest value and the hectares above
  a value you can change, for each date. They go into the PDF, image, CSV and GeoTIFF too. Cloud and shadow are left
  out, water is counted. `SiteData.custom()` in `src/data.ts` works them out with `runFormula`, as the map does.
- The name typed in the report stays in the browser. It is not part of the link.
