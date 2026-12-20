// Runs play-listing.mjs against a small fake of the Google Play API on this
// computer, and checks the files that go to Google Play against its limits.
// Run with: node --test .github/scripts/play-listing.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { after, beforeEach, test } from 'node:test';

const ROOT = new URL('../..', import.meta.url).pathname;
const SCRIPT = new URL('play-listing.mjs', import.meta.url).pathname;
const FILES = 'google-play/listing/en-US';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const KEY = { client_email: 'fake@fake-project.iam.gserviceaccount.com', private_key: privateKey, private_key_id: 'fakekeyid', client_id: '1234567890', project_id: 'fake-project' };
const TOKEN = 'fake-access-token';

// Sends every request of the script to the fake, with short time limits.
const REDIRECT = `data:text/javascript,${encodeURIComponent(`
  const { fetch } = globalThis;
  globalThis.fetch = (url, init) => fetch(process.env.FAKE + new URL(url).pathname + new URL(url).search, init);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  AbortSignal.timeout = (ms) => timeout(Math.min(ms / 30, 1000));
`)}`;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const image = (text) => ({ id: text, bytes: Buffer.from(text), sha256: sha256(text) });

let play; // what Google Play has: { listings, images, edits, log, inReview, fault }
let dir;
beforeEach(() => {
  play = {
    listings: {
      'en-US': { language: 'en-US', title: 'Our Pot', shortDescription: 'Old short', fullDescription: 'Old\r\nfull', video: 'https://youtu.be/x' },
      'ja-JP': { language: 'ja-JP', title: 'JA', shortDescription: 'JA short', fullDescription: 'JA full' },
    },
    images: { 'en-US/phoneScreenshots': [image('old 1'), image('old 2')], 'en-US/icon': [image('icon')], 'ja-JP/phoneScreenshots': [image('ja')] },
    edits: {},
    log: [],
    inReview: false,
    fault: () => null,
  };
  if (dir) rmSync(dir, { recursive: true });
  dir = mkdtempSync(`${tmpdir()}/play-listing-test-`);
  cpSync(`${ROOT}/google-play`, `${dir}/google-play`, { recursive: true });
});

const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://fake');
  const answer = (status, json) => res.writeHead(status).end(JSON.stringify(json));
  const error = (status, name, message) => answer(status, { error: { code: status, status: name, message } });

  if (url.pathname === '/token') return answer(200, { access_token: TOKEN });
  if (url.pathname.startsWith('/picture/')) {
    const id = decodeURIComponent(url.pathname.slice(9));
    const found = Object.values(play.images).flat().find((i) => `${i.id}=s0` === id);
    play.log.push(`PICTURE ${id}`);
    return found && !play.fault('PICTURE', id) ? res.end(found.bytes) : res.writeHead(404).end();
  }
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return error(401, 'UNAUTHENTICATED', 'no token');
  const path = url.pathname.replace(/^(\/upload)?\/androidpublisher\/v3\/applications\/com\.ourpot\.app/, '');
  const name = `${req.method} ${path.replace(/^\/edits\/\d+/, 'EDIT')}`;
  play.log.push(`${name}${url.search}`);
  const fault = play.fault(name, play.log.filter((l) => l.startsWith(name)).length);
  if (fault?.body !== undefined) return res.end(fault.body); // a 200 with something else in it
  if (fault?.status) return error(fault.status, 'FAULT', `boom ${KEY.client_email} ${TOKEN}`);
  if (fault?.hang) {
    if (fault.commit) commit(path.match(/\d+/)[0]);
    return; // no answer
  }

  if (name === 'POST /edits') {
    const id = String(play.log.length);
    play.edits = { [id]: structuredClone({ listings: play.listings, images: play.images }) }; // ends any other edit
    return answer(200, { id });
  }
  const [, , id, action, language, type] = path.split(/[/:]/);
  const edit = play.edits[id];
  if (!edit) return error(400, 'FAILED_PRECONDITION', 'This edit is not valid.');
  const key = `${language}/${type}`;
  const show = (i) => ({ id: i.id, sha256: i.sha256, url: `https://play-lh.example/picture/${i.id}` });
  if (req.method === 'DELETE' && !action) return delete play.edits[id], res.writeHead(204).end();
  if (action === 'details') return answer(200, { defaultLanguage: 'en-US', contactEmail: 'private@example.com' });
  if (action === 'validate') return answer(200, { id });
  if (action === 'commit') {
    if (play.inReview && url.searchParams.get('changesInReviewBehavior') === 'ERROR_IF_IN_REVIEW') {
      return error(400, 'FAILED_PRECONDITION', 'You already have changes in review.');
    }
    commit(id);
    return answer(200, { id });
  }
  if (action === 'listings' && !language) return answer(200, { listings: Object.values(edit.listings) });
  if (action === 'listings' && !type) {
    if (req.method === 'PATCH') Object.assign(edit.listings[language], JSON.parse(body));
    return answer(200, edit.listings[language]);
  }
  if (req.method === 'DELETE') return (edit.images[key] = []), answer(200, {});
  if (req.method === 'POST') {
    const added = { id: `new-${edit.images[key].length}`, bytes: body, sha256: sha256(body) };
    if (!fault?.drop) edit.images[key].push(added);
    return answer(200, { image: show(added) });
  }
  return answer(200, edit.images[key]?.length ? { images: edit.images[key].map(show) } : {});
});
function commit(id) {
  if (!play.ignoreCommit) Object.assign(play, play.edits[id]);
  play.edits = {};
}
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true });
});

