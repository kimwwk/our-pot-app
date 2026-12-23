// Compares the Google Play store listing with google-play/listing, or sends
// those files to Google Play. Run by .github/workflows/play-listing.yml (see
// docs/RELEASING.md).
//
//   check  Read-only. Shows the differences and saves everything the listing
//          has now in live-listing/, laid out like google-play/listing. It
//          opens an edit only to read and always deletes it.
//   send   Replaces the title, the two descriptions and the phone screenshots
//          of one language, and nothing else. All of it happens in one edit,
//          which is committed only after Google Play returned every part as it
//          is in the files. EXPECTED_LIVE is the `live` output of the check:
//          send stops if the listing is no longer the one that was saved.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { call, connect, fail, report, table, upload, warn } from './play-api.mjs';

const FOLDER = 'google-play/listing';
const SAVED = 'live-listing';
const PICTURES = 'phone-screenshots';
// Google's limits: https://support.google.com/googleplay/android-developer/answer/9859152
const TEXTS = [
  { file: 'title.txt', field: 'title', name: 'Title', max: 30, oneLine: true },
  { file: 'short-description.txt', field: 'shortDescription', name: 'Short description', max: 80, oneLine: true },
  { file: 'full-description.txt', field: 'fullDescription', name: 'Full description', max: 4000 },
];
const IMAGE_TYPES = [
  'phoneScreenshots',
  'sevenInchScreenshots',
  'tenInchScreenshots',
  'tvScreenshots',
  'wearScreenshots',
  'icon',
  'featureGraphic',
  'tvBanner',
];

const mode = process.argv[2];
if (mode !== 'check' && mode !== 'send') throw new Error('Usage: play-listing.mjs check|send');
await connect(`Google Play listing: ${mode}`);
const languages = existsSync(FOLDER) ? readdirSync(FOLDER) : [];
if (languages.length !== 1) fail(`${FOLDER} must have exactly one folder, named after the language of the listing.`);
const [language] = languages;
const wanted = readFiles();
await (mode === 'check' ? check() : send());

// The files, checked against Google's limits before anything is opened on Play.
function readFiles() {
  const problems = [];
  const texts = {};
  for (const { file, field, max, oneLine } of TEXTS) {
    const path = `${FOLDER}/${language}/${file}`;
    const text = existsSync(path) ? normalize(readFileSync(path, 'utf8')) : '';
    if (!text) problems.push(`${file} is missing or empty.`);
    if (count(text) > max) problems.push(`${file} has ${count(text)} characters, Google allows ${max}.`);
    if (oneLine && text.includes('\n')) problems.push(`${file} must be one line.`);
    texts[field] = text;
  }
  // https://support.google.com/googleplay/android-developer/answer/9866151
  const folder = `${FOLDER}/${language}/${PICTURES}`;
  const names = existsSync(folder) ? readdirSync(folder).sort() : [];
  if (names.length < 2 || names.length > 8) problems.push(`${PICTURES} has ${names.length} files, Google wants 2 to 8.`);
  const pictures = names.map((name) => {
    const bytes = readFileSync(`${folder}/${name}`);
    const image = inspect(bytes);
    const [short, long] = [image.width, image.height].sort((a, b) => a - b);
    if (!image.allowed) problems.push(`${name} is not a JPEG or a 24-bit PNG without transparency.`);
    else if (short < 320 || long > 3840) problems.push(`${name} is ${image.width} x ${image.height}, Google allows sides of 320 to 3840.`);
    else if (long > short * 2.3) problems.push(`${name} is ${image.width} x ${image.height}, Google allows a long side of at most 2.3 times the short one.`);
    if (bytes.length > 8_000_000) problems.push(`${name} is larger than 8 MB.`);
    return { name, bytes, type: image.type, sha256: sha256(bytes) };
  });
  if (problems.length) fail(`The files in ${FOLDER}/${language} cannot go to Google Play. ${problems.join(' ')} Nothing was changed on Google Play.`);
  return { texts, pictures };
}

