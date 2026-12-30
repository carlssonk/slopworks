# GitHub Actions deployment

For a hosted feed without a control repository, follow the [Cloudflare and personal runner guide](personal.md). This page covers the alternative GitHub Actions backend.

Run `pnpm cloud:demo` for the [local cloud preview](http://127.0.0.1:4319). Each launch starts the bundled Worker with local D1 and R2, a disposable Git remote and a scripted change to Trail log. Try a redirect to turn the highlight orange, then approve. The preview simulates Access, GitHub's API, Actions dispatch and the coding agent. Git, Chromium, recordings, review decisions and the push to the temporary remote are real. No external account is required. The preview resets on restart.

## How a live run works

1. Cloudflare Access authenticates the owner. The Worker checks the signed token, audience, issuer, expiration and email before serving the app, API or media. Build and publish jobs have separate credentials limited to job routes.
2. Select a repository from the searchable list under **Projects → Connect project**. The Worker inspects the default branch. Confirm the [project settings](../docs/guide.md#connect-a-project) in **Projects** to store them in D1.
3. An objective pins the branch and base SHA. D1 records the job before the Worker dispatches a fresh GitHub Actions runner in the Slopworks control repository. The build job fetches the project read-only, runs managed Codex in a disposable checkout or requests edits from the configured builder, then verifies the candidate independently. It uploads a Git bundle and evidence to a private R2 bucket. Each review artifact has a 64 MiB limit and the diff has a 400,000 character limit. Native repository transfers to remote builders can use a multipart archive of up to 256 MiB compressed. A review appears only after every expected object exists.
4. Approval can wait indefinitely. If the branch advances, [update the review](../docs/guide.md#when-the-branch-changes) to verify the existing edits against its latest commit before approving. D1 stores each transition in a versioned transaction. A second simultaneous decision cannot claim the same review. Redirects import the previous bundle and reuse its original base. The previous review remains available if a redirect fails.
5. **Publish to GitHub** starts a separate job with write access. It never runs project commands or the coding agent. It checks the SHA, single parent, diff, permitted paths and file modes, then pushes the exact commit with a lease on the original SHA. The Worker reads the remote branch before marking it approved. This is a direct fast-forward to the configured branch. Push-triggered automations may run. Use a project that permits direct updates. Required PR policies can block publication.

The project task limit and available runner slots determine capacity. The **Stop** button invalidates the build immediately. The runner polls every three seconds and aborts active work. A queued VM may finish setup and a synchronous Git operation may finish before the stop takes effect. Queued publications can be cancelled until the publishing job starts. See [parallel execution](../docs/guide.md#parallel-execution).

For [hosted schedules](personal.md#hosted-schedules), keep the Worker and control repository on matching job protocols. Existing private configs need the one-minute Cron Trigger from [wrangler.jsonc](../wrangler.jsonc) for scheduled work. A goal can create build jobs within its limits. Only an owner approval can create a publish job. D1 stores the goal, session, permissions and queue. R2 holds private artifacts including the verified Git bundle.

## Provisioning

Use a Slopworks repository you control on GitHub with `main` as its default branch, GitHub Actions enabled and support for environment secrets. Keep control of that repository separate from agent projects. The builder should never be able to modify this workflow. Restrict changes to `main` and restrict both environments to that branch. The source repository can be public while the feed and its evidence stay private. On a public repository, treat workflow logs as public. Keep job inputs limited to the random job ID and role, and keep project details and errors in the authenticated feed. Use a private control repository if the existence or timing of runs is sensitive.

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
| `CODEX_API_KEY` | Omit for a paired subscription runner. For managed Codex only, a dedicated [Codex API key](https://learn.chatgpt.com/docs/non-interactive-mode) | Omit |

To use a subscription, [pair a personal runner](personal.md#4-pair-a-machine) and select it in Agents. Leave model API keys unset.

For another provider, commit a trusted executable [adapter](../docs/guide.md#choose-a-coding-agent) to the control repository. Set the Actions variable `SLOPWORKS_BUILDER` to the executable path relative to the control repo root. Supply `SLOPWORKS_BUILDER_KEY` as a **build** environment secret if needed. Omit `CODEX_API_KEY` in this configuration. Install any adapter dependencies in the build job before running `cloud/remote.ts`. Never load the adapter from an agent project.

Review billing limits for Actions, model calls and Cloudflare. The time limit in **Agents** applies after the build job claims its assignment. The initial deadline allows up to five extra minutes for setup. Publication has ten minutes. Timeouts cannot enforce a dollar limit.

### Planning and app verification

Actions secrets live outside the Worker. Set the Worker variable `MANAGED_PLANNING` to `"1"` for managed Codex or `"files"` for a planning-capable command adapter. This tells the UI which Direct chat mode the configured builder supports. Never put the provider key in this variable. Paired runners and tested Claude connections advertise their capabilities separately. A planning request consumes a workflow run. Closing or cancelling an inspection invalidates its callbacks.

**Build and serve** runs each revision in a fresh directory on the Actions runner. It uses the same [locked build and browser checks](../docs/guide.md#build-and-serve-in-cloudflare) as local and Cloudflare verification. The Actions runner uses its own network access. The Slopworks publisher runs in a separate job.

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

Check signed-out access to the homepage, an asset and `/api/state`. All should require login or deny access. Sign in, connect a disposable project such as a separate repository containing the contents of `examples/browser`, and verify a stop, a redirect and an approval. Check that the published SHA matches the review. Test CLI commands separately on the hosted Linux runner. They require Bubblewrap and user namespaces and fail closed if unavailable.

## Recovery and limits

- D1 holds project settings, run metadata, feedback, diffs and decisions. R2 holds screenshots, videos and candidate Git bundles. Treat both as private source material. Evidence persists until removed by the operator. Deleting a bundle can prevent redirects or publication. Local history stays on the local machine.
- A missed dispatch or lost runner expires when the next request checks its deadline. Check Actions logs before retrying. Failed builds leave the parent intact. For an unconfirmed publish, check GitHub. Approving again reconciles an already-published SHA without a second push. If the branch has moved elsewhere, inspect the history and start a fresh review.
- Use only trusted projects. Managed Codex has full access to the runner account and its network during implementation. Updated paired CLIs run with the same freedom on the paired machine. Review diffs and keep secrets out of the repository, input, visible pages and command output.
