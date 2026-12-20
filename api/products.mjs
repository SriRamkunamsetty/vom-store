import {readFile} from 'node:fs/promises';
import {searchProducts,currentPrices} from '../catalog.mjs';
const catalog=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url),'utf8'));
export default async function handler(req,res) {
  if(req.method!=='GET') return res.status(405).json({error:'Method not allowed'});
  try {
    let products=catalog;
    if(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY) {
      const url=process.env.SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/products?select=*&order=id.asc';
      const response=await fetch(url,{headers:{apikey:process.env.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(8000)});
      if(!response.ok) throw Error('Catalog unavailable');
      products=await response.json();
    }
    return res.status(200).json(searchProducts(currentPrices(products.filter(p=>!p.del)),String(req.query.q||'')));
  } catch {
    return res.status(503).json({error:'Catalog unavailable'});
  }
}
