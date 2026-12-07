# YourWorld iOS target

This Capacitor iOS project is generated from the pinned Capacitor packages in
the workspace. After changing web assets, run:

```sh
pnpm --filter @workspace/yourworld run build
pnpm --filter @workspace/yourworld run sync:ios
```

Open `ios/App/App.xcodeproj` on a Mac with Xcode, select the App target, choose
the owner's Apple Developer Team, set a unique production bundle identifier,
and configure signing/provisioning before creating an archive. The workspace
cannot validate Xcode signing, an App Store archive, device permission prompts,
or App Store Connect settings.

## Sign in with Apple deletion

The server attempts Apple authorization revocation during in-app account
deletion when the authenticated user has an Apple identity, a provider access
or refresh token is available in the current Supabase session, and all of these
Replit Secrets are configured:

- `APPLE_CLIENT_ID` — the exact App ID or Services ID used by the Supabase
  Apple provider.
- `APPLE_TEAM_ID` — the Apple Developer Team ID.
- `APPLE_KEY_ID` — the Sign in with Apple key ID.
- `APPLE_PRIVATE_KEY` — the matching `.p8` private key, stored only as a
  server-side secret.

No Apple credentials are present in this workspace, so live revocation has not
been exercised. If a token is unavailable, the provider is not configured, or
Apple's endpoint cannot be reached, account deletion still completes and the
user is told to remove YourWorld manually from their Apple ID sign-in settings.

## App Store handoff

The owner still needs a Mac with a supported Xcode version, an Apple Developer
account, a unique bundle identifier, signing certificates/profiles, App Store
Connect app metadata and privacy answers, and a device/archive review of every
permission prompt and native feature. Generate and inspect Xcode's privacy
report before submitting; the checked-in manifest is based on the current
app's account, social, media, location-sharing, support, and monetization
behavior, and does not replace the owner's App Store Connect privacy answers.

For HTTPS OAuth return links, the App target includes the deployed app domain
as an Associated Domain. Set the server-side `APPLE_TEAM_ID` value to the
10-character Apple Developer Team ID and publish the web app so
`/.well-known/apple-app-site-association` can serve the matching app identifier.
Then enable the Associated Domains capability for the same App ID in the Apple
Developer account before making the signed iOS archive.
