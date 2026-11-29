#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
cat > plan.md <<'MD'
# DESK-40: Close the loop from a support request to a shipped fix

## Goal

Every request can wait on one or more fixes. The helpdesk shows what the customer waits for,
which fixes went into a release, and whom the agent still has to answer.

## Records

| Record | Holds |
| -- | -- |
| Tracked issue | Project, provider, stable external id. Status comes from the tracker. |
| Request link | One row per request and issue pair. Holds fix-pending, release-pending, reply-due and the reply outcome. |
| Release | Project, delivery channel, version, repository, release id, tag, SHA, availability attestation. |

## Stages

- DESK-41: Tracker connection. OAuth app with `actor=app`, per-project team mapping, webhooks
  with HMAC-SHA256 signature check, delivery dedup, processing in a background workflow.
- DESK-42: Link requests to issues from the request sidebar. Attachment with a backlink to the
  request.
- DESK-43: Release ingestion from the code host. Every release needs a code-host release
  object with tag and SHA, also for the manual pilot.
- DESK-44: Follow-ups view inside each project. Aggregate reply is drafted once the last
  linked issue ships.
- DESK-45: Assistant tools. The assistant reads tracked issues, releases and request links
  through separate list endpoints.

## Pilot

Gallery plugin 3.0. The free edition ships through the public plugin directory, the paid
edition through a license server. The request backlink uses the request URL, whose slug
contains words from the request subject.
MD
git add -A
git commit -qm "docs: plan for closing the loop from request to fix"
