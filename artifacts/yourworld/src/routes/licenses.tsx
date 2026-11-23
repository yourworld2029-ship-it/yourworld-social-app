import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { DIRECT_DEPENDENCY_LICENSES } from "@/lib/open-source-licenses.generated";

export const Route = createFileRoute("/licenses")({
  head: () => ({
    meta: [
      { title: "Dependency Licenses — YourWorld" },
      {
        name: "description",
        content:
          "License texts and notices for the direct dependencies used in YourWorld.",
      },
      { property: "og:title", content: "Dependency Licenses — YourWorld" },
      {
        property: "og:description",
        content: "License texts and notices for YourWorld dependencies.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LicensesPage,
});

function LicensesPage() {
  const [search, setSearch] = useState("");
  const filteredLicenses = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return DIRECT_DEPENDENCY_LICENSES;
    return DIRECT_DEPENDENCY_LICENSES.filter((item) =>
      `${item.name} ${item.version} ${item.license} ${item.notice} ${item.platform}`
        .toLowerCase()
        .includes(query),
    );
  }, [search]);

  return (
    <main className="min-h-screen bg-[#09090b] p-4 font-sans text-white">
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-bold mt-2 mb-1">Dependency Licenses</h1>
        <p className="text-sm text-zinc-400 mb-6">
          License notices and complete texts for direct web-project packages and native Android
          runtime dependencies ({DIRECT_DEPENDENCY_LICENSES.length} entries).
        </p>

        <label className="mb-3 block">
          <span className="sr-only">Search dependencies</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search package or license"
            data-testid="input-license-search"
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none placeholder:text-zinc-500 focus:border-indigo-400"
          />
        </label>
        <p className="mb-3 text-xs text-zinc-500" data-testid="text-license-count">
          Showing {filteredLicenses.length} of {DIRECT_DEPENDENCY_LICENSES.length} dependencies
        </p>

        <div className="space-y-3">
          {filteredLicenses.map((lib) => (
            <div
              key={lib.name}
              className="rounded-2xl border border-zinc-800 bg-[#141418] p-4"
              data-testid={`card-license-${lib.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold text-sm">{lib.name}</h2>
                  <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-400">
                    {lib.platform}
                  </span>
                </div>
                <span className="text-[11px] font-medium text-indigo-300">{lib.license}</span>
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">
                Version {lib.version}
                {lib.notice ? ` · ${lib.notice}` : ""}
              </p>
              <details className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
                <summary className="cursor-pointer text-xs font-medium text-zinc-200">
                  {lib.license === "Private workspace package"
                    ? "Package license status"
                    : "View complete license text"}
                </summary>
                {lib.sourceUrl ? (
                  <a
                    href={lib.sourceUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="mt-3 inline-block text-xs text-indigo-300 underline underline-offset-2"
                  >
                    Upstream license source
                  </a>
                ) : null}
                <pre className="mt-3 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-zinc-400 font-mono">
                  {lib.licenseText}
                </pre>
              </details>
            </div>
          ))}
          {filteredLicenses.length === 0 ? (
            <p className="rounded-2xl border border-zinc-800 bg-[#141418] p-4 text-sm text-zinc-400">
              No dependency matches that search.
            </p>
          ) : null}
        </div>

        <p className="text-[11px] text-zinc-600 mt-6 text-center">
          YourWorld © 2026. All rights reserved.
        </p>
      </div>
    </main>
  );
}
