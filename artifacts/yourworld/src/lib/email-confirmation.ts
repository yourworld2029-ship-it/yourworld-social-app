import { buildPublicAppUrl } from "./public-app-url";

/** Never send a confirmation link back to Capacitor's https://localhost. */
export function emailConfirmationRedirect() {
  return buildPublicAppUrl("/email-confirmed");
}

export function emailConfirmationResponse() {
  return new Response(`<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>YourWorld email confirmation</title>
<style>body{background:#09090b;color:#fafafa;font:16px/1.6 system-ui;margin:0;padding:40px 24px}main{max-width:520px;margin:12vh auto}h1{font-size:26px}p{color:#b9b9c5}</style>
</head><body><main><h1>Return to YourWorld</h1>
<p>Your email link has been opened. Return to the installed YourWorld app and sign in to continue.</p>
<p>If the link was expired or showed an error, request a fresh confirmation email. Opening this page alone does not verify an email address or delete an account.</p>
<p>Need help? Email Yourworld2029@gmail.com.</p></main>
<script>history.replaceState(null,"","/email-confirmed");</script></body></html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    },
  });
}
