// Trusted inputs: comparison, PR identity, chronological GitHub REST reviews
// and UTC date. The proposed ledger is data, never an authorization source.
import { isDeepStrictEqual as equal } from 'node:util';

const text = value => typeof value === 'string' && value.trim() !== '';
const sha = value => text(value) && /^[0-9a-f]{40}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const changes = value => Array.isArray(value) && value.every(f => object(f) && Object.keys(f).length);
function date(value) {
  return text(value) && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

function approval(reviews, author, base, head, reason) {
  const marker = 'Pointliner ratchet: ' + base + ' ' + head;
  const instructions = ' Re-run the trusted workflow after review. Exact review body: ' + marker;
  if (!text(author) || !Array.isArray(reviews))
    throw new Error(reason + ' Missing GitHub review evidence. Request independent approval.' + instructions);
  const latest = new Map();
  for (const review of reviews) {
    if (review?.state === 'COMMENTED' || review?.state === 'PENDING') continue;
    if (!text(review?.user?.login) || !['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state))
      throw new Error('Invalid GitHub review evidence');
    latest.set(review.user.login.toLowerCase(), review);
  }

  for (const [login, review] of latest) {
    if (login !== author.toLowerCase() && review.user.type === 'User'
        && ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(review.author_association)
        && review.state === 'APPROVED' && review.commit_id === head
        && text(review.body) && review.body.trim() === marker) return login;
  }
  throw new Error(reason + ' Independent GitHub approval required.' + instructions);
}

function validate(record, index) {
  const invalid = () => { throw new Error('Invalid ratchet decision ' + index); };
  if (!object(record) || !sha(record.base) || !text(record.rationale)) invalid();
  const keys = ['base', 'rationale'];
  if (Object.hasOwn(record, 'resolves')) {
    keys.push('resolves');
    if (!Number.isSafeInteger(record.resolves) || record.resolves < 1) invalid();
  } else {
    keys.push('findings', 'alternatives', 'intent');
    if (!changes(record.findings) || !record.findings.length || !text(record.alternatives)) invalid();
    if (record.intent === 'temporary') {
      keys.push('expires', 'followUp');
      if (!date(record.expires) || !text(record.followUp) || !/^#[1-9]\d*$/.test(record.followUp)) invalid();
    } else if (record.intent !== 'permanent') invalid();
  }
  if (!equal(Object.keys(record).sort(), keys.sort())) invalid();
}

export function authorize({ base, head, author, reviews, findings, previous, proposed, today, protectedFiles }) {
  if (!sha(base) || !sha(head) || !date(today) || !changes(findings)
      || !Array.isArray(protectedFiles) || !protectedFiles.every(text)
      || !Array.isArray(previous) || !Array.isArray(proposed))
    throw new Error('Invalid ratchet comparison or ledger');
  if (!equal(previous, proposed.slice(0, previous.length)))
    throw new Error('Ratchet decisions are append-only; resolve temporary debt in a new record');

  const open = new Map();
  let covered = false;
  for (const [i, record] of proposed.entries()) {
    validate(record, i + 1);
    const added = i >= previous.length;
    if (added && record.base !== base) throw new Error('New decision must name the current base ' + base);
    if (record.resolves) {
      if ((added && record.resolves > previous.length) || !open.delete(record.resolves))
        throw new Error('Can only resolve outstanding base debt: ' + record.resolves);
    } else {
      if (added) {
        if (covered || !equal(record.findings, findings))
          throw new Error('Append one decision for exactly the current findings');
        covered = true;
      }
      if (record.intent === 'temporary') open.set(i + 1, record);
    }
  }

  const notes = [];
  const expired = [];
  for (const [index, record] of open) {
    const note = 'Temporary decision ' + index + ' (' + record.followUp + ') expires ' + record.expires;
    notes.push(note);
    if (today >= record.expires) expired.push(note);
  }
  if (expired.length) throw new Error('Expired ratchet debt; append reviewed resolution(s): ' + expired.join('; '));
  if (findings.length && !covered) throw new Error('Append a decision for the exact findings against ' + base);
  if (protectedFiles.length || proposed.length !== previous.length) {
    const reason = covered ? 'Decision matches the findings.' :
      proposed.length !== previous.length ? 'Ledger resolution recorded.' : 'Protected tooling changed.';
    const login = approval(reviews, author, base, head, reason);
    notes.push('Ratchet approved by ' + login + ' for ' + base + ' -> ' + head);
    if (protectedFiles.length) notes.push('Governance: ' + protectedFiles.join(', '));
  }
  return notes;
}
