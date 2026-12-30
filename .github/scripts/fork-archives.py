import hashlib
import json
import re
import subprocess
import tarfile
import tempfile
import time
from pathlib import Path

FORKS = {
    "react-native-screens": ("pingdotgg/react-native-screens", "t3/main"),
    "react-native-enriched-markdown": ("pingdotgg/enriched-markdown", "t3/mobile-tarball-compact"),
}


def read_archive(path, record):
    files = {}
    metadata = {}
    with tarfile.open(path, "r:gz") as archive:
        for entry in archive:
            name = entry.name
            if not entry.isfile() or name in files or name in metadata:
                raise ValueError(f"{path} contains an unexpected entry for {name}")
            with archive.extractfile(entry) as source:
                if name in ("package/package.json", f"package/{record}"):
                    metadata[name] = json.load(source)
                else:
                    files[name] = (entry.mode, hashlib.file_digest(source, "sha256").digest())
    return metadata["package/package.json"], metadata[f"package/{record}"], files


def verify_attestation(command):
    for attempt in range(3):
        result = subprocess.run(command, capture_output=True, text=True)
        if result.returncode == 0:
            return json.loads(result.stdout)
        print(result.stderr, flush=True)
        if attempt == 2 or "404" in result.stderr or "no attestations" in result.stderr.lower():
            result.check_returncode()
        time.sleep(2 ** attempt)


def check(path, directory):
    package, record, files = read_archive(path, "supacode-fork.json")
    repo, branch = FORKS[package["name"]]
    source = record["source"]
    commit = source["commit"]
    if not re.fullmatch("[a-f0-9]{40}", commit):
        raise ValueError(f"Invalid source commit in {path}")
    name = f'{package["name"]}-{source["version"]}-{commit[:8]}.tgz'
    if not re.fullmatch(r"[a-zA-Z0-9.-]+", name):
        raise ValueError(f"Invalid source archive name for {path}")
    original = directory / name
    subprocess.run(
        ["gh", "release", "download", f"t3-build-{commit[:12]}", "--repo", repo,
         "--pattern", name, "--output", original], check=True,
    )
    signed = verify_attestation([
        "gh", "attestation", "verify", original, "--repo", repo,
        "--signer-workflow", f"{repo}/.github/workflows/t3-archive.yml",
        "--source-ref", f"refs/heads/{branch}", "--deny-self-hosted-runners", "--format", "json",
    ])
    if not any(item["verificationResult"]["signature"]["certificate"]["sourceRepositoryDigest"] == commit
               for item in signed):
        raise ValueError(f"The signed release does not match the recorded commit for {path}")
    manifest, provenance, contents = read_archive(original, "t3-fork.json")
    if provenance != source or contents != files:
        raise ValueError(f"{path} differs from the signed archive for {repo}@{commit}")
    manifest["version"] = record["version"]
    manifest["files"] = [item for item in manifest["files"] if item != "t3-fork.json"]
    manifest["files"].append("supacode-fork.json")
    if manifest != package:
        raise ValueError(f"Unexpected package.json changes in {path}")
    print(f"Verified {path} against {repo}@{commit}")


changed = subprocess.check_output([
    "git", "diff", "--name-only", "--no-renames", "--diff-filter=AMT", "-z",
    "HEAD^1", "HEAD", "--", "apps/*/deps/*", "*.tgz", "*.tar.gz", "*.tar", ":!apps/*/deps/README.md",
])
for file in changed.decode().split("\0"):
    if not file:
        continue
    if not re.fullmatch(r"apps/mobile/deps/[^/]+\.tgz", file) or Path(file).is_symlink():
        raise ValueError(f"Unrecognized fork archive {file}")
    with tempfile.TemporaryDirectory() as directory:
        check(Path(file), Path(directory))
