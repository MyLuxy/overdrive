import assert from 'node:assert/strict';
import test from 'node:test';
import {SourceCooldown, decideRetry, policyFor} from './retry-policy.js';

const filekeeper = policyFor('filekeeper');

test("FileKeeper's 429 is waited out for as long as it asks", () => {
  assert.deepEqual(decideRetry(filekeeper, {status: 429, retryAfter: 600}), {action: 'wait', seconds: 605});
  assert.deepEqual(decideRetry(filekeeper, {status: 429, retryAfter: 72}), {action: 'wait', seconds: 77});
  assert.deepEqual(decideRetry(filekeeper, {status: 429, retryAfter: 52}), {action: 'wait', seconds: 52});
  assert.deepEqual(decideRetry(filekeeper, {status: 429, retryAfter: 9000}), {action: 'wait', seconds: 3605});
  assert.deepEqual(decideRetry(filekeeper, {status: 429}), {action: 'wait', seconds: 605});
});

test('the seventh wait in a row that brings nothing is not made', () => {
  assert.equal(decideRetry(filekeeper, {status: 429, retryAfter: 600, waits: 5}).action, 'wait');
  assert.equal(decideRetry(filekeeper, {status: 429, retryAfter: 600, waits: 6}).action, 'fail');
});

test("FileKeeper's 503 asks for a new link, whatever its Retry-After", () => {
  assert.equal(decideRetry(filekeeper, {status: 503, retryAfter: 60}).action, 'relink');
});

test('nothing is decided without a policy, or for a status it leaves out', () => {
  assert.equal(decideRetry(filekeeper, {status: 500, retryAfter: 600}), null);
  for (const kind of ['datanodes', 'direct', 'mediafire', '', undefined, 'constructor']) {
    assert.equal(policyFor(kind), null);
    assert.equal(decideRetry(policyFor(kind), {status: 429, retryAfter: 600}), null);
  }
});

test('the cooldown error names the status and no address', () => {
  const error = new SourceCooldown({status: 429, seconds: 605, kind: 'filekeeper'});
  assert.match(error.message, /HTTP 429/);
  assert.doesNotMatch(error.message, /https?:|filekeeper/);
  assert.deepEqual([error.status, error.seconds, error.kind], [429, 605, 'filekeeper']);
});
