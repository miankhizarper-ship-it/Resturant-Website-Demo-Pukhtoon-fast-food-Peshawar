/* ==========================================================================
   Movia — front-end app
   - live search suggestions
   - detail download buttons: plain links to the source ("get link") page
   - load-more grid paging
   - server-error fallback: if api.php (PHP -> worker) fails, the browser
     calls the worker directly (worker sends CORS: *) and renders the page
   - toasts
   ========================================================================== */
(function () {
  'use strict';

  var API = (window.MOVIA_API || '').replace(/\/+$/, '');

  /* ---------------- helpers ---------------- */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(message, type) {
    var host = $('#toastHost');
    if (!host) return;
    var bg = type === 'error' ? 'bg-danger-subtle' : (type === 'success' ? 'bg-success-subtle' : 'bg-dark-subtle');
    var el = document.createElement('div');
    el.className = 'toast align-items-center ' + bg + ' border-0';
    el.setAttribute('role', 'alert');
    el.innerHTML =
      '<div class="d-flex"><div class="toast-body">' + esc(message) + '</div>' +
      '<button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button></div>';
    host.appendChild(el);
    var t = new bootstrap.Toast(el, { delay: 3500 });
    t.show();
    el.addEventListener('hidden.bs.toast', function () { el.remove(); });
  }

  /** moviesmod category URL -> internal explore path. */
  function catPath(url) {
    if (!url) return '/movies/';
    try { return new URL(url, 'https://moviesmod.fi/').pathname || '/movies/'; }
    catch (e) { return '/movies/'; }
  }

  /* ---------------- network: proxy first, worker direct as fallback -------- */

  /**
   * Fetch JSON from a URL.
   * @param {string} url
   * @param {number} timeoutMs
   * @param {AbortSignal} [extSignal] caller cancellation (never triggers fallback)
   * Throws Error with .status / .name ('AbortError' only when caller cancelled).
   */
  function fetchJson(url, timeoutMs, extSignal) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeoutMs || 30000);
    var onExtAbort = function () { controller.abort(); };
    if (extSignal) {
      if (extSignal.aborted) controller.abort();
      else extSignal.addEventListener('abort', onExtAbort);
    }
    return fetch(url, { signal: controller.signal, headers: { 'Accept': 'application/json' } })
      .then(function (res) {
        return res.text().catch(function () { return ''; }).then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
          if (!data || (data.error && res.status >= 400)) {
            var msg = data && data.error ? data.error : ('Request failed (' + res.status + ')');
            var err = new Error(msg);
            err.status = res.status;
            err.detail = data && data.detail;
            throw err;
          }
          return data;
        });
      })
      .catch(function (e) {
        if (e.name === 'AbortError') {
          if (extSignal && extSignal.aborted) throw e;          // caller cancelled
          var te = new Error('Request timed out. Please try again.');
          te.name = 'TimeoutError';
          throw te;
        }
        throw e;
      })
      .finally(function () {
        clearTimeout(timer);
        if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
      });
  }

  /**
   * Call the API with graceful fallback:
   *   1) api.php (server-side proxy; works when PHP can reach the worker)
   *   2) worker directly from the browser (CORS: *; works when the host
   *      blocks PHP outbound but the visitor's browser is fine)
   */
  var CACHE_KEY = 'movia-api-cache-v1';
  var CACHE_TTL = { home: 10 * 60 * 1000, search: 6 * 60 * 60 * 1000, explore: 15 * 60 * 1000, detail: 60 * 60 * 1000 };

  function cacheRead(endpoint, params) {
    try {
      var all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
      var key = endpoint + ':' + JSON.stringify(Object.keys(params).sort().reduce(function (o, k) { o[k] = params[k]; return o; }, {}));
      var entry = all[key];
      if (entry && Date.now() - entry.time < (CACHE_TTL[endpoint] || 0)) return entry.data;
    } catch (e) { /* storage can be disabled or full */ }
    return null;
  }

  function cacheWrite(endpoint, params, data) {
    if (!CACHE_TTL[endpoint]) return;
    try {
      var all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
      var key = endpoint + ':' + JSON.stringify(Object.keys(params).sort().reduce(function (o, k) { o[k] = params[k]; return o; }, {}));
      all[key] = { time: Date.now(), data: data };
      var keys = Object.keys(all).sort(function (a, b) { return all[a].time - all[b].time; });
      while (keys.length > 18) delete all[keys.shift()];
      localStorage.setItem(CACHE_KEY, JSON.stringify(all));
    } catch (e) { /* best-effort cache only */ }
  }

  async function callApi(endpoint, params, timeoutMs, signal, preferDirect) {
    params = Object.assign({}, params || {});
    var cached = cacheRead(endpoint, params);
    if (cached) return cached;
    var lastErr = null;

    // The homepage uses the worker directly first so a slow PHP/DNS proxy
    // cannot hold back its immediate skeleton UI.
    if (preferDirect && API) {
      try {
        var directQs = new URLSearchParams(params).toString();
        var directData = await fetchJson(API + '/api/' + endpoint + (directQs ? '?' + directQs : ''), timeoutMs, signal);
        cacheWrite(endpoint, params, directData);
        return directData;
      } catch (directErr) {
        if (directErr.name === 'AbortError') throw directErr;
        lastErr = directErr;
      }
    }

    // 1) server proxy (or fallback when direct worker is unavailable)
    try {
      var qs = new URLSearchParams(Object.assign({ endpoint: endpoint }, params)).toString();
      var proxyData = await fetchJson('api.php?' + qs, timeoutMs, signal);
      cacheWrite(endpoint, params, proxyData);
      return proxyData;
    } catch (e) {
      if (e.name === 'AbortError') throw e;           // user cancelled — don't retry
      // Only retry when the proxy itself looks broken (validation errors and
      // relayed worker answers like 404/429 are final — retrying would just
      // double-hit the free-tier rate limit).
      var st = e.status;
      var retriable = e.name === 'TimeoutError' || st === undefined ||
        st >= 500 || (st >= 200 && st < 300);         // 2xx here = unparseable body
      if (!retriable) throw e;
      lastErr = e;
    }

    // 2) direct worker call from the browser
    if (API) {
      try {
        var dqs = new URLSearchParams(params).toString();
        var fallbackData = await fetchJson(API + '/api/' + endpoint + (dqs ? '?' + dqs : ''), timeoutMs, signal);
        cacheWrite(endpoint, params, fallbackData);
        return fallbackData;
      } catch (e2) {
        if (e2.name === 'AbortError') throw e2;
        // Both paths failed — surface both causes (helps debug hosts that
        // block PHP outbound traffic while the browser is fine).
        if (lastErr) {
          var both = new Error(e2.message + ' | proxy: ' + lastErr.message);
          both.detail = e2.detail || lastErr.detail;
          both.status = e2.status || lastErr.status;
          throw both;
        }
        throw e2;
      }
    }
    throw lastErr || new Error('API not configured.');
  }

  function cardHtml(item, prioritize) {
    var slug = item.slug || '';
    var title = item.title || '';
    var img = item.image || '';
    var href = 'detail.php?id=' + encodeURIComponent(slug);
    var poster = img
      ? '<img src="' + esc(img) + '" alt="' + esc(title) + '" loading="' + (prioritize ? 'eager' : 'lazy') + '" fetchpriority="' + (prioritize ? 'high' : 'low') + '" decoding="async">'
      : '<div class="poster-fallback"><i class="bi bi-film"></i></div>';
    var meta = item.date
      ? '<p class="card-meta"><i class="bi bi-calendar3"></i> ' + esc(item.date) + '</p>' : '';
    return '<div class="col">' +
      '<a class="movie-card h-100" href="' + href + '">' +
      '<div class="poster">' + poster +
      '<div class="poster-overlay"><span class="view-btn"><i class="bi bi-play-fill"></i> View</span></div>' +
      '</div>' +
      '<div class="card-body"><h3 class="card-title" title="' + esc(title) + '">' + esc(title) + '</h3>' + meta + '</div>' +
      '</a></div>';
  }

  var GRID_CLASS = 'row row-cols-2 row-cols-md-3 row-cols-lg-4 row-cols-xl-5 g-3 g-md-4';

  function skeletonColumnHtml() {
    return '<div class="col home-stagger-skeleton"><div class="movie-card skeleton-card"><div class="poster shimmer"></div><div class="card-body"><div class="skeleton shimmer sk-line w-75"></div><div class="skeleton shimmer sk-line w-50 mt-2"></div></div></div></div>';
  }

  function bindImageFallbacks(root) {
    $$('img', root).forEach(function (img) {
      img.addEventListener('error', function () {
        var poster = img.closest('.poster, .hero-poster');
        if (!poster || poster.querySelector('.poster-fallback')) return;
        var fallback = document.createElement('div');
        fallback.className = 'poster-fallback';
        fallback.innerHTML = '<i class="bi bi-film" aria-hidden="true"></i>';
        poster.insertBefore(fallback, img);
        img.remove();
      }, { once: true });
    });
  }

  function renderHomeFeature(item) {
    if (!item) return '';
    var image = item.image || '';
    var title = item.title || 'Featured title';
    return '<section class="hero-section"><div class="hero-backdrop"' + (image ? ' style="background-image:url(&quot;' + esc(image) + '&quot;)"' : '') + '></div>' +
      '<div class="container hero-inner"><div class="hero-card glass"><div class="hero-poster">' +
      (image ? '<img src="' + esc(image) + '" alt="' + esc(title) + '" loading="eager" fetchpriority="high" decoding="async">' : '<div class="poster-fallback"><i class="bi bi-film"></i></div>') +
      '</div><div class="hero-info"><p class="hero-eyebrow"><span class="live-dot"></span> FEATURED TITLE</p><span class="badge-accent"><i class="bi bi-stars me-1"></i>Now showing</span><h2>' + esc(title) + '</h2>' +
      (item.date ? '<p class="hero-meta"><i class="bi bi-calendar3 me-1"></i>' + esc(item.date) + '</p>' : '') +
      '<p class="hero-intro">Discover the story, explore available formats, and find your next watch.</p><div class="hero-actions"><a class="btn btn-accent btn-lg" href="detail.php?id=' + encodeURIComponent(item.slug || '') + '"><i class="bi bi-arrow-right-circle me-1"></i> View details</a></div></div></div></div></section>';
  }

  function recordSearch(query) {
    query = String(query || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    if (query.length < 2) return;
    try {
      var key = 'movia-popular-searches-v1';
      var history = JSON.parse(localStorage.getItem(key) || '[]');
      var normalized = query.toLowerCase();
      var item = history.find(function (entry) { return entry.query.toLowerCase() === normalized; });
      if (item) { item.count++; item.query = query; item.time = Date.now(); }
      else history.push({ query: query, count: 1, time: Date.now() });
      history.sort(function (a, b) { return b.count - a.count || b.time - a.time; });
      localStorage.setItem(key, JSON.stringify(history.slice(0, 8)));
    } catch (e) { /* local search history is optional */ }
  }

  $$('form[action="search.php"]').forEach(function (form) {
    form.addEventListener('submit', function () {
      var input = form.querySelector('[name="q"]');
      if (input) recordSearch(input.value);
    });
  });

  (function renderPopularSearches() {
    var host = $('#popularSearchHints');
    if (!host) return;
    try {
      var history = JSON.parse(localStorage.getItem('movia-popular-searches-v1') || '[]');
      if (history.length) host.innerHTML = '<span class="text-muted small me-2">Your popular searches:</span>' + history.slice(0, 5).map(function (item) {
        return '<a class="badge-hint" href="search.php?q=' + encodeURIComponent(item.query) + '">' + esc(item.query) + '</a>';
      }).join('');
    } catch (e) { /* show static hints if storage is unavailable */ }
  })();

  /* ---------------- live search suggestions ---------------- */

  (function initSuggest() {
    var input = $('#navSearchInput');
    var box = $('#searchSuggest');
    if (!input || !box) return;

    var timer = null, lastQ = '', abort = null;

    function hide() { box.classList.remove('show'); box.innerHTML = ''; }

    input.addEventListener('input', function () {
      var q = input.value.trim();
      clearTimeout(timer);
      if (abort) abort.abort();
      if (q.length < 2) { hide(); return; }
      timer = setTimeout(async function () {
        if (q === lastQ) return;
        lastQ = q;
        abort = new AbortController();
        try {
          var data = await callApi('search', { q: q, page: 1 }, 15000, abort.signal);
          var items = (data && data.items) ? data.items.slice(0, 6) : [];
          if (input.value.trim() !== q) return; // stale
          if (!items.length) { hide(); return; }
          box.innerHTML = items.map(function (it) {
            var img = it.image
              ? '<img src="' + esc(it.image) + '" alt="" loading="lazy">'
              : '<span class="suggest-fallback"></span>';
            return '<button type="button" class="suggest-item" data-slug="' + esc(it.slug || '') + '">' +
              img + '<span class="s-title">' + esc(it.title || '') + '</span></button>';
          }).join('');
          box.classList.add('show');
        } catch (e) { /* ignore suggestion errors */ }
      }, 280);
    });

    box.addEventListener('click', function (ev) {
      var btn = ev.target.closest('.suggest-item');
      if (!btn) return;
      var slug = btn.getAttribute('data-slug');
      if (slug) window.location.href = 'detail.php?id=' + encodeURIComponent(slug);
    });

    document.addEventListener('click', function (ev) {
      if (!box.contains(ev.target) && ev.target !== input) hide();
    });
    input.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') hide(); });
  })();

  /* ---------------- load more (server-rendered home grid) ---------------- */

  (function initLoadMore() {
    var wrap = $('#loadMoreWrap');
    var btn = $('#loadMoreBtn');
    var grid = $('#gridHome');
    if (!wrap || !btn || !grid) return;

    // Show the button only if pagination has a next page server-side
    var pager = $('#pagerHome');
    var hasNext = pager && pager.querySelector('a.page-link[href*="page="]');
    // If server pagination rendered next links, keep pager; still offer load-more
    wrap.hidden = false;

    btn.addEventListener('click', async function () {
      var page = parseInt(btn.dataset.nextPage, 10) || 2;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Loading…';
      try {
        var data = await callApi('home', { page: page }, 30000);
        var items = (data && data.items) ? data.items : [];
        if (!items.length) {
          wrap.innerHTML = '<p class="text-muted">No more items.</p>';
          return;
        }
        var frag = document.createElement('div');
        frag.innerHTML = '<div class="' + GRID_CLASS + '">' + items.map(cardHtml).join('') + '</div>';
        var newRow = frag.firstElementChild;
        // append cards into existing grid rows
        var existingRow = grid.querySelector('.row');
        if (existingRow) {
          Array.prototype.forEach.call(newRow.children, function (col) {
            existingRow.appendChild(col);
          });
        } else {
          grid.appendChild(newRow);
        }

        var next = (data.pagination && data.pagination.next) ? page + 1 : null;
        if (next) {
          btn.dataset.nextPage = next;
          btn.disabled = false;
          btn.innerHTML = '<i class="bi bi-plus-circle me-1"></i> Load more';
        } else {
          wrap.innerHTML = '<p class="text-muted mb-0"><i class="bi bi-check2-circle me-1"></i>You have reached the end.</p>';
          if (pager) pager.hidden = true;
        }
      } catch (err) {
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-plus-circle me-1"></i> Load more';
        toast(err.message, 'error');
      }
    });
  })();

  /* ---------------- browser-direct fallback renderer -----------------------
     PHP rendered an error because its outbound fetch failed. The browser
     calls the worker itself and renders the content client-side. */

  function hideServerErrorUi() {
    $$('.js-fallback-hide').forEach(function (el) { el.remove(); });
  }

  function renderFallbackGrid(host, data, endpoint, params) {
    var items = (data && data.items) ? data.items : [];
    if (!items.length) {
      host.innerHTML =
        '<div class="empty-state glass"><i class="bi bi-inbox"></i>' +
        '<p>No results found.</p></div>';
      return;
    }
    var page = parseInt(params.page, 10) || 1;
    var hasNext = !!(data.pagination && data.pagination.next);
    host.innerHTML =
      '<div class="fb-grid"><div class="' + GRID_CLASS + '">' + items.map(cardHtml).join('') + '</div></div>' +
      (hasNext
        ? '<div class="text-center mt-4"><button type="button" class="btn btn-accent btn-lg" data-fb-more>' +
          '<i class="bi bi-plus-circle me-1"></i> Load more</button></div>'
        : '');

    var moreBtn = host.querySelector('[data-fb-more]');
    if (!moreBtn) return;
    moreBtn.addEventListener('click', async function () {
      var next = page + 1;
      moreBtn.disabled = true;
      moreBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Loading…';
      try {
        var np = Object.assign({}, params, { page: next });
        var d2 = await callApi(endpoint, np, 30000);
        var more = (d2 && d2.items) ? d2.items : [];
        if (!more.length) {
          moreBtn.parentElement.innerHTML = '<p class="text-muted">No more items.</p>';
          return;
        }
        var row = host.querySelector('.fb-grid .row');
        if (row) {
          var frag = document.createElement('div');
          frag.innerHTML = more.map(cardHtml).join('');
          Array.prototype.forEach.call(frag.children, function (col) { row.appendChild(col); });
        }
        page = next;
        if (d2.pagination && d2.pagination.next) {
          moreBtn.disabled = false;
          moreBtn.innerHTML = '<i class="bi bi-plus-circle me-1"></i> Load more';
        } else {
          moreBtn.parentElement.innerHTML =
            '<p class="text-muted mb-0"><i class="bi bi-check2-circle me-1"></i>You have reached the end.</p>';
        }
      } catch (err) {
        moreBtn.disabled = false;
        moreBtn.innerHTML = '<i class="bi bi-plus-circle me-1"></i> Load more';
        toast(err.message, 'error');
      }
    });
  }

  function detailHtml(d) {
    var imdb = d.imdb || {};
    var poster = imdb.poster || (d.related && d.related[0] && d.related[0].image) || '';
    var posterHtml = poster
      ? '<img src="' + esc(poster) + '" alt="' + esc(d.title || '') + '" class="img-fluid">'
      : '<div class="poster-fallback big"><i class="bi bi-film"></i></div>';
    var rating = imdb.rating
      ? '<div class="rating-badge" title="IMDb rating"><i class="bi bi-star-fill"></i> ' + esc(imdb.rating) + '</div>'
      : '';
    var date = d.date
      ? '<p class="detail-meta"><i class="bi bi-calendar3 me-1"></i>' + esc(d.date) + '</p>' : '';
    var chips = (d.categories || []).length
      ? '<div class="chip-row mb-3">' + d.categories.map(function (c) {
          return '<a class="chip" href="explore.php?path=' + encodeURIComponent(catPath(c.url)) + '">' +
            esc(c.name) + '</a>';
        }).join('') + '</div>'
      : '';

    var imdbBox = '';
    if (imdb.title || imdb.ratingText) {
      imdbBox =
        '<div class="imdb-box glass mb-3"><div class="row g-3 align-items-center">' +
        '<div class="col-auto">' + (imdb.poster
          ? '<img src="' + esc(imdb.poster) + '" alt="" class="imdb-thumb rounded">' : '') + '</div>' +
        '<div class="col"><h5 class="mb-1">' + esc(imdb.title || '') +
        (imdb.year ? ' <span class="text-muted">(' + esc(imdb.year) + ')</span>' : '') +
        (imdb.imdbUrl
          ? ' <a class="ms-2 small" href="' + esc(imdb.imdbUrl) + '" target="_blank" rel="noopener nofollow">' +
            '<i class="bi bi-box-arrow-up-right"></i> IMDb</a>' : '') +
        '</h5>' +
        (imdb.genres || imdb.released
          ? '<p class="small text-muted mb-1">' + esc(imdb.genres || '') +
            (imdb.released ? ' &bull; ' + esc(imdb.released) : '') + '</p>' : '') +
        (imdb.ratingText
          ? '<p class="small mb-1"><i class="bi bi-star-fill text-warning me-1"></i>' + esc(imdb.ratingText) + '</p>' : '') +
        (imdb.teaser ? '<p class="small mb-1">' + esc(imdb.teaser) + '</p>' : '') +
        ((imdb.director || imdb.actors)
          ? '<p class="small text-muted mb-0">' +
            (imdb.director ? '<strong>Director:</strong> ' + esc(imdb.director) + '<br>' : '') +
            (imdb.actors ? '<strong>Cast:</strong> ' + esc(imdb.actors) : '') + '</p>' : '') +
        '</div></div></div>';
    }

    var desc = d.description
      ? '<div class="detail-desc glass p-3 mb-3"><p class="mb-0">' + esc(d.description) + '</p></div>' : '';

    var groups = d.downloadGroups || [];
    var dlPanel =
      '<div class="download-panel glass p-3 p-md-4" id="downloadPanel">' +
      '<h2 class="h5 mb-1"><i class="bi bi-download text-accent me-1"></i>Download</h2>' +
      '<p class="text-muted small mb-3">Choose a quality — you\'ll be taken to the download page to get your link.</p>';
    if (!groups.length) {
      dlPanel += '<div class="alert alert-warning mb-0"><i class="bi bi-exclamation-circle me-2"></i>' +
        'No download buttons found on this page.</div>';
    } else {
      groups.forEach(function (g, gi) {
        dlPanel += '<div class="dl-group mb-3" data-group="' + gi + '">';
        if (g.quality) {
          dlPanel += '<div class="dl-quality"><i class="bi bi-hd-circle me-1"></i>' + esc(g.quality) + '</div>';
        }
        dlPanel += '<div class="dl-buttons">';
        (g.buttons || []).forEach(function (b) {
          if (b.disabled) {
            dlPanel += '<button class="btn btn-dl" disabled title="Currently unavailable">' +
              '<i class="bi bi-lock me-1"></i>' + esc(b.label || 'Link') + '</button>';
          } else if (b.url) {
            dlPanel += '<a class="btn btn-dl" href="' + esc(b.url) + '" target="_blank" rel="nofollow noopener noreferrer">' +
              '<i class="bi bi-download me-1"></i>' + esc(b.label || 'Link') + '</a>';
          }
        });
        dlPanel += '</div></div>';
      });
    }
    dlPanel += '</div>';

    var crumbCat = (d.categories && d.categories[0]) ? d.categories[0] : null;
    var crumbs =
      '<nav aria-label="breadcrumb" class="mb-3"><ol class="breadcrumb glass-crumb">' +
      '<li class="breadcrumb-item"><a href="index.php"><i class="bi bi-house-door me-1"></i>Home</a></li>' +
      (crumbCat
        ? '<li class="breadcrumb-item"><a href="explore.php?path=' +
          encodeURIComponent(catPath(crumbCat.url)) + '">' + esc(crumbCat.name) + '</a></li>'
        : '') +
      '<li class="breadcrumb-item active" aria-current="page">Details</li></ol></nav>';

    var related = (d.related && d.related.length)
      ? '<div class="section-head mt-5"><h2 class="h4"><i class="bi bi-collection-play text-accent me-2"></i>Related</h2></div>' +
        '<div class="' + GRID_CLASS + '">' + d.related.map(cardHtml).join('') + '</div>'
      : '';

    return crumbs +
      '<div class="row g-4 detail-top">' +
      '<div class="col-md-4 col-lg-3"><div class="detail-poster glass">' + posterHtml + rating + '</div></div>' +
      '<div class="col-md-8 col-lg-9">' +
      '<h1 class="detail-title">' + esc(d.title || '') + '</h1>' + date + chips + imdbBox + desc + dlPanel +
      '</div></div>' + related;
  }

  (function initProgressiveHome() {
    var loading = $('#homeLoadingGrid');
    var host = $('#homeGridHost');
    if (!loading || !host) return;
    var feature = $('#homeFeature');
    var errorHost = $('#homeError');
    var loadMoreWrap = $('#homeLoadMore');
    var loadMoreBtn = $('#homeLoadMoreBtn');
    var page = parseInt(host.dataset.page, 10) || 1;
    var busy = false;

    function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

    async function displayPage(data, currentPage) {
      var items = Array.isArray(data.items) ? data.items.slice() : [];
      if (currentPage === 1 && items.length) feature.innerHTML = renderHomeFeature(items.shift());
      if (!items.length && currentPage === 1) {
        loading.hidden = true;
        host.hidden = false;
        host.innerHTML = '<div class="empty-state glass"><i class="bi bi-inbox"></i><p>No titles are available right now.</p><a class="btn btn-outline-light btn-sm" href="explore.php?path=%2Fmovies%2F">Explore titles</a></div>';
        loadMoreWrap.hidden = true;
        return;
      }
      host.hidden = false;
      var row = document.createElement('div');
      row.className = GRID_CLASS + ' home-grid-row';
      host.appendChild(row);
      var nextIndex = 0;
      var batchNumber = 0;
      while (nextIndex < items.length) {
        var batch = items.slice(nextIndex, nextIndex + 8);
        var placeholders = $$('.home-stagger-skeleton', row);
        placeholders.forEach(function (node) { node.remove(); });
        var fragment = document.createElement('div');
        fragment.innerHTML = batch.map(function (item, i) { return cardHtml(item, batchNumber === 0 && i < 4); }).join('');
        while (fragment.firstElementChild) row.appendChild(fragment.firstElementChild);
        bindImageFallbacks(row);
        nextIndex += batch.length;
        batchNumber++;
        var pending = Math.min(8, items.length - nextIndex);
        for (var sk = 0; sk < pending; sk++) row.insertAdjacentHTML('beforeend', skeletonColumnHtml());
        if (nextIndex < items.length) await wait(1000);
      }
      $$('.home-stagger-skeleton', row).forEach(function (node) { node.remove(); });
      loading.hidden = true;
      var hasNext = !!(data.pagination && data.pagination.next);
      loadMoreWrap.hidden = !hasNext;
      if (loadMoreBtn) {
        loadMoreBtn.disabled = false;
        loadMoreBtn.innerHTML = '<i class="bi bi-plus-circle me-1"></i> Load more';
        loadMoreBtn.dataset.nextPage = String(currentPage + 1);
      }
      var pager = $('#homePagination');
      if (pager) pager.innerHTML = '';
    }

    async function loadPage(targetPage, append) {
      if (busy) return;
      busy = true;
      if (append && loadMoreBtn) {
        loadMoreBtn.disabled = true;
        loadMoreBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Loading titles';
      }
      try {
        var data = await callApi('home', { page: targetPage }, 30000, null, targetPage === 1);
        if (!append) {
          if (feature) feature.innerHTML = '';
          host.innerHTML = '';
        }
        await displayPage(data, targetPage);
        page = targetPage;
        errorHost.hidden = true;
      } catch (err) {
        loading.hidden = true;
        errorHost.hidden = false;
        errorHost.innerHTML = '<div class="alert alert-danger glass-alert d-flex align-items-center justify-content-between flex-wrap gap-2" role="alert"><span><i class="bi bi-exclamation-triangle me-2"></i>Server error. Please refresh and try again.</span><button class="btn btn-sm btn-outline-light" type="button" onclick="window.location.reload()">Refresh</button></div>';
        if (append && loadMoreBtn) loadMoreBtn.disabled = false;
      } finally { busy = false; }
    }

    if (loadMoreBtn) loadMoreBtn.addEventListener('click', function () {
      loadPage(parseInt(loadMoreBtn.dataset.nextPage, 10) || page + 1, true);
    });
    loadPage(page, false);
  })();

  (function initServerFallback() {
    var host = $('#jsFallback');
    if (!host) return;

    var kind = host.dataset.kind || 'grid';
    var endpoint = host.dataset.endpoint || 'home';
    var params = {};
    try { params = JSON.parse(host.dataset.params || '{}'); } catch (e) { params = {}; }

    callApi(endpoint, params, 45000).then(function (data) {
      hideServerErrorUi();
      if (kind === 'detail') {
        document.title = (data.title || 'Movia') + ' — Movia';
        host.innerHTML = detailHtml(data);
      } else {
        renderFallbackGrid(host, data, endpoint, params);
      }
      host.classList.add('fb-done');
    }).catch(function () {
      host.innerHTML =
        '<div class="alert alert-danger glass-alert d-flex align-items-center justify-content-between flex-wrap gap-2" role="alert">' +
        '<span><i class="bi bi-exclamation-triangle me-2"></i>Server error. Please refresh and try again.</span>' +
        '<button type="button" class="btn btn-sm btn-outline-light" data-fb-retry>Refresh</button></div>';
      var retry = host.querySelector('[data-fb-retry]');
      if (retry) retry.addEventListener('click', function () { location.reload(); });
    });
  })();

})();
