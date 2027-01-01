# The Bot Check (Cloudflare Turnstile)

Status: built and tested on 2027-01-01, **switched off**. Switching it on is a decision of the adult owner: it is a new outside service. It costs nothing at this size (Cloudflare's [Free plan](https://developers.cloudflare.com/turnstile/plans/): 20 widgets, 10 hostnames each).

## What it does

A small box above the button shows that somebody is probably a person. Mostly it ticks itself. It stands in the five places where a password or an email address is sent: sign-in, sign-up, "Forgot password?", changing the password in Settings, and deleting the account. Settings loads it only when somebody starts to use one of the last two.

The box alone stops nobody. The Supabase server asks Cloudflare whether the token is real, and refuses the request if not, also for somebody who calls the API without our page. This is what makes row 8 of "Opening sign-up to everybody" (`ROLLOUT.md`) done. Somebody who is signed in already stays signed in: renewing a session needs no token.

| | |
|---|---|
| Code | `js/core/botCheck.js`; the key in `js/config/botCheck.js` (empty = off: nothing is loaded, nothing is shown, no other host is allowed) |
| Content policy | `_headers` names `https://challenges.cloudflare.com` exactly while there is a key. `check-security-headers.js` fails otherwise |
| Tests | `tests/botCheck.test.html`, with a stand-in for Cloudflare's script |

## Switching it on

The order matters. **If Supabase asks for the check before the website has it, nobody can sign in, change a password or delete an account.**

1. **Adult owner, in Cloudflare:** Turnstile → Add widget. Hostname `specboundapp.com`, mode "Managed", pre-clearance off (it would set a cookie). The site key is public. The secret key goes only into step 4: not into a chat, not into this repository.
2. **The Privacy Policy** names it, if it is published by then (`legal-drafts/README.md`).
3. **One pull request with two changes:** the site key in `js/config/botCheck.js`, and in `_headers` `https://challenges.cloudflare.com` at the end of `script-src`, plus a new `frame-src https://challenges.cloudflare.com`. After the deploy, sign in once: the box is there and signing in works. Supabase does not look at the token yet.
4. **Adult owner, in Supabase:** Authentication → Attack Protection → Enable CAPTCHA protection, Turnstile, secret key.
5. **At once, in a private window:** sign in, ask for a password reset, and try this, which has to answer `captcha_failed`:

```bash
curl -s -X POST 'https://<project>.supabase.co/auth/v1/recover' -H 'apikey: <publishable key>' \
  -H 'content-type: application/json' -d '{"email":"nobody@example.com"}'
```

Pages that are open from before step 3 have no box. People who sign in there are told that the check didn't go through, until they reload. So leave a few hours between 3 and 4.

## Switching it off

The other way round: **first** the switch in Supabase, which works at once, then the website. Also do that if Cloudflare has an outage and people cannot sign in. Going back to an older deployment of the website while Supabase still asks for the check locks everybody out.

Previews of a branch have another address, so the check fails there. They use the live database and are not for signing in anyway.

## What was tried

On 2027-01-01, with Cloudflare's real script and its [public test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/), against a local Supabase with the check switched on, in Chromium, Firefox and WebKit as an iPhone, with the content policy of step 3:

- The server refused sign-up, sign-in, password reset, sending the confirmation again, and the two kinds of email sign-in without a token. Renewing a session was not refused for it.
- All five places worked. After a wrong password the next try got a new token (one works only once).
- A check that fails, one that wants a tick, and a token refused by the server each say so, and the button can be used again. Nothing is wider than a screen of 320 pixels.

WebKit notes in its console that the policy refused a style of Cloudflare's script. The box looks and works the same, so the policy was not opened for it.

Not tried: a real key, and a real phone (`REAL_DEVICE_CHECK.md`).
