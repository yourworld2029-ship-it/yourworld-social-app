# Email reliability: required rollout

These changes do not change payout calculations, repeat bank transfers, or repeat
review decisions. Preview and local tests must never send real emails.

## Order

1. Migration `0146_review_email_recovery.sql` must already exist.
2. Run the complete `0147_transactional_email_reliability.sql` in Supabase SQL Editor.
   It adds queue metadata, private deletion-request cases, acknowledgements,
   authenticated worker wake-up tokens and copyright-report receipts.
3. Publish the updated YourWorld server. Native server functions need this hosted
   version, not only a new APK.
4. Verify `GET /email-confirmed` displays the confirmation landing page and
   unauthenticated `POST /internal/email-worker` returns 401.
5. Run `0148_schedule_email_recovery.sql`. Supabase `pg_cron` and `pg_net` must be
   available/enabled; installation errors must not be ignored. The job wakes the
   published server once a minute **only when an email is due**. This causes
   normal database/hosting usage, not a new paid email-service subscription.
   The URL was verified from the current public deployment. If that deployment
   URL or its public accessibility changes, update/review the scheduler target.
6. In Supabase Authentication:
   - Email provider: **Confirm email ON** (`email_autoconfirm` must become false).
   - Add this exact Redirect URL:
     `https://your-world-social-app--yourworld2029.replit.app/email-confirmed`
   - Check the confirmation and email-change templates use the supplied
     `{{ .ConfirmationURL }}`.
   - The Magic Link template used by password/2FA code flows must contain
     `{{ .Token }}` and the configured email OTP length must match the app's
     six-digit input. Do not replace it with a link-only template.
   - Check the actual Auth SMTP sender, SPF/DKIM/DMARC and delivery limits in
     Supabase. Auth mail is not automatically sent by the Node transactional
     SMTP configuration.
7. Test one controlled inbox end-to-end: signup verification, password reset,
   email 2FA, review approval/rejection, payout sent/failed, copyright receipt and
   deletion acknowledgement/status/completion. Do not issue a real payout just
   to test an email. Check SMTP acceptance AND inbox/spam delivery separately.

## Delivery safety

- Same saved event key does not create another notification.
- Atomic claims prevent two processes from sending the same queued item at once.
- Definite transient failures retry after 1, 5, 15 and 60 minutes, at most five
  attempts in total. Permanent SMTP rejection waits for explicit admin review.
- A timeout or uncertain SMTP outcome stays `sending`: investigate the SMTP
  provider before retrying; never automatically assume it was not delivered.
- Admin retry resets only the mail's retry budget, never the payout/review.
- A scheduled wake-up uses a random, five-minute, one-use token. No SMTP password,
  Supabase service key or new shared long-lived secret is placed in cron.
- No past approvals or copyright submissions are automatically backfilled.
- Old message bodies are removed after 30 days when the worker runs. Open
  deletion requests remain private until reviewed. Status notes are manually
  written after ownership verification; a request status never deletes an account
  or proves a bank credit.
- In-app deletion queues its completion notice after successful deletion, without
  waiting for SMTP or changing storage/database deletion order.

## Important unresolved operator checks

Changing Confirm email affects future signup, not the reliability of historical
`email_confirmed_at` values set while automatic confirmation was enabled. Do not
bulk-reset existing users or lock them out without a separately approved
reverification plan.

The application cannot prove inbox delivery, sender identity, live cron extension
installation, or dashboard template/settings changes using local unit tests.
Do not describe this rollout as live until the steps above have been completed.
