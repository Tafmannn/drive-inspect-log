#!/usr/bin/env bash
# Branch cleanup, 2026-12-20. Run from a clone with push rights:
#   bash scripts/maintenance/branch-cleanup-2026-12-20.sh          # dry run
#   bash scripts/maintenance/branch-cleanup-2026-12-20.sh --apply  # archive, then delete
#
# Every branch listed below was checked on 2026-12-20 as one of:
#   - pre-rewrite history unrelated to today's main (94 branches),
#   - fully contained in main (26),
#   - shipped to main by squash (96-100% of its lines present), or
#   - superseded (older iterations of work main has since replaced, e.g. the
#     Nov 30 MOT branches replaced by MOT Compliance V2).
# Before deleting, each tip is kept as tag archive/2026-12-20/<branch>, so any
# branch can be restored with:
#   git push origin archive/2026-12-20/<branch>:refs/heads/<branch>
# Branches kept on purpose (not listed): main, claude/kind-hawking-clw8jj,
# feat/axentra-visual-refinement-v1 and claude/vibrant-ramanujan-mwao0x (work
# in progress), phase00/batch00-a1 (unmerged catalogue data: owner to decide),
# deploy-preview/staging (standing staging preview with its own variables).
set -euo pipefail
APPLY=${1:-}
git fetch --prune origin
while read -r b; do
  [ -z "$b" ] && continue
  if ! git rev-parse -q --verify "refs/remotes/origin/$b" >/dev/null; then echo "skip (gone): $b"; continue; fi
  if [ "$APPLY" = "--apply" ]; then
    git push -q origin "refs/remotes/origin/$b:refs/tags/archive/2026-12-20/$b"
    git push -q origin --delete "$b"
    echo "archived+deleted: $b"
  else
    echo "would archive+delete: $b"
  fi
