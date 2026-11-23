# EU/UK Privacy and Online-Safety Readiness

**Status:** Open — this is an engineering inventory, not legal advice or a compliance attestation. Do not describe YourWorld as EU/UK-ready until the blockers below are resolved and reviewed by qualified counsel.

**Reviewed:** 23 November 2026

## Confirmed from the project and owner

- The service is operated as YourWorld Social in India. The owner confirmed `yourworld2029@gmail.com` as the primary privacy contact.
- The owner confirmed that no EU representative or DPO has been appointed. Whether either appointment is legally required has not been determined.
- The full application is Android-native; browser signup and Google/Apple browser sign-in are disabled. Public policy pages and the Android download landing page remain web-accessible.
- Signup uses a 13+ self-confirmation generally and a 16+ prompt when changeable device language/region or time-zone settings indicate Australia. This is not age or location assurance and is not a UK-specific children's risk control.
- Supabase handles authentication, database, storage, and realtime app data. The client persists authentication sessions.
- Cloudflare Stream processes, stores, and delivers video. Cloudflare TURN may relay call media.
- The server sends up to three selected JPEG frames and creator-supplied title, description, tags, and paid-promotion status to Google Gemini for automated video safety, brand, and promotion review. The review request does not include Chat message contents.
- Firebase Cloud Messaging delivers Android push notifications.
- Backend transactional email uses a configurable SMTP host and defaults to Gmail SMTP if no host is configured.
- Replit hosts the published web artifact. The privacy policy and app code disclose that published web pages may receive Replit-injected Umami analytics; the app's event helper only sends events when `window.umami` exists.
- First-party browser storage is used for authentication/session state, preferences, caches, and app state. IndexedDB is used for local chat/media/offline data. Web view-validation also stores a pseudonymous fingerprint. These technologies have no in-app consent or preference control.
- In-app public-content and Chat reporting exist, and admin review records a reason. General user-report removals do not currently send the affected creator a structured moderation decision. Copyright takedowns have a separate notice flow.

## Blockers that require owner, provider, or legal confirmation

### Privacy notice and GDPR/UK GDPR

- **Lawful-basis matrix — unknown.** Approve a purpose-by-purpose lawful basis, including any legitimate-interests assessment, before naming one publicly.
- **Retention schedule — unknown.** Confirm retention criteria or periods for account/profile data, content, messages, safety/copyright reports, verification evidence, analytics, logs, and backups.
- **Controller details — incomplete.** Confirm the exact registered controller name and full postal contact address for the privacy notice.
- **EU representative — none appointed; applicability unresolved.** Counsel must assess GDPR Article 27 and appoint a representative if required.
- **DPO — none appointed; applicability unresolved.** Counsel must assess whether the processing activities meet a DPO appointment threshold.
- **International transfers — unknown.** Obtain provider/subprocessor locations, DPAs, and the applicable GDPR and UK transfer mechanisms from each provider contract. Do not name an adequacy decision, SCCs, UK IDTA, or other safeguard until verified.
- **Provider regions — unknown.** Confirm the actual Supabase project region and the processing/storage regions for Cloudflare, Google Gemini, Firebase/Google, SMTP, and Replit.
- **Rights handling — partially disclosed, not operationally verified.** The privacy policy now describes EEA/UK rights and the confirmed contact route. Verify that requests are triaged, identity-checked proportionately, tracked, and answered within applicable deadlines.

### Cookies, device storage, and analytics

- Audit the published deployment for Replit-injected Umami behavior, including page-view collection and device/storage access. The artifact configuration contains no consent setting, and the available Replit documentation search did not identify a supported opt-out or consent-gating control.
- Before offering the web surface to EEA/UK users, obtain a verified way to disable or defer non-essential analytics until a valid choice, or have counsel document the precise applicable exemption. A post-load consent banner alone would not gate a tracker that already ran.
- Classify first-party localStorage, sessionStorage, IndexedDB, authentication, fingerprinting, caches, and offline media against applicable ePrivacy/PECR rules. Keep essential service storage separate from optional analytics and other non-essential access.

### EU Digital Services Act

- **Service-size classification — unknown.** Confirm employee and turnover figures and whether the provider qualifies as a micro/small enterprise for each DSA obligation. Do not assume an exemption.
- In-app reporting and admin review exist, but the report form does not provide a distinct, complete illegal-content notice with all required notice information and an explicit good-faith statement.
- General user-report removal and post rejection do not currently deliver a structured statement of reasons to the affected creator. Copyright notices are separate and do not cover other moderation decisions.
- After legal classification, implement and test notice-and-action, statements of reasons, and (where applicable) the internal complaint process. The applicability of the DSA's platform complaint mechanism depends on the service classification and size; the hosting-service obligations must be assessed separately.

### UK Online Safety Act

- **Children's access assessment — owner could not confirm completion; no assessment record was found in the repository.**
- **Children's risk assessment and records — owner could not confirm completion; no assessment record was found in the repository.**
- The 13+ self-confirmation and Australia-only locale prompt are not a substitute for Ofcom's UK access/risk assessment or age-appropriate protections. Because signup allows 13-year-olds and the product includes user-to-user content, do not assume children are unlikely to access it.
- Complete the Ofcom access assessment. If children are likely to access the service, complete and retain the risk assessment, identify relevant content risks and service features, and implement, review, and document the required protections before UK launch.

#### Initial engineering risk map (not a completed Ofcom assessment)

- **Service features observed in code:** user profiles, public posts and video/Reel feeds, comments, Moments, direct Chat, search/discovery, and live video. These features let users create, upload, share, and encounter content or interact with other users.
- **Potential exposure paths to assess:** recommender/feed discovery, public media and comments, private messages, live interactions, creator profiles, and contact from unknown users. The app's 13+ signup policy means people under 18 are an intended possible user group.
- **Existing controls observed:** Community Guidelines prohibit CSAE/CSAM and grooming; child-safety reporting is available from public content and Chat; admin reports mark child-safety cases as urgent; eligible video posts are held for review when automated checks are unavailable or inconclusive.
- **Important limits:** automated scanning uses sampled video frames and metadata, not every image, comment, live stream, or private message. No UK-specific age assurance, formal age-segmented feed/DM risk assessment, Ofcom assessment record, or documented effectiveness review was found in the inspected code.
- **Required next decision:** use Ofcom's tool and evidence from actual usage, incidents, reports, and product features to determine whether children are likely to access the service, rate each relevant harm, and choose proportionate controls. A legal/compliance owner must record the assessment, controls, monitoring, and review date.

## Official references reviewed

- GDPR, especially Articles 6 (lawful basis), 13 (information to provide), 27 (representative), and 44 onward (international transfers): <https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng>
- EDPB Guidelines 2/2023 on the technical scope of ePrivacy Directive Article 5(3), including technologies beyond cookies: <https://www.edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf>
- UK ICO guidance on cookies and similar technologies: <https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/cookies-and-similar-technologies>
- Digital Services Act, especially Articles 16 (notices), 17 (statements of reasons), and 20 (internal complaints): <https://eur-lex.europa.eu/eli/reg/2022/2065/oj/eng>
- European Commission DSA overview and small/micro-enterprise exemptions: <https://digital-strategy.ec.europa.eu/en/faqs/digital-services-act-questions-and-answers>
- Ofcom children's access assessment duties: <https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/childrens-access-assessment-duties-under-the-online-safety-act>
- Ofcom protection-of-children duties and risk assessments: <https://www.ofcom.org.uk/online-safety/protecting-children/protection-of-children-duties-under-the-online-safety-act>
