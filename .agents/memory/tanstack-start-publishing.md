---
name: TanStack Start publishing
description: Deployment constraints for imported TanStack Start apps using Nitro output.
---

Imported TanStack Start apps that use SSR or server functions must publish the Nitro Node server bundle as a runnable HTTP service. A static artifact configuration cannot serve the generated output because the build may contain assets under `.output/public` but no static `index.html`; the actual route handler lives in `.output/server`. Do not leave a Vite SPA `index.html` at the artifact root: Nitro can auto-detect it as a renderer template and serve its source-only `/src/...` entry unchanged instead of invoking TanStack SSR.

**Why:** Static output mismatches can produce a successful build followed by healthcheck failures; a root SPA template can also produce HTTP 200 with a visually blank page because the production browser cannot run the unbuilt TypeScript source entry.

**How to apply:** Configure the production build with `NITRO_PRESET=node-server`, run `.output/server/index.mjs` with the deployment `PORT`, and healthcheck `/`. Validate that the local production response contains SSR markup and hashed assets—not `/src/...` module URLs—before republishing.

For a custom Nitro wrapper, statically import the default export from `@tanstack/react-start/server-entry` instead of dynamically importing its module namespace. A production SSR bundle can fail at namespace construction with `TypeError: i is not a function`; selecting the default export directly avoids that generated namespace path.

**Why:** This import shape reproduced as a local production `GET /` 500 after the build itself succeeded; the direct default import restored a 200 response without changing route behavior.

**How to apply:** When deployment logs show a namespace-construction error in the generated SSR entry, inspect custom server wrappers for dynamic namespace imports of `server-entry` and test a direct default import with the local Nitro server before changing routes or deployment settings.

When production SSR fails its root health check with a generated router `TypeError` such as “is not a function,” inspect whether the SSR router chunks import each other. A cycle can evaluate a server-function proxy before its export is initialized. Disable code splitting for the SSR build environment only; keep client code splitting enabled.

**Why:** The generated SSR router had a circular chunk import that caused `GET /` to return 500 even though all build steps completed. Disabling SSR chunk splitting removed the cycle and restored a 200 response while leaving the browser bundle split.

**How to apply:** Reproduce with the artifact's production run command locally, inspect the generated SSR module imports, then configure `output.codeSplitting = false` only for the SSR build and verify `GET /` returns SSR HTML with status 200.

Keep production build outputs and runtime dependencies out of publishing ignore rules, even when reducing an oversized image.

**Why:** Excluding `.output`, API `dist`, and `node_modules` during image-size cleanup was followed by a publish that built successfully but failed startup readiness; both production services responded successfully locally with those files available.

**How to apply:** Exclude local Git history, Android/tool caches, and test media instead. Preserve generated server entries and their dependency trees; verify both web and API production health routes before requesting a new publish.