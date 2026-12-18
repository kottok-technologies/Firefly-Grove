# Android dependency maintenance

## Fragment SDK Index notice — December 18, 2026

Google Play flagged `androidx.fragment:fragment:1.1.0` in uploaded version code 30 (0.1.1). The store runtime dependency report confirmed that Play services basement 18.9.0 requests Fragment 1.1.0, and Play services base 18.5.0 requests 1.0.0. This is a transitive library; Firefly Grove does not use Fragment directly.

The app module now declares a dependency constraint for `androidx.fragment:fragment:1.9.2`, the [stable AndroidX release from December 16, 2026](https://developer.android.com/jetpack/androidx/releases/fragment#1.9.2). Normal Gradle conflict resolution upgrades the old requests, while allowing a future dependency to select a newer version. The SDK Index warning is not suppressed, and the Google SDKs are retained.

Verify the selected version with:

```text
android/gradlew -p android :app:dependencyInsight --configuration storeRuntimeClasspath --dependency androidx.fragment:fragment
```

Validate Android compilation, JVM tests, lint, and store AAR metadata with:

```text
android/gradlew -p android assembleDebug lintDebug testDebugUnitTest checkStoreAarMetadata
```

The existing signed build-30 and build-31 files are unchanged. A subsequent requested release must package this change and be uploaded to Play Console for Google to assess the updated dependency. Historical notices for older uploaded artifacts can remain. This dependency change does not bump the game version, build signed distribution artifacts, or change the Android 12 minimum.
