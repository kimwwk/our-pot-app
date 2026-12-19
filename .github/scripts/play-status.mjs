// Read-only report of what Google Play has for one app, run by
// .github/workflows/play-status.yml (see docs/RELEASING.md).
//
// It opens an edit only to read from it and always deletes it again: it never
// commits an edit and never changes anything on Play. A call that fails (for
// example for lack of permission) is reported and the rest still run.
//
// The service account key comes in PLAY_SERVICE_ACCOUNT_JSON and is never
// printed or written to disk. This repo's run logs are public, so the output
// is also scrubbed of the access token and of anything that identifies the
// service account or its Cloud project.
import { createSign } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const PACKAGE = process.env.PACKAGE_NAME;

let key;
let token = null;
try {
  key = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON ?? '');
} catch {
  // JSON.parse errors quote the input, so never show them.
  fail('PLAY_SERVICE_ACCOUNT_JSON is missing or is not valid JSON.');
}
delete process.env.PLAY_SERVICE_ACCOUNT_JSON;
if (!key?.client_email || !key?.private_key) {
  fail('PLAY_SERVICE_ACCOUNT_JSON has no client_email or private_key.');
}
// project_id is only scrubbed, not masked: a mask would also hide it inside
// the package name (e.g. "ourpot" in com.ourpot.app) everywhere in the log.
for (const value of [key.client_email, key.private_key_id, key.client_id]) {
  if (value) console.log(`::add-mask::${value}`);
}

const errors = [];
token = await getToken();
console.log(`::add-mask::${token}`);
const auth = { authorization: `Bearer ${token}` };

// edits.insert, edits.tracks.list, edits.testers.get, edits.delete
let tracks = null;
const testers = [];
let editId = null;
let editDeleted = false;
try {
  editId = (await call('POST', '/edits', {})).id;
} catch (e) {
  note('edits.insert', e);
}
if (editId) {
  try {
    try {
      tracks = (await call('GET', `/edits/${editId}/tracks`)).tracks ?? [];
    } catch (e) {
      note('edits.tracks.list', e);
    }
    for (const t of tracks ?? []) {
      if (/(^|:)production$/.test(t.track)) continue;
      try {
        const groups = (await call('GET', `/edits/${editId}/testers/${encodeURIComponent(t.track)}`)).googleGroups ?? [];
        // Addresses are left out: the run log is public.
        testers.push([t.track, `${groups.length} Google Group${groups.length === 1 ? '' : 's'}`]);
      } catch (e) {
        testers.push([t.track, `error: ${e.message}`]);
        warn('edits.testers.get', `${t.track}: ${e.message}`);
      }
    }
  } finally {
    try {
      await call('DELETE', `/edits/${editId}`);
      editDeleted = true;
    } catch (e) {
      note('edits.delete', e);
    }
  }
}

// applications.tracks.releases.list (no edit needed): the review state.
const trackNames = tracks?.map((t) => t.track) ?? ['internal', 'alpha', 'beta', 'production'];
const reviews = [];
let reviewsRead = false;
for (const name of trackNames) {
  try {
    const releases = (await call('GET', `/tracks/${encodeURIComponent(name)}/releases`)).releases ?? [];
    reviewsRead = true;
    if (releases.length === 0) reviews.push([name, '(none)', '', '']);
    for (const r of releases) {
      reviews.push([
        name,
        r.releaseName ?? '',
        (r.activeArtifacts ?? []).map((a) => a.versionCode).join(', '),
        (r.releaseLifecycleState ?? '').replace(/^RELEASE_LIFECYCLE_STATE_/, ''),
      ]);
    }
  } catch (e) {
    reviews.push([name, '', '', `error: ${e.message}`]);
    warn('tracks.releases.list', `${name}: ${e.message}`);
  }
}

// Report
const releaseRows = [];
for (const t of tracks ?? []) {
  if (!t.releases?.length) releaseRows.push([t.track, '(no releases)', '', '', '', '']);
  for (const r of t.releases ?? []) {
    releaseRows.push([
      t.track,
      r.name ?? '',
      (r.versionCodes ?? []).join(', '),
      r.status ?? '',
      r.userFraction ?? '-',
      (r.releaseNotes ?? []).map((n) => n.language).join(', ') || '-',
    ]);
  }
}

