# UBOS for iPhone (slice 7.5)

SwiftUI app with the telecalling CRM of the Android app (`apps/android`), using the same `/mobile/v1` API.

## What it does
- **Sign in**: company code + server, then password, email code, WhatsApp/SMS code or 2FA (same rules as the website).
  The app swaps the web sign-in for a device token (`/mobile/v1/pair`, platform `ios`) kept in the Keychain on this
  phone only, then signs the web session out. One active phone per person: pairing retires the old phone.
- **Home**: my calls, talk time, follow-ups, leads added and won (today / week / month), open leads by stage.
- **Leads**: due today, overdue, not called, all mine; search every lead I may see; add a lead (business lines where I
  may create leads, required custom fields).
- **Lead**: call, WhatsApp or SMS with templates (logged in UBOS), stage, status, remark, follow-ups, calls, journey.
- **Follow-ups**: follow-ups and tasks due by tomorrow; swipe to call or mark done. Local reminders 10 minutes before.
- **Calls**: my last 7 days from every channel, plus calls waiting to be sent (kept in a file, sent when online).

## iPhone limits (not fixable in code)
- iOS does not let apps read the call log or record calls. The app logs only calls started from it: CallKit's call
  observer says when the call connected and ended (not the number, not the audio), and the person adds the outcome.
- WhatsApp/SMS open the app with the text filled in; the person presses send.

## Build
On a Mac with Xcode 15+:
```
brew install xcodegen
cd apps/ios && xcodegen generate && open UBOS.xcodeproj
```
Set your team in Signing, pick a phone, Run. Debug builds accept `http://` servers for local testing; release builds
need `https://`. The "iPhone app" GitHub workflow builds and runs the unit tests on a simulator for every change here.

## Go-live
Apple Developer Program (USD 99 a year), an App Store Connect app with bundle id `app.ubos.mobile`, privacy answers
(contact info and phone numbers of the company's leads, linked to the user, used for app functionality), then
TestFlight and review.
