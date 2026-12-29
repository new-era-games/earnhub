# CPX Research integration — status and evidence

## What CPX publishes

From the official documentation (https://cpx-research.com/en/doc.php, fetched 2026-12-29):

- The publisher puts a **postback URL** in the CPX dashboard ("Postback Settings" tab). The page does
  not describe the postback's own parameters or signature algorithm.
- For the **outbound** request (iframe/API) the documented `secure_hash` is
  `md5({unique_user_id}-{app_secure_hash})` — a hash over the **user id**, not the transaction id.
- `ext_user_id` is described as "a unique identifier for each of your users on your end … will also
  be used for postback/s2s/webhook communication".

## What is implemented here

`GET|POST /api/providers/cpx/postback`

- Accepts `status`, `trans_id`, `user_id`, `amount_local`, `amount_usd`, `offer_ID`/`offer_id`,
  `hash`, plus any extra parameters (stored with the event).
- `status=1` credits, `status=2` reverses (chargeback) through the ledger, anything else is ignored.
- Credits the user on `amount_local`; `amount_usd` is recorded in the ledger memo for accounting.
- Idempotent per `trans_id` (and per `trans_id:chargeback`); a replay returns `duplicate: true`.
- Hash check is **configurable**: `CPX_HASH_MODE=user_id` (default, matches the documented outbound
  formula) or `trans_id`.
- **Disabled by default**: `CPX_ENABLED=false`. Even with a secret configured, the endpoint returns
  `503 PROVIDER_DISABLED` and posts nothing. `CPX_SECRET` has been removed from the Worker.

## Why it is disabled

The postback signature specification is not published. Guessing an MD5 input would let an attacker
who learns the app secret forge credits, or would silently reject every genuine conversion. Real
provider credits stay off until the exact template is known.

## What is needed to enable it

1. The CPX **App ID** and **secure hash** from the publisher dashboard.
2. The **postback URL template** shown in CPX's Postback Settings (it contains the real parameter
   names and the hash formula).
3. Set `CPX_HASH_MODE` to match that template, then:
   `wrangler secret put CPX_SECRET` and set the var `CPX_ENABLED=true`.
4. Send one real conversion and confirm the ledger entry, then flip `CPX_ENABLED` back on in
   production only.
