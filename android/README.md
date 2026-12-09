# QUASAR for Android

The Android app is a signed QUASAR shell. Chat still uses the QUASAR service,
but calls use a native Android/WebRTC call screen with Answer, Decline, mute,
deafen, video and screen sharing. The call screen and microphone no longer open
Chrome or Samsung Browser. Native Android notifications use Firebase Cloud
Messaging. The site must be online for chat and call signaling to work.

Firebase setup is described in [`FIREBASE-NOTIFICATIONS.md`](FIREBASE-NOTIFICATIONS.md).

## Files here

| File | What it is |
|---|---|
| `twa-manifest.json` | The Android app's configuration: package id, host, colours, icons, version |
| `expected-signing-fingerprint.txt` | The SHA-256 of the certificate the installed app was signed with |
| `.gitignore` | Keeps the keystore and the generated Android project out of git |
| `firebase-overlay/` | Native Firebase notification, direct-reply, and call-action code injected into the generated project |

`signingKey.path` points at `./android.keystore`. **That file is not in this
repository and must never be.** CI recreates it from a secret and deletes it
after the build.

## Building the APK

Push this project to GitHub, then open **Actions → Android APK → Run workflow**.
The finished APK appears as the **QUASAR-android** artifact on the run page.

The workflow is manual (and also runs on a `v*` tag) so it does not burn minutes
on every commit. On a public repository, standard runners are free and unlimited.

### To get an APK that updates the app already on the phone

Android only accepts an update if it is signed with the same key. Add three
repository secrets under **Settings → Secrets and variables → Actions**:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the `signing.keystore` file, base64 encoded |
| `ANDROID_KEYSTORE_PASSWORD` | the key store password |
| `ANDROID_KEY_ALIAS` | the signing key alias |
| `ANDROID_KEY_PASSWORD` | the key password |
| `GOOGLE_SERVICES_JSON` | the Firebase Android `google-services.json` contents |

To encode the keystore:

```bash
# macOS
base64 -i signing.keystore | pbcopy
# Linux
base64 -w0 signing.keystore
# Windows PowerShell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("signing.keystore"))
```

Paste the result as the secret value. Keep the original keystore and its
passwords somewhere safe and **outside** the repository — losing them means you
can never update the installed app again.

Without those secrets the workflow still runs, but produces an **unsigned** APK
and warns you. An unsigned APK will not install over the existing app.

### If the fingerprint does not match

The workflow compares the built APK against `expected-signing-fingerprint.txt`
and warns on a mismatch. A different key means:

- the new APK installs as a separate app, not an update;
- the address bar stays visible until the site's
  `/.well-known/assetlinks.json` lists the new fingerprint.

The workflow generates a matching `assetlinks.json` into the artifact. Serve that
file from the site at `/.well-known/assetlinks.json`.

## Moving the app to a new host

If the site moves (for example from Netlify to Render), edit `twa-manifest.json`
and change **every** occurrence of the old hostname:

- `host`
- `webManifestUrl`
- `fullScopeUrl`
- `iconUrl`, `maskableIconUrl`, `monochromeIconUrl`

Then bump `appVersionCode` by at least 1, commit, and run the workflow. The new
host must also serve `assetlinks.json`, and the app must be reinstalled once
because the package's trusted origin changed.

`packageId` should stay the same — changing it creates a completely different
app on the device.

## Version numbers

`appVersion` is the human-readable version (`3.5.0`). `appVersionCode` is the
integer Android compares; it must increase for an update to install. Bump it
before each release.

## Requirements the workflow handles for you

- **JDK 17 exactly.** Bubblewrap's `JdkHelper` rejects other versions.
- **`~/.bubblewrap/config.json`** must exist with `jdkPath` and `androidSdkPath`,
  or the CLI stops and asks questions, which hangs CI.
- **`bubblewrap update --skipVersionUpgrade`** before `build`, so the project is
  generated and no version prompt appears.
- **`BUBBLEWRAP_KEYSTORE_PASSWORD` / `BUBBLEWRAP_KEY_PASSWORD`** as environment
  variables, so signing never prompts.
- **`--manifest` points at the JSON file**, not the folder.

`bubblewrap init` is interactive and cannot run in CI. That is why
`twa-manifest.json` is committed here: `update` regenerates the whole Android
project from it without asking anything.
