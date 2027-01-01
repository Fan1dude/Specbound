# Checking on Real Devices

Status: Working document. Started 2026-12-24, brought up to date with the live site on 2027-01-01 (UTC). **Nobody has done this yet.** It is row 7 of "Opening sign-up to everybody" (`ROLLOUT.md`).

What the automated tests cannot show. They run the whole suite in Chrome, Firefox and WebKit, also with the screen and touch of an iPhone (`CI.md`, `other-browsers`). WebKit is the engine of Safari, but there it runs on Linux: no keyboard on the screen, no bars that come and go, no camera, no VoiceOver.

**About 30 minutes for each device.** An iPhone with Safari and an Android phone with Chrome matter most, then Safari on a Mac.

**Only ten minutes?** Then 1, 5, 6, 10, 11, 13 and 17. They are what a program can show least.

**Before you start:** the browser up to date, no private window (the phone should offer the saved password), Wi-Fi on, and a phone that isn't saving power. For 13, one photo in the library that was taken with the phone upright. For 11, the mailbox of your account has to be on the phone.

- Write into the last two columns: **ok**, **no** and what was wrong, or **–** if not tried. A screenshot of anything odd helps, but not one with an email address on it.
- **Use your own account, and a project that is not published.** Nothing here has to be published, and no new account is needed.
- Afterwards, write to support@ or tell the assistant which draft was the test, because there is no button to delete a draft.

| Device, system, browser | Date | Who (initials) |
|---|---|---|
| iPhone: | | |
| Android: | | |

## Signed out

| | Do | Right if | iPhone | Android |
|---|---|---|---|---|
| 1 | Open the home page, Explore, a project, Search and a profile | No "Just a moment…" page. Nothing is cut off, and no page can be pushed sideways | | |
| 2 | Scroll down a project slowly, then up | The bar at the top covers no text; the page does not jump while pictures arrive | | |
| 3 | Open the menu, a page from it, and go back | The menu opens and closes, and the page behind it does not scroll | | |
| 4 | Turn the phone sideways and back, on a project and in Search | Everything fits both ways | | |
| 5 | Tap the search field and type | The page does not zoom in; the keyboard does not cover the field | | |
| 6 | Explore: open the filters, choose two, take one away | They can be hit with a thumb, the list follows, and you can see which ones are on | | |
| 7 | Explore: search for a word that is in a project, with a typing error. Then for "qqqqzz" | The project is found; then nothing is, and the page says so | | |
| 8 | Flight mode on, open a project. Flight mode off, **Try Again** | The page says that it couldn't load, and Try Again brings it | | |
| 9 | Settings of the phone: the largest text. Open a project and the sign-in page | Text grows and does not overlap | | |

## Signed in

| | Do | Right if | iPhone | Android |
|---|---|---|---|---|
| 10 | Sign in. Let the phone fill in the password | It offers the saved password, and signing in works | | |
| 11 | Sign out. "Forgot password?", your own address. Open the email **on the phone** and its link | The email comes within a minute, not as spam. The link opens the page for a new password. Changing it is not needed | | |
| 12 | New project: type a title and a description | The keyboard does not cover the field; the Save state is readable | | |
| 13 | Add a picture from the photo library, then one with the camera | Both arrive and stand the right way up. An iPhone takes HEIC pictures and should turn them into JPEG by itself, because the page asks for JPEG, PNG or WebP | | |
| 14 | Go to another app for a minute, then come back | Still signed in, and the draft is as you left it | | |
| 15 | Switch on flight mode, change the text, switch it off again | The page says that it is not saved, and saves it later | | |
| 16 | Open the notifications, Settings and the Workshop | All fits, and every button can be hit with a thumb | | |
| 17 | Settings → Delete Account. Look, type a letter, then **Cancel** | The dialog fits with the keyboard open, and both buttons can be reached. Nothing is deleted | | |
| 18 | Share menu → Add to Home Screen, and open it from there | The icon and the name are right | | |
| 19 | Sign out | The account's pages ask to sign in again | | |

## With a screen reader

VoiceOver on the iPhone (Settings → Accessibility), or TalkBack on Android.

| | Do | Right if | iPhone | Android |
|---|---|---|---|---|
| 20 | Home page: swipe from the top | "Skip to content" comes first, then the menu; each picture and button says what it is | | |
| 21 | Sign in without looking | Every field says its name; a wrong password is read out | | |
| 22 | Open and close a dialog, for example Report on a project | The first thing in it is read; afterwards you are back at the button | | |

## Once the bot check is on

Only if Cloudflare Turnstile is switched on (`BOT_CHECK.md`). On the same day, before sign-up opens.

| | Do | Right if | iPhone | Android |
|---|---|---|---|---|
| 23 | Sign in, with Wi-Fi and with mobile data | The box ticks itself or wants one tap, and the button does not jump away | | |
| 24 | Type a wrong password, then the right one | The second try works without reloading | | |
| 25 | Once more with the screen reader | The box says what it is, and can be ticked | | |

## What was not right

| Date | Number | Device | What happened | Repaired in |
|---|---|---|---|---|
| | | | | |
