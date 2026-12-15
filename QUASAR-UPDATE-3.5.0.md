# QUASAR 3.5.0 — native calls and original design update

This build also fixes invisible or low-contrast buttons in Android WebView and keeps the mobile composer usable on narrow screens.

It also adds the chat improvements requested for the next update:

- Record and send voice messages in direct messages and groups.
- Swipe a message from left to right to reply.
- BOOST gifts play the animated unlock celebration with a matching sound.
- `#announcements` stays read-only for ordinary members; admins, the group owner, staff, and the app owner can publish there.

These three chat improvements are web updates. If the phone already has the
QUASAR 3.5.0 native-call APK, no new APK is required just for them.

This update makes calls work directly inside QUASAR:

- Android calls use a native **QUASAR call screen** and native WebRTC audio/video.
- A closed app can show a full-screen incoming-call screen.
- The notification has **Answer** and **Decline**.
- Tapping the call opens the incoming-call screen; only **Answer** joins the call.
- The microphone handshake, WebRTC audio/video, mute, deafen and screen sharing are native Android features.
- Nitro chat files have **no QUASAR MB limit or storage quota**, so large videos
  and files can be sent to friends. Uploads travel in small pieces and downloads
  stream back in pieces, including video seeking.
- Nitro accounts can also send **`.apk` files**. Only install APK files from
  people and sources you trust.
- Profile pictures and backgrounds stay at **150 MB per image** and **250 MB total**.
  Profile images are not reduced by a megapixel limit.
- Everyone can change their username **once every 30 days** and their display
  name **once every 14 days**. Saving the same value does not restart a timer,
  and avatar, banner, bio or status changes do not affect either timer.
- The mobile profile button no longer clips or overlaps the settings button.
- The account area now uses one rounded Discord-style bottom panel with the
  avatar, name, status, notification bell, and settings button. The duplicate
  rail account controls are hidden, so only one account panel is visible.
- The app has a new original cosmic-glass look with indigo space surfaces,
  lavender/aqua/coral accents, softer panels, rounded controls and calmer spacing.
  Every existing screen and feature remains available.

Firebase is only for ringing and notifications. The voice still travels over
WebRTC between the two phones. On a restrictive network, calls can still need a
TURN relay; Firebase does not carry the audio.

## 1. Upload the web source to GitHub

Put the contents of `QUASAR-UPDATE-3.5.0.zip` into the GitHub repository
`M1RD1T0R/quasar`, branch `main`. Bonto pulls from GitHub; do not deploy this
ZIP directly to Netlify.

If you are using GitHub Codespace, first upload `QUASAR-UPDATE-3.5.0.zip` into
the repository root — the folder that contains `.git`. Then run these commands
one at a time in the Terminal:

```bash
cd /workspaces/quasar
```

```bash
unzip -o QUASAR-UPDATE-3.5.0.zip
```

```bash
git add .
```

```bash
git commit -m "Fix QUASAR account panel"
```

```bash
git push origin main
```

If Git asks for authentication, sign in to GitHub in the browser first. Do not
paste passwords, Firebase JSON, or private keys into the terminal chat.

## 2. Send an APK to a friend

1. Make sure the sender has Nitro (the site owner, staff, or a gifted account).
2. Open the chat and tap the paperclip.
3. Choose the `.apk` file from the phone's file manager or Documents picker.
4. Send it like any other attachment.
5. The friend taps the APK attachment to download it, then opens the downloaded
   file. Android may ask for permission to install apps from that browser or
   file manager. Only install APKs from people you trust.

If the installed QUASAR app is already version 3.5.0 or newer, this web update
does not require another Android APK just to send `.apk` files.

## 3. Pull it into Bonto

1. Open the Bonto `quasar` app.
2. Open **Settings → Git Remote**.
3. Confirm the remote is `https://github.com/M1RD1T0R/quasar.git`.
4. Confirm the branch is `main`.
5. Tap **Replace with Remote** or **Pull**.
6. Wait for **Success** and a new **Last synced** time.
7. Tap **Deploy** or **Restart** if Bonto does not deploy automatically.

## 4. Build the new Android APK only if needed

The call actions are native Android code. If the phone does not yet have the
native-call APK, build it once. The new visual look itself is a web update and
works in an already-installed version 3.5.0+ app without another APK.

1. Open GitHub → **Actions** → **Build QUASAR Android APK**.
2. Tap **Run workflow**.
3. Wait for the green tick.
4. Download `app-release-signed.apk` from the run's artifact.
5. Install it over the existing QUASAR app.

The existing Firebase and Android signing secrets are enough. Do not change the
package ID. The app should update in place because it uses the same signing key.

## 5. Test the call

1. Close QUASAR completely.
2. Have a friend call you.
3. You should see a QUASAR call notification with **Answer** and **Decline**.
4. Tap the call to open the incoming-call screen without joining.
5. Tap **Answer** to join.
6. Tap **Decline** to stop the call without joining.

If the phone restricts full-screen intents, Android may show the normal
high-priority call notification instead. The Answer and Decline buttons still
work.
