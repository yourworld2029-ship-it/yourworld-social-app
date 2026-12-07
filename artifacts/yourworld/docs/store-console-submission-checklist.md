# Google Play and Apple Store Submission Checklist

**Status:** Draft for owner review. This is an evidence inventory, not legal advice,
a completed store declaration, or a statement that either store has approved the app.
**Reviewed:** 24 November 2026.

## Executive summary

The checked-in project is not ready for an honest final store-console submission yet.
Some repository facts can be used to prepare draft answers, but store declarations
must also include the actual release artifact, third-party SDK behavior, live
provider settings, and verified business details.

Release blockers and owner-only confirmations:

1. The native Android video picker now uses the system Photo Picker on Android 13+
   and an openable content picker on older versions. Broad photo/video read
   permissions are absent from the checked-in and merged release manifests. Confirm
   that any existing Play Console permission declaration matches the uploaded AAB.
2. The Android manifest now explicitly disallows cleartext traffic. Static URL
   builders require HTTPS for the app API and Supabase, but no Android device or
   runtime SDK traffic capture was available; do not make a blanket Data Safety
   encryption claim until the final artifact and provider traffic are verified.
3. The workspace has a debug APK but no verified production AAB or signed release.
   Release signing is conditional on owner-managed signing configuration.
4. The iOS project is configured as version `1.0` / build `1`, and no signed Xcode
   archive or App Store Connect record was available to inspect.
5. The live privacy-policy URL, final advertising/sponsored-content declaration,
   Data Safety answers, Apple privacy answers, reviewer credentials, and
   developer/trader identity details require owner or production-console review.

## Facts verified in the repository

| Item | Verified project fact | Submission implication |
| --- | --- | --- |
| Android package/version | Package `com.yourworld.app`; version name `1.0.492`; version code `492`. | Confirm the uploaded artifact carries this intended version and has a unique, increasing version code. |
| Android API level | `compileSdk` and `targetSdk` are both 36. | This meets Google's current API 36 submission threshold effective 31 August 2026, subject to inspection of the final uploaded bundle. |
| Android media permissions | The native video selection flow uses `MediaStore.ACTION_PICK_IMAGES` on Android 13+ and `ACTION_GET_CONTENT` with a URI read grant as fallback. The source and merged release manifests do not request `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_MEDIA_VISUAL_USER_SELECTED`, or `READ_EXTERNAL_STORAGE`. `WRITE_EXTERNAL_STORAGE` is limited to API 28 for the separate legacy Reel-to-Gallery save path; that plugin requests it only below Android 10. | Verify the uploaded AAB has the same merged manifest and reconcile or remove any old Play Console photo/video permission declaration. |
| Android release output | A debug APK exists. No release AAB was found in the inspected output directory. The Gradle release signing configuration is enabled only when owner-supplied release signing settings exist. | A debug APK is not the Google Play release artifact. Build and inspect a signed release AAB using the owner's persistent signing setup and Play App Signing. |
| Android cleartext setting | The app manifest and merged release manifest now set `android:usesCleartextTraffic="false"`. Static app URL helpers require HTTPS for the configured Supabase project and media API; no production `http://` network endpoint was found in the inspected app source. | No Android device or runtime SDK traffic capture was available. Verify the final signed release and third-party SDK requests before claiming every data type is encrypted in transit. |
| Android verification | Native privacy checks pass 9/9; Gradle unit tests pass 11/11; Android test sources compile; release manifest processing succeeds. The merged release manifest targets API 36, omits broad media-read permissions, caps gallery-write permission at API 28, and disallows cleartext. | No connected Android device or emulator was available, so the picker instrumentation test and runtime SDK traffic capture have not been run. |
| Android ads SDK | Google Mobile Ads and UMP are included in Android Release. The production app and four ad-unit IDs are configured; UMP refreshes consent and the SDK initializes only when consent allows. All live placements remain disabled. The Admin test plugin and Google demo app/interstitial IDs remain Debug-only. | Verify the final AAB's manifest and dependency graph. Creator-supplied sponsored posts still need an accurate Play ads declaration. |
| Creator promotions | The app has paid-promotion declarations and the public policy allows creators to post third-party sponsored promotions with disclosure. | Review how these posts actually appear in the feed before answering Google's ads question; do not infer the answer from SDK presence alone. |
| Account access/deletion | Account creation/sign-in and in-app account deletion exist in the app. | Supply a dedicated reviewer account and sign-in/OTP instructions privately in each console; test deletion on the release build. Do not put credentials in this document or source code. |
| Child safety | Public guidelines prohibit child sexual abuse and exploitation; the app has in-app reporting paths and the confirmed child-safety contact `yourworld2029@gmail.com`. A full surface-by-surface operational test is still pending. | Confirm the email is monitored and verify the report-to-reviewer workflow before completing the Play child-safety self-certification. |
| iOS project | iOS deployment target is 15.0; bundle ID is currently `com.yourworld.app`; Xcode marketing version/build are `1.0` / `1`. Permission-purpose strings exist for camera, microphone, location, and photo library. Associated Domains and the app-site-association handler are configured for the deployed host. | Set the 10-character `APPLE_TEAM_ID` server value, publish, confirm the AASA URL returns the app ID, enable Associated Domains for that App ID, then set the Apple team/signing and archive on macOS/Xcode. |
| Apple privacy manifest | `PrivacyInfo.xcprivacy` declares account, payout, location-sharing, user-content, identity, product-interaction, and support categories; it sets `NSPrivacyTracking` to false. Contacts-list, purchase-history, and diagnostic-data declarations were removed because those collection flows were not found in the current app. | A privacy manifest is not a substitute for App Store Connect's App Privacy answers. Validate the remaining categories against the final iOS binary and its third-party SDKs. |
| Published privacy page | The app has a public `/privacy` route. | Confirm the final production URL is active worldwide, public without login, and matches the release's actual data handling before adding it to either listing. |

