const SIGNING_TEAM_ID = "48P5P2982K";

function resolveAppleTeamId(teamId) {
  if (teamId !== SIGNING_TEAM_ID) {
    throw new Error(`Signing requires team ID ${SIGNING_TEAM_ID}.`);
  }
  return teamId;
}

function matchesIosSigningTeam(build, teamId) {
  return build.schema === 2 && build.iosTeamId === teamId;
}

module.exports = {
  SIGNING_TEAM_ID,
  resolveAppleTeamId,
  matchesIosSigningTeam,
};
