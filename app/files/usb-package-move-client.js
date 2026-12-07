import {serviceAvailable,serviceClient} from '../state/remote-service.js';

const terminal = state => ['completed','failed','cancelled'].includes(state);
let current=null,control=null,pending=null,starting=false;
const listeners=new Set();
const receive = state => {
  if(state&&current&&!terminal(current.state)&&Object.prototype.hasOwnProperty.call(state,'fileMove')&&state.fileMove?.id!==current.id){
    current={...current,state:'failed',error:'interrupted'};
    for(const listener of listeners)listener(current);
    if(pending?.id===current.id){const request=pending;pending=null;request.reject(Object.assign(new Error('interrupted'),{moveCode:'interrupted'}));}
  }
  if(!state?.fileMove)return;
  current=state.fileMove;
  for(const listener of listeners)listener(current);
  if(pending?.id===current.id&&terminal(current.state)){
    const request=pending;pending=null;
    if(current.state==='completed')request.resolve(current);
    else request.reject(Object.assign(new Error(current.error||current.state),{moveCode:current.error||current.state}));
  }
};
function connection(){
  if(!serviceAvailable())throw Object.assign(new Error('Update Overdrive to move packages.'),{moveCode:'unsupported'});
  if(!control){control=serviceClient();control.subscribe(receive);}
  return control;
}
export const usbPackageMoveState = () => current;
export function watchUsbPackageMove(listener){
  listeners.add(listener);listener(current);
  try{connection();}catch{}
  return()=>listeners.delete(listener);
}
export async function movePs4Package(path,root){
  if(starting||pending||current&&!terminal(current.state))throw Object.assign(new Error('A file move is running.'),{moveCode:'busy'});
  starting=true;
  try{
    const client=connection();
    const result=await client.request('files.moveToUsb',{path,root});
    return await new Promise((resolve,reject)=>{pending={id:result.id,resolve,reject};receive(client.state);});
  }catch(error){
    const code=/^USB package move: ([a-zA-Z]+)$/.exec(error.message)?.[1];
    if(code)error.moveCode=code;
    throw error;
  }finally{starting=false;}
}
export function cancelUsbPackageMove(){
  if(current&&!terminal(current.state))void connection().request('files.cancelMove',{id:current.id}).catch(()=>{});
}
