// Read-only report of what Google Play has for one app, run by
// .github/workflows/play-status.yml (see docs/RELEASING.md).
//
// It opens an edit only to read from it and always deletes it again: it never
// commits an edit and never changes anything on Play. A call that fails (for
// example for lack of permission) is reported and the rest still run.
import { PACKAGE, call, connect, report, table, warn } from './play-api.mjs';

await connect(`Google Play status for ${PACKAGE}`);

const errors = [];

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

function note(callName, e) {
  errors.push([callName, e.message]);
  warn(callName, e.message);
}
