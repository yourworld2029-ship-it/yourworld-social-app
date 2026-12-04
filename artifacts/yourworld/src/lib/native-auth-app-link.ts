export type NativeAuthAppLink = {
  code: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  errorDescription: string | null;
  hash: string;
  redirect?: string;
  ref?: string;
  referralSignup: boolean;
  socialSignup: boolean;
};

export function parseNativeAuthAppLink(
  rawUrl: string,
  expectedAppUrl: string,
): NativeAuthAppLink | null {
  try {
    const url = new URL(rawUrl);
    if (url.origin !== new URL(expectedAppUrl).origin || url.pathname !== "/auth") {
      return null;
    }

    const fragment = new URLSearchParams(url.hash.slice(1));
    return {
      code: url.searchParams.get("code"),
      accessToken:
        fragment.get("access_token") ?? url.searchParams.get("access_token"),
      refreshToken:
        fragment.get("refresh_token") ?? url.searchParams.get("refresh_token"),
      errorDescription:
        fragment.get("error_description") ??
        url.searchParams.get("error_description"),
      hash: url.hash.slice(1),
      redirect: url.searchParams.get("redirect") ?? undefined,
      ref: url.searchParams.get("ref") ?? undefined,
      referralSignup: url.searchParams.get("referral_signup") === "1",
      socialSignup: url.searchParams.get("social_signup") === "1",
    };
  } catch {
    return null;
  }
}
