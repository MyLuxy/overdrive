import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

// Exercise page mount/unmount against persisted service snapshots, without a renderer.
function page(remote){
  const slots=[],effects=[],calls=[],subscribers=new Set();let cursor=0;
  const control={state:{remote},subscribe(fn){subscribers.add(fn);fn(this.state);return()=>subscribers.delete(fn);},
    async request(method){calls.push(method);assert.equal(method,'service.connect');return this.state.remote;}};
  const source=readFileSync(new URL('../../app/ui/RemoteSetup.jsx',import.meta.url),'utf8')
    .replace(/^import .*;\r?\n/gm,'').replace('export function RemoteSetup','function RemoteSetup');
  const context=vm.createContext({Date,Math,String,console,
    jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),
    FocusScope:'scope',Text:'text',View:'view',QRCode:'qr',Button2:'button',Icon:'icon',colors:{},
    serviceAvailable:()=>true,serviceClient:()=>control,
    useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;
      return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},
    useRef(initial){const i=cursor++;return slots[i]??=( {current:initial});},
    useEffect(effect,deps){const i=cursor++,old=slots[i];
      if(!old||deps.some((dep,n)=>dep!==old.deps[n])){old?.cleanup?.();slots[i]={deps};effects.push(()=>{slots[i].cleanup=effect();});}},
    setInterval:()=>1,clearInterval(){}
  });
  vm.runInContext(source+'\nthis.render=RemoteSetup;',context);
  const render=()=>{cursor=0;return context.render({onClose(){}});};
  const find=(tree,predicate)=>{
    if(!tree||typeof tree!=='object')return false;
    if(predicate(tree))return true;
    const children=tree.props?.children;
    return (Array.isArray(children)?children.flat():[children]).some(child=>find(child,predicate));
  };
  return {render,find,calls,update(remote){control.state={remote};for(const fn of subscribers)fn(control.state);},
    async flush(){render();for(const effect of effects.splice(0))effect();await new Promise(resolve=>setImmediate(resolve));return render();},
    async mount(){const tree=render();for(const effect of effects.splice(0))effect();
    await new Promise(resolve=>setImmediate(resolve));return tree;},unmount(){for(const slot of slots)slot?.cleanup?.();}};
}

test('paired page renders immediately and reopening never requests a fresh pairing code',async()=>{
  for(let i=0;i<2;i++){
    const f=page({linked:true,deviceName:'Phone',code:null,pairing:[]});
    const initial=await f.mount();
    assert.ok(f.find(initial,node=>node.props?.children==='Device paired'));
    assert.ok(f.find(f.render(),node=>node.props?.children==='Phone'));
    assert.deepEqual(f.calls,['service.connect']);f.unmount();
  }
});

test('reopening an unused valid code displays its existing QR immediately',async()=>{
  const code={code:'ABCD1234',url:'https://relay.invalid/connect#ABCD1234',expires:Date.now()+300000};
  const f=page({linked:false,code,pairing:[]});
  const initial=await f.mount();
  assert.ok(f.find(initial,node=>node.type==='qr'&&node.props.text===code.url));
  assert.ok(f.find(f.render(),node=>node.props?.children==='ABCD 1234'));
  assert.deepEqual(f.calls,['service.connect']);f.unmount();
});

test('automatic pairing replaces the QR with connected status without Allow or Reject',async()=>{
  const code={code:'ABCD1234',url:'https://relay.invalid/connect#ABCD1234',expires:Date.now()+300000};
  const f=page({linked:false,code,pairing:[]});await f.mount();
  f.update({linked:true,deviceName:'Phone',code:null,pairing:[]});
  const tree=await f.flush();
  assert.ok(f.find(tree,node=>node.props?.children==='Device paired'));
  assert.ok(f.find(tree,node=>node.props?.children==='Phone'));
  assert.ok(!f.find(tree,node=>['Allow','Reject'].includes(node.props?.label)));
  assert.ok(!f.find(tree,node=>node.type==='qr'));
  assert.deepEqual(f.calls,['service.connect']);f.unmount();
});