async function run(mode, expectedLive) {
  const env = {
    PATH: process.env.PATH,
    PACKAGE_NAME: 'com.ourpot.app',
    PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify(KEY),
    FAKE: `http://127.0.0.1:${server.address().port}`,
    GITHUB_REPOSITORY: 'owner/repo',
    GITHUB_SHA: 'abc123',
    GITHUB_OUTPUT: `${dir}/output`,
    GITHUB_STEP_SUMMARY: `${dir}/summary`,
    ...(expectedLive && { EXPECTED_LIVE: expectedLive }),
  };
  writeFileSync(env.GITHUB_OUTPUT, '');
  writeFileSync(env.GITHUB_STEP_SUMMARY, '');
  const child = spawn(process.execPath, ['--import', REDIRECT, SCRIPT, mode], { cwd: dir, env });
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (log += data));
  const code = await new Promise((resolve) => child.on('close', resolve));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  const shown = log.replace(/^::add-mask::.*$/gm, '') + summary;
  for (const secret of [KEY.client_email, KEY.private_key_id, KEY.client_id, TOKEN, 'PRIVATE KEY', 'private@example.com']) {
    assert.ok(!shown.includes(secret), `${secret} is in the output:\n${shown}`);
  }
  assert.deepEqual(Object.keys(play.edits), [], 'an edit was left open');
  return { code, log, summary, output: Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, 'utf8').split('\n').filter(Boolean).map((l) => l.split('='))) };
}

// Checks, then sends like the workflow does.
async function checkAndSend() {
  const { code, output } = await run('check');
  assert.equal(code, 0);
  play.log = [];
  return run('send', output.live);
}

// What Google Play has, with the fingerprints of the pictures instead of the bytes.
const now = () => ({
  listings: structuredClone(play.listings),
  images: Object.fromEntries(Object.entries(play.images).map(([k, list]) => [k, list.map((i) => i.sha256)])),
});
const writes = () => play.log.filter((l) => !/^(GET|PICTURE|POST \/edits|DELETE EDIT$)/.test(l));
const names = readdirSync(`${ROOT}/${FILES}/phone-screenshots`).sort();
const file = (name) => readFileSync(`${ROOT}/${FILES}/${name}`);

test('every What\'s new text is within Google\'s limit', () => {
  for (const name of readdirSync(`${ROOT}/google-play/whats-new`)) {
    assert.match(name, /^\d+\.\d+\.\d+\.txt$/);
    const length = [...readFileSync(`${ROOT}/google-play/whats-new/${name}`, 'utf8').trim()].length;
    assert.ok(length > 0 && length <= 500, `${name} has ${length} characters`);
  }
});

