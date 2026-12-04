// Only the internal abort listener subset used by relay waits. Avoid retaining
// a full EventTarget/AbortController for every held HTTP response.
export function createDisconnectSignal(){
  let aborted=false;const listeners=new Set();
  return {signal:{get aborted(){return aborted;},addEventListener(type,listener){if(type==='abort')listeners.add(listener);},removeEventListener(type,listener){if(type==='abort')listeners.delete(listener);}},
    cancel(){if(aborted)return;aborted=true;for(const listener of [...listeners])listener();listeners.clear();}};
}
