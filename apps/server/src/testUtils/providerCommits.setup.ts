// Tests hold their clock still, so a shared commit must not wait on it for more snapshots.
process.env.SUPATERM_PROVIDER_COMMIT_GATHER_MS = "0";