test('check shows the differences, saves everything and changes nothing', async () => {
  const before = now();
  const { code, summary, output } = await run('check');
  assert.equal(code, 0, summary);
  assert.deepEqual(writes(), []);
  assert.deepEqual(now(), before);
  assert.equal(output.differs, 'true');
  assert.match(summary, /Languages on Google Play: en-US \(default\), ja-JP\./);
  assert.match(summary, /^-Our Pot\n\+Our Pot: /m);
  assert.match(summary, /4 pictures \(4 of them the exact file/);
  assert.match(summary, new RegExp(`raw.githubusercontent.com/owner/repo/abc123/${FILES}/phone-screenshots/${names[0]}`));
  const saved = (name) => readFileSync(`${dir}/live-listing/${name}`, 'utf8');
  assert.equal(saved('en-US/full-description.txt'), 'Old\r\nfull');
  assert.equal(saved('en-US/video.txt'), 'https://youtu.be/x');
  assert.equal(saved('en-US/phone-screenshots/2.bin'), 'old 2');
  assert.equal(saved('en-US/icon/1.bin'), 'icon');
  assert.equal(saved('ja-JP/title.txt'), 'JA');
});

test('send replaces the texts and phone screenshots and nothing else', async () => {
  const before = now();
  const { code, summary } = await checkAndSend();
  assert.equal(code, 0, summary);
  assert.match(summary, /gave the same texts and pictures/);
  assert.deepEqual(writes(), [
    'PATCH EDIT/listings/en-US',
    'DELETE EDIT/listings/en-US/phoneScreenshots',
    ...names.map(() => 'POST EDIT/listings/en-US/phoneScreenshots?uploadType=media'),
    'POST EDIT:validate',
    'POST EDIT:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW',
  ]);
  assert.deepEqual(play.listings['en-US'], {
    ...before.listings['en-US'],
    title: file('title.txt').toString().trim(),
    shortDescription: file('short-description.txt').toString().trim(),
    fullDescription: file('full-description.txt').toString().trim(),
  });
  assert.deepEqual(now().images, { ...before.images, 'en-US/phoneScreenshots': names.map((n) => sha256(file(`phone-screenshots/${n}`))) });
  assert.deepEqual(play.listings['ja-JP'], before.listings['ja-JP']);

  const again = await run('check');
  assert.equal(again.output.differs, 'false');
  assert.match(again.summary, /There is nothing to send/);

  // A change of the texts alone leaves the pictures (and their alternative texts) alone.
  writeFileSync(`${dir}/${FILES}/title.txt`, 'Another title\n');
  const second = await checkAndSend();
  assert.equal(second.code, 0);
  assert.equal(play.listings['en-US'].title, 'Another title');
  assert.equal(writes().filter((l) => l.includes('phoneScreenshots')).length, 0);
});

test('the saved listing can be put back', async () => {
  play.images['en-US/phoneScreenshots'] = [names[1], names[0]].map((id) => {
    const bytes = file(`phone-screenshots/${id}`);
    return { id, bytes, sha256: sha256(bytes) };
  });
  const before = now();
  assert.equal((await checkAndSend()).code, 0);
  rmSync(`${dir}/${FILES}/phone-screenshots`, { recursive: true });
  for (const part of ['title.txt', 'short-description.txt', 'full-description.txt', 'phone-screenshots']) {
    cpSync(`${dir}/live-listing/en-US/${part}`, `${dir}/${FILES}/${part}`, { recursive: true });
  }
  rmSync(`${dir}/live-listing`, { recursive: true });
  assert.equal((await checkAndSend()).code, 0);
  assert.equal(play.listings['en-US'].title, 'Our Pot');
  assert.deepEqual(now().images, before.images);
});

const step = (wanted, nth, what) => (name, n) => (name === wanted && n === nth ? what : null);
const pictures = 'EDIT/listings/en-US/phoneScreenshots';
for (const [title, fault] of [
  ['the edit cannot be opened', step('POST /edits', 1, { status: 403 })],
  ['the texts are refused', step('PATCH EDIT/listings/en-US', 1, { status: 400 })],
  ['the old pictures cannot be removed', step(`DELETE ${pictures}`, 1, { status: 500 })],
  ['the third picture is refused', step(`POST ${pictures}`, 3, { status: 503 })],
  ['the third picture gets no answer', step(`POST ${pictures}`, 3, { hang: true })],
  ['a picture is lost without an error', step(`POST ${pictures}`, 2, { drop: true })],
  ['validation fails', step('POST EDIT:validate', 1, { status: 400 })],
  ['the commit is refused', step('POST EDIT:commit', 1, { status: 403 })],
]) {
  test(`send changes nothing if ${title}`, async () => {
    const { output } = await run('check');
    const before = now();
    play.log = [];
    play.fault = fault;
    const { code, summary } = await run('send', output.live);
    assert.equal(code, 1);
    assert.match(summary, /\*\*Failed:\*\* .*Nothing was changed on Google Play\.$/m);
    assert.deepEqual(now(), before);
  });
}

test('send changes nothing while Google reviews something else', async () => {
  play.inReview = true;
  const before = now();
  const { code, summary } = await checkAndSend();
  assert.equal(code, 1);
  assert.match(summary, /already have changes in review\. Nothing was changed/);
  assert.deepEqual(now(), before);
});

test('send stops if the listing changed after the check', async () => {
  const { output } = await run('check');
  play.listings['en-US'].title = 'Typed in Play Console';
  play.log = [];
  const { code, summary } = await run('send', output.live);
  assert.equal(code, 1);
  assert.match(summary, /no longer the one that the check/);
  assert.deepEqual(writes(), []);
  assert.equal((await run('send')).code, 1, 'without the output of a check');
});

test('a commit without an answer is cleared up by reading back', async () => {
  play.fault = step('POST EDIT:commit', 1, { hang: true, commit: true });
  const went = await checkAndSend();
  assert.equal(went.code, 0, went.summary);
  assert.match(went.summary, /gave the same texts/);

  writeFileSync(`${dir}/${FILES}/title.txt`, 'Another title\n');
  play.fault = step('POST EDIT:commit', 1, { hang: true });
  const lost = await checkAndSend();
  assert.equal(lost.code, 1);
  assert.match(lost.summary, /did not answer the commit clearly .* does not have the new listing/);
  assert.doesNotMatch(lost.summary, /Nothing was changed/);
});

test('send says so if the result cannot be read back or is still the old one', async () => {
  play.fault = step('POST /edits', 2, { status: 503 });
  const unread = await checkAndSend();
  assert.equal(unread.code, 1);
  assert.match(unread.summary, /The change was committed, but reading it back failed/);

  writeFileSync(`${dir}/${FILES}/title.txt`, 'Another title\n');
  play.fault = () => null;
  play.ignoreCommit = true;
  const old = await checkAndSend();
  assert.equal(old.code, 0);
  assert.match(old.log, /::warning::Google accepted the new listing but still returns the old one/);
});

test('check fails if something could not be saved, or the language is missing', async () => {
  play.fault = (name, id) => name === 'PICTURE' && id.startsWith('icon');
  const unsaved = await run('check');
  assert.equal(unsaved.code, 1);
  assert.match(unsaved.summary, /Picture 1 of icon \(en-US\): HTTP 404/);
  assert.deepEqual(unsaved.output, {});

  play.fault = () => null;
  play.listings = { 'en-GB': { ...play.listings['en-US'], language: 'en-GB' } };
  const other = await run('check');
  assert.equal(other.code, 1);
  assert.match(other.summary, /has no en-US listing \(it has: en-GB\)/);
  assert.ok(existsSync(`${dir}/live-listing/en-GB/title.txt`));
  assert.deepEqual(other.output, {});
});

test('check fails if the list of old phone screenshots came back empty or cut', async () => {
  for (const body of ['', '{}', '{"images": [{"id": "ol']) {
    play.log = [];
    play.fault = step(`GET ${pictures}`, 1, { body });
    const { code, summary, output } = await run('check');
    assert.equal(code, 1, `the check passed after the answer '${body}'`);
    assert.match(summary, /nothing may be sent\. The phone screenshots were not all saved\./);
    assert.deepEqual(output, {}); // without these the workflow does not go on to send
  }
});

test('files over Google\'s limits stop the run before anything is opened', async () => {
  const png = file(`phone-screenshots/${names[0]}`);
  const changed = (at, value) => { const copy = Buffer.from(png); copy.writeUInt8(value, at); return copy; };
  for (const [name, content, message] of [
    ['title.txt', 'x'.repeat(31), /title\.txt has 31 characters, Google allows 30/],
    ['title.txt', 'two\nlines', /must be one line/],
    ['short-description.txt', ' \n', /short-description\.txt is missing or empty/],
    ['full-description.txt', '•'.repeat(4001), /has 4001 characters, Google allows 4000/],
    [`phone-screenshots/${names[0]}`, changed(25, 6), /not a JPEG or a 24-bit PNG/],
    [`phone-screenshots/${names[0]}`, changed(18, 20), /sides of 320 to 3840/],
    [`phone-screenshots/${names[0]}`, changed(22, 12), /at most 2\.3 times/],
    ['phone-screenshots/9.txt', 'hello', /9\.txt is not a JPEG/],
  ]) {
    const path = `${dir}/${FILES}/${name}`;
    const original = existsSync(path) && readFileSync(path);
    writeFileSync(path, content);
    const { code, summary } = await run('check');
    assert.equal(code, 1);
    assert.match(summary, message);
    if (original) writeFileSync(path, original);
    else rmSync(path);
  }
  assert.deepEqual(play.log, []);
});