done <<'LIST'
audit/full-ui-workflow-audit
chatgpt/booking-final-review
chatgpt/deployment-gate-smoke-20261124
chatgpt/driver-pay-batch-01
chatgpt/driver-pay-batch-06
chatgpt/job-workspace-next-validation
chatgpt/new-job-workspace-v3
chatgpt/trade-plate-vehicle-ui
claude/admin-home-data-defects
claude/admin-home-dedupe
claude/admin-jobs-queue-truncation-flag
claude/adoring-goldberg-hexxi3
claude/align-migration-versions
claude/amazing-meitner-9uca6r
claude/axentra-abort-workflow-4njr7f
claude/axentra-audit-kzgo4m
claude/axentra-complete-release-4y0xz6
claude/axentra-design-toolkit-setup-a3vzrj
claude/axentra-email-deliverability-78sv2m
claude/axentra-full-audit-x6xmv8
claude/axentra-logistics-audit-dlvquu
claude/axentra-staging-recovery-r97icv
claude/axentra-vehicles-website-vvf03n
claude/brave-darwin-29g3sd
claude/busy-turing-dd62pp
claude/charming-johnson-pqznu8
claude/client-fuel-policy
claude/connectors-supabase-lovable-github-9ej7ht
claude/continuation-f680q9
claude/dangerously-skip-permissions-9c6f8k
claude/dependency-security-fixes
claude/dreamy-brahmagupta-0of5bh
claude/driver-expenses-list
claude/driver-pod-default-off
claude/dvla-dvsa-integration-lr79cg
claude/eager-lovelace-xnjrk1
claude/ecstatic-heisenberg-pai9s2
claude/fix-damage-harness
claude/fix-release-validation
claude/fix-validate-rollback
claude/github-connector-status-h4fnt2
claude/inspection-steps-tests
claude/job-pricing-phase1-table
claude/job-pricing-phase2-app
claude/job-pricing-phase3-seal
claude/job-pricing-phase4-drop
claude/job-vehicle-catalogue-image
claude/laughing-lamport-87j3sh
claude/load-test-fixes-czk39t
claude/mobile-chaos-czk39t
claude/mobile-layout-tests
claude/modest-pasteur-j456ob
claude/multi-job-invoicing
claude/new-session-ujimbb
claude/offer-check-fuel-policy
claude/org-bank-details
claude/pod-review-truncation-note
claude/pod-storage-permissions
claude/portal-invite-branding
claude/portal-v3
claude/portal-world-class
claude/profile-job-polish
claude/quirky-thompson-tig8v6
claude/review-queue-not-updating-oaslg5
claude/sharp-heisenberg-a01irw
claude/staging-apply-release1
claude/stoic-pascal-499t7y
claude/super-admin-status-override
claude/test-data-flag
claude/ui-phase-1a-tokens
claude/ui-v2-admin-control
claude/ui-v2-artwork-audit
claude/ui-v2-driver-path
claude/ui-v2-followups
claude/ui-v2-foundation
claude/ui-v2-inspection-steps
claude/ui-v2-login-admin
claude/ui-v2-more-screens
claude/ui-v2-superadmin-portal
claude/vehicle-app-security-review-cdxlfz
claude/vehicle-app-security-review-czk39t
claude/vehicle-damage-inspection-v2-laay2t
claude/vehicle-image-library
claude/weekly-numbers-job-pricing
claude/welcome-sonar-fixes
claude/welcome-token-links
codex/driver-workflow-review-dec19
deploy-preview/app-consistency
deploy-preview/cool-mist-background
deploy-preview/driver-pay
deploy-preview/driver-workflow-dec19
deploy-preview/job-workspace-v3
design/invoice-v3-light
docs/realtime-suite-ci-limitation
feat/abort-client-confirmation-and-corrections
feat/address-search-and-number-focus
feat/address-validation
feat/client-log-build-version
feat/dvsa-mot-preparation
feat/pod-email-html-send
feat/release-validation-surface-nonblocking-failures
feature/digital-id-v2-20261123
feature/dvsa-vehicle-intelligence
feature/job-workspace-v2-batch-00-01
feature/job-workspace-v2-dvla-compliance
feature/reference-matched-uk-plate-20261123
fix/abort-approval-lock-and-audited-amendments
fix/abort-release-followup-20261123
fix/aborted-status-evidence-inspections-20261123
fix/app-consistency-reliability-20261219
fix/attention-ack-stability-and-admin-pagination
fix/brain-unknown-evidence
fix/consistent-transactional-email-branding
fix/detach-mobile-file-bytes
fix/digital-id-dual-role-20261124
fix/document-delivery
fix/durable-damage-photo-link
fix/free-tier-db-staging-validation-20261124
fix/gcs-upload-cross-org-write
fix/ignore-stale-run-purges-in-upload-alerts
fix/invoice-atomicity-and-org-source
fix/invoice-email-outbox
fix/invoice-prep-evidence-inputs
fix/invoice-receipts-blocker-code
fix/invoice-v3-complete-delivery
fix/invoices-admin-only-writes
fix/job-workspace-v3
fix/larger-signature-pad
fix/maps-directions-auth
fix/mobile-input-keyboards
fix/mobile-inspection-document-release
fix/needs-action-evidence-title
fix/org-isolation-temp-table-autocommit
fix/permission-editor-honest-status-labels
fix/photos-org-link-v6-v9
fix/receipt-viewer-form-submission
fix/release-validation-staging-db-url-docs
fix/reset-password-same-password-message
fix/shared-auth-getclaims
fix/staging-authenticated-validation
fix/staging-evidence-storage-isolation
fix/staging-recovery-safety-followup
fix/staging-sync-abort-repair-20261123
fix/storage-probe-race
fix/uk-plate-visible-flex-width-20261123
fix/unified-dashboard-header
fix/upload-hardening-v5-v7
fix/v1-replay-order
infra/free-tier-staging-verification-20261124
lovable-sync-1777320209
lovable-sync-1777320475
lovable-sync-1777320744
lovable-sync-1777321103
lovable-sync-1777321478
lovable-sync-1777321635
lovable-sync-1777322316
lovable-sync-1777322749
lovable-sync-1777323194
lovable-sync-1777323527
lovable-sync-1777326044
lovable-sync-1777326606
release/2026-12-07
staging
tmp-main-nudge
ui/create-job-workspace-v2
ui/vehicle-compliance-presentation
LIST
