import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { searchProducts, quoteCart, currentPrices } from './catalog.mjs';

const localCatalogRaw = await readFile(new URL('./catalog.json', import.meta.url), 'utf8');
const localCategoriesRaw = await readFile(new URL('./categories.json', import.meta.url), 'utf8');
const local = JSON.parse(localCatalogRaw);
const localCategories = JSON.parse(localCategoriesRaw);

function send(res, status, contentType, body, cacheControl = 'no-store') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl
  });
  res.end(body);
}

function json(res, status, data) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(data));
}

const staticRoutes = new Map([
  ['/', { file: './public/index.html', type: 'text/html; charset=utf-8', cache: 'no-store' }],
  ['/index.html', { file: './public/index.html', type: 'text/html; charset=utf-8', cache: 'no-store' }],
  ['/editor', { file: './public/editor.html', type: 'text/html; charset=utf-8', cache: 'no-store' }],
  ['/editor.html', { file: './public/editor.html', type: 'text/html; charset=utf-8', cache: 'no-store' }],
  ['/firebase-store.js', { file: './public/firebase-store.js', type: 'text/javascript; charset=utf-8', cache: 'no-store' }],
  ['/storefront-firebase.js', { file: './public/storefront-firebase.js', type: 'text/javascript; charset=utf-8', cache: 'no-store' }],
  ['/firebase-applet-config.json', { file: './firebase-applet-config.json', type: 'application/json; charset=utf-8', cache: 'no-store' }],
  ['/catalog.json', { file: './catalog.json', type: 'application/json; charset=utf-8', cache: 'no-store' }],
  ['/categories.json', { file: './categories.json', type: 'application/json; charset=utf-8', cache: 'no-store' }],
  ['/catalog.mjs', { file: './catalog.mjs', type: 'text/javascript; charset=utf-8', cache: 'no-store' }]
]);

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && u.pathname === '/favicon.ico') {
      res.writeHead(204);
      return res.end();
    }
    if (req.method === 'GET' && staticRoutes.has(u.pathname)) {
      const entry = staticRoutes.get(u.pathname);
      const data = await readFile(new URL(entry.file, import.meta.url));
      return send(res, 200, entry.type, data, entry.cache);
    }
    if (req.method === 'GET' && u.pathname === '/api/events') {
      res.writeHead(204);
      return res.end();
    }
    if (req.method === 'GET' && u.pathname === '/api/categories') {
      return json(res, 200, localCategories);
    }
    if (req.method === 'GET' && u.pathname === '/api/products') {
      return json(res, 200, searchProducts(currentPrices(local).filter((p) => !p.del), u.searchParams.get('q') || ''));
    }
    if (req.method === 'POST' && u.pathname === '/api/quote') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 20000) return json(res, 413, { error: 'Request too large' });
      }
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch { return json(res, 400, { error: 'Invalid JSON' }); }
      try { return json(res, 200, quoteCart(currentPrices(local), parsed.items, parsed.code || '')); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    return json(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('Server error:', err);
    return json(res, 503, { error: 'Service temporarily unavailable' });
  }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log('VOM Store (Firebase) at http://0.0.0.0:' + port));
