# Ibexa GitHub Workflows

## Raptor required PR checks

`.github/workflows/raptor-required-pr-checks.yml` calls the reusable
`raptor-pr-checks.yml` and publishes **`Raptor / PR branch up to date`** on the
PR head commit (or merge-group head). The expected source is GitHub Actions
(`github-actions`, app ID `15368`). Per-run status IDs are recorded in logs,
the summary, and `finish-status.outputs.status-id`; they are not ruleset keys.

Only the API-only required-workflow wrapper requests status-write permissions.
Existing `pull_request` callers of the reusable check still need only
`contents: read`, including fork PRs; no caller changes or secrets are required.
The reusable check exposes the verified `head-sha` and `base-sha` outputs.

Retain the required-workflow rule and strict up-to-date enforcement: another
Actions workflow can publish the same context, and statuses do not refresh on
base-branch pushes. Failures/cancellation never publish success; forced stops
or API errors can prevent finalization. Verify target-repository permissions,
Actions policies, and actual status attribution during rollout. Both workflow
changes must reach `main` together because the wrapper calls `@main`.

## Actions

Composite actions published by this repository, used as `ibexa/gh-workflows/actions/<name>@main`.

- `check-composer-package`
- `composer-audit-ignore`
- `composer-install`
- `create-metapackage-tag`
- `frontend-install`
- [`setup-app-git-identity`](#setup-app-git-identity)
- `setup-composer-root-version`
- `yarn-test`

### `setup-app-git-identity`

Generates an installation token for the Ibexa Workflow Automation GitHub App and configures
git so that the commits made later in the job are authored by the App's bot user. Use it in
jobs that commit, tag or push to branches protected by the repository rulesets. The default
`GITHUB_TOKEN` cannot push there.

```yaml
steps:
    -   uses: ibexa/gh-workflows/actions/setup-app-git-identity@main
        id: bot
        with:
            gh-client-id: ${{ secrets.AUTOMATION_CLIENT_ID }}
            gh-client-secret: ${{ secrets.AUTOMATION_CLIENT_SECRET }}

    -   uses: actions/checkout@v7
        with:
            token: ${{ steps.bot.outputs.token }}

    -   run: |
            git commit -m "..."
            git push
```

Inputs: `gh-client-id`, `gh-client-secret`, optional `owner` (defaults to `github.repository_owner`).

Outputs: `token`, `app-slug`, `user-id`, `user-name`, `user-email`. The identity is set with
`git config --global`, so it applies to every repository checked out in the job.
