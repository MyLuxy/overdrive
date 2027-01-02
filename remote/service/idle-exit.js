// Ends the background service once it has nothing left to do with Overdrive closed. It outlives the
// app so downloads can finish; without this it stayed in memory until the console restarted.
//
// The package helper (ps5-react/native/ps5/payloads/pkg_helper.cpp) ends by itself in the same way.
// The next start of Overdrive starts the service again, with the queue it saved.

/** Job states that wait for the player or need nothing more. Any other state, known or not, is work. */
const SETTLED=['paused','failed','cancelled','awaiting-browser','downloaded','file-downloaded','installed',
  'extracted','installer-required','extraction-required'];
export const IDLE_MS=5*60e3;

/**
 * `appOpen` answers true or false, or null when the console did not tell: that counts as open, so a
 * failed check never ends the service. `busy` is anything else that needs it.
 */
export function createIdleExit({busy,appOpen,stop,log=()=>{},now=Date.now,idleMs=IDLE_MS}) {
  let since=0,ended=false;
  return function look(jobs) {
    if(ended)return false;
    const working=busy()||jobs.some(job=>!SETTLED.includes(String(job.state||'')));
    if(working||appOpen()!==false){since=0;return false;}
    const time=now();
    // The clock went back (the console sets it from the network): start over.
    if(!since||time<since){since=time;return false;}
    if(time-since<idleMs)return false;
    ended=true;log(`nothing to do for ${Math.round(idleMs/60e3)} minutes with Overdrive closed: the service ends`);
    stop();return true;
  };
}
