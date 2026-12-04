import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {FocusManager} from '../../ps5-react/runtime/js/focus/manager.js';
import {LOCALES} from '../i18n/locales.js';
import {compile} from '../i18n/icu.js';
import {bannerFocusProps,LINK_BANNER_FOCUS,LINK_SETTINGS_SCREEN} from './link-banner-navigation.js';

test('Discover focus crosses the Link banner from every recommended card and restores the original column',()=>{
 for(const column of [0,3,6,24]){
  const focus=new FocusManager(),page=focus.createScope(focus.root,{trap:true}),popular=focus.createScope(page,{row:true}),added=focus.createScope(page,{row:true});
  const node=(key,x,y,scope,props={})=>{const n=focus.createNode(scope,null,{focusKey:key,...props});focus.register(n);focus.setRect(n,{x,y,width:200,height:200});return n;};
  for(let i=0;i<25;i++)node('popular:'+i,i*240,100,popular,{nextFocusDown:LINK_BANNER_FOCUS});
  const button=node(LINK_BANNER_FOCUS,44,600,page,{...bannerFocusProps('popular:'+column,'added:all')});
  node('added:all',44,850,page,{nextFocusUp:LINK_BANNER_FOCUS});
  for(let i=0;i<7;i++)node('added:'+i,i*240,1100,added,{nextFocusUp:'added:all'});
  focus.mountScope(page);focus.mountScope(popular);focus.mountScope(added);
  focus.focus('popular:'+column);focus.move('down');assert.equal(focus.focused,button);
  focus.move('left');focus.move('right');assert.equal(focus.focused,button,'horizontal input stays on the banner button');
  focus.move('up');assert.equal(focus.focused.props.focusKey,'popular:'+column);
  focus.move('down');focus.move('down');assert.equal(focus.focused.props.focusKey,'added:all','the next section heading remains reachable');
  focus.move('down');assert.equal(focus.focused.props.focusKey,'added:0');
  focus.focus('added:6');focus.move('up');assert.equal(focus.focused.props.focusKey,'added:all');focus.move('up');assert.equal(focus.focused,button,'the far end of the next rail cannot jump over the banner');
 }
});

test('a hidden Added rail uses geometric fallback and closing pairing restores the banner',()=>{
 const focus=new FocusManager(),page=focus.createScope(focus.root,{trap:true});
 const node=(scope,props,rect)=>{const n=focus.createNode(scope,null,props);focus.register(n);focus.setRect(n,rect);return n;};
 const button=node(page,bannerFocusProps('popular:0',null),{x:44,y:200,width:370,height:60});
 const next=node(page,{focusKey:'cdn:card',nextFocusUp:LINK_BANNER_FOCUS},{x:44,y:500,width:350,height:300});
 focus.mountScope(page);focus.focus(LINK_BANNER_FOCUS);focus.move('down');assert.equal(focus.focused,next);focus.move('up');assert.equal(focus.focused,button);
 let selected;button.props.onPress=()=>{selected={...LINK_SETTINGS_SCREEN};};focus.press();assert.deepEqual(selected,{name:'settings',page:'remote'});
 const pairing=focus.createScope(focus.root,{trap:true,autoFocus:true,onBack:()=>{focus.unmountScope(pairing);focus.setProps(page,{...page.props,inert:false});focus.focus(LINK_BANNER_FOCUS);return true;}});
 const qr=node(pairing,{focusKey:'settings:remote:pair'},{x:100,y:100,width:300,height:60});focus.setProps(page,{...page.props,inert:true});focus.mountScope(pairing);assert.equal(focus.focused,qr);
 focus.move('up');focus.move('down');assert.equal(focus.focused,qr,'pairing focus cannot leak into Discover');
 focus.back();assert.equal(focus.focused,button);
});

test('all supported locales have short valid banner messages without English fallback',()=>{
 for(const {code} of LOCALES){
  const messages=JSON.parse(readFileSync(new URL('../i18n/locales/'+code+'.json',import.meta.url),'utf8'));
  for(const [key,limit] of Object.entries({badge:32,title:45,description:88,whilePlaying:50,action:30})){
   const value=messages['linkBanner.'+key];assert.equal(typeof value,'string',code+' '+key);assert.ok(value.trim());
   assert.ok([...value].length<=limit,code+' '+key+' is too long');assert.doesNotThrow(()=>compile(value));
  }
 }
 const de=JSON.parse(readFileSync(new URL('../i18n/locales/de.json',import.meta.url),'utf8'));
 assert.equal(de['linkBanner.action'],'Gerät verbinden');
 assert.ok(de['linkBanner.title'].length<30,'German keeps a concise headline');
});
