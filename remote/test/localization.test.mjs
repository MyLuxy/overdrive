import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {serviceLocalization} from '../service/localization.js';
import {t} from '../../app/i18n/core.js';

const read=code=>readFileSync(new URL(`../../app/i18n/locales/${code}.json`,import.meta.url),'utf8');
test('headless queue progress, capture and notifications use the selected translations',()=>{
  let language='it';
  const refresh=serviceLocalization({english:JSON.parse(read('en')),read,language:()=>language});
  for(const key of ['downloads.helperProgress','downloads.notice.failed','capture.preparing','capture.confirm.title']){
    assert.notEqual(t(key,{done:'1 GB',total:'2 GB',percent:'50'}),key);
    assert.ok(t(key,{done:'1 GB',total:'2 GB',percent:'50'}).length>0);
  }
  const italian=t('downloads.notice.failed');language='en';refresh();
  assert.equal(t('downloads.notice.failed'),'Download failed');
  assert.notEqual(italian,t('downloads.notice.failed'));
  const old={message:'downloads.helperProgress',error:'downloads.notice.failed'};
  const restored=refresh.snapshot([old])[0];
  assert.equal(restored.error,'Download failed');
  assert.notEqual(restored.message,old.message);
  assert.ok(!restored.message.includes('undefined'));
  assert.equal(old.message,'downloads.helperProgress','snapshot normalization must not mutate persisted queue state');
});

test('a missing locale resource uses readable English rather than translation keys',()=>{
  serviceLocalization({english:JSON.parse(read('en')),read:()=>{throw new Error('Missing resource');},language:()=> 'it'});
  assert.equal(t('downloads.notice.failed'),'Download failed');
});
