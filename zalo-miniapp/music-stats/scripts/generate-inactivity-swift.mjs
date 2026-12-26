// Generate the native SQL from the same engine used by Worker. Do not hand-edit
// the generated region. The existing CloudPlayStore file is in both app targets.
import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const require=createRequire(root+'server/package.json');
const {build}=require('esbuild');
const result=await build({entryPoints:[root+'shared/inactivity-ranking.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {inactivityCTEs}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const fields={shortMinutes:'shortMinutes',shortLevelStepPlays:'shortLevelStepPlays',shortLevel12:'shortLevel12',shortLevel15:'shortLevel15',shortLevel20:'shortLevel20',longLevelStepMinutes:'longLevelStep',longLevel12Minutes:'longLevel12',longLevel15Minutes:'longLevel15',longLevel20Minutes:'longLevel20'};
const formula=Object.fromEntries(Object.keys(fields).map((key,i)=>[key,10001+i]));
let sql=inactivityCTEs(formula).replaceAll("EXISTS(SELECT 1 FROM settings WHERE key='inactivity_enabled_v1' AND value='false')",String.raw`\(inactivityDisabledSQL)`);
for(const [key,native] of Object.entries(fields))sql=sql.replaceAll(String(formula[key]*(key==='shortMinutes'?60:1)),String.raw`\(formula.${native}${key==='shortMinutes'?'*60':''})`);
const block=`    // BEGIN GENERATED INACTIVITY SQL
    private func inactivityCTEs(_ formula: AllTimeFormula) -> String {
        return """
${sql.trim().split('\n').map(line=>'        '+line).join('\n')}
        """
    }
    // END GENERATED INACTIVITY SQL`;
const path=root+'zalo-miniapp/music-stats/ios/App/App/CloudPlayStore.swift';
const source=readFileSync(path,'utf8');
const next=source.includes('// BEGIN GENERATED INACTIVITY SQL')
  ?source.replace(/    \/\/ BEGIN GENERATED INACTIVITY SQL[\s\S]*?    \/\/ END GENERATED INACTIVITY SQL/,()=>block)
  :source.replace('    private struct AllTimeFormula {',()=>block+'\n\n    private struct AllTimeFormula {');
if(process.argv.includes('--check')){if(source!==next)throw new Error('Native inactivity SQL is stale');}
else writeFileSync(path,next);