const editLine = !editId
  ? 'No edit could be opened, so tracks and testers were not read.'
  : editDeleted
    ? 'Read through a temporary edit, which was deleted afterwards. Nothing was committed or changed.'
    : 'Read through a temporary edit. **Deleting it failed**; it was not committed and expires on its own.';
const lines = [
  `## Google Play status for ${PACKAGE}`,
  '',
  `Read at ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC. ${editLine}`,
  '',
  '### Tracks (edits.tracks.list)',
  '',
  tracks
    ? table(['Track', 'Release', 'versionCodes', 'Status', 'userFraction', 'Release notes'], releaseRows)
    : '_Not read, see Errors._',
  '',
  '### Review state (tracks.releases.list)',
  '',
  table(['Track', 'Release', 'versionCodes', 'State'], reviews),
  '',
  '### Testers (edits.testers.get)',
  '',
  testers.length
    ? table(['Track', 'Result'], testers)
    : '_No testing tracks read._',
  '',
  'Play returns only Google Groups here; email-list testers (the usual setup for internal testing) are visible in Play Console only.',
];
if (errors.length) {
  lines.push('', '### Errors', '', table(['Call', 'Error'], errors));
}
report(lines.join('\n'));
// The run fails only if nothing at all could be read; every error is reported above.
process.exit(tracks || reviewsRead ? 0 : 1);

async function getToken() {
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
    iss: key.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 600,
  })}`;
  let signature;
  try {
    signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');
  } catch {
    fail('Could not sign with the private_key in PLAY_SERVICE_ACCOUNT_JSON.');
  }
  try {
    const body = await request(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }),
    });
    if (body.access_token) return body.access_token;
  } catch (e) {
    fail(`Could not get an access token from Google: ${e.message}`);
  }
  fail('Google returned no access token.');
}

function call(method, path, json) {
  return request(`${API}/applications/${encodeURIComponent(PACKAGE)}${path}`, {
    method,
    headers: json ? { ...auth, 'content-type': 'application/json' } : auth,
    body: json ? JSON.stringify(json) : undefined,
  });
}

async function request(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    const err = body.error;
    const detail =
      err && typeof err === 'object'
        ? [err.status, err.message].filter(Boolean).join(': ')
        : [err, body.error_description].filter(Boolean).join(': ') || (body.raw ?? text);
    throw new Error(clean(`HTTP ${res.status} ${detail}`).slice(0, 400));
  }
  return body;
}

function note(callName, e) {
  errors.push([callName, e.message]);
  warn(callName, e.message);
}

function warn(callName, message) {
  console.log(`::warning title=${callName} failed::${forCommand(message)}`);
}

// Workflow commands treat % and line breaks specially.
function forCommand(text) {
  return clean(text).replace(/%/g, '%25');
}

function table(headers, rows) {
  const all = [headers, ...rows].map((r) => r.map((c) => cell(c)));
  const widths = headers.map((_, i) => Math.max(3, ...all.map((r) => r[i].length)));
  const line = (r) => `| ${r.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  return [line(all[0]), `|${widths.map((w) => '-'.repeat(w + 2)).join('|')}|`, ...all.slice(1).map(line)].join('\n');
}

function cell(value) {
  return clean(String(value ?? '')).replace(/\|/g, '\\|');
}

// Removes the token and anything identifying the key or its Cloud project, in
// case Google echoes them in an error. The package name is left whole.
function clean(text) {
  const out = String(text).replace(/\s+/g, ' ').trim();
  return PACKAGE ? out.split(PACKAGE).map(scrub).join(PACKAGE) : scrub(out);
}

function scrub(text) {
  let out = text;
  for (const [secret, label] of [
    [token, '[token]'],
    [key?.client_email, '[service account]'],
    [key?.private_key_id, '[key id]'],
    [key?.client_id, '[client id]'],
    [key?.project_id, '[project]'],
  ]) {
    if (secret) out = out.split(String(secret)).join(label);
  }
  return out
    .replace(/(projects?[/=: ]+)\d{6,}/gi, '$1[project number]')
    .replace(/-----BEGIN [^-]*-----.*?-----END [^-]*-----/g, '[private key]');
}

function report(markdown) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

function fail(message) {
  console.log(`::error::${forCommand(message)}`);
  report(`## Google Play status for ${PACKAGE}\n\n**Failed:** ${clean(message)}`);
  process.exit(1);
}
