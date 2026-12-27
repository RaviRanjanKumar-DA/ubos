# UBOS phone app (telecalling CRM + SIM calling)

Kotlin; the only library is Firebase messaging (push). Design: `docs/design/SIM-CALLING.md`.

## How it looks

`Ui.kt` holds the colours, text, cards, tags, buttons and the layout of a screen; `Forms.kt` the text boxes, lists to choose
from and the panels that slide up from the bottom. Screens use these and set no colours of their own. The main screen has
one file per tab (`LeadsTab.kt`, `FollowTab.kt`, `HomeTab.kt`, `CallsTab.kt`, `MenuTab.kt`), and `SettingsTab.kt` opened from the
menu. The typeface is Inter, as on the website (`res/font`, licence in `licences/`), whatever font the phone uses. The pictures `ic_*.xml` are
Google's Material icons (Apache 2.0).

## What it does

| Tab / screen | Features |
|---|---|
| Home | My calls, connected calls, talk time, leads called, follow-ups due and overdue, leads added and won (today, 7 or 30 days), calls by day, my leads by stage; start the auto-dialer. Other departments: their numbers and what to do first (`GET /mobile/v1/home`) |
| Leads | Due today, overdue, not called yet, all mine, or search every lead I may see in UBOS; filter by stage; one-tap call; "Call all" sends the list to the auto-dialer |
| Lead | Call, WhatsApp and SMS with templates (filled with the lead's name, city, owner, custom fields), change stage (with lost reason) and status, remarks, follow-ups, details and custom fields, calls with recording status, the full journey |
| Add lead | Business line, contact details, source, status, custom fields (required ones enforced), first remark and follow-up; an existing customer is linked, not duplicated |
| Auto-dialer | Calls a list one after another: outcome sheet after each call, then the next lead after a pause (3–30 s), with skip, pause and stop; shows the call script |
| Outcome sheet | After every call with a customer: outcome, remark, optional stage change, next follow-up |
| Follow-ups | Overdue, today and tomorrow, with tasks; call, mark done (and plan the next one), or dial all that are due |
| Calls | My calls of the last 7 days from every channel, and calls still waiting to sync |
| Menu | Every page of the website this person's role and licence open, as modules with sections, one open at a time as on the website; pages a business line put away are behind "Show all pages"; business line switch; search. Press and hold a feature to put it on Home |
| Settings (from the menu) | Message templates, auto-dialer pause, sync now, permissions, notification settings, log out |
| Search, Notifications | One search over leads, customers and features; the same list as the bell on the website |

## Each role sees its own app

The server decides, the app only draws what it gets. `POST /mobile/v1/sync` sends leads and follow-ups only for business lines
where the person may open leads, and says so in `me.leads`; `me.access` changes with the person's permissions, and the
app then drops the old data and reloads the menu.

| Person | Bar at the bottom | Home |
|---|---|---|
| Works with leads | Leads, Follow-ups, Home, Calls, Menu | Calling and follow-ups; managers also get a card per department they may see |
| No access to leads (accounts, operations, support, HR…) | Their two main pages, Tasks, Home, Menu | The numbers of their department (sales, accounts, orders, tickets, support calls and ratings, projects, people, classes, online sales), what to do first, their tasks |

Without leads the app reads no call history, asks for no call permissions and has no dialer, follow-ups or message
templates. Search and notifications leave out closed pages as well. Ready-made roles (Sales Executive, Accounts, Operations, Support,
HR) are on the website under *Roles & Permissions, New role* (`ROLE_PRESETS` in `packages/shared/src/permissions.ts`).

## The website's features in the app

The menu comes from UBOS (`GET /mobile/v1/menu`, the same list as the website's side menu: `packages/shared/src/nav.ts`), so a
page added to the website shows up in the app without a new version. A tapped feature opens in `WebActivity`, signed in:
`POST /mobile/v1/web-session` gives the paired phone one website session (`docs/SECURITY.md`), and the page opens through
`/login/callback?to=…`. The website sees `UBOS-Android/` in the browser's name and leaves out its own menu and top bar.
Class videos and recordings play on the full screen, a picture field offers the camera or a file, files are saved to Downloads, *Print* opens Android's print screen (also "Save as PDF"), camera, microphone and place are asked for
only when a page needs them, and links to other sites open in the browser.

Without a connection the app shows what the last sync brought, says so on top, and still calls; calls and outcomes wait on
the phone until they can be sent.

Follow-up reminders ring 10 minutes before each follow-up.

## Notifications

The UBOS bell list (new and assigned leads, messages, mentions, tasks, approvals…) also shows on the phone; a tap opens
the lead, or the page on the website, and marks it read. “Call” on the website asks the phone to dial: at once if the
app is on screen, else as a notification to tap (Android lets no app start a call by itself from the background).
With Firebase set up (`docs/PHONE_PUSH.md`) this takes seconds; without it, up to 15 minutes. The Firebase settings
come from UBOS with the sync, so there is no `google-services.json` in this folder.

## Log in

Mobile number (+91) with a code on **WhatsApp** or **SMS**, **Google**, or **email** (password or a code by email), with
"Remember my login" (off: the phone signs itself out 12 hours later). Every way ends with the phone getting its own
device token, so calls keep syncing in the background. *Have a pairing code?* still opens the old pairing screen.
Set-up for WhatsApp / SMS codes: `docs/LOGIN_SETUP.md`. *Log out* (Menu, Settings) revokes the phone's token on the server.

## Call and recording sync

Only calls whose number belongs to a customer or lead in UBOS leave the phone: my leads from the last sync, the lead
dialled from the app, or a number UBOS recognises (`POST /mobile/v1/numbers/match`; the answer is kept on the phone,
a "not a customer" for 6 hours). Each call lands on that customer's lead (a colleague's lead included) and its
recording, if the phone's own call recorder saved one, is uploaded and attached. Personal calls are never sent.

Settings → *Call recordings* (also from Calls) holds the recording folder, a button that syncs the calls and recordings of
the last 7 days by hand, and those calls with the state of their recording; *Add file* attaches a file by hand. Without a
chosen folder the app looks in folders with "call" in their name. A file belongs to the last call that ended before it
was saved, at most 3 minutes earlier, or to the number in its name; this is worked out on the phone over all its calls,
so the recording of a personal call is recognised and left alone (`Recordings.owner`). Google's own Phone app keeps its
recordings where no other app can read them: use the phone maker's dialer for calls that must be recorded.

Unknown incoming callers become leads only when the organization has chosen a business line for unknown callers on the web.

## Build

Open this folder in Android Studio, or build from a terminal:

    ./gradlew assembleDebug testDebugUnitTest

GitHub Actions (`.github/workflows/android.yml`) builds the debug APK on every pull request that touches this folder
and attaches it to the run as `ubos-phone-app-debug`.

### Pictures of the app

Actions → Android app → *Run workflow* also signs the app in on a virtual phone with sample data, opens every screen and
keeps a picture of each (`ubos-phone-app-screens`). It fails if the app crashes. Script: `scripts/android-screens.py`.

### Release APK

Every push that touches this folder also builds the release app. With these two GitHub repository secrets it is signed
(`ubos-phone-app-release`); without them it is `ubos-phone-app-release-unsigned`, which phones refuse.

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the release keystore file, as base64 (key alias `ubos`) |
| `ANDROID_KEYSTORE_PASSWORD` | its password |

Keep the keystore and password safe and out of this repository: Android installs an update only when it is signed with
the same key. A phone with the debug app must remove it once before installing the release app. Raise `versionCode` for
every release.

The debug build can reach a test server without https: `http://10.0.2.2:<port>` from the emulator, or this computer's Wi-Fi address from a real phone on the same network. Release builds use https only.

Reading the call log is restricted on Google Play: an app must qualify for a permitted use or be installed directly (APK or managed by the organization).
