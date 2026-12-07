import { useState } from "react";
import { CheckCircle2, ExternalLink, ShieldCheck, Smartphone } from "lucide-react";
import { toast } from "sonner";
import {
  canUseAndroidAdMobTest,
  showAndroidAdMobPrivacyOptions,
  showAndroidAdMobTestInterstitial,
} from "@/lib/admob-test";
import { ADMOB_ANDROID_CONFIG } from "@/lib/admob-config";

export function AdMobTestPanel() {
  const [busy, setBusy] = useState<"ad" | "privacy" | null>(null);
  const androidAvailable = canUseAndroidAdMobTest();

  const showTestAd = async () => {
    setBusy("ad");
    try {
      await showAndroidAdMobTestInterstitial();
      toast.success("Google test ad closed. No earnings were created.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The test ad could not be opened.");
    } finally {
      setBusy(null);
    }
  };

  const showPrivacyOptions = async () => {
    setBusy("privacy");
    try {
      const result = await showAndroidAdMobPrivacyOptions();
      if (!result.required) {
        toast.message("Google does not require a privacy-options form for this test configuration.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Privacy options could not be opened.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-violet-200/15 bg-violet-200/[0.04] p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-300/10 text-violet-200">
            <Smartphone size={19} />
          </span>
          <div>
            <p className="text-sm font-semibold text-white">Google AdMob · live placements off</p>
            <p className="mt-1 text-xs leading-5 text-zinc-400">
              The release app and ad-unit IDs are configured, but no live placement is loaded on
              any screen. This explicit Debug-only test button uses Google&apos;s official demo
              interstitial ID and checks UMP first; it cannot create a live impression or wallet
              earning.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void showTestAd()}
            disabled={!androidAvailable || busy !== null}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-violet-500 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <CheckCircle2 size={15} />
            {busy === "ad" ? "Checking consent…" : "Check consent & show test ad"}
          </button>
          <button
            type="button"
            onClick={() => void showPrivacyOptions()}
            disabled={!androidAvailable || busy !== null}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-xs font-semibold text-zinc-200 transition hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ShieldCheck size={15} />
            {busy === "privacy" ? "Opening…" : "Privacy options"}
          </button>
        </div>
        {!androidAvailable ? (
          <p className="mt-3 text-xs text-amber-200">
            Open this page in the installed Android app to run the test. No ads load in the web preview.
          </p>
        ) : null}
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-5">
        <h2 className="text-sm font-semibold text-white">Configured Android AdMob IDs</h2>
        <p className="mt-1 text-xs leading-5 text-zinc-400">
          These production IDs are stored in the Android release configuration. Placement loading
          remains off until its rules are finalized and approved.
        </p>
        <dl className="mt-4 grid gap-2 text-xs">
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-zinc-400">App ID</dt>
            <dd className="break-all font-mono text-zinc-200">{ADMOB_ANDROID_CONFIG.appId}</dd>
          </div>
          {Object.entries(ADMOB_ANDROID_CONFIG.adUnits).map(([name, id]) => (
            <div key={name} className="flex flex-wrap justify-between gap-2">
              <dt className="capitalize text-zinc-400">{name.replace(/([A-Z])/g, " $1")}</dt>
              <dd className="break-all font-mono text-zinc-200">{id}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs font-semibold text-amber-200">
          Placement status: {ADMOB_ANDROID_CONFIG.livePlacementsEnabled ? "ACTIVE" : "INACTIVE"}
        </p>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.025] p-5">
        <h2 className="text-sm font-semibold text-white">AdMob account readiness</h2>
        <p className="mt-1 text-xs leading-5 text-zinc-400">
          Adding your bank details inside YourWorld cannot activate Google payments. Complete
          the provider&apos;s own account, app-review, identity and payment steps first.
        </p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-xs leading-5 text-zinc-300 marker:text-violet-200">
          <li>Create the AdMob payments profile using the correct individual or business payee.</li>
          <li>Register YourWorld Android in AdMob and complete its app/store readiness review.</li>
          <li>Publish the verified app-ads.txt file at the developer website AdMob accepts.</li>
          <li>Complete AdMob identity, address, tax and bank/payment verification.</li>
          <li>Finalize and approve placement rules before enabling any production ad unit. The production IDs are already configured but remain inactive.</li>
          <li>Creator transfers still need received/finalized revenue, reconciliation and a separate payout process.</li>
        </ol>
        <div className="mt-4 flex flex-wrap gap-4 text-xs">
          <a
            href="https://support.google.com/admob/answer/10564477?hl=en"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-violet-200 underline decoration-violet-200/30 underline-offset-4"
          >
            AdMob app readiness <ExternalLink size={12} />
          </a>
          <a
            href="https://support.google.com/admob/answer/14538460?hl=en"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-violet-200 underline decoration-violet-200/30 underline-offset-4"
          >
            app-ads.txt <ExternalLink size={12} />
          </a>
          <a
            href="https://support.google.com/admob/answer/12835021?hl=en"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-violet-200 underline decoration-violet-200/30 underline-offset-4"
          >
            Payments verification <ExternalLink size={12} />
          </a>
        </div>
      </div>

      <p className="rounded-xl border border-amber-200/10 bg-amber-200/[0.03] p-3 text-xs leading-5 text-amber-100/80">
        Live ads, provider revenue imports, automatic transfers and withdrawals are not enabled.
        Estimated impression values or test events must never be treated as received cash.
        The duplicate-settlement SQL is prepared locally but has not been applied to production
        Supabase; no revenue importer is enabled.
      </p>
    </section>
  );
}
