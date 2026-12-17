const DEFAULT_APPLE_TEAM_ID = "9ZLSJ2GN2B";

function resolveAppleTeamId(value) {
  const teamId = value || DEFAULT_APPLE_TEAM_ID;
  if (teamId !== DEFAULT_APPLE_TEAM_ID && teamId !== "48P5P2982K") {
    throw new Error("Unsupported Apple signing team ID.");
  }
  return teamId;
}

function matchesIosSigningTeam(build, teamId) {
  if (build.schema === 1) {
    return build.iosTeamId === undefined && teamId === DEFAULT_APPLE_TEAM_ID;
  }
  return build.schema === 2 && build.iosTeamId === teamId;
}

module.exports = { resolveAppleTeamId, matchesIosSigningTeam };
