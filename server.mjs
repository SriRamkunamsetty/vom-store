import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { searchProducts, quoteCart, currentPrices } from './catalog.mjs';
import {categories, saveCategory, saveProduct, removeProduct, orders, placeLocalOrder, updateOrder} from './editor-store.mjs';

const local = JSON.parse(await readFile(new URL('./catalog.json', import.meta.url), 'utf8'));
const html = await readFile(new URL('./public/index.html', import.meta.url));
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
if (Boolean(url) !== Boolean(key)) throw Error('Set both Supabase catalog variables or neither');
let cached = local, fetched = 0, pending;
const listeners = new Set();
function notify() {
  for (const res of listeners) res.write('event: catalog\ndata: updated\n\n');
}
async function products() {
  if (!url) return currentPrices(local);
  if (Date.now() - fetched < 10000) return cached;
  if (pending) return pending;
  pending = (async () => {
    const response = await fetch(url.replace(/\/$/,'') + '/rest/v1/products?select=id,n,cat,coll,p,m,tag,c,a,img,stock&order=id.asc', {
      headers: {apikey:key}, signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw Error('Catalog unavailable');
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.some((p,i) => p.id !== i+1 || !Array.isArray(p.img) || !Number.isFinite(p.p) || !Number.isFinite(p.m) || !Number.isInteger(p.stock))) throw Error('Invalid catalog');
    cached = rows; fetched = Date.now(); return rows;
  })();
  try { return await pending; } finally { pending = undefined; }
}
function json(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}
const server = http.createServer(async (req,res) => {
  const u = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && u.pathname === '/api/events' && url) {res.writeHead(204);return res.end()}
    if (req.method === 'GET' && u.pathname === '/api/events' && !url) {
      res.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});
      res.write(': connected\n\n'); listeners.add(res);
      req.on('close',()=>listeners.delete(res)); return;
    }
    if (req.method === 'GET' && u.pathname === '/api/editor/orders' && !url) return json(res,200,await orders());
    if (req.method === 'GET' && u.pathname === '/') {
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}); return res.end(html);
    }

    if (req.method === 'GET' && u.pathname === '/editor') {
      if (url) return json(res,409,{error:'Local editor is unavailable with a remote catalog'});
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
      return res.end(await readFile(new URL('./public/editor.html',import.meta.url)));
    }
    if (req.method === 'GET' && u.pathname === '/api/categories') return json(res,200,await categories());
    if (u.pathname.startsWith('/api/editor/')) {
      if (url) return json(res,409,{error:'Editor is available for local development only'});
      let body='';
      for await (const chunk of req) {
        body+=chunk;
        if (body.length>4000000) return json(res,413,{error:'Image is too large'});
      }
      let input;
      try { input=body ? JSON.parse(body) : {}; } catch { return json(res,400,{error:'Invalid JSON'}); }
      try {
        if (req.method==='GET' && u.pathname==='/api/editor/products') return json(res,200,local.filter(p=>!p.del));
        if (req.method==='POST' && u.pathname==='/api/editor/categories') {const result=await saveCategory(input.name);notify();return json(res,200,result)}
        if (req.method==='POST' && u.pathname==='/api/editor/products') {const result=await saveProduct(local,input);notify();return json(res,200,result)}
        if (req.method==='PUT' && u.pathname.startsWith('/api/editor/orders/')) {const result=await updateOrder(decodeURIComponent(u.pathname.split('/').pop()),input.status);notify();return json(res,200,result)}
        const match=u.pathname.match(/^\/api\/editor\/products\/(\d+)$/);
        if (match && req.method==='PUT') {const result=await saveProduct(local,input,Number(match[1]));notify();return json(res,200,result)}
        if (match && req.method==='DELETE') {const result=await removeProduct(local,Number(match[1]));notify();return json(res,200,result)}
      } catch(e) { return json(res,400,{error:e.message}); }
      return json(res,404,{error:'Not found'});
    }
    if (req.method === 'GET' && u.pathname === '/api/products') {
      return json(res,200,searchProducts((await products()).filter(p=>!p.del),u.searchParams.get('q') || ''));
    }
    if (req.method === 'POST' && u.pathname === '/api/quote') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 20000) return json(res,413,{error:'Request too large'});
      }
      let items;
      try { items = JSON.parse(body).items; } catch { return json(res,400,{error:'Invalid JSON'}); }
      try { return json(res,200,quoteCart(await products(),items)); }
      catch (e) { return json(res,400,{error:e.message}); }
    }
    if (req.method === 'POST' && u.pathname === '/api/orders' && !url) {
      let body='';
      for await (const chunk of req) {body+=chunk;if(body.length>20000)return json(res,413,{error:'Request too large'})}
      try {const data=JSON.parse(body);const order=await placeLocalOrder(local,data.items,data.code);notify();return json(res,201,order)}
      catch(e) {return json(res,400,{error:e.message})}
    }
    return json(res,404,{error:'Not found'});
  } catch {
    return json(res,503,{error:'Catalog temporarily unavailable'});
  }
});
server.listen(Number(process.env.PORT || 8766), '127.0.0.1', () => console.log('VOM at http://127.0.0.1:' + (process.env.PORT || 8766)));