async function check() {
  let live;
  let saved;
  let listings;
  let defaultLanguage;
  try {
    await inEdit(async (edit) => {
      listings = (await step('Reading the listings', call('GET', `${edit.path}/listings`))).listings ?? [];
      ({ defaultLanguage } = await step('Reading the default language', call('GET', `${edit.path}/details`)));
      saved = await saveAll(edit, listings);
      if (listings.some((l) => l.language === language)) live = await readListing(edit);
    });
  } catch (e) {
    fail(e.message);
  }
  // An empty or cut answer looks like "no pictures", so compare with the second time the list was read.
  if (live && saved.phoneScreenshots !== live.pictures.length) saved.errors.push('The phone screenshots were not all saved.');
  const found = listings.map((l) => l.language + (l.language === defaultLanguage ? ' (default)' : '')).join(', ') || 'none';
  const lines = [
    `## Google Play listing: check`,
    '',
    `Read at ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC. Nothing was changed on Google Play.`,
    '',
    `- Languages on Google Play: ${found}. Language of the files: ${language}.`,
    `- Saved from Google Play: ${saved.texts} texts and ${saved.pictures} pictures (${saved.exact} of them the exact file that was uploaded), in the artifact \`${SAVED}\` of this run.`,
    '',
  ];
  if (live) lines.push(...describe(live));
  report(lines.join('\n'));
  if (saved.errors.length) fail(`Not everything could be saved, so nothing may be sent. ${saved.errors.join(' ')}`);
  if (!live) fail(`Google Play has no ${language} listing (it has: ${found}). Rename the folder in ${FOLDER} to the language of the listing.`);
  output('live', fingerprint(live));
  output('differs', differences(live).length > 0);
}

// The differences between the live listing and the files, as Markdown.
function describe(live) {
  const different = differences(live);
  const result = (name) => (different.includes(name) ? 'different' : 'same');
  const lines = [
    table(
      ['Part', 'On Google Play', 'In the files', "Google's limit", 'Result'],
      [
        ...TEXTS.map(({ field, name, max }) => [
          name,
          `${count(live.texts[field])} characters`,
          `${count(wanted.texts[field])} characters`,
          max,
          result(name),
        ]),
        ['Phone screenshots', live.pictures.length, wanted.pictures.length, '2 to 8', result('Phone screenshots')],
      ],
    ),
    '',
  ];
  if (!different.length) lines.push('The listing on Google Play is the same as the files. There is nothing to send.');
  for (const { field, name } of TEXTS.filter((t) => different.includes(t.name))) {
    const diff = compare(live.texts[field], wanted.texts[field]);
    lines.push(`### ${name}`, '', '`-` is on Google Play now, `+` is in the files.', '', '~~~~diff', diff, '~~~~', '');
  }
  if (different.includes('Phone screenshots')) {
    const { GITHUB_REPOSITORY: repo, GITHUB_SHA: commit } = process.env;
    const row = (urls) => urls.map((url) => `<img src="${url}" width="110">`).join(' ');
    lines.push(
      '### Phone screenshots',
      '',
      'On Google Play now:',
      '',
      row(live.pictures.map((p) => `${p.url}=w220`)),
      '',
      'In the files:',
      '',
      row(wanted.pictures.map((p) => `https://raw.githubusercontent.com/${repo}/${commit}/${FOLDER}/${language}/${PICTURES}/${p.name}`)),
    );
  }
  return lines;
}

function compare(live, file) {
  const folder = mkdtempSync(`${tmpdir()}/play-listing-`);
  writeFileSync(`${folder}/live`, `${live}\n`);
  writeFileSync(`${folder}/file`, `${file}\n`);
  const options = ['diff', '--no-index', '--no-color', '-U9999', `${folder}/live`, `${folder}/file`];
  const { stdout } = spawnSync('git', options, { encoding: 'utf8', timeout: 30_000 });
  rmSync(folder, { recursive: true });
  return stdout.replace(/^[^]*?\n@@.*\n/, '').trimEnd();
}

