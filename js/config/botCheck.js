// The public half of a Cloudflare Turnstile key pair ("site key"). Empty means
// that the check is off: nothing is loaded and nothing is shown.
//
// The secret half belongs into the Supabase dashboard only, never in here.
// _headers has to allow https://challenges.cloudflare.com exactly while this is
// set (tools/ci/check-security-headers.js). The order of switching it on and
// off matters, otherwise nobody can sign in: docs/BOT_CHECK.md.
export const TURNSTILE_SITE_KEY = "";
