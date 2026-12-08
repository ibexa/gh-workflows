# Ibexa GitHub Workflows

## Raptor required PR checks

`.github/workflows/raptor-required-pr-checks.yml` calls the reusable
`raptor-pr-checks.yml` workflow. It posts an explicit commit status with context
**`Raptor / PR branch up to date`** on the event's PR **head SHA**, not the
`pull_request` test-merge SHA or the `pull_request_target` base SHA. Merge queue
events use `merge_group.head_sha` and compare against `merge_group.base_sha`.
For PRs, the check compares the immutable event head against the current base
branch tip; a changed head, changed base branch, or closed PR fails the old run.
No repository code is checked out or executed, and no secrets are inherited.

Configure a required status check using that exact context. The expected source
is **GitHub Actions**, app slug `github-actions`, app ID **15368** on GitHub.com
(verified with `gh api apps/github-actions`). This is an app/integration ID,
not an installation ID. Each pending and terminal status API submission receives
a different numeric ID; these IDs cannot identify a required status check in a
ruleset. The terminal ID is recorded in the job summary, logs, job output
`status-id`, and reusable workflow output `status-id`. Failed/cancelled jobs may
not deliver reusable outputs to callers; use the summary/logs when available.
The reusable output `status-context` records the stable ruleset key.

The caller and reusable workflow request `statuses: write` and
`pull-requests: read`. Use the API-only `pull_request_target` caller for fork and
Dependabot PRs: an ordinary `pull_request` token may be read-only regardless of
the requested permissions. Existing callers of the reusable workflow must also
grant these permissions. Organization Actions policies, token restrictions, and
required-workflow invocation must be checked in the target repositories before
rollout; a workflow cannot elevate permissions denied by GitHub. Do not add an
App secret or PAT to a job that executes untrusted PR code to work around this.

For organization rulesets, select the required workflow from this repository;
GitHub executes it in the target repository, so status API requests use
`github.repository`, not `ibexa/gh-workflows`. Required workflows support
`pull_request`, `pull_request_target`, and `merge_group`; ruleset execution does
not honor normal event filters. The workflow handles these payloads without
assuming `workflow_call` is the triggering event. The caller uses `@main`, so
local changes to the reusable workflow do not affect live callers until published.

Pending status is posted before comparison. API errors and outdated branches
fail the native job; finalization only publishes success after a successful
comparison, and otherwise publishes failure, including cancellation when
finalization can run. Forced cancellation, runner loss, or denied API writes can
prevent finalization; a pending status remains blocking, not successful. Retain
the required-workflow rule/native check as well as the explicit status, since
failure to publish pending cannot clear a previous successful status for the
same SHA. The existing native reusable job context is
`check-up-to-date / check-up-to-date`, distinct from the new status context.
Do not give a native job the new context name: GitHub would require both.
App binding does not bind the status to this particular workflow: another
write-capable Actions workflow can publish the same context. A required status
alone is therefore not a security-equivalent replacement for the centrally
required workflow.

Keep strict/up-to-date status-check enforcement enabled if freshness relative
to subsequent base-branch pushes is required. Commit statuses do not expire
when the base branch advances. Merge groups already contain their base; the
status checks that ancestry and does not replace the individual PR check.
Non-cancelling caller concurrency serializes runs for each PR/merge-group head;
it does not refresh a status automatically on a base-branch push.

See [required status checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#require-status-checks-to-pass-before-merging)
and [check naming](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/troubleshooting-rules#troubleshooting-required-status-checks).
See also [ruleset workflow event semantics](https://docs.github.com/en/enterprise-cloud@latest/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#supported-event-triggers).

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
