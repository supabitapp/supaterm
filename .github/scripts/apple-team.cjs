const LEGACY_APPLE_TEAM_ID = "9ZLSJ2GN2B";
const SIGNING_TEAM_ID = "48P5P2982K";

function resolveAppleTeamId(teamId) {
  if (teamId !== SIGNING_TEAM_ID) {
    throw new Error(`Signing requires team ID ${SIGNING_TEAM_ID}.`);
  }
  return teamId;
}

function resolveVerificationTeamId(teamId) {
  if (teamId !== SIGNING_TEAM_ID && teamId !== LEGACY_APPLE_TEAM_ID) {
    throw new Error("Verification requires an explicit, known signing team ID.");
  }
  return teamId;
}

function matchesIosSigningTeam(build, teamId) {
  if (build.schema === 1) {
    return build.iosTeamId === undefined && teamId === LEGACY_APPLE_TEAM_ID;
  }
  return build.schema === 2 && build.iosTeamId === teamId;
}

module.exports = {
  SIGNING_TEAM_ID,
  resolveAppleTeamId,
  resolveVerificationTeamId,
  matchesIosSigningTeam,
};
