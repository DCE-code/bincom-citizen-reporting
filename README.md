# Citizen Reporting

A Cordova Android app and small Node.js API for sharing community incident reports.

## Assessment features

- Account registration and login, with a personal reports view.
- Submit an incident by category, with a description, optional image, and optional GPS coordinates.
- Browse all submitted reports or filter by category.
- Refresh the incident list automatically while the app is open. New reports trigger an in-app/browser notification; Android checks again when the app resumes.
- Configure and test the API address from the **Server** button in the app.

Notifications are foreground polling, not push notifications. The app cannot guarantee delivery while it is closed or suspended by the operating system.

## Run locally

Install dependencies and start the API/web preview:

```powershell
npm.cmd install
npm.cmd start
```

Open `http://localhost:3000`. Data is stored locally in `server-data.json`, which is ignored by Git. This JSON-file backend is intended for the class demo, not a public production service.

## Build Android

Install JDK 17 and the Android SDK, including the SDK platform and build tools required by Cordova Android 15. Set `JAVA_HOME` and `ANDROID_HOME` (or `ANDROID_SDK_ROOT`), then run:

```powershell
npm.cmd run build:android
```

The debug APK is written under `platforms/android/app/build/outputs/apk/debug/`.

The default Android API URL (`http://10.0.2.2:3000`) works only in the Android emulator when the API server is running on the same computer. For a physical phone, configure a reachable HTTPS API URL in **Server** settings. Do not expose the demo JSON-file server directly to the public internet.

## Tests

```powershell
npm.cmd test
```
