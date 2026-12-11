# Maxness Device Agent (Android)

Company-phone monitoring agent for the Maxness CRM. **Lawful use only:** company-owned devices, with the user's
knowledge; the agent shows a permanent "Company device — monitored" notification and is never disguised. Protocol
and server side: [`../docs/DEVICE_AGENT.md`](../docs/DEVICE_AGENT.md).

## Build

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
./gradlew :app:assembleDebug        # debug APK → app/build/outputs/apk/debug/
./gradlew :app:assembleRelease      # release (needs a signing config, see below)
```

No external dependencies (framework + `org.json` + `HttpsURLConnection` only), so the APK is tiny.

## Release signing (required for production + self-update)

Self-update installs only an APK signed with the **same key** as the installed build, so create ONE release
keystore and keep it safe — every future update must use it.

```bash
keytool -genkey -v -keystore maxness-agent.jks -alias agent -keyalg RSA -keysize 2048 -validity 10000
```
Add a `signingConfigs`/`release` block to `app/build.gradle` (keystore path + passwords from env, never committed),
then `assembleRelease`.

## Install as Device Owner (uninstall-protection + silent self-update + app lock)

Device Owner can only be set on a **freshly reset** phone with **no accounts added**:

```bash
adb install app/build/outputs/apk/release/app-release.apk
adb shell dpm set-device-owner com.kvlbusinesssolutions.deviceagent/.AdminReceiver
```
Then open the app and enter the 8-digit enrolment code from CRM → Administration → Devices → Add phone.
(Without Device Owner the app still monitors via normal runtime permissions — it just can't block its own uninstall
or self-update silently.)

## Self-update hosting

Host the new signed APK at an HTTPS URL and set in the CRM env:

```
AGENT_LATEST_VERSION_CODE=2        # the new app/build.gradle versionCode
AGENT_APK_URL=https://.../MaxnessDeviceAgent.apk
```
Every enrolled phone sees this in its next `/api/devices/sync` response and updates itself. Bump `versionCode`
in `app/build.gradle` for each release.
