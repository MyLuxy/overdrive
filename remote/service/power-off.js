// Turns the PS5 off once every download has finished, when the player asked for it in Settings (issue
// #184). It runs in the background service, which is there with Overdrive closed too.
//
// It takes a download that finished while the setting was on, and then nothing running: no download,
// extraction, installation or file move, and no PKG the PS5's own Downloads are still fetching. A
// download that only failed, or that the player paused, leaves the console on.
const COMPLETE=['installed','downloaded','file-downloaded','extracted','installer-required','extraction-required'];
const QUIET_MS=60e3,WARNING_MS=60e3;
// The console finishes installing a PKG by itself after its last byte, and says nothing about it.
const INSTALL_MS=5*60e3;
// A PKG removed from the PS5's Downloads never ends: it counts for as long as it moves.
const STUCK_MS=15*60e3;

export function createPowerOff({busy,enabled,disable,turnOff,warn,log=()=>{},now=Date.now}) {
  let known=null,scheduledIds=[],finished=false,quietSince=0,warnedAt=0;
  const streams=new Map();
  const rest=()=>{quietSince=0;warnedAt=0;};
  /** Whether the PS5's Downloads may still be fetching or installing a job's PKG. */
  function streaming(job,time) {
    if(job.state!=='installed'||!job.streamed)return false;
    const done=job.proxy?.done===true,mark=done?'done':String(job.message||'');
    let seen=streams.get(job.id);
    if(!seen) {
      // Handed over before this service started: only a link still being served tells anything.
      seen={mark,at:time,over:known===null&&(done||!job.proxied)};streams.set(job.id,seen);
    }else if(seen.mark!==mark){seen.mark=mark;seen.at=time;}
    if(seen.over)return false;
    // Taken straight from its host, nothing tells when it ends: the console stays on.
    return !job.proxied||time-seen.at<(done?INSTALL_MS:STUCK_MS);
  }
  return function look(jobs) {
    const time=now(),before=known,on=enabled();
    const fetching=jobs.map(job=>streaming(job,time)).some(Boolean);
    known=new Map(jobs.map(job=>[job.id,job.state]));
    for(const id of streams.keys())if(!known.has(id))streams.delete(id);
    // Cancelled by the player, who is using the console: what finished before no longer turns it off.
    const isScheduledJobGone=scheduledIds.some(id=>!known.has(id));
    scheduledIds=jobs.filter(job=>job.schedule).map(job=>job.id);
    if(!on){finished=false;rest();return;}
    if(before)for(const [id,state] of known) {
      const was=before.get(id);
      if(was===state)continue;
      if(COMPLETE.includes(state)&&!COMPLETE.includes(was))finished=true;
      else if(state==='paused')finished=false;
    }
    // A scheduled download has not run yet, or runs again the next night.
    const isScheduleWaiting=jobs.some(job=>job.schedule);
    if(isScheduledJobGone)finished=false;
    if(!finished||fetching||isScheduleWaiting||busy()){rest();return;}
    if(!quietSince){quietSince=time;return;}
    if(!warnedAt) {
      if(time-quietSince>=QUIET_MS){warnedAt=time;log('every download has finished: the console turns off in a minute');warn();}
      return;
    }
    if(time-warnedAt<WARNING_MS)return;
    finished=false;rest();
    disable();
    log(turnOff()?'turning the console off':'the console did not accept to turn off');
  };
}
