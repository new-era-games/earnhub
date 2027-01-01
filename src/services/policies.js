import { errors } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { nowIso } from '../db/repo.js';
import { POLICY_DOCS, POLICY_KEYS, REQUIRED_AT_SIGNUP, requiredPolicies, POLICY_REVIEW_ITEMS, docFor } from '../content/policies.js';

// Terms and policies are versioned content, not free text on a page. A version
// is published once per language with a fixed body; a user's acceptance is
// recorded against that version and can never be edited (DB triggers enforce
// it). A new version makes the acceptance stale, and the user must accept the
// new one before continuing to earn.

function renderBody(sections) {
  return sections.map((s) => `${s.h}\n${s.p.join('\n')}`).join('\n\n');
}

export async function publishCurrentVersions(db, { createdBy = 'system' } = {}) {
  let published = 0;
  for (const doc of POLICY_DOCS) {
    for (const lang of ['en', 'ar']) {
      const existing = await db.get(
        'SELECT id FROM policy_versions WHERE doc_key = ? AND version = ? AND lang = ?',
        [doc.key, doc.version, lang],
      );
      if (existing) continue;
      const body = doc[lang];
      await db.run(
        `INSERT INTO policy_versions (id, doc_key, version, lang, title, body, summary, effective_at, published, created_by, created_at)
         VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
        [newId('pol'), doc.key, doc.version, lang, body.title, renderBody(body.sections),
          body.summary, doc.effectiveAt, createdBy, nowIso()],
      );
      published += 1;
    }
  }
  return published;
}

export async function listDocuments(db, lang = 'en') {
  const l = lang === 'ar' ? 'ar' : 'en';
  const rows = await db.all(
    `SELECT doc_key, MAX(version) AS version FROM policy_versions WHERE published = 1 GROUP BY doc_key`,
  );
  const out = [];
  for (const row of rows) {
    const v = await db.get(
      'SELECT title, summary, effective_at, version FROM policy_versions WHERE doc_key = ? AND version = ? AND lang = ?',
      [row.doc_key, row.version, l],
    );
    if (v) out.push({ key: row.doc_key, version: v.version, title: v.title, summary: v.summary, effectiveAt: v.effective_at });
  }
  const order = (k) => { const i = POLICY_KEYS.indexOf(k); return i === -1 ? 99 : i; };
  return out.sort((a, b) => order(a.key) - order(b.key));
}

export async function getDocument(db, key, lang = 'en') {
  const l = lang === 'ar' ? 'ar' : 'en';
  const row = await db.get(
    `SELECT doc_key, version, lang, title, body, summary, effective_at FROM policy_versions
      WHERE doc_key = ? AND lang = ? AND published = 1 ORDER BY version DESC LIMIT 1`,
    [key, l],
  );
  if (!row) throw errors.notFound('Policy document not found');
  return {
    key: row.doc_key, version: row.version, language: row.lang, title: row.title,
    summary: row.summary, effectiveAt: row.effective_at,
    sections: String(row.body).split('\n\n').map((block) => {
      const [heading, ...rest] = block.split('\n');
      return { heading, paragraphs: rest };
    }),
  };
}

/** Which required documents the user has accepted at their current version. */
export async function consentStatus(db, userId, lang = 'en', extraRequired = []) {
  const l = lang === 'ar' ? 'ar' : 'en';
  const required = [];
  for (const key of requiredPolicies(extraRequired)) {
    const current = await db.get(
      `SELECT version, title FROM policy_versions WHERE doc_key = ? AND lang = ? AND published = 1
        ORDER BY version DESC LIMIT 1`, [key, l],
    );
    if (!current) continue;
    const accepted = await db.get(
      'SELECT version, accepted_at FROM policy_acceptances WHERE user_id = ? AND doc_key = ? AND version = ?',
      [userId, key, current.version],
    );
    required.push({
      key, title: current.title, version: current.version,
      accepted: Boolean(accepted), acceptedAt: accepted ? accepted.accepted_at : null,
    });
  }
  return { required, needsAcceptance: required.filter((r) => !r.accepted).map((r) => r.key) };
}

export async function recordAcceptances(db, user, keys, { ip = null, userAgent = null, lang = 'en' } = {}) {
  const wanted = (Array.isArray(keys) ? keys : []).filter((k) => POLICY_KEYS.includes(k));
  if (!wanted.length) throw errors.badRequest('No policy document named for acceptance');
  const recorded = [];
  for (const key of wanted) {
    const current = await db.get(
      `SELECT version FROM policy_versions WHERE doc_key = ? AND lang = 'en' AND published = 1
        ORDER BY version DESC LIMIT 1`, [key],
    );
    if (!current) throw errors.notFound(`Policy ${key} has no published version`);
    const existing = await db.get(
      'SELECT id FROM policy_acceptances WHERE user_id = ? AND doc_key = ? AND version = ?',
      [user.id, key, current.version],
    );
    if (existing) { recorded.push({ key, version: current.version, duplicate: true }); continue; }
    await db.run(
      `INSERT INTO policy_acceptances (id, user_id, doc_key, version, accepted_at, ip, user_agent, lang)
       VALUES (?,?,?,?,?,?,?,?)`,
      [newId('pac'), user.id, key, current.version, nowIso(), ip, userAgent, lang === 'ar' ? 'ar' : 'en'],
    );
    recorded.push({ key, version: current.version, duplicate: false });
  }
  return recorded;
}

/** Publish a new version of a document. Admin only, through the route. */
export async function publishVersion(db, { key, lang, title, body, summary = null, effectiveAt, createdBy = 'system', version: explicitVersion = null }) {
  if (!POLICY_KEYS.includes(key)) throw errors.badRequest(`Unknown policy document: ${key}`);
  if (!['en', 'ar'].includes(lang)) throw errors.badRequest('lang must be "en" or "ar"');
  if (!String(title || '').trim()) throw errors.badRequest('A title is required');
  if (!String(body || '').trim()) throw errors.badRequest('A body is required');

  // One version number covers both languages: a document is published once per
  // language under the same number, so an Arabic and an English user always see
  // the same version. Callers may pass that number explicitly; otherwise the
  // next number for the document is used.
  const row = await db.get('SELECT MAX(version) AS v FROM policy_versions WHERE doc_key = ?', [key]);
  const version = explicitVersion == null ? Number(row?.v || 0) + 1 : Number(explicitVersion);
  if (!Number.isInteger(version) || version < 1) throw errors.badRequest('version must be a positive integer');
  const already = await db.get('SELECT id FROM policy_versions WHERE doc_key = ? AND version = ? AND lang = ?', [key, version, lang]);
  if (already) throw errors.conflict('VERSION_EXISTS', `Version ${version} already exists for ${key}/${lang}`);
  await db.run(
    `INSERT INTO policy_versions (id, doc_key, version, lang, title, body, summary, effective_at, published, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
    [newId('pol'), key, version, lang, title, body, summary, effectiveAt || nowIso(), createdBy, nowIso()],
  );
  return { key, version, lang };
}

export async function acceptanceReport(db, { key = null, version = null } = {}) {
  const rows = key
    ? await db.all(
      `SELECT a.doc_key, a.version, a.accepted_at, a.ip, u.email
         FROM policy_acceptances a JOIN users u ON u.id = a.user_id
        WHERE a.doc_key = ? ${version ? 'AND a.version = ?' : ''}
        ORDER BY a.accepted_at DESC LIMIT 200`,
      version ? [key, version] : [key])
    : await db.all(
      `SELECT a.doc_key, a.version, a.accepted_at, a.ip, u.email
         FROM policy_acceptances a JOIN users u ON u.id = a.user_id
        ORDER BY a.accepted_at DESC LIMIT 200`);
  return rows.map((r) => ({
    docKey: r.doc_key, version: r.version, acceptedAt: r.accepted_at, ip: r.ip, email: r.email,
  }));
}

export async function listVersions(db) {
  const rows = await db.all(
    `SELECT doc_key, version, lang, title, effective_at, published, created_at
       FROM policy_versions ORDER BY doc_key, version DESC, lang`,
  );
  return rows.map((r) => ({
    key: r.doc_key, version: r.version, lang: r.lang, title: r.title,
    effectiveAt: r.effective_at, published: Boolean(r.published), createdAt: r.created_at,
  }));
}

export function reviewItems() {
  return POLICY_REVIEW_ITEMS;
}

export function documentDefinition(key, lang) {
  return docFor(key, lang);
}
