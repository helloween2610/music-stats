// Generate reviewable SQL only. Applying it is a separate, explicit deployment step.
// Usage: node scripts/import-apple-catalog.mjs tracks.json output.sql [albums.json artists.json]
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const [input,output,albums,artists]=process.argv.slice(2);
if(!input||!output)throw Error('Usage: node scripts/import-apple-catalog.mjs source.json output.sql');
const code=await build({entryPoints:[fileURLToPath(new URL('../../shared/apple-catalog.ts',import.meta.url))],bundle:true,write:false,format:'esm',platform:'node'});
const {indexAppleExport,indexAppleEntities}=await import('data:text/javascript;base64,'+Buffer.from(code.outputFiles[0].text).toString('base64'));
const rows=JSON.parse(fs.readFileSync(input,'utf8'));if(!Array.isArray(rows))throw Error('Expected Apple track array');
const entries=indexAppleExport(rows),counts={songKeys:entries.filter(e=>e.id).length};
for(const [file,kind] of [[albums,'album'],[artists,'artist']])if(file){
 const data=JSON.parse(fs.readFileSync(file,'utf8'));if(!Array.isArray(data))throw Error('Expected entity array');
 const indexed=indexAppleEntities(data,kind);counts[kind+'Keys']=indexed.filter(e=>e.id).length;entries.push(...indexed);
}
const quote=v=>v===null?'NULL':"'"+v.replaceAll("'","''")+"'";
const sql=entries.map(e=>`INSERT INTO apple_catalog_links(match_key,catalog_id,source) VALUES (${quote(e.key)},${quote(e.id)},'Apple privacy export') ON CONFLICT(match_key) DO UPDATE SET catalog_id=excluded.catalog_id,source=excluded.source,imported_at=datetime('now');`).join('\n');
fs.writeFileSync(output,sql+'\n');
console.log(JSON.stringify({sourceRows:rows.length,...counts,keys:entries.length,usableKeys:entries.filter(e=>e.id).length,ambiguousKeys:entries.filter(e=>!e.id).length,output}));
