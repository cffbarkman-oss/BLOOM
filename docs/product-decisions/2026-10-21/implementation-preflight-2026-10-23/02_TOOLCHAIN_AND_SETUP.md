# Toolchain assessment and setup plan

## Local observations

Mac: arm64, macOS 26.3.1, 8 GiB memory, approximately 74 GiB available disk when inspected. Node 24.18.1, npm 11.16.0, Git 2.50.1. Full Xcode is absent at /Applications/Xcode.app; active developer directory is CommandLineTools; xcodebuild reports it requires full Xcode and simctl cannot be found. Android Studio and the standard Android SDK directory were absent; java_home found no Java runtime. adb, emulator, CocoaPods, Homebrew, PostgreSQL, Docker and Podman were not found on PATH. This is a bounded inventory, not a search of every possible custom installation.

A bundled pnpm wrapper exists inside the Codex runtime. Its --version probe timed out after ten seconds; do not treat it as installed/working project infrastructure. npm --version succeeds. Recommend npm workspaces and a checked-in package-lock for the initial setup unless a future compatibility test demonstrates a reason for another manager. This is a routine implementation recommendation, not a global package-manager change.

## Version candidates checked without installation

| Component | Candidate or constraint | Evidence and limit |
| --- | --- | --- |
| Node | Existing 24.18.1 | Satisfies inspected Next and Expo/RN engine ranges; full dependency build not tested |
| Next.js | 16.4.2 | Registry metadata; Node >=20.9; React 19 permitted |
| Expo | 58.0.17 | Registry metadata; supported Node range includes 24.18.1 |
| React / React DOM | 19.3.0 | Expo's own bundled dependency mapping; do not choose unrelated latest 19.3.1 solely because it exists |
| React Native | 0.88.0 | Expo SDK 58 mapping |
| Expo development client/router | ~58.0.14 / ~58.0.25 | Expo bundled map; resolve and lock exact patches after authorized install |
| TypeScript | SDK/template-compatible stable version, exact pin pending | Registry latest observed 7.0.2 is discovery only, not automatically selected |
| PostgreSQL | Supported stable local release, not an RC | Exact package/version selected during authorized setup; no local server presently qualified |

Sources checked 23 October: [Next installation](https://nextjs.org/docs/app/getting-started/installation), [Expo compatibility table](https://docs.expo.dev/versions/latest/), npm registry metadata for the named packages, and the [Expo 58.0.17 dependency map](https://unpkg.com/expo@58.0.17/bundledNativeModules.json). Pin exact dependencies in the first authorized install and verify the lockfile. Metadata compatibility is not a successful build, vulnerability audit or validation of future wallet/media SDKs.

## Native tooling path

Expo's current table requires Xcode 26.4+ for SDK 58 and Android compile SDK 37/target 36. Apple's [Xcode requirements](https://developer.apple.com/xcode/system-requirements) list Xcode 26.6 as compatible with macOS 26.2 through 26.x, which includes this Mac's 26.3.1. Thus a compatible version exists without assuming a macOS upgrade. Verify availability and exact SDK requirements again at setup; do not install the latest Xcode blindly, because the current latest listed versions require a newer macOS.

For iOS, the proposed setup is compatible full Xcode, a simulator runtime, selected command-line developer path and the Ruby/CocoaPods tools required by the chosen native build. Apple account, download access or license acceptance may require owner action. No paid Apple developer membership is proposed merely to run a simulator. Device distribution and push capabilities remain separate checks.

For Android, install the [Expo-documented Android toolchain](https://docs.expo.dev/workflow/android-studio-emulator/): compatible JDK/Gradle, Android Studio or equivalent SDK tooling, required platform/build tools, platform tools and an arm64 emulator image. Record versions and actual native build output. Physical phone availability is not verified. Use [development builds](https://docs.expo.dev/get-started/set-up-your-environment/); Expo Go or a responsive browser is not proof of the accepted native app.

Run one heavy native build/emulator at a time on this 8 GiB Mac and measure memory/disk use before expanding parallelism. Do not promise smooth dual-emulator execution. Available disk is a snapshot, not proof all runtimes/downloads will fit. No hardware purchase or paid cloud-build fallback is selected.

## Local database and services

Use a supported PostgreSQL distribution listed by the [PostgreSQL macOS download page](https://www.postgresql.org/download/macosx/), such as a reviewed Postgres.app distribution, after explicit setup approval. No container runtime is presently available; adding Docker is not required by the architecture. Keep a dedicated Bloom data directory, local-only listener, role and database, with no access to other project stores. Start/stop explicitly; no machine-wide service or automatic startup unless approved. Verify port availability at activation without inspecting unrelated service contents. Never repurpose AstraSol services or credentials.

## Proposed setup acceptance

Record working authenticated Git access and an isolated checkout; exact Node/npm and package lock; one native empty-app build on each OS target after coding is authorized; database start/query/stop and isolated data persistence; scoped web/shared checks; no hidden paid service activation. The empty-app build itself is scaffolding, so it is outside environment-only approval and this preflight. Installing tools alone cannot pass Checkpoint 1 acceptance.

For the next environment-only step, validate tools with version/runtime availability and a disposable empty database, but do not generate an application. Source dependencies and acceptance tests follow only after build authorization. Existing toolchain holes mean the earlier 21–34 person-day range retains setup uncertainty; no calendar launch date follows from it.
