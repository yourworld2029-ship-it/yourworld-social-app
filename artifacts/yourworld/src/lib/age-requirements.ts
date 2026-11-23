export type SignupMinimumAge = 13 | 16;

export type DeviceAgeSettings = {
  locale?: string | null;
  languages?: readonly string[] | null;
  timeZone?: string | null;
};

function hasAustralianLocale(locale: string | null | undefined) {
  if (!locale?.trim()) return false;

  try {
    return new Intl.Locale(locale.replaceAll("_", "-")).region?.toUpperCase() === "AU";
  } catch {
    return /(?:^|-)(?:AU)(?:-|$)/i.test(locale);
  }
}

function hasAustralianTimeZone(timeZone: string | null | undefined) {
  return Boolean(timeZone?.trim().toLowerCase().startsWith("australia/"));
}

/**
 * Uses device settings only as a best-effort prompt selector, not as proof of
 * a person's age or physical location. Users can change locale and timezone.
 */
export function minimumSignupAgeForDeviceSettings(settings: DeviceAgeSettings): SignupMinimumAge {
  const locales = [settings.locale, ...(settings.languages ?? [])];
  const australianSettings =
    locales.some(hasAustralianLocale) || hasAustralianTimeZone(settings.timeZone);

  return australianSettings ? 16 : 13;
}

export function getDeviceMinimumSignupAge(): SignupMinimumAge {
  if (typeof navigator === "undefined") return 13;

  let timeZone: string | undefined;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // Locale detection can still select the more cautious Australia prompt.
  }

  return minimumSignupAgeForDeviceSettings({
    locale: navigator.language,
    languages: navigator.languages,
    timeZone,
  });
}
