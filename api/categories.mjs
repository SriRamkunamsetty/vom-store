import { readFile } from 'node:fs/promises';
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();
  try {
    const categories = JSON.parse(await readFile(new URL('../categories.json', import.meta.url), 'utf8'));
    return res.status(200).json(categories);
  } catch {
    return res.status(503).json({ error: 'Categories unavailable' });
  }
}
