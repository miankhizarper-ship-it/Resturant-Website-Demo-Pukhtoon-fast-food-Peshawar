// Cloudflare Worker entry point (ready for deployment later).
// Deploy with: npx wrangler deploy   (after `npm i -D wrangler`)

import { handleRequest } from './router.js';

export default {
  async fetch(request, env, ctx) {
    // Serve the downloadable project archive through the Worker asset binding.
    const url = new URL(request.url);
    if (url.pathname === '/download/moviesmod-scraper.zip') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      if (!env || !env.ASSETS) {
        return new Response('Download asset is not configured.', { status: 404 });
      }
      const assetUrl = new URL('/moviesmod-scraper.zip', url);
      const assetRequest = new Request(assetUrl, { method: request.method, headers: request.headers });
      const asset = await env.ASSETS.fetch(assetRequest);
      if (!asset.ok) return asset;
      const headers = new Headers(asset.headers);
      headers.set('content-type', 'application/zip');
      headers.set('content-disposition', 'attachment; filename="moviesmod-scraper.zip"');
      headers.set('cache-control', 'public, max-age=3600');
      return new Response(request.method === 'HEAD' ? null : asset.body, {
        status: asset.status,
        headers,
      });
    }

    // In production leave SCRAPER_MOCK_ORIGIN unset/empty.
    return handleRequest(request, env || {});
  },
};