## Google Play Console draft

Use **Play Console → Policy and programs → App content**. Save uncertain answers as
a draft rather than submitting guessed values.

| Console declaration | Evidence-based draft | Still needs confirmation |
| --- | --- | --- |
| Privacy policy | Use the public YourWorld Privacy Policy route (`/privacy`). Google requires an active, globally accessible HTTPS page without login or geographic restrictions. | Verify the production URL from a logged-out browser and paste that exact URL into Play Console. |
| Data Safety — collection | **Yes.** The app transmits user data off-device for account, social, media, chat, safety, payout, and technical-delivery features. Google's form includes data sent by SDKs and app-controlled WebViews. | Reconcile the final release binary and provider SDK disclosures with the live Supabase, Cloudflare, Firebase, Gemini, SMTP, and hosting configurations. |
| Data Safety — likely data types | Prepare entries for: name, email and phone; account/user IDs; user photos/videos/audio and other posts; personal messages; search history; product interactions (views, follows, likes, saves); precise location when a user deliberately shares live location; device/other IDs used for video-view validation and push; financial/tax/payout details and documents; and any support/report or diagnostic data collected by providers. No Android phone-contacts permission was found; in-app social relationships are stored as product interactions. | Confirm whether each is collected, optional or required, its purposes, retention, and whether any transfer is to a service provider or another third party. Follow Google’s service-provider and user-initiated-sharing definitions; do not label every processor transfer as “sharing” without checking the applicable contract and data flow. |
| Data Safety — sharing | User-initiated sharing to chat recipients and configured service providers are present. Google excludes qualifying service-provider processing and some user-initiated transfers from its “sharing” definition. | For each provider, verify whether it processes data on YourWorld's behalf under the applicable terms. Confirm how the selected video-frame review is handled by Gemini and whether any provider uses data for its own purposes. |
| Data Safety — encryption in transit | The merged release manifest disallows cleartext; configured Supabase and native media API URLs are statically required to use HTTPS. **The all-data answer remains unconfirmed** because Android runtime/third-party SDK traffic was not captured on a device. | Verify the final signed release, redirects, provider SDK requests and media endpoints before answering “Yes” for all collected data. |
| Data Safety — deletion | **Yes, subject to release testing.** An in-app account deletion control and public deletion route are present. | Test on a non-owner account that app data and user media are removed or explain any required retention. Confirm the public deletion URL and status instructions work. |
| Ads | Production AdMob IDs and SDK are configured for Android, but no production ad placements are active. Creator-declared sponsored content is supported. | Inspect the production app and answer the exact Play question for ads/native sponsored content. Do not select “No” based only on placements being inactive. |
| App access / sign-in | Reviewer access is restricted by account sign-in; email or social sign-in may require verification/OTP. | Create a stable, dedicated reviewer account, provide working OTP/MFA instructions and any region-specific access steps in the private Play Console field. Do not use a personal/admin account or put credentials in public notes. |
| Target audience | Signup requires age 13+ generally and shows a 16+ confirmation when changeable device locale/time-zone settings indicate Australia. | Declare only audience age groups the product is genuinely designed for. Do not select under-13 groups unless the product is actually designed for children; do not claim that the locale/time-zone prompt verifies age or Australian location. If teens are in the intended audience, confirm the associated child-safety and local-law controls before selecting those groups. |
| Content rating / app details | The product contains public user-generated photos/videos/text, profiles, comments, direct messaging, live interactions, and optional location sharing. | Complete the current content-rating questionnaire from the actual release and moderation behavior, including frequency/severity questions. Do not infer a rating from the 13+ signup prompt. |
| Child Safety Standards | The app is a social app if declared in that Play category. Google requires published CSAE standards, an in-app feedback mechanism, CSAM handling, compliance with child-safety laws, and a child-safety point of contact. The confirmed project contact is `yourworld2029@gmail.com`. | Confirm the email is monitored and verify every report surface reaches a reviewer and supports an auditable response. Then complete the Child Safety Standards self-certification in Play Console accurately. |
| Photo/video permissions | The merged release manifest does not request broad image/video read permissions; the native video flow uses Android's system picker with URI-scoped access. Google's restricted broad-permission declaration should therefore not be needed for this build. | Compare the final uploaded AAB and Play Console's current permission declaration; remove any stale declaration or investigate if the AAB differs. |
| Target API / release artifact | Target API is 36, meeting the current API-level requirement. Google Play requires new apps to publish as Android App Bundles; Play App Signing is required for new apps. | Build and inspect a signed production AAB, enable/confirm Play App Signing, and verify the final manifest/version before upload. |
| Developer identity / trader status | Google requires verified legal account details. The visible developer name can differ from legal name. Public developer email is shown; trader status is shown in regions where required, such as the EEA/UK. | In Play Console, verify account type, legal name/address and contact information; check what is displayed for the account's country and trader status. All active developer accounts must make the EEA/UK trader/non-trader declaration by **1 February 2027**. The owner must determine the truthful status; do not guess. |

