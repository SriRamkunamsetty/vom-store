import { readFile } from 'node:fs/promises';
import { searchProducts, currentPrices } from '../catalog.mjs';
const catalog = JSON.parse(await readFile(new URL('../catalog.json', import.meta.url), 'utf8'));
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    return res.status(200).json(searchProducts(currentPrices(catalog.filter((p) => !p.del)), String(req.query.q || '')));
  } catch {
    return res.status(503).json({ error: 'Catalog unavailable' });
  }
}
