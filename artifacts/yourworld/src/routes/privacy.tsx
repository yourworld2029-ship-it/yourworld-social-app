import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { historyBackLink } from "@/lib/navigation";
import { ADMOB_ANDROID_CONFIG } from "@/lib/admob-config";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — YourWorld" },
      {
        name: "description",
        content:
          "YourWorld Privacy Policy — how we collect, use, store, and protect your personal information and content.",
      },
      { property: "og:title", content: "Privacy Policy — YourWorld" },
      {
        property: "og:description",
        content: "How YourWorld collects, uses, stores, and protects your personal information and content.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PrivacyPage,
});

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="text-lg font-bold mb-2 flex items-center gap-2">
        <ShieldCheck size={18} className="text-indigo-400" />
        {title}
      </h2>
      <div className="text-sm text-zinc-300 leading-relaxed space-y-2">{children}</div>
    </section>
  );
}

function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#09090b] text-white">
      <div className="max-w-2xl mx-auto px-4 py-6">
        <div className="flex items-center gap-3 mb-6">
          <Link to="/settings" onClick={historyBackLink} className="p-1 text-zinc-300 hover:text-white">
            <ArrowLeft size={22} />
          </Link>
          <h1 className="text-xl font-bold">Privacy Policy</h1>
        </div>

        <p className="text-xs text-zinc-500 mb-6">Last updated: December 3, 2026</p>

        <Section title="1. Information We Collect">
          <p>
            Depending on the features you use, we process account and sign-in details (such as email,
            optional phone number, social sign-in identity, username, profile details, and settings);
            content you create or select (photos, videos, captions, comments, Stories, Moments, Reels,
            messages, and shared media); social interactions (follows, likes, reactions, reports, and
            views); and chat, call, notification, upload, and technical-delivery information. YourWorld
            is used internationally, so content may be recorded or uploaded from outside your country
            of residence.
          </p>
          <p>
            For eligible video posts and Reels, the YourWorld server may send up to three selected
            video frames, together with the submitted title, description, tags, and paid-promotion
            declaration, to Google Gemini for automated safety, brand, and promotion review. The
            review request does not include private Chat message contents.
          </p>
          <p>
            During sign-up, YourWorld checks the device language/region and time zone locally to
            choose the age-confirmation prompt (13+ generally, or 16+ when Australian settings are
            detected). Those device settings are not sent to YourWorld for this check. We store the
            minimum-age confirmation and the selected threshold in account metadata; we do not
            collect a date of birth, government ID, or face scan for this age prompt. Device
            settings can be changed and do not verify age or location.
          </p>
          <p>
            To validate video watch sessions and reduce duplicate or invalid view credits, YourWorld
            creates a pseudonymous device/browser fingerprint and sends it with relevant watch
            sessions. On Android this is a hash derived from Android ID and is encrypted when stored
            on the device. In a browser it is derived from locally generated canvas and offline-audio
            rendering signatures, screen metrics, hardware concurrency, platform, and browser
            user-agent, then stored in local storage when available. The browser audio signature is
            generated locally; it does not record microphone audio.
          </p>
          <p>
            On Android, camera and microphone access is requested when you start a call or use a
            recording feature. Video-library access is requested only when you use the video
            optimization picker; other media selection uses the system picker where available.
            On older Android versions, saving media to the gallery may request storage access at
            save time. On Android 13 and newer, notification access is requested when you enable
            notifications or start an upload that uses Android's background upload service. These
            permissions are not requested together at app startup. You can deny a permission, but
            the feature that needs it may not work.
          </p>
          <p>
            If you use Sports Verification, we may collect verification identity details and
            supporting evidence such as certificates, passport pages, visa or stamp pages, and
            tournament photos. Certificates, passport pages, visa or stamp pages, tournament
            evidence or photos, village/town, district, state, country and contact verification
            information, mobile numbers, email addresses, and other identity or verification
            evidence are private. They are never publicly displayed on your profile or to normal
            users.
          </p>
          <p>
            These private Sports Verification materials may only be accessed by authorized
            verification or safety personnel when necessary for verification, security, fraud
            prevention, legal compliance, or related legitimate purposes. Sports Verification may
            support both National Player or Coach verification and International Player or Coach
            verification, including competitions held outside India.
          </p>
          <p>
            A Sports Introduction video is different from private verification documents. It is a
            short video recorded by the Player or Coach using their natural or original voice, and
            may explain their sport, role, achievements, and journey. It may be publicly displayed
            on their YourWorld profile as a Reel-style Sports Introduction or verification video.
            It is not the same as private certificates, passport pages, visa or stamp pages, phone
            numbers, email addresses, identity details, or other verification evidence.
          </p>
        </Section>

        <Section title="2. How We Use Information">
          <p>
            We use this information to create and secure accounts; show profiles, feeds, and content
            according to their audience settings; deliver chat, calls, uploads, and notifications;
            operate creator and monetization features; validate video watch sessions and view
            credits; run automated safety, brand, and promotion checks on eligible video posts;
            respond to reports and support requests; prevent fraud, abuse, and security incidents;
            and enforce our policies. Published-web analytics may also measure app interactions
            using event names and limited, non-content attributes.
          </p>
        </Section>

        <Section title="3. Data Storage & Security">
          <p>
            Supabase provides account authentication, the app database, file storage, and
            real-time data services. Database row-level security, storage policies, authentication,
            and signed media access are used where configured for a feature. Depending on where you
            use YourWorld and where these providers operate, information may be processed or stored
            internationally. We do not sell your personal data.
          </p>
          <p>
            Photos, videos, posts, reels, and stories are stored and shown according to your
            audience and privacy choices; public content can be viewed by anyone, while private
            account content is subject to the account's follow-approval settings. Chats and calls
            process related messages, media, signaling, and technical connection information to
            connect the intended participants and protect those features. Authorized safety or
            support personnel may access relevant information when needed to review a report or
            resolve a support request.
          </p>
        </Section>

        <Section title="4. Data Retention & Deletion">
          <p>
            We keep account and profile information while your account is active. Posts, videos,
            Reels, Moments, and other content remain available according to your audience settings
            until you delete them or request account deletion. Deleting content removes it from
            normal access and active product views; limited copies may remain temporarily in
            provider backups or be retained where needed for security, dispute handling, or legal
            obligations.
          </p>
          <p>
            Messages and shared media are retained according to the conversation features and
            retention options in the app. If you enable timed deletion, eligible messages or media
            are removed under that setting. View Once media is handled separately and is not
            treated as a general conversation-retention setting.
          </p>
          <p>
            Private verification evidence, payment and tax records, reports, and records needed to
            investigate abuse or comply with law may be retained only for the time reasonably
            necessary for their stated purpose or the applicable legal requirement. Security,
            diagnostic, and delivery logs are kept only as long as needed to operate, protect, and
            troubleshoot the service. Backup expiry timing depends on the provider's backup cycle;
            restored copies are subject to deletion again.
          </p>
          <p>
            When an account-deletion request is verified and completed, we remove or anonymize
            associated personal data from active systems, except information we must keep for legal,
            payment, safety, fraud-prevention, or dispute-resolution purposes. Any retained
            information is restricted to that purpose and deleted or anonymized when no longer
            required.
          </p>
        </Section>

        <Section title="5. Service Providers & Sharing">
          <p>
            We share data as needed to operate the platform, comply with legal obligations, or
            respond to verified copyright takedown requests (see our{" "}
            <Link to="/copyright-policy" className="text-indigo-400 underline">
              Copyright & DMCA Policy
            </Link>
            ).
          </p>
          <p>
            Service providers used by the current app include:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Supabase</strong> for authentication, database, file storage, and real-time app
              data. Google or Apple receives information needed for sign-in when you choose that
              social sign-in option.
            </li>
            <li>
              <strong>Cloudflare Stream</strong> for video upload processing, storage, and delivery.
              Cloudflare's TURN service may relay call media when a direct connection is unavailable.
            </li>
            <li>
              <strong>Google Gemini</strong> for automated review of selected video frames and
              submitted video metadata for safety, brand, and paid-promotion signals.
            </li>
            <li>
              <strong>Firebase Cloud Messaging (Google)</strong> for Android push-notification
              delivery. When web push is enabled, browser and operating-system push services also
              deliver notifications.
            </li>
            <li>
              <strong>Google Mobile Ads and Google UMP</strong> are included in the Android app for
              consent management and future advertising. On Android launch, UMP refreshes the
              consent status and displays any required choice form. Google Mobile Ads initializes
              only when UMP says ad requests are allowed. The release app ID is{" "}
              <code className="break-all">{ADMOB_ANDROID_CONFIG.appId}</code>; live ad placements are currently disabled,
              so ordinary app screens do not request or display ads. The Debug-only Admin test
              uses Google&apos;s official demo IDs and requires an explicit tap. Google may process
              app/device information, IP address, approximate location, advertising IDs and
              diagnostics for consent and SDK operation; an explicit demo test may also produce
              test-ad request/impression data, which does not create creator earnings.
            </li>
            <li>
              <strong>SMTP email delivery</strong> for transactional messages sent by the YourWorld
              backend. The backend defaults to Gmail SMTP if no SMTP host is configured; the actual
              sender depends on the deployment's email settings. Supabase Auth may separately send
              sign-in or verification messages through its configured email service.
            </li>
            <li>
              <strong>Replit</strong> for hosting the published app and API. The published web app
              can include Replit-injected Umami analytics; it may receive usage events and standard
              browser/device analytics information. App-generated analytics events use event names
              and limited attributes, not message or media contents.
            </li>
          </ul>
          <p>
            Each provider processes information according to the service it supplies and its own
            privacy terms. We do not send private Sports Verification documents to public profile
            viewers.
          </p>
        </Section>

        <Section title="6. Your Rights">
          <p>
            You may view, edit, or delete your account data from Settings. You can manage visibility,
            blocked accounts, and notifications at any time. Depending on your location, you may also
            have additional privacy rights or choices under applicable local law.
          </p>
          <p>
            You may request deletion of your YourWorld account and associated personal data by using
            <strong> Settings → Account → Delete My Account</strong>. If you cannot use that control,
            submit a request through the public{" "}
            <Link to="/delete-account" className="text-indigo-400 underline">
              account deletion request form
            </Link>{" "}
            or contact us at{" "}
            <a href="mailto:Yourworld2029@gmail.com?subject=Account%20deletion" className="text-indigo-400 underline">
              Yourworld2029@gmail.com
            </a>{" "}
            with an account-deletion request. We may need to verify the request. Deletion may be
            subject to limited retention required by law, fraud prevention, security, dispute
            resolution, or backups, after which retained data is deleted or anonymized.
          </p>
          <p>
            If you are in the European Economic Area or the United Kingdom, applicable law may also
            give you rights to request access, correction, erasure, restriction, or portability of
            your personal data; to object to processing where that right applies; to withdraw consent
            where processing is based on consent; and to complain to your local data protection
            authority or, in the UK, the Information Commissioner&apos;s Office. To make a privacy
            rights request, email{" "}
            <a
              href="mailto:yourworld2029@gmail.com?subject=EU%2FUK%20Privacy%20Rights%20Request"
              className="text-indigo-400 underline"
            >
              yourworld2029@gmail.com
            </a>{" "}
            with the subject “EU/UK Privacy Rights Request,” your account username or email, and the
            right you want to exercise. We may request information needed to verify your request.
          </p>
        </Section>

        <Section title="7. Cookies & Local Storage">
          <p>
            We use local storage and cookies for authentication sessions and app preferences. The
            browser may also store the pseudonymous video-validation fingerprint described above.
            Android stores its fingerprint in encrypted app-private storage. The app also uses
            browser storage and IndexedDB for preferences, session/navigation state, local caches,
            and metadata for media a user chooses to keep offline. Persistent authentication can
            keep you signed in across sessions unless you manually log out; offline media remains
            until it is removed in the app or app data is cleared.
          </p>
        </Section>

        <Section title="8. Children's Privacy">
          <p>
            YourWorld requires users to be at least 13 years old, or older where local law sets a
            higher minimum age. The service is not directed to children under that age.
          </p>
        </Section>

        <Section title="9. Grievance Officer & Contact">
          <p>
            If you have any questions, concerns, or requests regarding this Privacy Policy or data
            processing practices, contact our designated Grievance Officer:
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Grievance &amp; Compliance Officer: S. Kumar</li>
            <li>Enterprise: YourWorld Social</li>
            <li>
              Official Email:{" "}
              <a
                href="mailto:Yourworld2029@gmail.com?subject=India%20Statutory%20Grievance"
                className="text-indigo-400 underline"
              >
                Yourworld2029@gmail.com
              </a>
            </li>
            <li>Jurisdiction / Location: Hisar, Haryana, India</li>
          </ul>
          <p>
            For a formal India grievance under Rule 3(2)(a)(i) of the Information Technology
            (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021, we acknowledge it
            within 24 hours and resolve it within 7 calendar days of receipt. Removal requests in
            the categories covered by that Rule&apos;s first proviso are handled as expeditiously
            as possible and resolved within 36 hours. For complaints covered by Rule 3(2)(b),
            including qualifying reports of private-area imagery, nudity, sexual acts, or electronic
            impersonation, we take all reasonable and practicable measures to remove or disable
            access within 2 hours where applicable.
          </p>
          <p>
            For general support, privacy, safety, or copyright-report requests that are not formal
            statutory grievances, we acknowledge within 24–48 hours and aim to resolve them within
            15 working days. This general support target does not extend or replace a shorter
            statutory deadline. Urgent child-safety reports are prioritized for prompt review and
            action.
          </p>
        </Section>

        <Section title="10. Advertising — Google AdMob">
          <p>
            YourWorld&apos;s Android release is configured with Google Mobile Ads and UMP. The
            AdMob app ID is{" "}
            <code className="break-all">{ADMOB_ANDROID_CONFIG.appId}</code>. The configured ad units are:
            {" "}
            Banner <code className="break-all">{ADMOB_ANDROID_CONFIG.adUnits.banner}</code>,
            Interstitial{" "}
            <code className="break-all">{ADMOB_ANDROID_CONFIG.adUnits.interstitial}</code>,
            Rewarded Interstitial{" "}
            <code className="break-all">{ADMOB_ANDROID_CONFIG.adUnits.rewardedInterstitial}</code>,
            and Rewarded{" "}
            <code className="break-all">{ADMOB_ANDROID_CONFIG.adUnits.rewarded}</code>. These IDs are configuration only:
            every live placement is inactive, and no screen requests or displays these production
            ads while placement rules are being finalized and approved.
          </p>
          <p>
            On each native Android app launch, UMP refreshes the device&apos;s consent status and
            presents any required consent message before Google Mobile Ads can initialize. The SDK
            initializes only if UMP reports that ad requests are allowed; this initialization does
            not load a live ad. Android users can reopen the UMP privacy-options form in Settings
            when Google says the form is required. The web preview does not initialize either SDK.
          </p>
          <p>
            Google may process app/device information, IP address, approximate location,
            advertising IDs (such as Android Advertising ID), and diagnostics to provide consent
            management and operate its SDK. The owner-admin test tool is available only in Debug,
            uses Google&apos;s official demo app/interstitial IDs, and runs only after an explicit
            tap and the UMP check. These test ads do not create creator earnings or wallet credits.
            Production ad requests, including personalized ads, remain disabled until placement
            rules and required provider/store approvals are finalized.
          </p>
        </Section>
      </div>
    </div>
  );
}
