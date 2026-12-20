import {readFile} from 'node:fs/promises';
import {searchProducts} from '../catalog.mjs';
export default async function handler(req,res) {
  if(req.method!=='GET') return res.status(405).end();
  try {
    let categories=JSON.parse(await readFile(new URL('../categories.json',import.meta.url),'utf8'));
    if(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY) {
      const response=await fetch(process.env.SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/products?select=cat',{headers:{apikey:process.env.SUPABASE_PUBLISHABLE_KEY}});
      if(!response.ok) throw Error();
      categories=[...new Set((await response.json()).map(p=>p.cat))];
    }
    return res.status(200).json(categories);
  } catch {return res.status(503).json({error:'Categories unavailable'});}
}