// Saves the texts and pictures of every language, so that a change can be undone.
async function saveAll(edit, listings) {
  const saved = { texts: 0, pictures: 0, exact: 0, errors: [] };
  for (const listing of listings) {
    const folder = `${SAVED}/${listing.language}`;
    mkdirSync(folder, { recursive: true });
    for (const { file, field } of [...TEXTS, { file: 'video.txt', field: 'video' }]) {
      if (!listing[field] && field === 'video') continue;
      writeFileSync(`${folder}/${file}`, listing[field] ?? '');
      saved.texts += 1;
    }
    for (const type of IMAGE_TYPES) {
      const images = (await step(`Listing the ${type}`, call('GET', `${edit.path}/listings/${listing.language}/${type}`))).images ?? [];
      if (listing.language === language && type === 'phoneScreenshots') saved.phoneScreenshots = images.length;
      const target = `${folder}/${type.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
      for (const [i, image] of images.entries()) {
        try {
          // "=s0" asks for the full size; without it Google sends a small preview.
          const res = await fetch(`${image.url}=s0`, { signal: AbortSignal.timeout(30_000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const bytes = Buffer.from(await res.arrayBuffer());
          mkdirSync(target, { recursive: true });
          writeFileSync(`${target}/${i + 1}.${inspect(bytes).extension}`, bytes);
          saved.pictures += 1;
          if (sha256(bytes) === image.sha256) saved.exact += 1;
        } catch (e) {
          saved.errors.push(`Picture ${i + 1} of ${type} (${listing.language}): ${e.message}.`);
        }
      }
    }
  }
  return saved;
}

async function send() {
  let before;
  let unclear = null; // set if Google did not answer the commit clearly
  let newPictures = false;
  try {
    await inEdit(async (edit) => {
      before = await readListing(edit);
      if (fingerprint(before) !== process.env.EXPECTED_LIVE) {
        throw new Error('The listing on Google Play is no longer the one that the check of this run showed and saved. Start the workflow again.');
      }
      const listing = `${edit.path}/listings/${language}`;
      // PATCH, not PUT: the video and anything else in the listing stay as they are.
      await step('Writing the texts', call('PATCH', listing, wanted.texts));
      // Pictures that are already right stay, with the alternative texts typed in Play Console.
      newPictures = differences(before).includes('Phone screenshots');
      if (newPictures) {
        await step('Removing the old pictures', call('DELETE', `${listing}/phoneScreenshots`));
        for (const { name, bytes, type } of wanted.pictures) {
          await step(`Uploading ${name}`, upload(`${listing}/phoneScreenshots`, bytes, type));
        }
      }
      const wrong = differences(await readListing(edit));
      if (wrong.length) throw new Error(`Google Play did not store these as they are in the files: ${wrong.join(', ')}.`);
      await step('Validating', call('POST', `${edit.path}:validate`));
      try {
        // Google's default is to cancel a review that is in progress, for
        // example of a release. This makes the commit fail instead.
        await call('POST', `${edit.path}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`, undefined, 120_000);
      } catch (e) {
        if (e.status && e.status < 500) throw new Error(`Committing: ${e.message}`);
        unclear = e.message;
      }
      edit.committed = true;
    });
  } catch (e) {
    fail(`${e.message.replace(/\.$/, '')}. Nothing was changed on Google Play.`);
  }

  const advice = 'Run this workflow in check mode to see what Google Play has before you send again.';
  let after;
  try {
    after = await inEdit(readListing);
  } catch (e) {
    fail(`${unclear ? `It is not known if the change went through (${unclear})` : 'The change was committed'}, but reading it back failed: ${e.message}. ${advice}`);
  }
  const wrong = differences(after);
  const old = fingerprint(after) === fingerprint(before);
  if (wrong.length && unclear) fail(`Google did not answer the commit clearly (${unclear}), and Google Play does not have the new listing. ${advice}`);
  if (wrong.length && !old) fail(`The change was committed, but Google Play now has something else for: ${wrong.join(', ')}. ${advice}`);
  if (wrong.length) console.log('::warning::Google accepted the new listing but still returns the old one. Run this workflow in check mode later.');

  report(
    [
      '## Google Play listing: sent',
      '',
      wrong.length
        ? 'Google accepted the new listing, but still returns the old one. Run this workflow in check mode later to see if it has changed.'
        : 'Google accepted the new listing, and reading it back gave the same texts and pictures as the files.',
      '',
      table(
        ['Part', 'Before', 'Sent'],
        [
          ...TEXTS.map(({ field, name }) => [name, `${count(before.texts[field])} characters`, `${count(wanted.texts[field])} characters`]),
          ['Phone screenshots', before.pictures.length, newPictures ? wanted.pictures.length : 'not changed'],
        ],
      ),
      '',
      '- People see it after Google has reviewed it. If managed publishing is on, someone must also click Publish in Play Console.',
      ...(newPictures ? ['- The new pictures have no alternative texts yet. They can only be typed in Play Console.'] : []),
      `- The listing from before is in the artifact \`${SAVED}\` of this run.`,
    ].join('\n'),
  );
}

