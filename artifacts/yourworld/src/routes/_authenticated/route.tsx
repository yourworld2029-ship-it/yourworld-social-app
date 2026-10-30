import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { rememberAuthReturnTo } from "@/lib/auth-intents";
import { resolveRouteSessionUser } from "@/lib/route-session";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const user = await resolveRouteSessionUser(supabase.auth);
    if (!user) {
      rememberAuthReturnTo(location.href);
      throw redirect({
        to: "/auth",
        search: { redirect: location.href },
      });
    }
    return { user };
  },
  component: () => <Outlet />,
});
