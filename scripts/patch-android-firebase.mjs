import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projectDir = path.resolve(process.argv[2] || '.');
const manifestPath = path.join(projectDir, 'twa-manifest.json');
const appDir = path.join(projectDir, 'app');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const packagePath = String(manifest.packageId).split('.').join('/');
const javaTarget = path.join(appDir, 'src/main/java', packagePath);
const overlayJava = path.join(repoRoot, 'android/firebase-overlay/src/main/java', packagePath);

const googleServicesSource = path.join(projectDir, 'google-services.json');
const googleServicesTarget = path.join(appDir, 'google-services.json');
if (!fs.existsSync(googleServicesTarget) && fs.existsSync(googleServicesSource)) {
  fs.copyFileSync(googleServicesSource, googleServicesTarget);
}
if (!fs.existsSync(googleServicesTarget)) {
  throw new Error('google-services.json is missing. Add the Firebase Android config before building.');
}

fs.mkdirSync(javaTarget, { recursive: true });
for (const file of fs.readdirSync(overlayJava)) {
  fs.copyFileSync(path.join(overlayJava, file), path.join(javaTarget, file));
}

function replaceFile(file, transform) {
  const source = fs.readFileSync(file, 'utf8');
  const next = transform(source);
  if (next !== source) fs.writeFileSync(file, next);
}

replaceFile(path.join(projectDir, 'build.gradle'), source => {
  let next = source.replaceAll('jcenter()', 'mavenCentral()');
  if (!next.includes("classpath 'com.google.gms:google-services:4.4.2'")) {
    next = next.replace(
      /(classpath 'com\.android\.tools\.build:gradle:[^']+')/,
      "$1\n        classpath 'com.google.gms:google-services:4.4.2'",
    );
  }
  return next;
});

replaceFile(path.join(appDir, 'build.gradle'), source => {
  let next = source;
  if (!next.includes("apply plugin: 'com.google.gms.google-services'")) {
    next = next.replace(
      /(plugins\s*\{[\s\S]*?\}\s*)/,
      "$1\napply plugin: 'com.google.gms.google-services'\n",
    );
  }
  if (!next.includes('resValue "string", "apiBaseUrl"')) {
    next = next.replace(
      /(        resValue "string", "hostName", twaManifest\.hostName)/,
      "$1\n        resValue \"string\", \"apiBaseUrl\", 'https://' + twaManifest.hostName",
    );
  }
  if (!next.includes('proguardFiles getDefaultProguardFile')) {
    next = next.replace(
      /(buildTypes\s*\{\s*release\s*\{\s*minifyEnabled true)/,
      "$1\n            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'",
    );
  }
  if (!next.includes("com.google.firebase:firebase-messaging:24.1.0")) {
    next += "\ndependencies {\n    implementation 'com.google.firebase:firebase-messaging:24.1.0'\n    implementation 'androidx.core:core:1.13.1'\n}\n";
  }
  return next;
});

replaceFile(path.join(appDir, 'src/main/AndroidManifest.xml'), source => {
  let next = source;
  if (!next.includes('android.permission.INTERNET')) {
    next = next.replace(
      /(<manifest\b[^>]*>)/,
      "$1\n\n    <uses-permission android:name=\"android.permission.INTERNET\"/>",
    );
  }
  for (const permission of [
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.USE_FULL_SCREEN_INTENT',
    'android.permission.VIBRATE',
    'android.permission.WAKE_LOCK',
  ]) {
    if (!next.includes(`android:name="${permission}"`)) {
      next = next.replace(
        /(<manifest\b[^>]*>)/,
        `$1\n\n    <uses-permission android:name="${permission}"/>`,
      );
    }
  }
  if (!next.includes('android:name=".FcmMessagingService"')) {
    next = next.replace(
      /(\s*)(<\/application>)/,
      "$1    <service android:name=\".FcmMessagingService\" android:exported=\"false\">\n" +
      "$1        <intent-filter>\n" +
      "$1            <action android:name=\"com.google.firebase.MESSAGING_EVENT\"/>\n" +
      "$1        </intent-filter>\n" +
      "$1    </service>\n" +
      "$1    <receiver android:name=\".NotificationReplyReceiver\" android:exported=\"false\"/>\n" +
      "$1$2",
    );
  } else if (!next.includes('android:name=".NotificationReplyReceiver"')) {
    next = next.replace(
      /(\s*)(<\/application>)/,
      "$1    <receiver android:name=\".NotificationReplyReceiver\" android:exported=\"false\"/>\n$1$2",
    );
  }
  if (!next.includes('android:name=".CallActionReceiver"')) {
    next = next.replace(
      /(\s*)(<\/application>)/,
      "$1    <receiver android:name=\".CallActionReceiver\" android:exported=\"false\"/>\n$1$2",
    );
  }
  return next;
});

fs.writeFileSync(
  path.join(appDir, 'proguard-rules.pro'),
  `-keep class ${manifest.packageId}.** { *; }\n`,
);

console.log(`Patched Firebase native notifications into ${projectDir}`);
