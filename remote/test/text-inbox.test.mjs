import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createRemoteServer} from '../server.mjs';
import {createTextInbox,fieldText} from '../text-inbox.mjs';
import {createPhoneText} from '../../app/state/phone-text.js';

const F=(id,extra={})=>({id:'field-'+id.padEnd(4,'0'),title:'Field '+id,masked:false,...extra});
const status=code=>error=>error.status===code;
function inbox(options={}){
  let time=1000;const box=createTextInbox({origin:'https://x.dev',now:()=>time,...options}),{code,key,url}=box.open();
  return {box,code,key,url,pass:ms=>{time+=ms;},tv:(field,rest={})=>box.sync({key,field,...rest})};
}
test('the phone sees what the TV already holds, edits it, clears it, and learns when it arrived',()=>{
  const {box,code,url,tv}=inbox(),a=F('a');
  assert.equal(url,'https://x.dev/keyboard#'+code);
  tv(a,{seen:0,text:'192.168.1.2'});
  const {device,...first}=box.connect({code:code.slice(0,4).toLowerCase()+' '+code.slice(4)});
  assert.equal(first.text,'192.168.1.2');assert.equal(first.field.title,'Field a');assert.equal(first.delivered,true);
  for(const text of ['192.168.1.20:8080','']){
    const sent=box.write({device,field:a.id,text});assert.equal(sent.accepted,true);assert.equal(sent.delivered,false);
    const got=tv(a,{seen:sent.rev-1});assert.equal(got.text,text);assert.equal(got.connected,true);
    assert.equal('text' in tv(a,{seen:got.rev}),false);
  }
});
test('the last edit wins, from the TV or from another phone',async()=>{
  const {box,code,tv}=inbox(),a=F('a');tv(a,{text:''});
  const one=box.connect({code}).device,two=box.connect({code}).device;
  box.write({device:one,field:a.id,text:'phone'});tv(a,{seen:0,text:'controller'});
  assert.equal((await box.watch({device:one})).text,'controller');
  box.write({device:two,field:a.id,text:'two'});assert.equal((await box.watch({device:one})).text,'two');assert.equal(tv(a,{seen:0}).text,'two');
});
test('a text never lands in the next field, and a closed keyboard takes none',async()=>{
  const {box,code,key,tv}=inbox(),a=F('a'),b=F('b');tv(a,{text:''});const {device}=box.connect({code});
  tv(b,{text:'other'});
  const late=box.write({device,field:a.id,text:'for a'});assert.equal(late.accepted,false);assert.equal(late.text,'other');assert.equal('text' in tv(b,{seen:late.rev}),false);
  box.close({key,field:a.id});assert.equal((await box.watch({device})).status,'open','the old keyboard cannot close the new one');
  box.close({key,field:b.id});const closed=await box.watch({device});assert.equal(closed.status,'closed');assert.equal(closed.field,null);
  assert.equal(box.write({device,field:b.id,text:'x'}).accepted,false);
});
test('a password is never sent to the browser, and is dropped once the TV has it',async()=>{
  const {box,code,tv}=inbox(),p=F('p',{masked:true});
  tv(p,{text:'leaked',filled:true});const {device,...first}=box.connect({code});
  assert.equal('text' in first,false);assert.equal(first.filled,true);
  const sent=box.write({device,field:p.id,text:'n3w pass'});assert.equal('text' in sent,false);
  const got=tv(p,{seen:sent.rev-1});assert.equal(got.text,'n3w pass');tv(p,{seen:got.rev});
  assert.ok(!JSON.stringify([await box.watch({device}),tv(p,{seen:0})]).includes('n3w'));
});
test('watching waits for a change, a silent console shows as away, and codes expire',async()=>{
  const {box,code,key,tv,pass}=inbox(),a=F('a');tv(a,{text:''});const {device,version}=box.connect({code});
  const waiting=box.watch({device,version},{waitMs:5000});tv(a,{text:'typed'});assert.equal((await waiting).text,'typed');
  pass(11000);assert.equal((await box.watch({device})).status,'away');
  assert.equal(box.write({device,field:a.id,text:'kept'}).accepted,true);assert.equal(tv(a,{seen:0}).text,'kept','delivered when it is back');
  box.leave({device});assert.throws(()=>box.write({device,field:a.id,text:''}),status(404));
  const other=box.connect({code}).device;pass(10*60000);
  assert.throws(()=>box.connect({code}),status(404));assert.throws(()=>box.sync({key,field:a}),status(404));await assert.rejects(box.watch({device:other}),status(404));
});
test('bounds: one line, 8192 characters, sessions, and no reading with the code alone',()=>{
  assert.equal(fieldText('https://a.com/one\r\ntwo\n'),'https://a.com/onetwo');assert.throws(()=>fieldText('a'.repeat(8193)),status(413));assert.throws(()=>fieldText(null),status(400));
  const {box,code}=inbox({maxSessions:1});assert.throws(()=>box.open(),status(503));
  assert.throws(()=>box.identify({key:code}),status(404));assert.throws(()=>box.identify({device:code}),status(404));assert.throws(()=>box.connect({code:'00000000'}),status(404));
});
test('over HTTP: guessing codes is limited, typing is not, and other sites are refused',async()=>{
  const origin='https://overdriveps5.dev',server=createRemoteServer({origin});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const post=(path,body,from=origin)=>fetch(`http://127.0.0.1:${server.address().port}/api/remote/keyboard/${path}`,{method:'POST',headers:{'Content-Type':'application/json',Origin:from},body:JSON.stringify(body)});
  try{
    const tv=await(await post('open',{})).json(),a=F('a');await post('sync',{key:tv.key,field:a,text:''});
    assert.equal((await post('connect',{code:tv.code},'https://evil.example')).status,403);
    const {device}=await(await post('connect',{code:tv.code})).json();
    for(let i=0;i<9;i++)await post('connect',{code:'00000000'});assert.equal((await post('connect',{code:tv.code})).status,429);
    for(let i=0;i<350;i+=50)assert.ok((await Promise.all(Array.from({length:50},()=>post('write',{device,field:a.id,text:'x'})))).every(reply=>reply.status===200));
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await server.relayClosed;}
});
test("the app's client: starters stay out, both directions sync, the code outlives a keyboard and a relay restart",async()=>{
  let box=createTextInbox({origin:'https://x.dev'}),down=false;const sent=[];
  const http={request:async(url,{body})=>{
    if(down)throw new Error('Could not connect');
    const action=url.split('/').at(-1);sent.push([action,body]);
    try{const value=await box[action](JSON.parse(body));return {status:200,text:async()=>JSON.stringify(value)};}
    catch(error){return {status:error.status,text:async()=>JSON.stringify({error:error.message})};}
  }};
  const client=createPhoneText({http,wait:()=>new Promise(resolve=>setTimeout(resolve,2))}),until=async check=>{for(let i=0;i<500;i++){const value=await check();if(value)return value;await new Promise(resolve=>setTimeout(resolve,2));}assert.fail('timed out');};
  function keyboard(field,value){
    const seen={codes:[],texts:[],connected:false};
    const link=client.attach({field,value,onCode:code=>seen.codes.push(code.code),onConnected:on=>{seen.connected=on;},onText:text=>seen.texts.push(text),onError(){}});
    return {seen,link};
  }
  const a=keyboard(F('a'),'https://'),code=await until(()=>a.seen.codes[0]);
  let {device,text}=box.connect({code});assert.equal(text,'','the starter is not mirrored');await until(()=>a.seen.connected);
  box.write({device,field:F('a').id,text:'https://a.com/x.pkg'});await until(()=>a.seen.texts[0]==='https://a.com/x.pkg');
  await until(async()=>(await box.watch({device})).delivered);
  a.link.update('https://a.com/y.pkg');await until(async()=>(await box.watch({device})).text==='https://a.com/y.pkg');
  await a.link.close();await a.link.finished;assert.equal((await box.watch({device})).status,'closed');
  const p=keyboard(F('p',{masked:true}),'old-secret');await until(()=>p.seen.codes[0]===code);
  box.write({device,field:F('p').id,text:'new-secret'});await until(()=>p.seen.texts[0]==='new-secret');
  p.link.update('new-secret2');await until(async()=>(await box.watch({device})).rev>=5);
  assert.ok(!sent.some(([,body])=>/old-secret|new-secret/.test(body)),'a masked field never leaves the console');
  down=true;await new Promise(resolve=>setTimeout(resolve,20));box=createTextInbox({origin:'https://x.dev'});down=false;
  await until(()=>p.seen.codes.length===2);await p.link.close();await p.link.finished;
});
test('every language has the panel texts; every keyboard but the search one has the panel; keys are masked',()=>{
  const directory=new URL('../../app/i18n/locales/',import.meta.url);
  for(const name of readdirSync(directory)){
    const texts=JSON.parse(readFileSync(new URL(name,directory),'utf8'));
    for(const key of ['Title','Manual','Starting','Failed','Connected'])assert.ok(texts['urlDialog.phone'+key],name+' '+key);
    assert.ok(texts['urlDialog.phoneManual'].includes('{page}'),name);
  }
  const read=path=>readFileSync(new URL('../../app/'+path,import.meta.url),'utf8');
  assert.ok(read('downloads/URLDialog.jsx').includes('masked: secret || sensitive'));assert.ok(!read('search/index.jsx').includes('PhoneText'));
  for(const path of ['downloads/AddDownloads.jsx','ui/SettingsScreen.jsx'])assert.ok(read(path).includes('sensitive: !["address", "user"].includes(dialog.field)'),path);
});
