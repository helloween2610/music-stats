import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('native startup has no custom splash overlay',()=>{
  const app=fs.readFileSync(new URL('../src/app.ts',import.meta.url),'utf8');
  const layout=fs.readFileSync(new URL('../src/components/layout.tsx',import.meta.url),'utf8');
  const styles=fs.readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
  assert.doesNotMatch(app,/startup-splash|installStartupSplash/);
  assert.doesNotMatch(layout,/startup-splash|markStartupScreenReady/);
  assert.doesNotMatch(styles,/\.startup-splash/);
  assert.equal(fs.existsSync(new URL('../src/lib/startup-splash.ts',import.meta.url)),false);
});
