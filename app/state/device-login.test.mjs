import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

register(new URL('./download-queue-test-loader.mjs', import.meta.url), import.meta.url);
const {Expired, accountOf, createDeviceLogin} = await import('./device-login.js');
const {qrcodegen} = await import('../third_party/qrcodegen.js');

// A service that answers from a script: each URL prefix maps to the answers it gives in turn.
function service(script) {
  const calls = [];
  const http = {
    async request(url, options = {}) {
      calls.push({url, ...options});
      const key = Object.keys(script).find(prefix => url.startsWith(prefix));
      if (!key) throw new Error(`unexpected ${url}`);
      const answers = script[key];
      const [status, body] = answers.length > 1 ? answers.shift() : answers[0];
      return {status, ok: status < 300, headers: {}, text: async () => typeof body === 'string' ? body : JSON.stringify(body)};
    },
  };
  return {http, calls};
}
const clock = () => {
  let time = 1_000_000;
  return {now: () => time, wait: async ms => { time += ms; }};
};

// The live API's own answers, 2026-10-25.
const TORBOX_START = {success: true, error: null, detail: 'Successfully created your device code authorization.', data: {
  device_code: 'IGIfdNrA_8bD5yBA3YxEiFnfKSaJTacArJDkE33RB2U', code: '583133', interval: 5, expires_in: 600,
  verification_url: 'https://torbox.app/oauth/device?app=Overdrive',
  verification_url_complete: 'https://torbox.app/oauth/device?app=Overdrive&code=583133',
  friendly_verification_url: 'https://tor.box/link'}};
const TORBOX_PENDING = {success: false, error: 'DEVICE_CODE_NOT_USED', detail: 'This device code has not been used yet. Please wait for the user to scan the code.', data: null};

test('TorBox shows its six digits, its short page and a QR of the page with the code in it', async () => {
  const {http} = service({'https://api.torbox.app/v1/api/user/auth/device/start': [[200, TORBOX_START]]});
  const session = await createDeviceLogin({http, service: 'torbox', ...clock()}).start();
  assert.equal(session.code, '583133');
  assert.equal(session.page, 'tor.box/link');
  assert.equal(session.qr, 'https://torbox.app/oauth/device?app=Overdrive&code=583133');
  assert.equal(session.interval, 5000);
});

test('TorBox is asked again until the player approves, and its token is the key', async () => {
  const {http, calls} = service({
    'https://api.torbox.app/v1/api/user/auth/device/start': [[200, TORBOX_START]],
    'https://api.torbox.app/v1/api/user/auth/device/token': [[400, TORBOX_PENDING], [400, TORBOX_PENDING], [200, {success: true, data: {access_token: 'tb-key-1234', token_type: 'Bearer'}}]],
  });
  const login = createDeviceLogin({http, service: 'torbox', ...clock()});
  const values = await login.approved(await login.start());
  assert.deepEqual(values, {torbox: 'tb-key-1234'});
  const polls = calls.filter(call => call.url.endsWith('/token'));
  assert.equal(polls.length, 3);
  assert.equal(polls[0].method, 'POST');
  assert.equal(polls[0].body, JSON.stringify({device_code: TORBOX_START.data.device_code}));
});

test('a TorBox answer that names its key differently still links the account', async () => {
  const {http} = service({
    'https://api.torbox.app/v1/api/user/auth/device/start': [[200, TORBOX_START]],
    'https://api.torbox.app/v1/api/user/auth/device/token': [[200, {success: true, data: {expires_in: 0, key: '1b2c3d4e-5f60-4718-9a0b-1c2d3e4f5a6b'}}]],
  });
  const login = createDeviceLogin({http, service: 'torbox', ...clock()});
  assert.deepEqual(await login.approved(await login.start()), {torbox: '1b2c3d4e-5f60-4718-9a0b-1c2d3e4f5a6b'});
});

test('a code that runs out is reported as expired, so the dialog asks for a new one', async () => {
  const {http} = service({
    'https://api.torbox.app/v1/api/user/auth/device/start': [[200, TORBOX_START]],
    'https://api.torbox.app/v1/api/user/auth/device/token': [[400, TORBOX_PENDING]],
  });
  const login = createDeviceLogin({http, service: 'torbox', ...clock()});
  await assert.rejects(login.approved(await login.start()), Expired);
  const gone = service({
    'https://api.torbox.app/v1/api/user/auth/device/start': [[200, TORBOX_START]],
    'https://api.torbox.app/v1/api/user/auth/device/token': [[400, {success: false, error: 'ITEM_NOT_FOUND', detail: 'expired'}]],
  });
  const again = createDeviceLogin({http: gone.http, service: 'torbox', ...clock()});
  await assert.rejects(again.approved(await again.start()), Expired);
});

test('the account a key belongs to is named with its email masked', async () => {
  const {http} = service({'https://api.torbox.app/v1/api/user/me': [[200, {success: true, data: {email: 'alexandro@example.com', plan: 2, premium_expires_at: '2027-03-12T00:00:00Z'}}]]});
  assert.deepEqual(await accountOf({http, service: 'torbox', key: 'k'}), {name: 'al***@example.com', plan: 'Pro', until: '2027-03-12'});
});

test('the approval page fits a QR code a TV shows at 380 px', () => {
  for (const text of [TORBOX_START.data.verification_url_complete]) {
    const code = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM);
    // Whole pixels per module with the quiet zone: at least 6 px, which a phone reads across a room.
    assert.ok(Math.floor(380 / (code.size + 8)) >= 6, `${text}: ${code.size} modules`);
  }
});
