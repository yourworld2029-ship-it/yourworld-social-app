import assert from "node:assert/strict";
import test from "node:test";
import nodemailer from "nodemailer";
import { sendTransactionalEmail } from "./email.server";

test("SMTP result distinguishes rejection from uncertain delivery and always closes", async (t) => {
  const original = { ...process.env };
  process.env.SMTP_USER = "sender@example.invalid";
  process.env.SMTP_PASSWORD = "test-only";
  process.env.SMTP_HOST = "smtp.example.invalid";
  process.env.SMTP_PORT = "465";
  t.after(() => {
    process.env = original;
    t.mock.restoreAll();
  });
  let failure: unknown;
  let closed = 0;
  let sentFrom = "";
  t.mock.method(nodemailer, "createTransport", () => ({
    async sendMail(message: { from: { address: string } }) {
      sentFrom = message.from.address;
      if (failure) throw failure;
      return {};
    },
    close() { closed++; },
  }));
  const notice = { to: "recipient@example.invalid", subject: "Review", text: "Please correct your document." };
  assert.deepEqual(await sendTransactionalEmail(notice), { sent: true });
  assert.equal(sentFrom, "sender@example.invalid");
  failure = { code: "EENVELOPE", responseCode: 550 };
  const rejected = await sendTransactionalEmail(notice);
  assert.equal(rejected.sent, false);
  if (!rejected.sent) assert.equal(rejected.deliveryUnknown, false);
  failure = { code: "ETIMEDOUT" };
  const uncertain = await sendTransactionalEmail(notice);
  assert.equal(uncertain.sent, false);
  if (!uncertain.sent) assert.equal(uncertain.deliveryUnknown, true);
  assert.equal(closed, 3);

  delete process.env.SMTP_PASSWORD;
  const missing = await sendTransactionalEmail(notice);
  assert.equal(missing.sent, false);
  assert.equal(closed, 3);
});