// Runs `work` in a new edit, and deletes the edit afterwards unless `work` committed it.
async function inEdit(work) {
  const edit = { path: `/edits/${(await step('Opening an edit', call('POST', '/edits', {}))).id}` };
  try {
    return await work(edit);
  } finally {
    if (!edit.committed) {
      await call('DELETE', edit.path).catch((e) => warn('edits.delete', `${e.message}. The edit was not committed and expires on its own.`));
    }
  }
}

// The parts of the listing that this script can change.
async function readListing(edit) {
  const path = `${edit.path}/listings/${language}`;
  const listing = await step('Reading the texts', call('GET', path));
  const { images = [] } = await step('Reading the pictures', call('GET', `${path}/phoneScreenshots`));
  return {
    texts: Object.fromEntries(TEXTS.map(({ field }) => [field, normalize(listing[field] ?? '')])),
    pictures: images,
  };
}

function differences(listing) {
  const different = TEXTS.filter(({ field }) => listing.texts[field] !== wanted.texts[field]).map(({ name }) => name);
  const order = (pictures) => pictures.map((p) => p.sha256).join();
  return order(listing.pictures) === order(wanted.pictures) ? different : [...different, 'Phone screenshots'];
}

function fingerprint({ texts, pictures }) {
  return sha256(JSON.stringify([TEXTS.map(({ field }) => texts[field]), pictures.map((p) => p.sha256)]));
}

// What a picture file is, read from its first bytes.
function inspect(bytes) {
  if (bytes.length > 25 && bytes.toString('latin1', 1, 4) === 'PNG') {
    return {
      type: 'image/png',
      extension: 'png',
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
      allowed: bytes[24] === 8 && bytes[25] === 2, // 8 bits each of red, green and blue, no alpha
    };
  }
  if (bytes.length > 3 && bytes.readUInt16BE(0) === 0xffd8) {
    // Walk the segments to the one with the size (SOF: C0-CF, except C4, C8 and CC).
    for (let i = 2; i + 9 < bytes.length; i += 2 + bytes.readUInt16BE(i + 2)) {
      if (bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(bytes[i + 1])) {
        return { type: 'image/jpeg', extension: 'jpg', width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5), allowed: true };
      }
    }
  }
  return { extension: 'bin', allowed: false };
}

async function step(name, work) {
  try {
    return await work;
  } catch (e) {
    throw new Error(`${name}: ${e.message}`);
  }
}

function normalize(text) {
  return text.replace(/\r\n?/g, '\n').trim();
}

function count(text) {
  return [...text].length;
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}
