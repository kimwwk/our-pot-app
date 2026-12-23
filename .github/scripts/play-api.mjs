// What play-status.mjs and play-listing.mjs share: signing in to the Google
// Play Developer API, calling it, and writing the report.
//
// The service account key comes in PLAY_SERVICE_ACCOUNT_JSON and is never
// printed or written to disk. This repo's run logs are public, so the output
// is also scrubbed of the access token and of anything that identifies the
// service account or its Cloud project.
import { createSign } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const HOST = 'https://androidpublisher.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
export const PACKAGE = process.env.PACKAGE_NAME;

let key;
let token = null;
let heading = '';

// Reads the key and gets an access token. `title` heads the report if the run
// fails, here or later.
export async function connect(title) {
  heading = title;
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
  token = await getToken();
  console.log(`::add-mask::${token}`);
}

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

export function call(method, path, json, timeout) {
  return send(`${HOST}/androidpublisher/v3`, method, path, json && JSON.stringify(json), 'application/json', timeout);
}

export function upload(path, bytes, contentType) {
  return send(`${HOST}/upload/androidpublisher/v3`, 'POST', `${path}?uploadType=media`, bytes, contentType);
}

function send(root, method, path, body, contentType, timeout) {
  const auth = { authorization: `Bearer ${token}` };
  return request(
    `${root}/applications/${encodeURIComponent(PACKAGE)}${path}`,
    { method, headers: body ? { ...auth, 'content-type': contentType } : auth, body },
    timeout,
  );
}

// An error carries `status` if Google answered, and none if it did not.
async function request(url, init, timeout = 30_000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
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
    const error = new Error(clean(`HTTP ${res.status} ${detail}`).slice(0, 400));
    error.status = res.status;
    throw error;
  }
  return body;
}

export function warn(callName, message) {
  console.log(`::warning title=${callName} failed::${forCommand(message)}`);
}

// Workflow commands treat % and line breaks specially.
function forCommand(text) {
  return clean(text).replace(/%/g, '%25');
}

export function table(headers, rows) {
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

export function report(markdown) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

export function fail(message) {
  console.log(`::error::${forCommand(message)}`);
  report(`## ${heading}\n\n**Failed:** ${clean(message)}`);
  process.exit(1);
}
