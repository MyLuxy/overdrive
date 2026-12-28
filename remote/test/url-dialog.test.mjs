import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function dialog(submit){
  const slots=[];let cursor=0,closed=0;
  const source=readFileSync(new URL('../../app/downloads/URLDialog.jsx',import.meta.url),'utf8')
    .replace(/^import .*;\r?\n/gm,'').replace(/export \{ URLDialog \};/,'this.Dialog=URLDialog;');
  const context=vm.createContext({Math,Promise,useT:()=>key=>key,
    useState(initial){const i=cursor++;if(!(i in slots))slots[i]=initial;return [slots[i],value=>{slots[i]=value;}];},
    useRef(initial){const i=cursor++;return slots[i]??={current:initial};},
    jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),
    FocusScope:'scope',View:'view',Text:'text',Keyboard:'keyboard',PhoneText:'phone',usePhoneText:()=>({code:null,status:'starting'}),Button2:'button'});
  vm.runInContext(source,context);
  const render=()=>{cursor=0;return context.Dialog({title:'Link',submit,onClose:()=>{closed++;}});};
  const find=(node,predicate)=>{
    if(!node||typeof node!=='object')return null;if(predicate(node))return node;
    const children=node.props?.children;
    for(const child of Array.isArray(children)?children.flat():[children]){const result=find(child,predicate);if(result)return result;}
    return null;
  };
  return {render,find,get closed(){return closed;}};
}
test('manual link dialog waits for IPC, prevents duplicate submission and displays errors',async()=>{
  let reject,calls=0;
  const fixture=dialog(()=>{calls++;return new Promise((_,no)=>{reject=no;});});
  const keyboard=fixture.find(fixture.render(),node=>node.type==='keyboard');
  const pending=keyboard.props.onSubmit();await keyboard.props.onSubmit();
  assert.equal(calls,1);assert.equal(fixture.closed,0);
  reject(new Error('The service refused this link'));await pending;
  assert.equal(fixture.closed,0);
  assert.ok(fixture.find(fixture.render(),node=>node.props?.children==='The service refused this link'));
});
test('successful manual link submission closes only after the service accepts it',async()=>{
  let accept;const fixture=dialog(()=>new Promise(resolve=>{accept=resolve;}));
  const pending=fixture.find(fixture.render(),node=>node.type==='keyboard').props.onSubmit();
  assert.equal(fixture.closed,0);accept();await pending;assert.equal(fixture.closed,1);
});
