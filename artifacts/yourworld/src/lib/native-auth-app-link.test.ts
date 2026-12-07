import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNativeAuthAppLink } from "./native-auth-app-link";
import { createAppleAppSiteAssociation } from "./apple-app-site-association";

const appUrl = "https://your-world-social-app--yourworld2029.replit.app";

test("native auth app links keep OAuth callback and signup context", () => {
  assert.deepEqual(
    parseNativeAuthAppLink(
      `${appUrl}/auth?code=oauth-code&redirect=%2Fprofile&social_signup=1&referral_signup=1&ref=ABC123`,
      appUrl,
    ),
    {
      code: "oauth-code",
      accessToken: null,
      refreshToken: null,
      errorDescription: null,
      hash: "",
      redirect: "/profile",
      ref: "ABC123",
      referralSignup: true,
      socialSignup: true,
    },
  );
});

test("native auth app links parse implicit sessions and preserve auth errors", () => {
  assert.deepEqual(
    parseNativeAuthAppLink(
      `${appUrl}/auth?social_signup=1#error_description=YW_EMAIL_2FA_REQUIRED%3Aproof&access_token=access&refresh_token=refresh`,
      appUrl,
    ),
    {
      code: null,
      accessToken: "access",
      refreshToken: "refresh",
      errorDescription: "YW_EMAIL_2FA_REQUIRED:proof",
      hash: "error_description=YW_EMAIL_2FA_REQUIRED%3Aproof&access_token=access&refresh_token=refresh",
      redirect: undefined,
      ref: undefined,
      referralSignup: false,
      socialSignup: true,
    },
  );
});

test("native auth app-link parser rejects other origins and unrelated routes", () => {
  assert.equal(
    parseNativeAuthAppLink("https://example.com/auth?code=foreign", appUrl),
    null,
  );
  assert.equal(
    parseNativeAuthAppLink(`${appUrl}/watch/video-id`, appUrl),
    null,
  );
  assert.equal(parseNativeAuthAppLink("not-a-url", appUrl), null);
});

test("Apple app-site association binds only the configured app and auth/video paths", () => {
  assert.deepEqual(createAppleAppSiteAssociation("abc123xy90"), {
    applinks: {
      apps: [],
      details: [
        {
          appIDs: ["ABC123XY90.com.yourworld.app"],
          components: [{ "/": "/auth" }, { "/": "/watch/*" }],
        },
      ],
    },
  });
  assert.equal(createAppleAppSiteAssociation(undefined), null);
  assert.equal(createAppleAppSiteAssociation("wrong"), null);
});
