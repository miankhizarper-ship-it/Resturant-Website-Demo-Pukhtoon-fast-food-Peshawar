# MoviesMod Scraper API — Developer Documentation

A practical guide to running and consuming this API in other applications. The service fetches publicly accessible MoviesMod and ModPro pages, parses their HTML, and returns normalized JSON. It can run as a Node.js HTTP server or as a Cloudflare Worker using the same router and scraping modules.

> **Important:** This is an unofficial scraper, not an official MoviesMod API. Upstream markup, availability, and links can change without notice. The API indexes pages and extracts links; it does not host media. Respect applicable law, upstream terms, and rate limits. Do not rely on it for a production SLA.

## Table of contents

- [Quick start](#quick-start)
- [Base URLs and transport](#base-urls-and-transport)
- [Architecture](#architecture)
- [Endpoint reference](#endpoint-reference)
- [Response schemas](#response-schemas)
- [Errors and HTTP statuses](#errors-and-http-statuses)
- [Client examples](#client-examples)
- [Configuration and deployment](#configuration-and-deployment)
- [Testing and troubleshooting](#testing-and-troubleshooting)
- [Operational notes](#operational-notes)

## Quick start

Requirements: Node.js 18 or newer. No runtime npm dependencies are required.

```bash
git clone <your-repository-url>
cd <repository-directory>
npm start
```

The local API listens on `http://127.0.0.1:8787` and, by default, makes live requests upstream. Try:

```bash
curl -sS 'http://127.0.0.1:8787/api/home?page=1' | jq .
```

To exercise the API offline with saved HTML fixtures, use the mock mode:

```bash
npm run dev
# API:   http://127.0.0.1:8787
# Mock:  http://127.0.0.1:9081
```

The development script starts both the fixture server and the API with `SCRAPER_MOCK_ORIGIN` configured. Fixture responses cover known sample routes; they are test data, not a general copy of the live site.

## Base URLs and transport

Choose the base URL for your environment:

| Environment | Example base URL |
|---|---|
| Local Node server | `http://127.0.0.1:8787` |
| Cloudflare Worker | `https://<worker-name>.<account>.workers.dev` |

Append an endpoint path such as `/api/home`. All API endpoints use **GET** and return UTF-8 JSON on success or error. The root `/` is a small HTML endpoint directory, not a JSON API endpoint.

No API key or authentication is currently required. CORS is permissive (`Access-Control-Allow-Origin: *`) for browser use. If you expose a deployment publicly, add your own access controls, caching, quotas, and observability as appropriate.

### Query-string encoding

Encode query values with your HTTP client. This especially matters for nested URLs supplied to `url` and paths containing `&`, `?`, or `#`.

```bash
curl -G 'http://127.0.0.1:8787/api/source' \
  --data-urlencode 'url=https://episodes.modpro.blog/archives/136380'
```

## Architecture

```text
Consumer (browser / app / CLI)
       │  HTTP GET /api/…
       ▼
Node HTTP server (src/server.js) ─┐
                                  ├─► Shared router (src/router.js)
Cloudflare Worker (src/worker.js) ┘          │
                                             ▼
                                     Scraper orchestration
                                      (src/scraper.js)
                                             │
                          ┌──────────────────┼─────────────────┐
                          ▼                  ▼                 ▼
                    fetchText()       HTML parsers       URL allow-list
                          │        src/parser/*.js      src/config.js
                          ▼
               MoviesMod / ModPro upstream pages
```

- **`src/server.js`** adapts Node's HTTP server requests to the Web `Request`/`Response` APIs.
- **`src/worker.js`** is the Cloudflare Worker entry point.
- **`src/router.js`** validates the HTTP method, routes paths, applies CORS, serializes JSON, and maps scraper exceptions to HTTP responses. Both runtimes use this router.
- **`src/scraper.js`** performs upstream fetches and orchestrates the endpoint-specific parsers and the multi-step download hop resolver.
- **`src/parser/`** contains focused HTML parsers for listing pages, detail pages, source pages, and hop pages.
- **`src/config.js`** contains upstream base URLs, the allowed-host set for URL-taking endpoints, and mock-origin rewriting.
- **`mock/` + `test/fixtures/`** replay saved HTML so the scraper can be tested without live upstream access.

### Request flow

1. The router reads endpoint parameters and validates required values.
2. The scraper constructs an upstream URL. Endpoints accepting arbitrary `url` values validate the URL against the allow-list before fetching.
3. `fetchText()` sends a GET or (for the first hop form) POST with a browser-like user-agent, follows redirects, and turns network/upstream failures into JSON errors.
4. Endpoint-specific parsers extract normalized fields from HTML.
5. The router returns JSON, CORS headers, and an HTTP status.

## Endpoint reference

All routes below are relative to the chosen base URL.

### `GET /api/home`

Returns the latest home-page listing.

| Parameter | Required | Default | Description |
|---|---:|---:|---|
| `page` | No | `1` | Positive page number. Invalid or non-positive values fall back to `1`. |

Example:

```http
GET /api/home?page=1
```

### `GET /api/search`

Searches the upstream site.

| Parameter | Required | Default | Description |
|---|---:|---:|---|
| `q` | Yes | — | Search text. Empty/missing value returns HTTP 400. |
| `page` | No | `1` | Positive page number. |

Example:

```http
GET /api/search?q=blue%20road&page=1
```

The scraper builds an upstream search URL under `/search/<encoded-query>/`.

### `GET /api/explore`

Returns a category, archive, language, year, quality, or other listing page.

| Parameter | Required | Default | Description |
|---|---:|---:|---|
| `path` | Yes | — | Internal path such as `/movies/hollywood/`. A full URL is accepted only when its origin matches the configured scraper base URL. |
| `page` | No | `1` | Positive page number. |

Example:

```http
GET /api/explore?path=%2Fmovies%2Fhollywood%2F&page=2
```

A URL on a different origin is rejected with HTTP 400. The page number is appended as `/page/N/` to the path.

### `GET /api/detail`

Returns a single title's detail page. `id` is the slug/path after the upstream host, without a URL query or fragment. A full upstream URL is accepted by the implementation and reduced to its path slug.

| Parameter | Required | Default | Description |
|---|---:|---:|---|
| `id` | Yes | — | Title slug, e.g. `download-the-blue-road-season-1-hindi-480p-720p-1080p`. |
| `source` | No | — | Set to `1` to additionally fetch source pages referenced by the detail buttons. |

Examples:

```http
GET /api/detail?id=download-the-blue-road-season-1-hindi-480p-720p-1080p
GET /api/detail?id=download-the-blue-road-season-1-hindi-480p-720p-1080p&source=1
```

The `source=1` variant adds a `sources` array. Individual source failures are represented as `{ "url": "…", "error": "…" }` entries; they do not necessarily fail the entire detail request.

### `GET /api/source`

Parses a ModPro episode-list or server-links page.

| Parameter | Required | Default | Description |
|---|---:|---:|---|
| `url` | Yes | — | Absolute HTTP(S) URL on an allowed host, typically `episodes.modpro.blog` or `links.modpro.blog`. |

Example:

```bash
curl -G 'http://127.0.0.1:8787/api/source' \
  --data-urlencode 'url=https://episodes.modpro.blog/archives/136380'
```

Only configured hosts are accepted. Other hosts return HTTP 400 (`URL host not allowed`).

### `GET /api/generate`

Follows a supported hop/generator URL and returns the first final download URL discovered. This may perform multiple upstream requests and, when needed, a form POST.

| Parameter | Required | Default | Description |
|---|---:|---:|---|
| `url` | Yes | — | Absolute URL on an allowed host, typically `https://en.thenaukriadda.in/?sid=…`. |

Example:

```bash
curl -G 'http://127.0.0.1:8787/api/generate' \
  --data-urlencode 'url=https://en.thenaukriadda.in/?sid=EXAMPLE'
```

The resolver handles the observed stage-1 form, stage-2 `lp_go` URL/cookie, redirects, and supported final-link patterns. A request can fail if upstream HTML or the hop chain changes. See [Operational notes](#operational-notes).

## Response schemas

Fields parsed from upstream HTML can be missing or `null`; arrays can be empty. Treat fields as optional and code defensively.

### Listing response (`home`, `search`, `explore`)

All three use the same core structure:

```json
{
  "type": "home",
  "page": 1,
  "heading": null,
  "items": [
    {
      "id": "12345",
      "slug": "download-the-blue-road-season-1-hindi-480p-720p-1080p",
      "title": "Download The Blue Road Season 1 Hindi",
      "url": "https://moviesmod.fi/download-the-blue-road-season-1-hindi-480p-720p-1080p/",
      "image": "https://moviesmod.fi/wp-content/uploads/example.jpg",
      "date": "November 2026"
    }
  ],
  "pagination": {
    "current": 1,
    "pages": [
      { "page": 1, "url": "https://moviesmod.fi/" },
      { "page": 2, "url": "https://moviesmod.fi/page/2/" }
    ],
    "next": "https://moviesmod.fi/page/2/"
  }
}
```

- `type` is `home`, `search`, or `explore`.
- `heading` is `null` or `{ "type": "search"|"category"|"listing", "label": "…" }`.
- `id` is the source post's numeric ID when present; related posts may have `null`.
- `slug` is suitable for passing to `/api/detail?id=…` (URL-encode it in clients).
- `date` may be `null`; do not assume every listing has a date.
- `pagination.current` may be `null` if the upstream page omits a current-page marker. `pages` may be empty and `next` may be `null`.

Endpoint-specific top-level fields:

```json
{ "type": "search", "query": "blue road", "page": 1, "heading": {}, "items": [], "pagination": {} }
{ "type": "explore", "path": "/movies/hollywood/", "page": 1, "url": "https://moviesmod.fi/movies/hollywood/", "heading": {}, "items": [], "pagination": {} }
```

### Detail response

```json
{
  "type": "detail",
  "id": "download-the-blue-road-season-1-hindi-480p-720p-1080p",
  "slug": "download-the-blue-road-season-1-hindi-480p-720p-1080p",
  "title": "The Blue Road",
  "url": "https://moviesmod.fi/download-the-blue-road-season-1-hindi-480p-720p-1080p/",
  "date": "November 2026",
  "categories": [
    { "name": "Hollywood", "url": "https://moviesmod.fi/movies/hollywood/" }
  ],
  "description": "A short synopsis…",
  "imdb": {
    "title": "The Blue Road",
    "year": "2026",
    "poster": "https://example.test/poster.jpg",
    "genres": "Drama",
    "released": "2026",
    "rating": "7.8",
    "ratingText": "7.8/10",
    "teaser": "…",
    "imdbUrl": "https://www.imdb.com/title/tt0000000/",
    "director": "…",
    "actors": "…"
  },
  "downloadGroups": [
    {
      "quality": "Season 1 720p",
      "buttons": [
        {
          "label": "Episode Links",
          "url": "https://episodes.modpro.blog/archives/136380",
          "disabled": false,
          "kind": "episodes"
        }
      ]
    }
  ],
  "buttons": [
    {
      "label": "Episode Links",
      "url": "https://episodes.modpro.blog/archives/136380",
      "disabled": false,
      "kind": "episodes"
    }
  ],
  "related": []
}
```

`imdb`, `description`, `date`, and some nested values can be `null`. Button `kind` values recognized by the parser include `episodes`, `batch`, `fast-server`, `gdrive-server`, `g-direct`, `onedrive`, and `other`. Disabled buttons use `url: null` and `disabled: true`.

With `source=1`, the response also includes:

```json
{
  "sources": [
    {
      "type": "source",
      "sourceUrl": "https://episodes.modpro.blog/archives/136380",
      "title": "Example Series",
      "links": [],
      "episodes": [],
      "servers": []
    }
  ]
}
```

### Source response

```json
{
  "type": "source",
  "sourceUrl": "https://episodes.modpro.blog/archives/136380",
  "title": "Example Series",
  "links": [
    {
      "label": "Episode 1",
      "url": "https://en.thenaukriadda.in/?sid=EXAMPLE",
      "kind": "hop",
      "external": true
    }
  ],
  "episodes": [],
  "servers": []
}
```

`links` is the combined normalized list; `episodes` contains labels matching episode/batch patterns; `servers` contains the remaining links. Link `kind` can be `hop`, `g-direct`, `other`, `external`, or `invalid` depending on the parsed URL and source button class.

### Generate response

```json
{
  "type": "generate",
  "downloadUrl": "https://pub-example.r2.dev/example.zip",
  "hopsUsed": 3,
  "hops": [
    { "step": 1, "url": "https://en.thenaukriadda.in/?sid=EXAMPLE", "method": "GET", "status": "fetched" },
    { "step": 1, "url": "https://en.thenaukriadda.in/submit", "method": "POST", "status": "hop", "fields": ["_lp_token"], "stage": 1 },
    { "step": 2, "url": "https://en.thenaukriadda.in/submit", "method": "POST", "status": "fetched" },
    { "step": 2, "url": "https://en.thenaukriadda.in/?lp_go=lp-example", "method": "GET", "status": "lp-go", "cookie": "lp-example" },
    { "step": 3, "url": "https://en.thenaukriadda.in/?lp_go=lp-example", "method": "GET", "status": "fetched" },
    { "step": 3, "url": "https://pub-example.r2.dev/example.zip", "method": "found", "status": "final" }
  ]
}
```

The exact number and shape of `hops` vary with the upstream chain. `downloadUrl` is the resolved URL; `hopsUsed` is the resolver loop count. Do not assume the destination host or file extension is constant.

## Errors and HTTP statuses

Errors are JSON and normally have this shape:

```json
{ "error": "Missing query (q)", "status": 400 }
```

| HTTP status | Meaning | Examples |
|---:|---|---|
| `200` | Request parsed successfully | Includes JSON payload, even when upstream content has empty arrays. |
| `204` | CORS preflight (`OPTIONS`) succeeded | No response body. |
| `400` | Missing or invalid parameter / disallowed URL | `Missing id`, `Invalid path`, `URL host not allowed`. |
| `404` | Route or upstream page not found | Unknown API route returns JSON with a `routes` list. |
| `405` | Method not allowed | Only `GET` and `OPTIONS` are accepted. |
| `502` | Upstream fetch or parsing/hop chain failed | Network error, non-success upstream response, no next hop, max hops exceeded. |
| `500` | Unexpected internal error | Inspect server logs; avoid exposing stack traces to clients. |

The current router may include upstream error text in `error`; clients should display a safe generic message and log details privately. There is no documented pagination total/count guarantee beyond the `pagination` object.

## Client examples

### JavaScript (browser or Node 18+)

```js
const API_BASE = 'https://your-worker.example.workers.dev';

async function apiGet(path, params = {}) {
  const url = new URL(path, API_BASE);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  const response = await fetch(url);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error || `API request failed (${response.status})`);
  }
  return body;
}

const page = await apiGet('/api/home', { page: 1 });
console.log(page.items.map(({ title, slug }) => ({ title, slug })));
```

### Python

```python
import requests

API_BASE = "https://your-worker.example.workers.dev"
response = requests.get(
    f"{API_BASE}/api/explore",
    params={"path": "/movies/hollywood/", "page": 1},
    timeout=30,
)
data = response.json()
response.raise_for_status()
for item in data.get("items", []):
    print(item.get("title"), item.get("slug"), item.get("image"))
```

### PHP / cURL

```php
<?php
$base = 'https://your-worker.example.workers.dev';
$url = $base . '/api/search?' . http_build_query(['q' => 'blue road', 'page' => 1]);
$ch = curl_init($url);
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 30,
    CURLOPT_HTTPHEADER => ['Accept: application/json'],
]);
$raw = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
if ($raw === false) {
    throw new RuntimeException(curl_error($ch));
}
curl_close($ch);
$data = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
if ($status < 200 || $status >= 300) {
    throw new RuntimeException($data['error'] ?? "HTTP $status");
}
```

## Configuration and deployment

### Local server

```bash
npm start
PORT=9000 npm start
```

`PORT` selects the Node HTTP listening port (default `8787`). The server binds `0.0.0.0`.

### Cloudflare Worker

The repository includes `wrangler.toml` and `src/worker.js`:

```bash
npm install
npx wrangler deploy
```

Install/authenticate Wrangler in your own environment first. Worker deployment requires a Cloudflare account and is not performed by the local Node server. Set Worker variables in Wrangler/environment configuration only when needed; do not set mock mode in production.

### Runtime configuration

| Variable | Default | Purpose |
|---|---:|---|
| `PORT` | `8787` | Local Node server port. |
| `SCRAPER_BASE_URL` | `https://moviesmod.fi` | Override the MoviesMod base for controlled testing/compatible deployments. |
| `SCRAPER_MOCK_ORIGIN` | unset | Rewrite supported upstream origins to a local fixture server. Keep unset in production. |
| `SCRAPER_MAX_HOPS` | `8` | Maximum loop iterations for `/api/generate`. |
| `SCRAPER_HOP_WAIT` | `0` seconds | Optional wait at the first parsed hop timer; capped at 30 seconds. Defaults to no wait for speed. |

The endpoint fetch layer allows only configured hostnames for URL-input endpoints. Do not disable or weaken the allow-list to accept arbitrary user-supplied URLs: it is an SSRF protection. `SCRAPER_BASE_URL` is an environment override used by scraper URL construction; it is not a general-purpose proxy target.

## Testing and troubleshooting

```bash
npm test       # parser + API tests using saved fixtures
npm run mock   # fixture server only on port 9081
npm start      # live API on port 8787
npm run dev    # fixture server + API, ready for local API tests
```

Typical checks:

- **Connection refused:** confirm the server started and check `PORT`.
- **`502` / upstream fetch failed:** upstream may be unavailable, DNS-blocked, or changed; try again later and check server logs.
- **`400 URL host not allowed`:** the `url` parameter's hostname is not in `src/config.js` `ALLOWED_HOSTS`.
- **Unexpected empty arrays or null values:** the upstream markup may have changed or the selected fixture/page may not contain that field. Inspect a permitted saved HTML fixture and update parser tests before changing production parsing.
- **Browser CORS error:** the shared router sets wildcard CORS headers for API and error responses. Confirm requests are sent to the API base, not to the upstream site directly.

## Operational notes

- **Upstream dependency:** scraping is HTML-based and brittle by nature. Upstream redesigns, bot protection, network outages, and removed posts can break or delay results.
- **No API caching/rate limiting:** the current scraper performs upstream requests for each API request. Add edge/app caching and a rate limit before exposing high-volume usage.
- **Timeouts:** `fetchText()` applies a timeout supplied by each endpoint (typically 20 seconds; generation uses its own orchestration). Clients should set timeouts and avoid rapid retries.
- **GET semantics:** all routes are read-only from the consumer's perspective, although `/api/generate` may issue upstream POST requests internally to follow the source site's hop form.
- **External links:** detail/source links are extracted from third-party pages. Validate and safely open links in your own UI; do not assume they are safe or permanent.
- **Data completeness:** absent date, description, IMDb data, related posts, or download buttons is valid output, not necessarily an API failure.
- **Versioning:** there is no version prefix today. Pin your integration to a deployment/release and check this document when upgrading.
