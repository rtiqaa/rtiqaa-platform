# PR #182 — Git identity and owner-controlled preview

## Scope and cause

Continue `engineering/foundation-hardening-20261112` from `ab951dccb3df6ed812f8b589f5da1f47c5a5cae8`; verified main baseline remains `aa828e83b150e8a325d80260db6b4a5869ce05d0`. The last commit inherited the environment's Git identity, which GitHub associated with a different account from the Vercel-linked `rtiqa`. Earlier branch commit `1103e1e` is associated with `rtiqa` as both author and committer. Repository-local Git author/committer configuration now matches that earlier identity. Existing published history is retained; no force push or author rewriting.

The owner explicitly requested disabling automatic Vercel preview deployments for this branch only while keeping tests and quality checks enabled. `vercel.json` sets `git.deploymentEnabled["engineering/foundation-hardening-20261112"]` to `false`. Unspecified branches retain Vercel's default behavior; this does not disable automatic Production deployments after a future owner-approved merge to the production branch.

## Acceptance and limits

- Parse the JSON and verify this exact branch alone is disabled.
- Compare configuration with HEAD after removing the new `git` field: build, output directory and every rewrite remain identical.
- Keep CI and DeepSource configuration unchanged. No application, database, schema, provider credentials, account membership, billing or Production settings changes.
- Use the corrected repository-local identity for the follow-up commit and verify GitHub associates the published head with `rtiqa`.
- No deployment, retry, promotion or merge is performed. Existing Vercel errors on older commits remain historical results, not proof that deployment of this new head was tested.
- To enable an automatic preview later, the owner can remove this branch entry and push when ready. A manual preview can also be requested through Vercel; no preview is created as part of this task.

Reference: https://vercel.com/docs/project-configuration/git-configuration (`git.deploymentEnabled`; unspecified branches default to true).
