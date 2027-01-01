# Admin MFA: enrolling every account without locking anyone out

The mechanism is already built and tested: TOTP (RFC 6238, HMAC-SHA1, 6 digits,
30 seconds, one step of clock drift either way) with eight single-use recovery
codes stored only as SHA-256 hashes. What follows is the per-account procedure
and the rules that keep it from locking an admin out.

## What the code guarantees

| property | how |
| --- | --- |
| nothing is enabled by enrolling | `POST /api/admin/mfa/enrol` only writes a secret and codes; `totp_enabled` stays 0 until a valid code arrives |
| a wrong code cannot half-enable | `POST /api/admin/mfa/confirm` refuses anything that is not a valid TOTP for that secret |
| sensitive actions need the factor once enabled | `requireMfa` guards withdrawals, payout records, reserve movements, settlements and platform money settings |
| a lost phone is survivable | any unused recovery code works as the factor, once, and is then dead |
| turning it off needs the factor | `POST /api/admin/mfa/disable` calls `requireMfa` first |
| one admin's MFA never affects another | the flag and secret live on that admin's own row |
| an admin who never enrols is unaffected | `requireMfa` returns true while `totp_enabled` is 0 |

## Enrolling one admin account

Do this per admin, one at a time, and only when that person is present:

1. Sign in as that admin (not as another admin "on their behalf").
2. `POST /api/admin/mfa/enrol` → returns `secret`, `otpauthUri` and eight
   recovery codes. The codes are shown **once**; the server keeps only hashes.
3. The admin scans the `otpauthUri` with their authenticator app.
4. `POST /api/admin/mfa/confirm` with the current six-digit code → `enabled: true`.
5. The admin stores the eight recovery codes somewhere offline, not in a chat and
   not in this repository.
6. `GET /api/admin/mfa/status` must show `enabled: true` and
   `unusedRecoveryCodes: 8`.

If step 4 fails, nothing is enabled: the admin repeats step 2 and the old secret
and codes are replaced.

## Per role

| role | what it unlocks once MFA is on | notes |
| --- | --- | --- |
| super_admin | every capability, including money settings and admin role changes | enrol first: it is the account that can create or demote others |
| finance_admin | reserve movements, settlements, payout records | the three actions that move real money records, all behind `requireMfa` |
| operations_admin | task and platform settings | settings writes are behind `requireMfa` |
| support_admin | support replies and notifications | no money capability, so no MFA prompt on its own actions |
| read_only | nothing that writes | may enrol; nothing changes for it |

## Recovery, in order of preference

1. **Recovery code.** Use one of the eight as the `x-mfa-code` value. It is
   consumed on success and cannot be reused.
2. **Re-enrol from a signed-in session.** If the device is lost but the session
   is alive, run step 2 again: it replaces the secret and all codes.
3. **Last resort, with database access and two people present.** An operator
   clears the factor for that one admin:

   ```sql
   UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_confirmed_at = NULL
    WHERE id = '<the admin user id>';
   DELETE FROM admin_recovery_codes WHERE user_id = '<the admin user id>';
   ```

   That admin then signs in with their password and enrols again. Record who did
   it and why in the audit log by hand; this path leaves no automatic entry.

## What is deliberately not done here

- No admin account has been enrolled: that needs the person and their phone.
- `MFA` is not forced on: turning it from optional to mandatory is an operating
  decision for the owner, and forcing it today would lock every existing admin
  out at once.
- No recovery code has been generated for a real account.


## Gradual rollout, without forcing anyone

`GET /api/admin/mfa/roster` (capability `mfa.read`) lists every active admin with
`mfaEnabled`, `confirmedAt` and `unusedRecoveryCodes`, plus `enrolled`, `total`
and `enforced: false`. It is the progress board for a rollout one person at a
time, and it cannot enrol anybody.

Order that keeps the panel reachable at every step:

1. **One super_admin first**, and only that person's own account. If their phone
   is lost before anyone else is enrolled, the other super_admin can still get in.
2. **The second super_admin.** Never have zero unenrolled super_admins.
3. **finance_admin**, because the money actions are the ones MFA protects.
4. **operations_admin**, then **support_admin**, then **read_only** (which gains
   nothing but loses nothing).
5. After each person: `mfa/status` shows `enabled: true`, `unusedRecoveryCodes: 8`,
   and the roster count goes up by one.

Forcing it for everybody at once is deliberately not done: if the first admin to
enrol loses their device before the second enrols, and no recovery codes were
stored offline, the panel is unreachable until someone edits the database by hand.
The last-resort SQL for that is in the recovery section above.
