/** Shared revenue-share, checkout, and tax rules for monetization surfaces. */

export const CREATOR_SHARE = { ads: 0.7, course: 0.8, vip: 0.8 } as const;
export const PLATFORM_SHARE = { ads: 0.3, course: 0.2, vip: 0.2 } as const;
export const VIDEO_PURCHASE_PLATFORM_SHARE = 0.2;
export const PAYMENT_GATEWAY_SURCHARGE_RATE = 0.02;
export const VIDEO_GATEWAY_FALLBACK_RATE = 0.0236;
export const TDS_RATE = 0.01; // Section 194-O
export const MIN_PAYOUT = 5000;
export const MIN_PAYOUT_BY_CURRENCY = { INR: 5000, USD: 70 } as const;
export const INTERNATIONAL_PAYOUT_PAUSE_MESSAGE =
  "New payout requests for creators outside India are temporarily paused while country-specific tax treatment is verified. Existing balances and submitted requests remain unchanged.";

export type PayoutCurrency = keyof typeof MIN_PAYOUT_BY_CURRENCY;

export type MonetizationTargets = {
  followers: number;
  watchHours: number;
  videoViews: number;
};

export function meetsMonetizationTargets(
  actual: MonetizationTargets,
  required: MonetizationTargets,
) {
  return (
    actual.followers >= required.followers &&
    actual.watchHours >= required.watchHours &&
    actual.videoViews >= required.videoViews
  );
}

export function payoutCurrencyForCountry(country: string | null | undefined): PayoutCurrency {
  const normalized = country?.trim().toLowerCase() ?? "";
  return normalized && normalized !== "india" && normalized !== "in" ? "USD" : "INR";
}

export function isIndiaPayoutCountry(country: string | null | undefined) {
  const normalized = country?.trim().toLowerCase() ?? "";
  return normalized === "india" || normalized === "in";
}

export function payoutRequestPauseMessage(country: string | null | undefined) {
  const normalized = country?.trim() ?? "";
  if (isIndiaPayoutCountry(country)) return null;
  if (!normalized) {
    return "New payout requests are paused because your saved payout country could not be confirmed as India. Existing balances and submitted requests remain unchanged.";
  }
  return INTERNATIONAL_PAYOUT_PAUSE_MESSAGE;
}

export function isUnitedStatesPayoutCountry(country: string | null | undefined) {
  const normalized = country?.trim().toLowerCase() ?? "";
  return [
    "united states",
    "united states of america",
    "usa",
    "us",
    "u.s.",
    "u.s.a.",
  ].includes(normalized);
}

export function minimumPayout(currency: PayoutCurrency) {
  return MIN_PAYOUT_BY_CURRENCY[currency];
}

export function earningsForCurrency<T extends { currency?: string | null }>(
  earnings: T[],
  currency: PayoutCurrency,
) {
  return earnings.filter((earning) => (earning.currency ?? "INR") === currency);
}

export function formatPayoutAmount(amount: number, currency: PayoutCurrency) {
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

export type EarningSource = keyof typeof CREATOR_SHARE;
export type GrossBySource = Record<EarningSource, number>;

export type PayoutBreakdown = {
  gross: number;
  gst: number;
  platformShare: number;
  creatorShare: number;
  tds: number;
  net: number;
  bySource: GrossBySource;
  creatorBySource: GrossBySource;
};

export type DirectCheckoutBreakdown = {
  basePrice: number;
  gatewayFee: number;
  buyerTotal: number;
  platformShare: number;
  creatorShare: number;
};

export const round2 = (n: number) => Math.round(n * 100) / 100;

export type VideoPurchaseSplit = {
  totalAmount: number;
  platformFee: number;
  gatewayFee: number;
  creatorPayout: number;
  estimatedCreatorNet: number;
};

export function computeVideoPurchaseSplit(
  totalAmount: number,
  actualGatewayFee?: number | null,
): VideoPurchaseSplit {
  const total = round2(Math.max(0, Number(totalAmount) || 0));
  const platformFee = round2(total * VIDEO_PURCHASE_PLATFORM_SHARE);
  const gatewayFee =
    Number.isFinite(actualGatewayFee) && Number(actualGatewayFee) >= 0
      ? round2(Number(actualGatewayFee))
      : round2(total * VIDEO_GATEWAY_FALLBACK_RATE);
  return {
    totalAmount: total,
    platformFee,
    gatewayFee,
    creatorPayout: round2(Math.max(0, total - platformFee - gatewayFee)),
    estimatedCreatorNet: Math.round(
      total * (1 - VIDEO_PURCHASE_PLATFORM_SHARE - VIDEO_GATEWAY_FALLBACK_RATE),
    ),
  };
}

export function computeDirectCheckout(basePrice: number): DirectCheckoutBreakdown {
  const base = round2(Math.max(0, Number(basePrice) || 0));
  const gatewayFee = round2(base * PAYMENT_GATEWAY_SURCHARGE_RATE);
  return {
    basePrice: base,
    gatewayFee,
    buyerTotal: round2(base + gatewayFee),
    platformShare: round2(base * PLATFORM_SHARE.course),
    creatorShare: round2(base * CREATOR_SHARE.course),
  };
}

export function computeBreakdown(bySource: GrossBySource): PayoutBreakdown {
  const creatorBySource = {
    ads: round2(bySource.ads * CREATOR_SHARE.ads),
    course: round2(bySource.course * CREATOR_SHARE.course),
    vip: round2(bySource.vip * CREATOR_SHARE.vip),
  };
  const gross = round2(bySource.ads + bySource.course + bySource.vip);
  const creatorShare = round2(
    creatorBySource.ads + creatorBySource.course + creatorBySource.vip,
  );
  const platformShare = round2(
    bySource.ads * PLATFORM_SHARE.ads +
      bySource.course * PLATFORM_SHARE.course +
      bySource.vip * PLATFORM_SHARE.vip,
  );
  const tds = round2(creatorShare * TDS_RATE);
  return {
    gross,
    // Kept for compatibility with older statement rows; GST is not part of
    // the creator split or creator-facing dashboard.
    gst: 0,
    platformShare,
    creatorShare,
    tds,
    net: round2(creatorShare - tds),
    bySource,
    creatorBySource,
  };
}

export const inr = (n: number) =>
  `₹${(Number.isFinite(n) ? n : 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const inrWhole = (n: number) =>
  `₹${Math.round(Number.isFinite(n) ? n : 0).toLocaleString("en-IN")}`;