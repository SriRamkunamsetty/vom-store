export function searchProducts(products, query = '') {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return products.filter(p => words.every(w => [p.n,p.cat,p.coll,p.tag].join(' ').toLowerCase().includes(w)));
}
export function currentPrices(products, now = new Date()) {
  const today = now.toISOString().slice(0,10);
  return products.map(p => p.offerUntil && p.offerUntil < today
    ? {...p,p:p.m,offerLimit:0} : p);
}
export function quoteCart(products, items, code = '') {
  if (!Array.isArray(items) || items.length > 100) throw Error('Invalid cart');
  const quantities = new Map();
  let subtotal = 0;
  for (const item of items) {
    const p = products.find(p => p.id === item.id);
    if (!p || !Number.isInteger(item.qty) || item.qty < 1) throw Error('Invalid item');
    const count = (quantities.get(p.id) || 0) + item.qty;
    if (count > p.stock) throw Error('Insufficient stock for ' + p.n);
    if (p.offerLimit > 0 && p.p < p.m && count > p.offerLimit) throw Error('Offer quantity limit reached for ' + p.n);
    quantities.set(p.id, count);
    subtotal += p.p * item.qty;
  }
  const discount = code === 'VOM10' ? Math.round(subtotal * .1) : 0;
  const shipping = subtotal && subtotal - discount < 999 ? 79 : 0;
  return {subtotal, discount, shipping, total: subtotal - discount + shipping};
}
