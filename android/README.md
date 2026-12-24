# DemoRoom for Android

The native Android prototype supports account creation, sign-in, private demo links, access requests and shared listening sets. It uses Android views and the system media player.

Share a single plain-text link to **DemoRoom** from the Android share sheet, or paste it after signing in. The app opens the destination after registration or login. Full links must use the configured server. If prompted, tap **Request access**, then **Refresh access** once the creator approves you. A set shows only tracks you can already play. **Play all** requests each recording as the previous one finishes. Tap **Play** on a row to listen to just that track.

The session lives in memory. Audio uses temporary private storage and playback stops when the app moves to the background. Verified web links and background playback remain future work.

## Debug build

Use the JDK bundled with Android Studio and install Android SDK Platform 36. Open this directory in Android Studio or build it from the repository root.

```powershell
./android/gradlew.bat -p android assembleDebug lintDebug
```

The debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Its API origin is `http://127.0.0.1:4317`. Run the [local backend](../README.md#run-locally) with sample data, then connect it to the emulator or phone over ADB.

```powershell
$device = 'emulator-5554'
adb -s $device reverse tcp:4317 tcp:3000
adb -s $device install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Substitute your actual device ID and backend port if they differ. Sign in using a sample account and paste an approved `/s/…` path or a `/sets/…` path from the sample server. Full URLs must match the configured origin.

## Remote phone pilot

For browser and Android testing on cellular or Wi-Fi, follow the [phone pilot guide](../docs/phone-pilot.md). Its debug-signed APK uses a separate `.pilot` application ID and the temporary HTTPS origin. Use the supplied pilot credentials. Registration is disabled for this deployment. Each replacement hostname needs a new APK.

## Wi-Fi sample preview

The Wi-Fi APK connects directly to the workstation over the local network. Run the backend with sample data, put the phone and workstation on the same trusted network, and use the workstation’s LAN IPv4 address. The preview forwards the native listening API to the loopback backend. The APK trusts the preview’s public certificate and keeps the normal TLS hostname check.

From the repository root, use OpenSSL to create a certificate for the workstation’s test address. Keep the private key in the temporary folder.

```powershell
$lan = '192.168.1.10' # Set this to the workstation's LAN IPv4 address
$wifi = Join-Path $env:TEMP 'demoroom-wifi-preview'
New-Item -ItemType Directory -Force "$wifi/res/raw" | Out-Null
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 14 `
  -subj '/CN=DemoRoom Wi-Fi Preview' -addext "subjectAltName=IP:$lan" `
  -keyout "$wifi/preview-key.pem" -out "$wifi/res/raw/demoroom_wifi_ca.pem"
node scripts/wifi-preview.mjs $lan "$wifi/res/raw/demoroom_wifi_ca.pem" "$wifi/preview-key.pem" 3000
```

In a second terminal, set the same values for `$lan` and `$wifi` and build the Wi-Fi APK.

```powershell
./android/gradlew.bat -p android "-PdemoRoomWifiOrigin=https://${lan}:4443" "-PdemoRoomWifiResources=$wifi/res" assembleWifi lintWifi
```

Install `android/app/build/outputs/apk/wifi/app-wifi.apk`. This replaces the USB debug build. Use a sample account and paste a relative link such as `/sets/…` from the sample backend. Playback works with the cable unplugged while the workstation and preview server are reachable. If the workstation’s address changes or its certificate expires, regenerate the certificate and rebuild the APK.

## Release origin

Pass `-PdemoRoomOrigin=https://your-demo-room-host` when building a release. Release builds only accept an HTTPS origin. Without the property, the app displays a server configuration message. Release signing and distribution are outside the prototype build.
