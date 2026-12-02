import { formatPayoutAmount } from "./payout-math";

/** Manual completion records a sent transfer, not bank-confirmed receipt. */
export function buildPayoutTransferEmail(input: {
  netAmount: number;
  currency: string;
  reference: string;
}) {
  if (!Number.isFinite(input.netAmount) || input.netAmount <= 0) {
    throw new Error("The payout amount could not be verified.");
  }
  if (input.currency !== "INR" && input.currency !== "USD") {
    throw new Error("The payout currency could not be verified.");
  }
  const reference = input.reference.trim();
  if (!reference) throw new Error("The transfer reference could not be verified.");
  const amount = formatPayoutAmount(input.netAmount, input.currency);
  const text = [
    "Hi Creator,",
    `YourWorld has sent your payout of ${amount}. Your bank or payment provider may take some time to process the transfer and credit your account.`,
    `Transaction reference: ${reference}`,
    "You can review the payout in Monetization & Wallet.",
    "Thank you for being part of YourWorld. Keep creating!",
    "— Team YourWorld",
  ].join("\n\n");
  return {
    subject: `YourWorld payout sent — ${amount}`,
    text,
  };
}
