const APPLE_TEAM_ID_PATTERN = /^[A-Z0-9]{10}$/;
const APP_BUNDLE_ID = "com.yourworld.app";

export function createAppleAppSiteAssociation(teamId: string | undefined) {
  const normalizedTeamId = teamId?.trim().toUpperCase();
  if (!normalizedTeamId || !APPLE_TEAM_ID_PATTERN.test(normalizedTeamId)) {
    return null;
  }

  return {
    applinks: {
      apps: [],
      details: [
        {
          appIDs: [`${normalizedTeamId}.${APP_BUNDLE_ID}`],
          components: [{ "/": "/auth" }, { "/": "/watch/*" }],
        },
      ],
    },
  };
}
