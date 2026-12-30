# Checking on Real Devices

Status: Working document. Started 2026-12-24. **Nobody has done this yet.** Write each result into the table at the end.

What the automated tests cannot show. They run the whole suite in Chrome, Firefox and WebKit, also with the screen and touch of an iPhone (`CI.md`, `other-browsers`). WebKit is the engine of Safari, but there it runs on Linux: no keyboard on the screen, no bars that come and go, no camera, no VoiceOver.

About 20 minutes for each device. An iPhone with Safari and an Android phone with Chrome matter most, then Safari on a Mac.

**Signed out first. For the signed-in part, use your own account, and a project that is not published.** Delete that draft afterwards. Nothing here has to be published.

## Signed out

| | Do | Right if |
|---|---|---|
| 1 | Open the home page, Explore, a project, Search and a profile | No "Just a moment…" page. Nothing is cut off, and no page can be pushed sideways |
| 2 | Scroll down a project slowly, then up | The bar at the top covers no text; the page does not jump while pictures arrive |
| 3 | Open the menu, a page from it, and go back | The menu opens and closes, and the page behind it does not scroll |
| 4 | Turn the phone sideways and back, on a project and in Search | Everything fits both ways |
| 5 | Tap the search field and type | The page does not zoom in; the keyboard does not cover the field |
| 6 | Settings of the phone: the largest text. Open a project | Text grows and does not overlap |

## Signed in

| | Do | Right if |
|---|---|---|
| 7 | Sign in. Let the phone fill in the password | It offers the saved password, and signing in works |
| 8 | New project: type a title and a description | The keyboard does not cover the field; the Save state is readable |
| 9 | Add a picture from the photo library, then one with the camera | Both arrive and stand the right way up. An iPhone takes HEIC pictures and should turn them into JPEG by itself, because the page asks for JPEG, PNG or WebP |
| 10 | Go to another app for a minute, then come back | Still signed in, and the draft is as you left it |
| 11 | Switch on flight mode, change the text, switch it off again | The page says that it is not saved, and saves it later |
| 12 | Open the notifications, Settings and the Workshop | All fits, and every button can be hit with a thumb |
| 13 | Share menu → Add to Home Screen, and open it from there | The icon and the name are right |
| 14 | Sign out | The account's pages ask to sign in again |

## With a screen reader

VoiceOver on the iPhone (Settings → Accessibility), or TalkBack on Android.

| | Do | Right if |
|---|---|---|
| 15 | Home page: swipe from the top | "Skip to content" comes first, then the menu; each picture and button says what it is |
| 16 | Sign in without looking | Every field says its name; a wrong password is read out |
| 17 | Open and close a dialog, for example Report on a project | The first thing in it is read; afterwards you are back at the button |

## Results

| Date | Device, system, browser | Version (`main`) | What was not right |
|---|---|---|---|
| | | | |
