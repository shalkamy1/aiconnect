#!/usr/bin/env bash
#
# Publishes the four packages to npm with provenance, in dependency order, for publish.yml on a release tag.
#
# A package whose version npm already holds is skipped, so a rerun after a partial release publishes only what is
# left: npm refuses a version published once. A publish that fails is tried again after a wait, since npm writes the
# provenance to Sigstore's transparency log before it uploads, and that log answered 500 to the 0.1.20 release twice
# on 11 December 2026 with nothing uploaded.

set -euo pipefail

readonly PACKAGES=(
  @tensorpass/aiconnect-design
  @tensorpass/aiconnect
  @tensorpass/aiconnect-react
  @tensorpass/aiconnect-elements
)
readonly ATTEMPTS=4
readonly WAIT_SECONDS=30

# Whether npm already holds this version of the package.
published() {
  local name="$1" version="$2"
  [[ "$(npm view "${name}@${version}" version 2>/dev/null)" == "${version}" ]]
}

publish() {
  local name="$1" version="$2" attempt
  for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
    if npm publish --workspace "${name}" --provenance; then
      return 0
    fi
    # A publish whose upload went through before the failure is done.
    if published "${name}" "${version}"; then
      return 0
    fi
    echo "Publish of ${name}@${version} failed, attempt ${attempt} of ${ATTEMPTS}" >&2
    sleep $((WAIT_SECONDS * attempt))
  done
  return 1
}

for name in "${PACKAGES[@]}"; do
  version="$(npm pkg get version --workspace "${name}" | node -e 'process.stdin.on("data", (d) => console.log(Object.values(JSON.parse(d))[0]))')"
  if published "${name}" "${version}"; then
    echo "${name}@${version} is already on npm"
    continue
  fi
  publish "${name}" "${version}"
done
