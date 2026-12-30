# A private feed with a personal runner

Start with **Agents** in the [local app](../docs/guide.md#choose-a-coding-agent) to try a subscription without setting up a server. For a hosted feed, use the steps below. You can clone Slopworks or deploy your own fork. The Cloudflare path needs no GitHub Actions control repository.

A Worker records your task against a Git commit. A fresh Cloudflare Container reads the project and asks the selected runner for edits. Native builders receive all tracked files in the selected repositories, the request, instructions, verification settings and optional screenshot or video frame. The container applies the edits, runs checks and records both versions. Approval starts a separate container that can push the exact reviewed commit. It never runs project commands.

**Use only trusted projects.** Updated paired Claude Code and Codex CLIs run without command approval prompts and can access files and the network as the runner account. A disposable Git checkout keeps the task diff separate. Approval cannot undo other effects of commands. After updating the Worker and job runner, restart the paired runner with `pnpm runner start`. Existing pairings still work. Older runners and delegated Codex Cloud use the selected-file protocol.

**Deployment status** — [Hosted browser trials](../docs/milestone-validation.md#hosted-browser-checks-on-29-december-2026) reached Review with paired Codex and Claude Code Cloud. Validate your own container image, Access and provider integrations on a disposable project before using real work. The build container stays allocated while waiting for the agent. Budget for infrastructure as well as provider usage.

Run the [offline build checks](../docs/milestone-validation.md#earlier-hosted-build-checks) before deployment. Both job and app containers use Node 24 directly. Test Chromium on the intended CPU architecture. CLI scenarios and project setup commands additionally require Bubblewrap and Linux user namespaces. If you see **Command isolation failed**, check the runner configuration. Keep the project isolated and repeat the check on a compatible runner.

## 1. Prepare the Worker

Use Node 24, pnpm 10, Git, Docker and a Cloudflare account with [Containers](https://developers.cloudflare.com/containers/configuration/wrangler/) enabled. Run these commands from your trusted Slopworks checkout.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm exec wrangler login
pnpm cloud:init
```

The last command creates an ignored `wrangler.personal.jsonc`. It reuses the hostname, D1, R2 and Access variables from `wrangler.production.jsonc` if present. It never replaces an existing file or deploys anything. Deploying the same Worker name and route updates the existing service. Let pending jobs finish before switching backends.

For a new installation, [create D1, private R2 and Access](README.md#cloudflare). Update the generated config with your database ID, bucket name, custom hostname, HTTPS origin, owner email, Access team and owner application AUD. [Configure each project](../docs/guide.md#connect-a-project) in the feed. Project settings live in D1.

Use an owner-only Access application for the hostname and a more specific Service Auth application for `/jobs/*`. Allow a separate [service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) for the containers and one per personal machine. Keep the two standard Access client headers enabled. Slopworks uses Authorization for a separate, scoped credential.

## 2. Grant GitHub access

Create a private GitHub App, turn off webhooks and grant repository Contents read and write. Install it only on the target repositories. Put its numeric ID as a string in `vars.GITHUB_APP_ID`. Store the generated private key outside the checkout. The picker uses a metadata-only token to list repositories from each active installation. For repository contents the Worker issues [installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) for one repository at a time. Builds receive read access. Only publication requests write access.

To add a repository later, grant access in [GitHub App settings](https://github.com/settings/installations), then choose **Projects → Connect project → Refresh**. Search and inspect the repository before saving. No redeployment is needed. GitHub App deployments ignore the old `PROJECTS` variable. If you previously used it to limit a broad installation, narrow the installation in GitHub before upgrading.

### Projects with several repositories

Grant the installation access to every repository that belongs to the project. In **Projects**, open the repository count to [link and configure them](../docs/guide.md#work-across-repositories). Native builds receive a directory for each selected repository. Keep a repository read-only when only its contents are needed for context.

The Sandbox requests a read token per selected repository during builds. A publication job requests write access only for repositories with a reviewed commit. If you use the Actions runner, ensure its read and publication credentials cover the relevant repositories. Each push checks the expected branch tip. A failure on a later push leaves earlier changes published. Restore the required access or resolve the branch protection issue and retry publication from the review.

## 3. Deploy

Review the ignored file and confirm the hostname is protected before deploying. The Worker checks Access independently. Use the container service token for these two Access secrets and replace the example key path. No model API key is required for a subscription runner.

```sh
pnpm verify
pnpm exec wrangler d1 migrations apply DB --remote -c wrangler.personal.jsonc
pnpm exec wrangler deploy -c wrangler.personal.jsonc
pnpm exec wrangler secret put ACCESS_CLIENT_ID -c wrangler.personal.jsonc
pnpm exec wrangler secret put ACCESS_CLIENT_SECRET -c wrangler.personal.jsonc
openssl pkcs8 -topk8 -nocrypt -in /path/to/app.pem | pnpm exec wrangler secret put GITHUB_APP_KEY -c wrangler.personal.jsonc
```

Confirm signed-out requests to the homepage, an asset and `/api/state` require login or fail. Owner sessions must not be able to claim jobs. Keep R2 private. The `handoffs/` prefix contains prompts, source files, images and proposed edits. Set a short R2 lifecycle rule for that prefix, for example one day. Keep candidate bundles and review media for the lifetime of the reviews. Private `checkpoint-*` bundles include candidates saved before verification. A successful retry can still reference a failed attempt’s bundle.

### Deploy updates without interrupting tasks

Once the first deployment works, use this for updates. It needs a clean checkout, Docker and Wrangler access.

```sh
pnpm cloud:deploy
```

It builds everything first, then pauses new tasks, waits for running ones, deploys and lets the new Worker resume the queue. Tasks submitted meanwhile show **Queued · Slopworks is updating**. Chat and project inspection ask you to try again. If tasks are still running after an hour, it stops without deploying. Set `DEPLOY_WAIT_MINUTES` to change that. A failed deployment resumes tasks, and an interrupted one stops blocking them within 45 minutes. Apply new D1 migrations yourself first. The command stops if any are pending.

The first update from a version without this feature still waits for running tasks, but cannot stop new ones from starting. Do it while nothing is queued or scheduled.

To deploy automatically, let the [test workflow](../.github/workflows/test.yml) do this after every push to `main` whose tests pass. If a newer push has arrived, the older one is skipped. Without the secrets below, it runs the tests and deploys nothing. Set it up once.

1. In **Settings → Environments**, create `production`. Under **Deployment branches and tags**, allow only `main`.
2. Create a Cloudflare API token limited to this account. It must be able to deploy the Worker and its route, push the container image, and read and write D1.
3. Add three secrets to the `production` environment, not to the repository: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `WRANGLER_CONFIG`. The last is the full contents of `wrangler.personal.jsonc`. Update it whenever that file changes.

If tasks outlast the wait, the deploy job fails and the live site stays as it was. Rerun that job, or push again.

The log of a public repository is public. The command prints Wrangler output only after a failure and hides the configured values.

Updates do not reach paired runners. Restart them between tasks. With the Actions backend, jobs run the code on `main` as soon as you push, before the matching Worker is deployed.

## 4. Pair a machine

This step also works with the [Actions backend](README.md) once the Worker and workflow are updated. Give the machine its own Access service token. It needs no GitHub credentials. On the Mac or VPS, use a trusted checkout and sign in to the official Codex or Claude Code CLI as the user that will run Slopworks.

```sh
pnpm install --frozen-lockfile
pnpm runner status
pnpm runner connect
```

1. Enter your Worker origin and the machine’s Access client ID and secret. The CLI also accepts `ACCESS_CLIENT_ID` and `ACCESS_CLIENT_SECRET`.
2. Open **Agents → Pair runner → Generate code** in the hosted feed. Paste the single-use code into the terminal within five minutes.
3. Close the dialog, choose the machine and agent under **Builder**, then **Save settings**. The first connection starts polling immediately. Keep it running.
4. Connect a disposable project, run a task, try Stop and a redirect, then approve. Compare the branch head with the reviewed SHA. Approval directly updates the branch and can trigger workflows. Branch protection can block the push.

The CLI stores only the Worker origin, runner credential and Access service token in `~/.config/slopworks/runner.json` with mode 0600. The official CLIs handle provider sign-in. Use a dedicated OS account on shared hosts. No inbound port is required. To restart, use `pnpm runner start` under the same user. Run that command with a process supervisor if you want automatic restarts. To unpair, disconnect from Agents, revoke the Access token and remove the local file.

### Hosted schedules

Keep the Worker, sandbox or control-repository job code and any paired runners on the same release. A request goes to one builder. Slopworks controls file access, captures evidence and requires a separate approval before publishing.

A managed connection or the configured Claude Code Cloud routine can run while your computer is offline. Paired builds require that machine to stay online. If a scheduled connection is lost, the session stops.


The [sandbox template](../wrangler.sandbox.jsonc) and [Actions template](../wrangler.jsonc) include a one-minute Cron Trigger. `pnpm cloud:init` preserves an existing personal file. To upgrade a private config, merge this setting with any existing triggers before deployment.

```json
{
  "triggers": { "crons": ["* * * * *"] }
}
```

The Worker checks due windows, expired work and waiting jobs. Deployment creates no user schedules. In **New task**, confirm the active project and choose **Direct**, **Explore** or **Autopilot** under **Approach**. Set **When** and manage the schedule in **Activity → Scheduled**. Review the project permissions before starting. The Worker snapshots the authorized files, branch and connection. Changed project versions require a new plan. See [Schedule a task](../docs/guide.md#schedule-a-task).

Before relying on a deployment, close the feed, verify one scheduled discovery and inspect its session after reopening. Test an empty session, a revoked connection and a stopped job. A successful build must leave the branch unchanged until you approve. These paths are covered by the [local Worker harness](../docs/milestone-validation.md). Live provider behavior and cost still need measurement.

### Capacity and cost

Capacity follows the paired runner’s advertised slots, up to three. To cap a particular machine, start it with `SLOPWORKS_SLOTS=2 pnpm runner start`. Agents shows the machine’s capacity. The configured Claude Code Cloud routine can run two independent jobs. The managed builder uses one slot.

The project task limit and the available runner slots determine how many independent tasks can run at once. A project can have up to five active tasks and pending reviews combined. Approval advances the branch and triggers fresh checks on the remaining proposals. Scheduled tasks, Explore and Autopilot skip projects that already have a pending review.

`SLOPWORKS_NAME` overrides the hostname. Job deadlines still apply. The session duration bounds all stages of scheduled work, including time spent waiting for capacity. A stopped or expired job cannot submit edits.

For [browser demos](../docs/guide.md#browser-demos), keep the runner online through verification. Each planning step uses a separate task with the same agent. The demo planner receives a diff and a summary of visible content and controls from both viewports. Its only allowed output is a virtual `verification.json` file. Allow two extra agent calls, with up to one more for a plan correction and one for a code repair. An automatic challenge can add one advisory call. File-based high-effort builds may also request one short investigation before submitting edits. Cloud routines use a separate invocation per task.

**Waiting for verification** means the Worker saved the runner’s edits. If the sandbox disappears before starting verification, Slopworks can launch one replacement when it detects expiry within 15 minutes. This adds up to five minutes of container time. It reuses the saved edits. Browser demo planning and any repair still use the selected agent. Cancelled jobs and publication jobs never retry automatically.

The runner checks subscription sign-in before each task. A recognized login or usage-limit failure pauses the machine and fails the current task. Resolve it, resume in Agents and retry. Slopworks never automatically retries through a paid API key. Check extra usage, credit purchases and overage settings with your provider. To deliberately use metered Codex in a Cloudflare build, configure the optional Worker secret `CODEX_API_KEY` and select **Managed builder**.

### Optional visual reviewer

In **Agents**, select a paired subscription or Claude Code Cloud under **Visual reviewer** and save. For Claude, copy the current **Task instructions** into the scheduled task before enabling it. For a paired runner, keep the selected CLI signed in. No additional key is needed.

This adds one independent task after successful verification. It shares a PNG containing screenshots and sampled recording frames, the goal, criteria and feedback. Keep sensitive data out of recorded projects. The reviewer returns only a virtual `visual.json` assessment. Its three-minute deadline is separate from build time. The review stays available if the task fails. **Visual corrections** defaults to **Report only**. Opting into **Repair clear defects once** allows one additional builder task with the flagged screenshot, a fresh verification job and a second visual review. These use your existing agent settings and count toward usage. No new credentials or callback changes are required. [Reading visual findings](../docs/guide.md#visual-review)

### Visual preferences

[Project preferences](../docs/guide.md#visual-preferences) are optional and stored in D1. Only saved preference text is added to builder and visual reviewer prompts. Suggestions use existing review history without another agent call. No changes to the Claude task or paired runner are needed.

## Cloud sessions

These integrations are experimental. Use dedicated environments without repository write access or unrelated secrets. Stopping a Slopworks job invalidates callbacks. Stop the provider session separately if it keeps running.

- **Codex Cloud** — Set `SLOPWORKS_CODEX_ENV` to a saved environment ID when starting the paired runner. Select Codex Cloud in Agents. This uses [codex exec --cloud](https://learn.chatgpt.com/docs/changelog) from the signed-in client. Keep the runner online for submission and result collection. The final message must be the requested JSON.

### Claude Code Cloud

Slopworks can trigger [Claude Code scheduled tasks](https://code.claude.com/docs/en/routines#add-an-api-trigger) directly. You can skip pairing a Mac or VPS. Each stage uses a fresh Claude session. API triggers are in research preview and count against your subscription and Claude's trigger limits.

1. For a new deployment, create a Worker encryption key once. Skip this if `SLOPWORKS_CONNECTION_KEY` is already set. Replacing the key requires reconnecting Claude.

   ```sh
   openssl rand -hex 32 | pnpm exec wrangler secret put SLOPWORKS_CONNECTION_KEY -c wrangler.personal.jsonc
   ```

2. Open **Agents → Connect Claude**. Create a dedicated Cloudflare Access service token and allow it in the Service Auth policy for the jobs application only. In a private Anthropic-hosted [cloud environment](https://code.claude.com/docs/en/cloud-environments#add-network-secrets), configure the two values separately.

   - Under **Environment variables**, set `SLOPWORKS_ACCESS_CLIENT_ID` to the Client ID only. The task sends this as `CF-Access-Client-Id`.
   - Under **Network secrets**, add one **Bearer** secret for your exact Slopworks hostname. Change the header name to `CF-Access-Client-Secret`, clear the prefix and paste the Client Secret as the value. The proxy adds this header outside the session. Keep the secret out of the prompt and environment variables.
   - Leave Cloudflare Access in its standard two-header mode. Claude sends the raw one-time task credential in `X-Slopworks-Task` on every callback. Personal runners still use `Authorization`. If you copied an earlier prompt, replace it with the current one before testing.

3. Create a [scheduled task](https://claude.ai/code/routines) with just the API trigger. Select the dedicated environment. Disable connectors and use an empty repository if required. Copy the task instructions from the Slopworks dialog. Keep the session transcript private. The prompt tells Claude how to claim and return one assignment.
4. Copy the Fire URL and generate a token. Paste both into the Slopworks dialog and choose **Test and connect**. This uses one session with a synthetic file and no project data. The trigger token is encrypted in D1. A replacement becomes active only when Claude returns the expected response within five minutes.
5. Under **Builder**, choose **Claude Code Cloud** and save. Try a disposable project first. The feed links to the latest session. **Activity** retains links and callback progress for each stage. The sandbox checks proposed edits against the allowed paths, runs verification and uploads evidence. Approval remains a separate action.
6. If the test stalls, open its Claude session and check the saved prompt, exact host, Access policy and header names. If the trigger response omits a usable session link, find the run in Scheduled in Claude. A missing or malformed task credential means the request reached the Worker. Replace the saved prompt and use a fresh connection test to get a new task secret. A failed launch can also indicate a disabled trigger, a revoked token or usage limits. Stop the provider session in Claude if necessary. To disconnect, select and save another builder, disconnect in Agents and revoke the tokens in Claude and Cloudflare.

Operators can alternatively set `CLAUDE_ROUTINE_ID` and the Worker secret `CLAUDE_ROUTINE_TOKEN` directly. These take precedence and must be changed through Worker settings. Use the same task instructions and test the connection in Agents.

### Repository access for Claude

For a new connection, the current scheduled task instructions and a successful connection test enable whole-repository builds. To upgrade an existing connection, open **Agents → Claude Code Cloud**, copy the current task instructions into your scheduled task, save and test the connection again. Keep the same trigger. The provider environment determines available tools and network access.

The assigned Claude task or paired runner receives an archive from the exact starting revision. Native archives include tracked files, hidden files, project instructions, workflows and the Git history reachable from that revision. Review the project before connecting. History can contain deleted secrets. Slopworks builds a new Git database without the host’s configuration, remotes, hooks or untracked files. A native archive that exceeds the transfer limit retries with only the tracked files. Slopworks deletes temporary archives after the handoff. Keep the R2 lifecycle rule for interrupted transfers.

Updated paired runners and tested Claude tasks can inspect checkouts during **Direct** chat and **Explore** or **Autopilot** discovery. File-based planners can discuss the supplied excerpts. Each chat message uses a separate invocation and a free slot. Only the reply and proposed description return to the browser. Review the description and choose **Start task** to begin implementation. Discovery can submit ideas only. Verification planning, independent challenges and visual review receive no checkout.

Matched PNGs appear under **Agent capture**. For scenes behind a menu or inside a canvas the builder can supply a module that Slopworks renders against both commits. See [native builds](../docs/guide.md#native-builds). With the project’s offline check option enabled, a builder can also propose one command to run independently. These extra files stay outside the published diff.

Each repository can contain up to 5,000 tracked files. The combined native archive can be up to 256 MiB compressed. Large archives transfer in 16 MiB parts. Symlinks and submodules are unsupported. See [native builds](../docs/guide.md#native-builds) for review limits. Open **Checks → Agent test notes** to compare the builder’s report with independent checks and review the diff before approving.

The **Full repository access required** project setting requires a workspace on legacy connections. Older compatible Claude routines without a new connection test use a filtered snapshot when that setting is enabled. Current native builders receive the entire tracked tree regardless of that setting.

Dependencies installed in Claude and any servers it starts do not carry over to verification. Only the publisher can push an approved commit.

### Cloudflare app servers

Enable [Build and serve in Cloudflare](../docs/guide.md#build-and-serve-in-cloudflare) under Runtime commands for a project that needs dependencies or a server. Redeploy both the Worker and its container image. The existing Sandbox binding and job image are reused. No new secrets or public routes are needed.

During verification each active job can run one additional container at a time. Budget for those container minutes and for package downloads. A fresh container receives the filtered snapshot and commands for one revision, with no job, GitHub or Access credentials. The Worker uses [Cloudflare outbound controls](https://developers.cloudflare.com/containers/configuration/outbound-traffic/) to permit HTTPS GET requests for public npm tarballs only. The browser stays with the verifier and sends same-origin HTTP requests over a private relay. Shutdown runs after capture, on cancellation or failure, with a deadline alarm as a fallback.

Use a committed npm or pnpm lockfile. No credentials are injected for private packages. Apps that rely on external services need local fixtures. New Vite projects with an npm or pnpm lockfile suggest this mode automatically. Review the suggested settings before connecting.
