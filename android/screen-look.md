# "Olha essa tela" on Android: the screen capture path

The desktop feature lives in src/look (engine) and ui/look (chat phrase, panel, watch mode). On a phone the
same opinion needs a picture of the screen, which Android only gives through MediaProjection after the person
says yes in the system dialog every session. Not built here yet, because the Java cannot be compiled in this
environment and a broken plugin would break the APK build. The path, step by step:

1. AndroidManifest.xml (android/overlay/app/src/main):
   - `<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION" />`
   - a `ScreenLookService` with `android:foregroundServiceType="mediaProjection"` (Android 14 requires the
     service to be in the foreground with that type before `getMediaProjection` is called).
2. HiveNativePlugin.java: `@PluginMethod lookScreen(call)`:
   - `MediaProjectionManager.createScreenCaptureIntent()` started with `startActivityForResult`
     (Capacitor: `@ActivityCallback`). A "no" resolves `{ refused: true }`; nothing is captured.
   - on "yes": start ScreenLookService (ongoing notification "hivedesk is looking at the screen", which is
     the visible "on" sign), then `getMediaProjection(resultCode, data)`.
   - `ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)` + `createVirtualDisplay(...)`; take the first
     image, copy to a Bitmap, compress to PNG/JPEG, base64, resolve `{ dataUrl, width, height }`, then stop
     the projection and the service at once (watch mode keeps it and takes a frame every few seconds).
   - `FLAG_SECURE` windows (banking apps, password fields in many apps) come out black: Android itself skips
     them, which matches the desktop privacy rule.
3. android/web/native.js: `lookScreen()` wrapper; android/web/app.js: the chat phrase from ui/look/intent.js
   (detectLook / detectWatch) calls it and sends the picture with the opinion prompt of src/look/opinion.js
   (buildLookPrompt, OPINION_SCHEMA) to the on-device vision model, or to the paired desktop.
4. Marks: the desktop draws on the live overlay; on the phone the marks are drawn on the picture in the chat
   (the same rects and arrows from pointsToOverlay, as ui/look/index.js markedPicture does).
