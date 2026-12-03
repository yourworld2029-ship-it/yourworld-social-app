---
name: Review email delivery safety
description: Why uncertain SMTP delivery must not be automatically retried, and why review outcomes stay separate from mail delivery.
---

Retry a saved review notice independently of its moderation/KYC decision. A timeout or disconnected SMTP connection is an uncertain outcome, not proof that the message was rejected. Do not automatically reclaim these notices or equate SMTP acceptance with inbox delivery.

**Why:** SMTP may accept a message before the app loses its connection or fails to save the result. Blind retries can send duplicates; repeating the underlying action can also change a review or payout unintentionally.

**How to apply:** Automatically retry only definitely unaccepted notices. Require delivery investigation for uncertain or interrupted sends, keep decisions committed independently, and do not claim an email reached an inbox without recipient/provider evidence.

The same uncertainty applies to queue writes: a lost database response may follow a committed enqueue. Never bypass the queue with direct SMTP after an ambiguous enqueue failure.

**Why:** Otherwise the direct send and the already-saved background notice can both reach the recipient.

**How to apply:** Restrict any temporary direct-send fallback to a definite missing-schema response during a manual migration rollout. A post-deletion receipt must only be queued after deletion succeeds and must not wait for SMTP before acknowledging successful deletion.

Distinguish a stalled diagnostic runner from a failed SMTP connection.

**Why:** Package-runner-wrapped authentication probes timed out without a result,
while a direct Node authentication-only probe using the existing dependency
succeeded. The timeout alone was not evidence of broken sender credentials.

**How to apply:** Check the runner separately and use bounded authentication-only
diagnostics without sending mail or printing credentials. Authentication success
still does not prove message acceptance or inbox delivery.
