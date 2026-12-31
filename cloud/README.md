# Hosted review and release

Both backends serve an owner-only Worker with D1 state and private R2 evidence. Choose [Cloudflare Containers](personal.md) for a GitHub App installation, or follow the GitHub Actions instructions below. Neither backend requires a connected coding agent.

An optional [Mac feed](../docs/phone.md) uses the same owner sign-in at `/mac/`. A separate Worker handles just that path. Its private connection to the Mac has no GitHub credentials or hosted review database.

## What runs

1. Connect a trusted GitHub project and confirm its default branch and setup. Push the proposed commit to the target repository on a separate branch. Choose **Import change**. The Worker resolves both revisions and records the request before dispatch.
2. A read-only job fetches the pinned revisions, verifies their history and release scope, and compares disposable snapshots. It saves the diff, command results, required captures and a Git bundle. Each object is limited to 64 MiB. The existing job name `build` now means verification.
3. Review the change. **Feedback** saves a note and optional image location for the owner to share manually. **Stop** cancels a queued or running verification. Running jobs check liveness every three seconds. Synchronous Git operations can take longer to finish.
4. **Publish to GitHub** starts a separate job with write access. It rechecks the approved revision, history, file permissions and diff, then pushes the exact commit with a lease on the original SHA. The Worker checks the remote before marking the review approved. Push-triggered workflows may run. A required pull request or branch policy can block release.
5. For [linked repositories](../docs/guide.md#work-across-repositories), verification pins all participating bases. Publication is ordered and resumable. Each branch is a separate transaction.

Keep the one-minute Cron Trigger. It expires interrupted jobs, resumes queued verifications and confirms deployments. It never schedules authoring or approves releases. Run `pnpm verify` for the local Worker tests. See [upgrade notes](../docs/handoff.md) before updating an existing deployment.

## Provisioning

Use a Slopworks repository you control on GitHub with `main` as its default branch, GitHub Actions enabled and support for environment secrets. Keep control of that repository separate from target projects. Target projects should have no permission to modify this workflow. Restrict changes to `main` and restrict both environments to that branch. The source repository can be public while the feed and its evidence stay private. On a public repository, treat workflow logs as public. Keep job inputs limited to the random job ID and role, and keep project details and errors in the authenticated feed. Use a private control repository if the existence or timing of runs is sensitive.

### Cloudflare

From the repository root, authenticate Wrangler, create the resources once and copy the deployment template. Choose an available bucket name and keep public bucket access disabled.

```sh
pnpm exec wrangler login
pnpm exec wrangler d1 create slopworks
pnpm exec wrangler r2 bucket create slopworks-private
cp wrangler.jsonc wrangler.production.jsonc
```

Set `database_id` and `bucket_name` in the ignored copy. Keep `run_worker_first` enabled, with preview URLs and workers.dev disabled. Add the following top-level properties using your own values. The custom hostname must be in your Cloudflare zone.

```json
{
  "routes": [{ "pattern": "reviews.example.com", "custom_domain": true }],
  "vars": {
    "ACCESS_TEAM": "your-team",
    "ACCESS_AUD": "your-owner-application-audience",
    "OWNER_EMAIL": "owner@example.com",
    "CONTROL_REPO": "your-account/slopworks",
    "PROJECTS": "your-account/portfolio,your-account/trails"
  }
}
```

Create a self-hosted Access application for the hostname. Allow only your owner identity. Use the team subdomain without the suffix for `ACCESS_TEAM` and the application AUD for `ACCESS_AUD`. Create a more specific Access application for `/jobs/*` with a Service Auth policy for the two runner service tokens. Keep the Access client headers separate from the Worker's Authorization header. See [Access token validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) and [service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/).

### Credentials

The token-based Actions backend uses `PROJECTS` for repository selection. [GitHub App deployments](personal.md) discover repositories from GitHub instead. Use dedicated, expiring, fine-grained tokens. Limit target access to the repositories in `PROJECTS`. Never include the control repo in that list. Keep credentials out of Git, project settings and chat.

| Worker secret | Scope |
| --- | --- |
| `READ_TOKEN` | GitHub Contents read on target repositories |
| `DISPATCH_TOKEN` | GitHub Actions write on the control repository for [workflow dispatch](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event) |
| `BUILD_SECRET` | Random bearer secret shared only with the build environment |
| `PUBLISH_SECRET` | Different random bearer secret shared only with the publish environment |

Generate each bearer secret separately with `openssl rand -hex 32`. Store both in a password manager. The Worker rejects short or identical runner secrets.

In the control repository, set the Actions variable `SLOPWORKS_URL` to the HTTPS origin. Create **build** and **publish** environments with the following environment secrets. Avoid repository-wide copies of these credentials.

| Secret | build | publish |
| --- | --- | --- |
| `RUNNER_SECRET` | Value of BUILD_SECRET | Value of PUBLISH_SECRET |
| `ACCESS_CLIENT_ID`, `ACCESS_CLIENT_SECRET` | Build service token | Separate publish service token |
| `PROJECT_TOKEN` | Target Contents read | Target Contents read and write |

The verification environment runs code from trusted target repositories. Keep the two environments separate and scope the tokens to the intended projects. Use the same version of the repository for the Worker and workflow.

### Deploy and check

Commit the workflow to the control repository first. Run the migration and deploy the local build with the production configuration. The Worker denies access by default while secrets are missing. Enter the secrets at Wrangler's prompts.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm verify
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc
pnpm exec wrangler deploy --config wrangler.production.jsonc
pnpm exec wrangler secret put READ_TOKEN --config wrangler.production.jsonc
pnpm exec wrangler secret put DISPATCH_TOKEN --config wrangler.production.jsonc
pnpm exec wrangler secret put BUILD_SECRET --config wrangler.production.jsonc
pnpm exec wrangler secret put PUBLISH_SECRET --config wrangler.production.jsonc
```

Check that signed-out requests to the homepage, an asset and `/api/state` require login or fail. Connect a disposable project, submit a test branch, try stopping verification, then verify a fresh review. Approve it and check the published SHA. Linux command checks require Bubblewrap and support for user namespaces.

## Recovery

If a publication is interrupted, inspect the target branch. Reopen approval to confirm an already applied commit or finish a partial release. If an unrelated commit landed, rebase outside Slopworks and import a new revision. Keep D1, candidate bundles and evidence together for as long as reviews should remain usable.
