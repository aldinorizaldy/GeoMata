# GeoMata site

A free satellite site report for any place on Earth. The visitor's browser reads open data directly,
so there is no server, no API key and no running cost.

```bash
cd web
npm install
npm run dev     # local site
npm test        # unit tests
npm run build   # type check and build to web/dist
```

Pushing to `geomata-site` publishes it. GitHub Pages must be set once to **Deploy from a branch**,
branch **gh-pages**, folder **/ (root)**, under Settings > Pages.

## Data

| What | Source |
|---|---|
| Street map | OpenFreeMap, OpenMapTiles, OpenStreetMap contributors |
| Place search | OpenStreetMap Nominatim, one request per search |
