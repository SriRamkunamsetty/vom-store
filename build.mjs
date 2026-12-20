import {mkdir, readFile, writeFile} from 'node:fs/promises';
await mkdir('dist', {recursive:true});
let html=await readFile('public/index.html','utf8');
html=html.replace('<a href="/editor">Local catalog editor</a>','');
html=html.replace("const events=new EventSource('/api/events');","const events=new EventSource('/api/events');");
await writeFile('dist/index.html',html);
