# Phone notifications (push) for the Android app

New leads, messages, mentions, tasks and “Call” clicks reach the phone within seconds through your own Firebase project
(free). Without it, everything still arrives with the app's background sync, up to 15 minutes later.

## Set-up (once, by the Platform Owner)

1. Open https://console.firebase.google.com and create a project (Google Analytics is not needed).
2. Add an **Android** app with the package name `app.ubos.mobile`, and download `google-services.json`.
3. Project settings → **Service accounts** → *Generate new private key*. A second JSON file is downloaded. Keep it secret.
4. UBOS Platform Console → Settings → **Phone notifications**: choose both files and save. UBOS checks the key with
   Google before saving.

Phones connect by themselves at their next sync. The same card shows how many phones are ready and Google's last refusal.
The server must be able to reach `oauth2.googleapis.com` and `fcm.googleapis.com` (https).

## How it works

- `PushSender` (`apps/api/src/modules/calling/push.ts`) looks every 3 seconds (`PUSH_TICK_MS`) for saved notifications
  and calls to dial whose person has a connected phone, and sends that phone one push.
- The push says only `notice` or `dial`. Names, numbers and texts never pass through Google: the phone reads its own list
  from UBOS with its device token, so permissions apply as usual.
- A phone gives UBOS its Firebase address (`POST /mobile/v1/push-token`). It is dropped when the phone signs out, is
  replaced by another phone, is signed in by someone else, or when Google says the app is gone.
- The service account key is stored encrypted in a table that the customer side's database role cannot read, and is
  never shown again.
- When Google refuses or cannot be reached, UBOS waits a minute and tries again, for up to 10 minutes per notification.

Checks: `yarn verify:push` (Google is simulated).
