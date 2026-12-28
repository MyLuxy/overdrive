import assert from 'node:assert/strict';
import test from 'node:test';
import {createSourceResolver} from './download-sources.js';

test('a VikingFile page goes straight to the browser, with nothing read first', async () => {
  const {resolve} = createSourceResolver({http: {request: async () => assert.fail('no request before the browser')}});
  for (const url of ['https://vikingfile.com/f/Ab01234567', 'https://vik1ngfile.site/f/Ab01234567', 'https://vik1ngf1le.online/f/Ab01234567'])
    await assert.rejects(resolve({url, provider: 'vikingfile.com'}), {name: 'BrowserRequired', url});
});
