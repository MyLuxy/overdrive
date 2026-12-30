import test from 'node:test';
import assert from 'node:assert/strict';
import {cataloguePage,catalogueHome,gameDetail,homeReader} from '../catalogue.js';
import {command,publicSnapshot} from '../protocol.js';

test('source cards receive a known format from release metadata without exposing private fields',()=>{
  const detail=gameDetail({id:'GAME',title:'Game',releases:[
    {id:'image',format:'binary',filename:'GAME-r123.binary',label:'EUR exFAT Base - AkiraBox',url:'https://private.invalid'},
    {id:'archive',format:'archive-set',parts:[{sources:[{filename:'Game.7z.001',url:'https://private.invalid'}]}]},
    {id:'unknown',format:'binary',sizeBytes:100e9}
  ]});
  assert.equal(detail.releases[0].format,'exfat');
  assert.equal(detail.releases[1].format,'7z');
  assert.equal(detail.releases[1].archiveFormat,'7z');
  assert.equal(detail.releases[2].format,'unknown');
  assert.ok(!JSON.stringify(detail).includes('private.invalid'));
});

const games=Array.from({length:96},(_,index)=>({id:'GAME'+index,title:index===0?'Écho':'Game '+index,
  platform:index%2?'ps4':'ps5',genres:index%3?['Action']:['Adventure'],formats:['pkg'],
  metacritic:50+index%50,recommendations:index,added:'2026-11-'+String(index%28+1).padStart(2,'0'),
  releaseDate:'2025-01-01',sizeGb:index+1,art:{cover:'https://images.invalid/'+index,hero:'https://images.invalid/hero'+index},
  url:'https://private.invalid',archivePassword:'private-password',about:['Description'],shots:[]}));

test('catalogue search, filters, sorting and pagination operate on the full library',()=>{
  const first=cataloguePage(games,{query:'',platform:'all',offset:0,sort:'title'}),second=cataloguePage(games,{query:'',platform:'all',offset:40,sort:'title'});
  assert.equal(first.total,96);assert.equal(first.games.length,40);assert.equal(second.games.length,40);
  assert.ok(!first.games.some(game=>second.games.some(other=>other.id===game.id)));
  assert.equal(cataloguePage(games,{query:'echo'}).games[0].id,'GAME0');
  const selected=cataloguePage(games,{platform:'ps5',genre:'Adventure',format:'pkg',sort:'rating'});
  assert.ok(selected.games.length);assert.ok(selected.games.every(game=>game.platform==='ps5'&&game.genres.includes('Adventure')));
  assert.ok(selected.games[0].metacritic>=selected.games.at(-1).metacritic);
  assert.equal(cataloguePage(games,{format:'exfat'}).total,0);
});

test('home sections and game detail contain only public presentation data',()=>{
  const home=catalogueHome(games),detail=gameDetail({...games[0],releases:[{id:'one',provider:'vikingfile',url:'https://private.invalid',archivePassword:'private-password',sizeBytes:100}]},{recommended:0});
  assert.equal(home.featured.length,5);assert.ok(home.sections.some(section=>section.id==='recent'));
  assert.ok(home.charts.every(chart=>chart.games.length<=5));
  assert.ok(JSON.stringify(home).length<120*1024);
  assert.equal(detail.releases[0].recommended,true);
  for(const payload of [home,detail,cataloguePage(games,{})]){
    assert.ok(!JSON.stringify(payload).includes('private.invalid'));assert.ok(!JSON.stringify(payload).includes('private-password'));
  }
});

test('filter inputs are validated and mounted drives remain selectable even when full',()=>{
  for(const args of [{sort:'bad'},{genre:'bad\n'},{format:'bad'}])assert.throws(()=>command({method:'catalog.list',args}));
  assert.equal(command({method:'catalog.home',args:{}}).method,'catalog.home');
  const snapshot=publicSnapshot({protocol:1,drives:[{root:'/data',free:0,total:825e9},{root:'/mnt/usb0',free:0,total:2e12},{root:'/system',free:1e6}],jobs:[]});
  assert.equal(snapshot.drives.length,2);assert.equal(snapshot.drives[1].free,0);
});

test('the front page shows the chosen genres, in their order',()=>{
  const names=['Indie','Fitness','RPG','Racing','Horror','Fighting','Educational','Casual','Arcade','Adventure','Action'];
  const home=catalogueHome(names.map(name=>({id:name,title:name,genres:[name]})));
  assert.deepEqual(home.genreTiles.map(tile=>tile.genre),['Action','Adventure','Arcade','Casual','Racing','Fighting','Horror','Indie']);
  assert.equal(home.genres.length,names.length,'the filters keep them all');
});

test('the hero, "You might like" and "Top rated" change at every visit and stay among the best known games',()=>{
  const all=Array.from({length:400},(_,i)=>({id:'g'+i,title:'Game '+i,platform:'ps5',genres:['Action'],recommendations:400-i,metacritic:i<97?97-i:null,
    art:{cover:'https://example.test/c'+i,hero:'https://example.test/h'+i}}));
  const read=homeReader(all),visits=Array.from({length:20},()=>read()),ids=list=>list.map(game=>game.id);
  const section=(home,id)=>home.sections.find(item=>item.id===id).games,rank=id=>Number(id.slice(1));
  for(const pick of [home=>home.featured,home=>section(home,'for-you'),home=>section(home,'rated')])
    assert.ok(new Set(visits.map(home=>ids(pick(home)).sort().join())).size>10);
  for(const home of visits){
    const hero=ids(home.featured),liked=ids(section(home,'for-you')),rated=section(home,'rated');
    assert.equal(new Set(hero).size,5);assert.equal(new Set(liked).size,18);assert.equal(rated.length,12);
    assert.ok(hero.every(id=>rank(id)<40&&!liked.includes(id))&&liked.every(id=>rank(id)<150)&&ids(rated).every(id=>rank(id)<40));
    assert.deepEqual(rated.map(game=>game.metacritic),rated.map(game=>game.metacritic).sort((a,b)=>b-a));
    assert.deepEqual(home.charts,visits[0].charts);assert.deepEqual(section(home,'recent'),section(visits[0],'recent'));
  }
});
