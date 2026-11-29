# GitHub repository security baseline

**Repository:** `rtiqaa/rtiqaa-platform`
**Review date:** 2026-11-29
**Reviewed branch:** `security/repository-governance` based on PR #1 head `5f05b5665aefb048edea49252dd670263741673c`

This is a control register, not a claim that every GitHub account-level setting is already enabled. The available GitHub integration can inspect repository metadata, files, pull requests, and workflow runs, but it does not expose repository Settings, branch protection/ruleset, secret-scanning, or Dependabot-alert configuration APIs. Those controls must be verified in the GitHub web UI by an administrator.

## Verified from repository evidence

| Control | Observed state | Action |
| --- | --- | --- |
| Repository visibility | Public | Intentional public visibility; keep source rights policy explicit |
| Default branch | `main` | Protect with a ruleset |
| Admin access | Current integration reports admin permission | Keep owner-only administration |
| CI workflow | Present; PR #1 head CI passed | Expand coverage before treating as release gate |
| CodeQL | Advanced workflow exists for Actions and JavaScript/TypeScript | Keep enabled; use security-extended queries |
| Security policy | `SECURITY.md` exists | Use private disclosure, not public vulnerability reports |
| Copyright notice | Added in this branch | No outbound license is granted |
| Dependabot configuration | Added in this branch | Confirm alerts/security updates in Settings |
| Code owners | Added in this branch | Confirm `@rtiqa` resolves to the intended maintainer |
| Existing repository ruleset | One active ruleset: Copilot code review on the default branch only | It does not require PR approvals, CI checks, conversation resolution, or block force pushes/deletion |
| Other repository features | Issues enabled; Projects and Wiki enabled; Discussions and Downloads disabled; forking allowed | Decide whether Wiki/Projects are needed and keep fork policy intentional |
| License metadata | GitHub reports `license: null` | No license is currently selected |

## Required repository settings

Apply these in **Repository → Settings**. Verify the resulting state after saving.

### 1. General

- Keep visibility **Public** only while public source availability is intentional.
- Current metadata shows forking is allowed. If the owner keeps the all-rights-reserved/source-available posture, consider disabling the GitHub one-click fork feature. This is only friction: it does not prevent cloning, screenshots, or copying and is not an IP enforcement mechanism. If an approved open-source license is later adopted, keep forking enabled.
- Current metadata shows Wiki and Projects enabled. Disable either if it is not actively used and maintained; keep Issues enabled for project tracking/security triage.
- Keep merge methods to **Squash** and/or **Rebase** according to the team's history policy; disable merge commits if a linear history is required.
- Do not enable automatic deletion of head branches until the owner is comfortable with the branch-retention workflow.

### 2. Rulesets / branch protection for `main`

Create an active ruleset targeting the default branch:

- Require pull requests before merging.
- Require the CI build-and-test status check on the exact head SHA.
- Require CodeQL Actions and JavaScript/TypeScript checks after their check names are confirmed from successful runs.
- Require all PR conversations to be resolved.
- Block force pushes and branch deletion.
- Do not allow ordinary contributors to bypass the ruleset.
- Keep an explicit owner/admin emergency bypass only if operationally necessary.
- Do not require an approval count that the current single-maintainer setup cannot satisfy. Add required independent review when a second trusted maintainer exists.
- Do not make Supabase Preview reachability a permanent merge gate until the Preview dependency is stable and the check tests the intended integration rather than only an HTTP health endpoint.

Before enforcing required checks, confirm their exact GitHub check names from a successful PR run. A misspelled required check can block every merge.

### 3. Code and dependency security

Under **Settings → Security → Code security and analysis**:

- Enable Dependabot alerts.
- Enable Dependabot security updates.
- Enable secret scanning.
- Enable push protection for secrets.
- Enable private vulnerability reporting.
- Keep CodeQL code scanning enabled and triage alerts rather than dismissing them without rationale.

The Dependabot schedule is defined in `.github/dependabot.yml`; configuration alone does not prove that repository-level alert/update controls are enabled.

### 4. Actions security

Under **Settings → Actions → General**:

- Set default workflow permissions to **Read repository contents and packages** (read-only).
- Do not grant write permissions globally; grant the minimum permission at individual job level.
- Require approval for workflows from outside collaborators where appropriate.
- Do not expose repository secrets to workflows triggered by untrusted fork pull requests.
- Restrict allowed actions to GitHub-owned actions and explicitly approved publishers where practical.
- Prefer immutable action commit SHAs; automate updates with Dependabot.
- Keep Production deployment credentials out of general CI jobs. Use environment protection and short-lived OIDC credentials for deployment workflows if/when configured.

### 5. Environments and secrets

- Four existing production preflight/migration workflows reference the GitHub environment named `production`. The environment's existence, required reviewers, branch restrictions, and secret scope are not readable through the current integration; verify them under Settings → Environments → production rather than recreating it.
- Require at least one trusted owner approval for Production migrations and any deployment-capable workflow. If the current single-maintainer model prevents independent approval, keep Production workflows manual and do not store live credentials in general CI.
- Scope secrets to the minimum environment and job.
- Prefer OIDC/short-lived credentials over long-lived cloud keys.
- Never store student/parent data, database dumps, or Production credentials as Actions artifacts.
- Review secret access and rotate any credential that may have appeared in logs or commits.

### 6. Repository identity and access

- Keep organization ownership and a small set of trusted administrators.
- Remove stale collaborators and unused deploy keys/tokens.
- Enable two-factor authentication enforcement for organization members where supported by the organization plan.
- Review GitHub Apps and OAuth integrations periodically; grant only required repository permissions.
- Use CODEOWNERS and PR review for sensitive paths.

## Intellectual property posture

The repository currently has no `LICENSE` file. The added `COPYRIGHT.md` records an all-rights-reserved, publicly viewable-source posture. This is **not** an OSI-approved open-source license.

Do not add MIT, Apache-2.0, GPL, AGPL, or another outbound license without an explicit owner decision after considering the business model and contribution rights. If Rtiqa later chooses genuine open source, select a license deliberately and separately protect trademarks, logos, private data, hosted services, and commercial brand identity.

For stronger ownership provenance:

- Keep copyright notices in original source and documentation where appropriate.
- Preserve commit/PR history and contributor attribution.
- Require contributors to confirm they have rights to submitted code and assets.
- Record third-party licenses and notices; do not copy assets or code without permission.
- Consider a Contributor License Agreement or Developer Certificate of Origin only after legal review and an explicit contribution-policy decision.
- Register/secure relevant Rtiqa trademarks and domains separately; repository settings cannot create trademark rights.

## Verification record

The current ruleset list was readable. It contains only the active **Copilot review for default branch** rule; this is not a branch-protection ruleset. The branch-protection endpoint returned 403 to the integration, so legacy branch protection cannot be confirmed. No CI-required status checks or PR merge gates were visible in the ruleset list.

The following remain **not verified** from the current integration and must not be reported as enabled until checked in GitHub Settings:

- [ ] Main branch ruleset / branch protection
- [ ] Required status checks configured
- [ ] Secret scanning
- [ ] Push protection
- [ ] Dependabot alerts
- [ ] Dependabot security updates
- [ ] Private vulnerability reporting
- [ ] Actions default token permissions
- [ ] Fork workflow approval policy
- [ ] Production environment protection
- [ ] Collaborator / deploy key / GitHub App access review
- [ ] Organization 2FA enforcement

No Production settings, secrets, deployment environments, database, or live data were changed as part of this documentation.
