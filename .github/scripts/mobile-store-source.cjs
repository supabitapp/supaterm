const { assertCommitOnDefaultBranch } = require("./check-nightly-release.cjs");

async function resolveStoreSource({ github, context, version, expectedSha }) {
  if (context.ref !== "refs/heads/main") {
    throw new Error("Production store builds and reviews must run from main.");
  }
  if (version && !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("Use a published stable version such as 26.10.20.");
  }
  const { data: release } = version
    ? await github.rest.repos.getReleaseByTag({ ...context.repo, tag: `v${version}` })
    : await github.rest.repos.getLatestRelease(context.repo);
  const tag = release.tag_name;
  if (
    release.draft ||
    release.prerelease ||
    !release.published_at ||
    !/^v\d+\.\d+\.\d+$/.test(tag)
  ) {
    throw new Error(`${tag} is not a published stable release.`);
  }
  const { data: commit } = await github.rest.repos.getCommit({
    ...context.repo,
    ref: `tags/${tag}`,
  });
  if (expectedSha && commit.sha !== expectedSha) {
    throw new Error(`${tag} points to ${commit.sha}, expected ${expectedSha}.`);
  }
  await assertCommitOnDefaultBranch({ github, context, sha: commit.sha });
  return { sha: commit.sha, version: tag.slice(1) };
}

module.exports = { resolveStoreSource };
