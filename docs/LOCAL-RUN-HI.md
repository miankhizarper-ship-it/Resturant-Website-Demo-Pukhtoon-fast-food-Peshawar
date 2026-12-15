# Scraper API ko apne computer par chalane ka guide

Yeh guide Windows, macOS, aur Linux par MoviesMod Scraper API ko local machine par run karne ke liye hai. Local test mode saved HTML fixtures use karta hai, is liye API ko test karne ke liye upstream website ki zaroorat nahi hoti.

## 1) Zaroori cheezen

- **Node.js 18 ya us se naya version** install karein: https://nodejs.org/
- ZIP file ko extract karein.
- Terminal / PowerShell mein extracted project folder kholein.
- Is project mein normal local run aur fixture mode ke liye `npm install` ya extra packages ki zaroorat nahi.

Node version check:

```bash
node --version
npm --version
```

Node version `v18` ya us se upar honi chahiye.

## 2) ZIP extract karna

ZIP ko apni pasand ke folder mein extract karein, misaal:

```text
moviesmod-scraper/
  package.json
  src/
  mock/
  test/
  docs/
```

Terminal ko us folder mein khol kar confirm karein:

```bash
# macOS / Linux
pwd
ls

# Windows PowerShell
Get-Location
Get-ChildItem
```

`package.json` current folder mein dikhna chahiye.

## 3) Offline fixture mode (recommended)

Yeh saved sample pages se API chalata hai; real MoviesMod website ko request nahi karta.

```bash
npm run dev
```

Do local services start honge:

- Scraper API: `http://127.0.0.1:8787`
- Fixture mock server: `http://127.0.0.1:9081`

Terminal khula rehne dein. Band karne ke liye `Ctrl+C` press karein.

### Browser se test karna

In URLs ko browser mein kholein:

```text
http://127.0.0.1:8787/
http://127.0.0.1:8787/api/home
http://127.0.0.1:8787/api/search?q=one
http://127.0.0.1:8787/api/explore?path=%2Fmovies%2Fhollywood%2F
http://127.0.0.1:8787/api/detail?id=download-the-blue-road-season-1-hindi-480p-720p-1080p
```

`/` endpoint list ka HTML page hai; `/api/...` endpoints JSON dete hain. Fixture mode ke results saved examples par mabni hain, live site ki current listings par nahi.

### curl se test karna

Agar `curl` installed hai:

```bash
curl -sS 'http://127.0.0.1:8787/api/home?page=1'
curl -sS 'http://127.0.0.1:8787/api/search?q=one&page=1'
curl -sS 'http://127.0.0.1:8787/api/explore?path=%2Fmovies%2Fhollywood%2F&page=1'
```

Source endpoint mein nested URL encode karein:

```bash
curl -G 'http://127.0.0.1:8787/api/source' \
  --data-urlencode 'url=https://episodes.modpro.blog/archives/136380'
```

## 4) Sirf API server chalana

Fixture mock server ke baghair API server:

```bash
npm start
```

Yeh default taur par live upstream site se data fetch karega. Live request fail ho sakti hai agar internet, DNS, upstream site, ya host ki taraf se restriction ho. Server ko `Ctrl+C` se band karein.

Port badalne ke liye:

```bash
# macOS / Linux
PORT=9000 npm start

# Windows PowerShell
$env:PORT=9000; npm start
```

## 5) Tests chalana

Project folder mein:

```bash
npm test
```

Tests saved fixtures ke khilaf run hote hain. Expected result: tamam tests pass hon. Tests ke liye API server alag se start karne ki zaroorat nahi.

## 6) Aam masail

- **`node` ya `npm` command nahi milti:** Node.js install karein aur terminal dobara open karein.
- **`EADDRINUSE` / port busy:** koi doosra process port `8787` ya `9081` use kar raha hai. Us process ko band karein ya API ke liye `PORT=9000` set karein. Fixture mode mein mock port `MOCK_PORT` se badal sakte hain; API `PORT` ko mock port se alag rakhein.
- **Browser mein connection refused:** check karein ke `npm run dev` terminal abhi chal raha hai; URL mein `127.0.0.1:8787` use karein.
- **Live request `502` deti hai:** yeh upstream/network issue ho sakta hai. Local development ke liye `npm run dev` fixture mode use karein.
- **PowerShell mein URL par `&` issue:** URL ko single quotes mein rakhein; nested source URL ke liye `curl.exe -G ... --data-urlencode` use karein.

## 7) Worker se ZIP download

Worker deploy hone ke baad dono ZIPs download ki ja sakti hain:

```text
Scraper API source: https://<worker-domain>/download/moviesmod-scraper.zip
Movia PHP website:  https://<worker-domain>/download/movia.zip
```

Misal: `https://moviesmod-scraper.example.workers.dev/download/movia.zip`. `wrangler.toml` mein `public/` static asset binding configured hai; Worker ZIP ko attachment ke taur par bhejta hai. Website ZIP ko InfinityFree par use karne ke liye extract karke uske contents `htdocs` mein upload karein.

## 8) API docs

Endpoints, parameters, JSON response formats, architecture, client examples aur deployment details ke liye [`API.md`](API.md) dekhein.
