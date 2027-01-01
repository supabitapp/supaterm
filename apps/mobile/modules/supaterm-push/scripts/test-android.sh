#!/usr/bin/env bash
# Opens the hosts' sample messages with the app's Kotlin decoder on a plain JVM. Needs kotlinc.

set -euo pipefail

module_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT

json="${work}/json.jar"
curl -fsSL --retry 3 -o "${json}" https://repo1.maven.org/maven2/org/json/json/20240303/json-20240303.jar
echo "3cf6cd6892e32e2b4c1c39e0f52f5248a2f5b37646fdfbb79a66b46b618414ed  ${json}" | shasum -a 256 -c - >/dev/null

kotlinc "${module_dir}/android/src/main/java/expo/modules/supatermpush/PushEnvelope.kt" \
  "${module_dir}/Tests/android/HostMessageTest.kt" -classpath "${json}" -include-runtime -d "${work}/test.jar"
java -Dfile.encoding=UTF-8 -cp "${work}/test.jar:${json}" expo.modules.supatermpush.HostMessageTestKt \
  "${module_dir}/../../../server/src/push/testing/messages.json"
