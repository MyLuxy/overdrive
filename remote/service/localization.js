import {configure,setLocale,t} from '../../app/i18n/core.js';
import {matchLocale,SOURCE_LOCALE} from '../../app/i18n/locales.js';

// The service never mounts the TV app's LocaleProvider. Initialize its own
// translator before creating the queue, including notifications and capture text.
export function serviceLocalization({english,read,language,systemLanguage=()=>null}) {
  configure(code=>JSON.parse(read(code)),english);
  const refresh=()=>setLocale(matchLocale(language()||systemLanguage())||SOURCE_LOCALE);
  refresh.snapshot=jobs=>jobs.map(job=>{
    const copy={...job};
    for(const field of ['message','error','captureError']){
      let key=copy[field];
      if(key==='downloads.helperProgress')key='downloads.streamedBackground';
      else if(key==='downloads.proxyProgress')key='downloads.streamedProxy';
      // Old headless sessions persisted untranslated IDs. Do not invent missing
      // progress parameters; show the accurate handoff text until fresh stats arrive.
      if(typeof english[key]==='string'&&!english[key].includes('{'))copy[field]=t(key);
    }
    return copy;
  });
  refresh();return refresh;
}
