// Read-only report of what Google Play has for one app, run by
// .github/workflows/play-status.yml (see docs/RELEASING.md).
//
// It opens an edit only to read from it and always deletes it again: it never
// commits an edit and never changes anything on Play. A call that fails (for
// example for lack of permission) is reported and the rest still run.
//
// The service account key comes in PLAY_SERVICE_ACCOUNT_JSON and is never
// printed or written to disk. This repo's run logs are public, so the output
// is also scrubbed of the account's email and key id.
import { createSign } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const PACKAGE = process.env.PACKAGE_NAME;

let key;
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
for (const value of [key.client_email, key.private_key_id]) {
  if (value) console.log(`::add-mask::${value}`);
}

const errors = [];
const token = await getToken();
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
for (const name of trackNames) {
  try {
    const releases = (await call('GET', `/tracks/${encodeURIComponent(name)}/releases`)).releases ?? [];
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
// The run fails only if the tracks could not be read; every error is reported above.
process.exit(tracks ? 0 : 1);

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
    return body.access_token;
  } catch (e) {
    fail(`Could not get an access token from Google: ${e.message}`);
  }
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
  console.log(`::warning title=${callName} failed::${forCommand(e.message)}`);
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

// Removes anything identifying the key, in case Google echoes it in an error.
function clean(text) {
  let out = String(text).replace(/\s+/g, ' ').trim();
  for (const [secret, label] of [
    [key?.client_email, '[service account]'],
    [key?.private_key_id, '[key id]'],
  ]) {
    if (secret) out = out.split(secret).join(label);
  }
  return out.replace(/-----BEGIN [^-]*-----.*?-----END [^-]*-----/g, '[private key]');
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
