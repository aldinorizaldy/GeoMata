# GeoMata site

A static site. The visitor's browser reads open satellite files directly, so there is no server, no
API key and no running cost.

```bash
cd web
npm install
npm run dev     # local site
npm test        # grid, scene, index and terrain maths
npm run build   # type check and build to web/dist
```

Pushing to `main` publishes it to GitHub Pages (`.github/workflows/site.yml`). Pages must be set to
**GitHub Actions** once, under the repository's Settings > Pages.

## Where the data comes from

| What | Source | Detail |
|---|---|---|
| Imagery, NDVI, NDWI, NDBI | Sentinel-2 L2A, `sentinel-cogs` bucket on AWS | 10 m, every few days |
| Land cover | Impact Observatory, Microsoft, Esri, `io-10m-annual-lulc` bucket (CC BY 4.0) | 10 m, yearly from 2017 |
| Elevation, slope | Terrain Tiles on AWS | about 30 m |
| Street map | OpenFreeMap | |
| Place search | OpenStreetMap Nominatim, one request per search | |

## How the numbers are made

- **Choosing an image:** checks cloud over the square itself, not only the whole scene. It looks 45
  days either side of the date, then up to 180 if nothing shows at least 70% of the ground without haze.
- **Haze:** ESA's cloud mask misses thin haze, which lowers NDVI and looks like plant loss. Plants are
  dark in blue light, so if even the darkest plant pixels reflect over 5% of blue, the image counts as
  hazy. Hazy images are avoided, skipped in the trend, and flagged if picked by hand.
- **Hidden ground:** pixels that ESA's scene classification marks as cloud, cirrus, shadow or no data
  are left out of every number.
- **Brightness shift:** ESA added 1000 to pixel values from January 2022. Most files in the bucket
  have it removed. For those that say they don't, the darkest pixels decide, because that flag is
  sometimes wrong.
- **Open water:** NDWI above 0, and ESA's classification agrees, and slope is 8° or less. Any one
  test alone counts shadows as water.
- **Terrain:** slope by Horn's method on a 30 m grid. Water is left out of the terrain numbers.
- **Trend:** the clearest image of each month (each two months for 5 years) with at least 60% of the
  square visible, and no haze or snow.

## Optional: sharp satellite base map

No free source offers sub-metre imagery without an account. With an
[ArcGIS Location Platform](https://location.arcgis.com) key, a "Satellite base map" button appears.
Save the key as a repository **variable** named `ARCGIS_KEY` (Settings > Secrets and variables >
Actions > Variables) and run the workflow again. The key ends up in the public site, so restrict it
to the site's address in the ArcGIS dashboard and give it basemap access only.
