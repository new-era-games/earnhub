import { errors } from '../core/errors.js';
import { nowIso } from '../db/repo.js';

// Per-user settings. Marketing consent is separate from account notifications
// and defaults to off; nothing here turns consent on for the user.
export async function getSettings(db, userId) {
  const row = await db.get('SELECT * FROM user_settings WHERE user_id = ?', [userId]);
  if (!row) return { language: 'en', emailNotifications: true, marketingConsent: false, updatedAt: null };
  return {
    language: row.language,
    emailNotifications: Boolean(row.email_notifications),
    marketingConsent: Boolean(row.marketing_consent),
    updatedAt: row.updated_at,
  };
}

export async function updateSettings(db, userId, patch) {
  const current = await getSettings(db, userId);
  const next = {
    language: patch.language === undefined ? current.language : String(patch.language),
    emailNotifications: patch.emailNotifications === undefined ? current.emailNotifications : Boolean(patch.emailNotifications),
    marketingConsent: patch.marketingConsent === undefined ? current.marketingConsent : Boolean(patch.marketingConsent),
  };
  if (!['en', 'ar'].includes(next.language)) throw errors.badRequest('language must be "en" or "ar"');

  await db.run(
    `INSERT INTO user_settings (user_id, language, email_notifications, marketing_consent, updated_at)
     VALUES (?,?,?,?,?)
     ON CONFLICT (user_id) DO UPDATE SET
       language = excluded.language,
       email_notifications = excluded.email_notifications,
       marketing_consent = excluded.marketing_consent,
       updated_at = excluded.updated_at`,
    [userId, next.language, next.emailNotifications ? 1 : 0, next.marketingConsent ? 1 : 0, nowIso()],
  );
  return getSettings(db, userId);
}
