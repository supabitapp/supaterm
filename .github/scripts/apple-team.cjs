const DEFAULT_APPLE_TEAM_ID = "9ZLSJ2GN2B";

function resolveAppleTeamId(value) {
  const teamId = value || DEFAULT_APPLE_TEAM_ID;
  if (teamId !== DEFAULT_APPLE_TEAM_ID && teamId !== "48P5P2982K") {
    throw new Error("Unsupported Apple signing team ID.");
  }
  return teamId;
}

module.exports = { resolveAppleTeamId };
