import {randomBytes,createHash} from 'node:crypto';

// The app's on-screen keyboard, mirrored on a phone or a computer (overdriveps5.dev/keyboard).
// Both sides hold the same text and the last edit wins. It gives no access to the console: all it
// can change is the field open on the TV, where the player still confirms it.
//
// One session is one app: its code outlives a single keyboard, so a phone stays connected from the
// user name to the password. Every field has an id of its own, and a write names the field it was
// meant for, so a text can never land in the next one. Nothing is stored on disk or logged. A
// masked field (a password, a key) never sends its content to the browser, and what the browser
// writes in it is dropped as soon as the console has it.
const IDLE_MS=10*60*1000,AWAY_MS=10*1000,MAX_MS=12*60*60*1000,MAX_TEXT=8192,MAX_DEVICES=10;
const token=()=>randomBytes(32).toString('base64url');
const digest=value=>createHash('sha256').update(value).digest('hex');
const failure=(status,message)=>Object.assign(new Error(message),{status});
const EXPIRED='This code is not valid any more. Check the code on your PS5.';

// The fields hold one line: a pasted line break or control character never belongs in them.
export function fieldText(value) {
  if(typeof value!=='string')throw failure(400,'Invalid text.');
  // eslint-disable-next-line no-control-regex
  const text=value.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g,'');
  if(text.length>MAX_TEXT)throw failure(413,'This text is too long.');
  return text;
}
function fieldOf(value) {
  if(!value||typeof value!=='object'||typeof value.id!=='string'||!/^[A-Za-z0-9_-]{8,64}$/.test(value.id))throw failure(400,'Invalid field.');
  return {id:value.id,title:fieldText(typeof value.title==='string'?value.title.slice(0,120):''),masked:value.masked===true};
}

export function createTextInbox({origin,now=Date.now,maxSessions=5000}={}) {
  const codes=new Map(),keys=new Map(),devices=new Map();
  const gone=session=>now()-session.read>=IDLE_MS||now()-session.created>=MAX_MS;
  function wake(session){for(const done of [...session.waiters.values()])done();}
  function drop(session){
    codes.delete(session.code);keys.delete(session.hash);for(const hash of session.devices.keys())devices.delete(hash);
    session.field=null;session.text='';wake(session);
  }
  const find=(map,value)=>{
    const session=typeof value==='string'&&value.length===43?map.get(digest(value)):null;
    if(!session||gone(session))throw failure(404,EXPIRED);
    return session;
  };
  const status=session=>!session.field?'closed':now()-session.read>=AWAY_MS?'away':'open';
  const delivered=session=>session.seen>=session.rev;
  const version=session=>[status(session),session.field?.id||'',session.rev,delivered(session)?1:0].join(':');
  function view(session){
    const field=session.field;
    return {status:status(session),version:version(session),rev:session.rev,delivered:delivered(session),
      field:field&&{...field},filled:session.filled,...(field&&!field.masked?{text:session.text}:{})};
  }
  function change(session,text,seen){
    session.text=text;session.rev++;if(seen)session.seen=session.rev;
  }
  return {
    sweep(){for(const session of [...keys.values()])if(gone(session))drop(session);},
    // Who is asking, for the rate limits: the console's key or a browser's own token.
    identify(body){return typeof body.key==='string'?find(keys,body.key).hash:(find(devices,body.device),digest(body.device));},
    open(){
      if(keys.size>=maxSessions)throw failure(503,'Please try again shortly.');
      let code;do {code=randomBytes(4).toString('hex').toUpperCase();}while(codes.has(code));
      const key=token(),session={code,hash:digest(key),created:now(),read:now(),field:null,text:'',filled:false,rev:0,seen:0,devices:new Map(),waiters:new Map()};
      codes.set(code,session);keys.set(session.hash,session);
      return {code,key,url:origin+'/keyboard#'+code};
    },
    // The console: the field it shows, the last change it has applied, and its text when it was edited there.
    sync(body){
      const session=find(keys,body.key),field=fieldOf(body.field),before=version(session);
      const typed=typeof body.text==='string'?fieldText(body.text):null;
      session.read=now();
      if(session.field?.id!==field.id){
        session.field=field;session.filled=body.filled===true;change(session,field.masked?'':typed||'',true);
      }else{
        if(Number.isInteger(body.seen)&&body.seen>session.seen&&body.seen<=session.rev)session.seen=body.seen;
        if(typed!==null){session.filled=body.filled===true;change(session,field.masked?'':typed,true);}
        if(field.masked&&delivered(session))session.text='';
      }
      if(version(session)!==before)wake(session);
      const connected=session.waiters.size>0||[...session.devices.values()].some(seen=>now()-seen<15000);
      return {rev:session.rev,connected,...(delivered(session)?{}:{text:session.text})};
    },
    close(body){
      const session=find(keys,body.key);
      if(session.field&&session.field.id===body.field){session.field=null;session.filled=false;change(session,'',true);wake(session);}
      return {ok:true};
    },
    connect(body){
      const code=typeof body.code==='string'?body.code.replace(/[- ]/g,'').toUpperCase():'';
      if(!code)throw failure(400,'Enter the code shown on your PS5.');
      const session=codes.get(code);
      if(!session||gone(session))throw failure(404,EXPIRED);
      const device=token(),hash=digest(device);
      if(session.devices.size>=MAX_DEVICES){const [oldest]=session.devices.keys();session.devices.delete(oldest);devices.delete(oldest);session.waiters.get(oldest)?.();}
      session.devices.set(hash,now());devices.set(hash,session);
      return {device,...view(session)};
    },
    async watch(body,{waitMs=0,signal}={}){
      const session=find(devices,body.device),hash=digest(body.device);
      session.devices.set(hash,now());
      if(waitMs>0&&body.version===version(session)&&!signal?.aborted){
        // An open field turns "away" by itself, with nobody to say so.
        const limit=status(session)==='open'?Math.min(waitMs,AWAY_MS-(now()-session.read)+20):waitMs;
        session.waiters.get(hash)?.();
        await new Promise(resolve=>{
          const done=()=>{clearTimeout(timer);signal?.removeEventListener('abort',done);if(session.waiters.get(hash)===done)session.waiters.delete(hash);resolve();};
          const timer=setTimeout(done,limit);session.waiters.set(hash,done);signal?.addEventListener('abort',done,{once:true});
        });
        find(devices,body.device);session.devices.set(hash,now());
      }
      return view(session);
    },
    write(body){
      const session=find(devices,body.device),text=fieldText(body.text);
      session.devices.set(digest(body.device),now());
      const accepted=!!session.field&&session.field.id===body.field;
      if(accepted){session.filled=text!=='';change(session,text,false);wake(session);}
      return {accepted,...view(session)};
    },
    leave(body){
      const session=find(devices,body.device),hash=digest(body.device);
      session.devices.delete(hash);devices.delete(hash);session.waiters.get(hash)?.();return {ok:true};
    }
  };
}
