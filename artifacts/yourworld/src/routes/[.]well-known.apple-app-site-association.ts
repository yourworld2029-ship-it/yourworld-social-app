import { createFileRoute } from "@tanstack/react-router";
import { createAppleAppSiteAssociation } from "@/lib/apple-app-site-association";

export const Route = createFileRoute("/.well-known/apple-app-site-association")({
  server: {
    handlers: {
      GET: async () => {
        const association = createAppleAppSiteAssociation(process.env.APPLE_TEAM_ID);
        if (!association) {
          return Response.json(
            { error: "Apple app association is not configured." },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }

        return Response.json(association, {
          headers: {
            "Cache-Control": "public, max-age=3600",
            "Content-Type": "application/json",
          },
        });
      },
    },
  },
});