## Apple App Store Connect draft

| Console declaration | Evidence-based draft | Still needs confirmation |
| --- | --- | --- |
| Privacy policy URL | Use the public YourWorld Privacy Policy route (`/privacy`). Apple requires a privacy policy URL for iOS apps. | Verify the live HTTPS URL and confirm it describes the final iOS binary and all integrated SDKs. A privacy choices URL is optional if a valid one exists. |
| App Privacy — collection | **Yes.** The iOS product processes data for account, social, user-content, chat, location-sharing, support, verification, payout, and app-functionality features. Apple requires disclosure of collection by the developer and third-party partners unless a data type meets every optional-disclosure criterion. | Compare the shipped iOS archive, native plugins, Capacitor plugins, server requests, and provider SDK behavior to every selected data type. The checked-in privacy manifest is only evidence, not the final answer. |
| App Privacy — likely categories | Review: contact info (name, email, phone); user content (photos/videos, audio, messages, support content); user ID; device ID (the pseudonymous view-validation identifier and push token, if linked); product interaction and search history; precise location when Live Location is explicitly started; social graph/contacts; financial/payment and other financial details (creator payout and tax information); and diagnostics if collected by the app or providers. | Confirm whether address, purchase history, crash/performance diagnostics, and any additional provider-collected data are actually collected in the release. The current purchase path is disabled, but legacy tables/manifest entries exist; do not mark purchase history without checking live collection. |
| App Privacy — linked / tracking | User and device identifiers are used for app functionality and video-view validation. The iOS privacy manifest says tracking is false; AdMob/UMP are Android-only in this configuration. | Apple defines tracking by cross-company linking for advertising/ad measurement or sharing with a data broker. Verify all iOS SDKs and production analytics before answering. A `false` privacy-manifest value alone does not settle App Store Connect's tracking answers. |
| Age rating | App includes user-generated content, messaging/chat, live interactions, and optional Live Location sharing. | Complete Apple's current age-rating questionnaire truthfully, including **Shared Location** and the actual frequency of user-generated content, messaging, and live interactions. The 13+/16+ confirmation prompts do not determine Apple's rating. Review the calculated regional ratings before submission. |
| App Review information | Login is required for most features; some flows may use OTP or social sign-in. | Provide app purpose, intended audience, tested devices/OS versions, services used, regional differences, stable demo account credentials and complete OTP/MFA access steps in App Store Connect. Do not include credentials in this repository. |
| Account deletion | The app includes an in-app deletion flow, as Apple requires for apps that create accounts. | On an iPhone release build, confirm the entire account and associated user content are deleted, external cleanup failures are handled clearly, and any retained data is explained. |
| EU Digital Services Act trader status | Apple requires the account holder to declare trader or non-trader status even if the developer does not distribute in the EU. Apple says it cannot determine the status for the developer. | Owner/counsel must determine status. If the app is distributed in the EU and the developer is a trader, Apple verifies and displays trader contact information on the product page: an address (or PO Box for individuals), phone number, and email. Only the email is currently confirmed in project context; no public address or phone was verified. |
| iOS build and signing | Project targets iOS 15.0 and currently has bundle ID `com.yourworld.app`, marketing version `1.0`, build `1`. | On a Mac with Xcode, set the final unique bundle ID and intended version/build, select the owner's Apple Developer team, configure signing/provisioning, generate the archive, inspect Apple's privacy report, and test the archive on devices. None of these release steps was verified in this workspace. |

