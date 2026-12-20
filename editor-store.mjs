
import {readFile, writeFile, rename} from 'node:fs/promises';
import {quoteCart,currentPrices} from './catalog.mjs';
const catalogPath = new URL('./catalog.json', import.meta.url);
const categoriesPath = new URL('./categories.json', import.meta.url);
const ordersPath = new URL('./orders.json', import.meta.url);
let queue = Promise.resolve();
function update(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}
async function save(path, value) {
  const tmp = new URL(path.href + '.tmp');
  await writeFile(tmp, JSON.stringify(value,null,2));
  await rename(tmp,path);
}
export async function categories() {
  return JSON.parse(await readFile(categoriesPath,'utf8'));
}
export function saveCategory(name) {
  return update(async () => {
    name = String(name || '').trim();
    if (!name || name.length > 60) throw Error('Enter a category name of up to 60 characters');
    const list = await categories();
    if (list.some(c => c.toLowerCase() === name.toLowerCase())) throw Error('Category already exists');
    list.push(name); await save(categoriesPath,list); return list;
  });
}
export function saveProduct(local, input, id) {
  return update(async () => {
    const cats = await categories();
    const n = String(input.n || '').trim(), desc = String(input.desc || '').trim();
    const p = Number(input.p), m = Number(input.m), stock = Number(input.stock);
    const offerLimit = Number(input.offerLimit || 0);
    if (!n || n.length > 120 || !cats.includes(input.cat)) throw Error('Enter a name and existing category');
    if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(m) || m < p || !Number.isInteger(stock) || stock < 0 || !Number.isInteger(offerLimit) || offerLimit < 0) throw Error('Check price, MRP, stock and offer limit');
    const index = local.findIndex(x => x.id === id);
    if (id && index < 0) throw Error('Product not found');
    const old = index >= 0 ? local[index] : {};
    const product = {...old,id:id || local.length+1,n,desc,cat:input.cat,coll:String(input.coll || 'Minimal Essentials').slice(0,80),p,m,stock,offerLimit,offerUntil:String(input.offerUntil || ''),tag:String(input.tag || '').slice(0,20),c:old.c || '#151515',a:old.a || '#d4a23a',img:old.img || [],photo:input.photo || old.photo || '',del:false};
    if (product.photo && !/^data:image\/(png|jpeg|webp);base64,/.test(product.photo)) throw Error('Use a PNG, JPEG or WebP image');
    const next = local.slice();
    if (index >= 0) next[index] = product; else next.push(product);
    await save(catalogPath,next); local.splice(0,local.length,...next); return product;
  });
}
export function removeProduct(local,id) {
  return update(async () => {
    const i = local.findIndex(p => p.id === id);
    if (i < 0) throw Error('Product not found');
    const next = local.map(p => p.id === id ? {...p,del:true} : p);
    await save(catalogPath,next); local.splice(0,local.length,...next); return {ok:true};
  });
}
export async function orders() {
  try { return JSON.parse(await readFile(ordersPath,'utf8')); }
  catch(e) { if(e.code==='ENOENT') return []; throw e; }
}
export function placeLocalOrder(local,items,code) {
  return update(async () => {
    const quote=quoteCart(currentPrices(local.filter(p=>!p.del)),items,code);
    if(!items.length) throw Error('Cart is empty');
    const counts=new Map();
    for(const item of items) counts.set(item.id,(counts.get(item.id)||0)+item.qty);
    const next=local.map(p=>({...p,stock:p.stock-(counts.get(p.id)||0)}));
    const order={id:'VOM-'+Date.now()+'-'+Math.random().toString(36).slice(2,7),created:new Date().toISOString(),status:'Placed',items:items.map(i=>({id:i.id,qty:i.qty,size:String(i.size||'L').slice(0,8)})),...quote};
    const history=await orders();history.unshift(order);
    await save(ordersPath,history);await save(catalogPath,next);
    local.splice(0,local.length,...next);return order;
  });
}
export function updateOrder(id,status) {
  return update(async()=>{
    if(!['Placed','Packed','Shipped','Delivered'].includes(status)) throw Error('Invalid status');
    const history=await orders(),order=history.find(o=>o.id===id);
    if(!order) throw Error('Order not found');
    order.status=status;await save(ordersPath,history);return order;
  });
}
