#!/usr/bin/env bash
#
# Publishes the MCP Registry records of mcp-registry/ for mcp-registry.yml, once the workflow wrote the release tag's
# version into each record and logged mcp-publisher in.
#
# A record whose version the registry already lists is skipped, since the registry refuses a version published once.
# The v0.1.20 tag was pushed a second time on 11 December 2026 to rerun the npm publish, and the second run of this
# workflow failed with a 400 on io.github.tensorpass/aiconnect-docs@0.1.20, which the first run had published.

set -euo pipefail

readonly REGISTRY=https://registry.modelcontextprotocol.io

# Whether the registry lists this version of the server. The registry answers 200 for a listed version and 404 for an
# unknown one; any other answer stops the release, since the script cannot tell whether a publish would be a duplicate.
published() {
  local name="$1" version="$2" encoded status
  encoded="$(jq --raw-output --null-input --arg name "${name}" '$name | @uri')"
  status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
    "${REGISTRY}/v0/servers/${encoded}/versions/${version}")"
  case "${status}" in
    200) return 0 ;;
    404) return 1 ;;
    *)
      echo "The MCP Registry answered ${status} for ${name}@${version}" >&2
      exit 1
      ;;
  esac
}

for file in mcp-registry/*.server.json; do
  name="$(jq --raw-output '.name' "${file}")"
  version="$(jq --raw-output '.version' "${file}")"
  if published "${name}" "${version}"; then
    echo "${name}@${version} is already in the MCP Registry"
    continue
  fi
  ./mcp-publisher publish "${file}"
done
