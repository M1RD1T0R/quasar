# Firebase notifications

QUASAR uses Firebase Cloud Messaging for native Android notifications. The
website still has Web Push as a fallback for browsers.

## Firebase Console

1. Open [Firebase Console](https://console.firebase.google.com/) and create a
   project.
2. Add an Android app with package ID `app.netlify.quasar_chats.twa`.
3. Download `google-services.json`.
4. In Project settings → Service accounts, generate a new private key and
   download the service-account JSON file.

Do not put either JSON file in the repository.

## GitHub Actions secret

In the QUASAR repository, open Settings → Secrets and variables → Actions and
add:

| Secret | Value |
|---|---|
| `GOOGLE_SERVICES_JSON` | the full contents of `google-services.json` |

`GOOGLE_SERVICES_JSON_BASE64` is also accepted if the secret UI prefers a
base64 value.

## QUASAR site environment variable

In the site's environment variables, add:

| Variable | Value |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_JSON` | the full contents of the service-account JSON |

`FIREBASE_SERVICE_ACCOUNT_JSON_BASE64` is also accepted. This credential lets
the server send FCM messages and must stay secret.

## What happens after setup

The Android build adds the Firebase Messaging service, a QUASAR notification
channel, and a direct Reply action. The app registers its device token with
QUASAR on the first launch after the new APK is installed. Existing Web Push
subscriptions remain available for normal browsers.
