# A private feed with a personal runner

Start with **Agents** in the [local app](../docs/guide.md#choose-a-coding-agent) to try a subscription without setting up a server. For a hosted feed, use the steps below. You can clone Slopworks or deploy your own fork. The Cloudflare path needs no GitHub Actions control repository.

A Worker records your objective against a Git commit. A fresh Cloudflare Container reads the project and asks the selected runner for edits. The runner receives the editable sources, objective, instructions, selected guidance, verification settings and optional screenshot or video frame. The container applies the edits, runs checks and records both versions. Approval starts a separate container that can push the exact reviewed commit. It never runs project commands.

**Deployment status** — Tested with simulated service calls and local Git, Chromium, D1 and R2. Validate the container image, Access and provider integrations on a disposable project before using real work. The build container stays allocated while waiting for the agent. Budget for infrastructure as well as provider usage.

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
4. Connect a disposable project, run an objective, try Stop and a redirect, then approve. Compare the branch head with the reviewed SHA. Approval directly updates the branch and can trigger workflows. Branch protection can block the push.

The CLI stores only the Worker origin, runner credential and Access service token in `~/.config/slopworks/runner.json` with mode 0600. The official CLIs handle provider sign-in. Use a dedicated OS account on shared hosts. No inbound port is required. To restart, use `pnpm runner start` under the same user. Run that command with a process supervisor if you want automatic restarts. To unpair, disconnect from Agents, revoke the Access token and remove the local file.

### Studio for browser projects

Use matching versions of the Worker, the job runner (Actions or container image) and the paired client. In **Agents**, select a paired Codex or Claude Code builder, or Claude Code Cloud. Filtered repository access requires Claude Code Cloud. Turn visual review off or select the same agent and machine. In **New objective**, select a browser project and choose **Studio**. Solo remains the default.

Under **Studio team**, each role can follow the saved builder setting or use a compatible login on the same runner. A paired runner advertising both Codex and Claude Code can use one for implementation and the other for code review. Switching machines requires reselecting any pinned logins. A Claude Code Cloud team stays on the routine. The visual task keeps its own configured connection. [Customize your team](../docs/guide.md#customize-your-team)

Keep the runner online through review. Studio holds a machine slot and dispatches one task at a time. Budget a separate call for the Atlas brief, Mika's build, demo planning, Scout's code review and any enabled image review. One correction can repeat the build, checks and reviews. Only the builder receives a repository workspace. Briefs and code reviews use the existing virtual `verification.json` array with one object. Image review uses `visual.json` in a separate task.

Approval waits for passing checks and all configured reviews on the same commit. **Retry verification** restores the saved candidate and can use any remaining correction. A timeout after dispatch consumes the allowance. Restore the original connections before retrying.

[Local harness tests](../docs/studio-roadmap.md#hosted-harness-validation--27-december-2026) use scripted providers. Live deployment and existing saved Claude routines still need validation.

### Capacity and cost

Set **Agents → Parallel jobs across projects** to 1–3 (default 1). The personal runner advertises up to three builder slots by default. To cap a particular machine, start it with `SLOPWORKS_SLOTS=2 pnpm runner start`. Restart older one-slot runners once to pick up the new default. Agents shows each machine’s actual capacity. In Solo, verification still occupies a cloud slot after the personal builder is free.

Each project can have one objective in progress or awaiting review. When capacity is full, other projects queue automatically without starting a sandbox. The queue retains the selected agent, time limit and base commit. A paused or unavailable runner holds its queued work until it returns. Disconnecting it fails that work without switching providers. Approved publications take priority over queued builds. See [parallel execution](../docs/guide.md#parallel-execution).

`SLOPWORKS_NAME` overrides the hostname. Time limits are 1–240 minutes for local and Cloudflare jobs, 1–30 for Actions builds. Jobs expire if a runner disappears. A stopped or expired job cannot submit edits.

For [browser demos](../docs/guide.md#browser-demos), keep the runner online through verification. Each planning step uses a separate task with the same agent. The demo planner receives a diff and a summary of visible content and controls from both viewports. Its only allowed output is a virtual `verification.json` file. Allow two extra agent calls, with up to one more for a plan correction and one for a code repair. Cloud routines use a separate invocation per task.

**Waiting for verification** means the Worker saved the runner’s edits. If the sandbox disappears before starting verification, Slopworks can launch one replacement when it detects expiry within 15 minutes. This adds up to five minutes of container time. It reuses the saved edits. Browser demo planning and any repair still use the selected agent. Cancelled jobs and publication jobs never retry automatically.

The runner checks subscription sign-in before each task. A recognized login or usage-limit failure pauses the machine and fails the current task. Resolve it, resume in Agents and retry. Slopworks never automatically retries through a paid API key. Check extra usage, credit purchases and overage settings with your provider. To deliberately use metered Codex in a Cloudflare build, configure the optional Worker secret `CODEX_API_KEY` and select **Managed builder**.

### Optional visual reviewer

In **Agents**, select a paired subscription or Claude Code Cloud under **Visual reviewer** and save. For Claude, copy the current **Task instructions** into the scheduled task before enabling it. For a paired runner, keep the selected CLI signed in. No additional key is needed.

In Solo, this adds one independent task after successful verification. It shares a PNG containing screenshots and sampled recording frames, the goal, criteria and feedback. Keep sensitive data out of recorded projects. The reviewer returns only a virtual `visual.json` assessment. Its three-minute deadline is separate from build time. The review stays available if the task fails. **Visual corrections** defaults to **Report only**. Opting into **Repair clear defects once** allows one additional builder task with the flagged screenshot, a fresh verification job and a second visual review. These use your existing agent settings and count toward usage. No new credentials or callback changes are required. [Reading visual findings](../docs/guide.md#visual-review)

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

Use this only for trusted projects. A build or repair can execute project scripts, install dependencies, start the app and inspect its output inside Claude’s environment. Keep that environment separate from your other work, with no production secrets, unrelated connectors or write access to your project. Allow the Slopworks host and only the dependency registries you need. A filename filter cannot find every secret in source code.

1. In **Agents → Claude Code Cloud**, choose **Copy task instructions**. Replace the prompt in the existing scheduled task and save it. Keep the same API trigger, tokens and environment. New connections already use these instructions.
2. Select **Claude Code Cloud** as the builder. Finish any open review on the project.
3. In **Projects → Edit settings → Files and permissions**, enable **Full repository access** and save. Leave it off to keep using selected files.
4. Try an objective that needs a new file. Open **Checks → Claude’s test notes** to see what the builder says it ran. Compare that with Slopworks’ independent checks, recording and full diff before approving.

Slopworks sends a filtered snapshot of tracked files from the exact starting revision, including earlier edits for a redirect or repair. The archive excludes Git history, known credential paths, GitHub workflows and local untracked files. Only the active build or repair can download it. Planning sessions receive no workspace. Slopworks removes the temporary archive when the task ends. Keep the R2 lifecycle rule for interrupted transfers and other handoffs.

The snapshot limit is 5,000 tracked files, 128 MiB of exported Git data and 64 MiB compressed. Symlinks and submodules are unsupported. A submission can add, edit, rename or delete up to 100 regular UTF-8 files, with four million characters of replacement contents and a 400,000-character review diff. Hidden paths, protected files and mode changes are blocked. The entry file must stay in place. Static sites accept only HTML and CSS.

Dependencies installed in Claude and any servers it starts do not carry over to verification. Only the publisher can push an approved commit.

### Cloudflare app servers

Enable [Build and serve in Cloudflare](../docs/guide.md#build-and-serve-in-cloudflare) under Verification checks for a project that needs dependencies or a server. Redeploy both the Worker and its container image. The existing Sandbox binding and job image are reused. No new secrets or public routes are needed.

During verification each active job can run one additional container at a time. Budget for those container minutes and for package downloads. A fresh container receives the filtered snapshot and commands for one revision, with no job, GitHub or Access credentials. The Worker uses [Cloudflare outbound controls](https://developers.cloudflare.com/containers/configuration/outbound-traffic/) to permit HTTPS GET requests for public npm tarballs only. The browser stays with the verifier and sends same-origin HTTP requests over a private relay. Shutdown runs after capture, on cancellation or failure, with a deadline alarm as a fallback.

Use a committed npm or pnpm lockfile. No credentials are injected for private packages. Apps that rely on external services need local fixtures. The existing offline mode remains the default.
