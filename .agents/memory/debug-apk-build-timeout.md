---
name: Debug APK build timeout
description: Avoid publishing stale APKs when a clean Gradle build outlasts the foreground shell timeout.
---

Clean Capacitor Android Debug builds can exceed the foreground shell command timeout and be terminated before producing an APK. A file already present in the output directory may therefore be stale. Web source changes must also be bundled before `cap sync`, or Gradle can package old JavaScript.

**Why:** The clean build in this workspace exceeded the five-minute foreground limit while compiling Android plugins, leaving no newly packaged APK. Separately, `cap sync` copies the generated Capacitor web directory; it does not compile changed React source.

**How to apply:** For a web-code fix, run the artifact build first, then `cap sync android`, then `clean assembleDebug --no-build-cache` as a background shell task. Monitor for `BUILD SUCCESSFUL`, verify the expected web bundle is packaged, and only then stage it for download.

Do not rely on Gradle's default heap for this project's clean Android builds; use a bounded larger heap and limited worker concurrency without changing app behavior.

**Why:** The default 512 MiB heap exhausted memory during D8 processing. A 2 GiB heap with two workers completed the same clean build.

**How to apply:** Check available memory and set build-invocation JVM and worker limits, rather than editing application code or treating an existing APK as a successful new build.

`GRADLE_OPTS=-Xmx2g` only increases the launcher/client heap; Gradle's daemon can still start with its default 512 MiB and fail during D8 dex merging.

**Why:** A clean APK build exhausted Java heap in `:app:mergeExtDexDebug` even though the launcher was given a 2 GiB heap.

**How to apply:** Pass `-Dorg.gradle.jvmargs=-Xmx2g` to the Gradle invocation and keep worker concurrency limited; confirm the daemon command includes `-Xmx2g` before waiting for D8.
