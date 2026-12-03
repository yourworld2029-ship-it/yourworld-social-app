---
name: Review email delivery safety
description: Why uncertain SMTP delivery must not be automatically retried, and why review outcomes stay separate from mail delivery.
---

Retry a saved review notice independently of its moderation/KYC decision. A timeout or disconnected SMTP connection is an uncertain outcome, not proof that the message was rejected. Do not automatically reclaim these notices or equate SMTP acceptance with inbox delivery.

**Why:** SMTP may accept a message before the app loses its connection or fails to save the result. Blind retries can send duplicates; repeating the underlying action can also change a review or payout unintentionally.

**How to apply:** Automatically retry only definitely unaccepted notices. Require delivery investigation for uncertain or interrupted sends, keep decisions committed independently, and do not claim an email reached an inbox without recipient/provider evidence.