## Owner checklist before pressing Submit

1. Confirm the public production privacy-policy URL works when logged out and from outside India.
2. Reconcile all Data Safety and App Privacy answers with a signed release build and the providers' current SDK/data-processing disclosures.
3. Decide the ads declaration based on actual sponsored content and ad behavior in the submitted build.
4. Confirm the final AAB has no broad photo/video read permissions and that Play Console has no stale declaration for them.
5. Verify the signed release and all provider SDK traffic on a device before claiming every user-data path is encrypted; the source-level checks alone do not certify runtime traffic.
6. Prepare dedicated reviewer accounts, OTP/MFA directions and feature access notes in each console.
7. Complete the Google target-audience, content-rating, Child Safety Standards and trader-status sections using verified answers. The Play trader declaration deadline is 1 February 2027.
8. Complete Apple's App Privacy and age-rating questionnaires, DSA trader declaration, review information and account-deletion device test.
9. Use a signed Android release AAB and a signed iOS Xcode archive with final version metadata. Do not submit the existing debug APK as a Play release.
10. Have qualified counsel review jurisdiction-specific privacy, age-assurance, trader and data-retention declarations. This checklist does not certify legal compliance.

## Official references

### Google Play

- [Data safety section](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)
- [Prepare your app for review](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en)
- [App access instructions](https://support.google.com/googleplay/android-developer/answer/9815348?hl=en)
- [Target audience and app content](https://support.google.com/googleplay/android-developer/answer/9867159?hl=en)
- [Content rating requirements](https://support.google.com/googleplay/android-developer/answer/9859655?hl=en)
- [Child Safety Standards guidance](https://support.google.com/googleplay/android-developer/answer/14747720?hl=en)
- [Photo and video permissions](https://support.google.com/googleplay/android-developer/answer/16935362?hl=en)
- [Target API level requirements](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en)
- [Android App Bundle upload](https://developer.android.com/studio/publish/upload-bundle)
- [Developer account information](https://support.google.com/googleplay/android-developer/answer/13628312?hl=en)
- [Trader status declaration](https://support.google.com/googleplay/android-developer/answer/17594752?hl=en)

### Apple

- [App privacy details](https://developer.apple.com/app-store/app-privacy-details/)
- [Set an app age rating](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating)
- [Provide information for a complete review](https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review)
- [Account deletion requirement](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion)
- [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- [EU DSA trader requirements](https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/)
