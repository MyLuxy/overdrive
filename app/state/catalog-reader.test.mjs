import assert from 'node:assert/strict';
import test from 'node:test';
import {createCatalogReader} from './catalog-reader.js';
import {createReleaseCache} from './release-cache.js';
import {createPageCache} from './page-cache.js';

const releasePath='data/releases/PPSA00001.json', pagePath='data/pages/PPSA00001.json';
function fixture(overrides=new Map()) {
  const release='[ {"id":"r1","filename":"demo.pkg","format":"pkg","provider":"VikingFile","url":"https://vikingfile.com/f/abcdefghij","archivePassword":"A+B (x)","platform":"ps5"} ]\r\n';
  const page=JSON.stringify({about:['日本語 è 😀'],shots:['https://example.com/image.jpg'],summary:'Demo'});
  const files=new Map([
    ['data/catalog/index.json',JSON.stringify({format:1,files:{[releasePath]:'pack-0000.json',[pagePath]:'pack-0001.json'}})],
    ['data/catalog/pack-0000.json',JSON.stringify({[releasePath]:release})],
    ['data/catalog/pack-0001.json',JSON.stringify({[pagePath]:page})]
  ]);
  const calls=[];
  const read=createCatalogReader(path=>{calls.push(path);if(!files.has(path))throw new Error('Missing '+path);return files.get(path);},
    {exists:path=>files.has(path),overrides});
  return {read,calls,files,release,page};
}
test('packs return exact source text and retain only the last pack',()=>{
  const f=fixture();assert.equal(f.read(releasePath),f.release);f.read(releasePath);
  assert.equal(f.calls.length,2);
  assert.equal(f.read(pagePath),f.page);assert.equal(f.read(releasePath),f.release);
  assert.equal(f.calls.filter(p=>p.endsWith('index.json')).length,1);
  assert.equal(f.calls.filter(p=>p.endsWith('pack-0000.json')).length,2);
});
test('existing release/page caches preserve source metadata and page contents',()=>{
  const f=fixture();const release=createReleaseCache(f.read)(releasePath)[0];
  assert.equal(release.url,'https://vikingfile.com/f/abcdefghij');
  assert.equal(release.archivePassword,'A+B (x)');assert.equal(release.platform,'ps5');
  assert.deepEqual(createPageCache(f.read)(pagePath),JSON.parse(f.page));
});
test('nightly overrides, newly added games and removals take priority without reading a pack',()=>{
  const added='data/releases/PPSA99999.json';
  const f=fixture(new Map([[releasePath,'[]'],[added,'[{"id":"new"}]'],[pagePath,null]]));
  assert.equal(f.read(releasePath),'[]');assert.equal(f.read(added),'[{"id":"new"}]');
  assert.throws(()=>f.read(pagePath),/removed/);assert.equal(f.calls.length,0);
});
test('unpacked preview reads the existing per-game files',()=>{
  const f=fixture();f.files.delete('data/catalog/index.json');f.files.set(releasePath,f.release);
  assert.equal(f.read(releasePath),f.release);
});
test('corrupt indices and missing entries fail rather than returning a different source',()=>{
  for(const index of [{format:2,files:{}},{format:1,files:[]},{format:1,files:{[releasePath]:'../secret'}}]){
    const f=fixture();f.files.set('data/catalog/index.json',JSON.stringify(index));assert.throws(()=>f.read(releasePath));
  }
  const f=fixture();assert.throws(()=>f.read('data/releases/PPSA99999.json'),/not indexed/);
  assert.throws(()=>f.read('../secret'),/Invalid catalog/);
  f.files.set('data/catalog/pack-0000.json','{}');assert.throws(()=>f.read(releasePath),/missing/);
});
