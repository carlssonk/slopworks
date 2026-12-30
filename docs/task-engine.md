# One task engine

A change to the product should work locally and in the hosted feed on the same release. When the project, owner input, pinned commits and provider capabilities match, the two paths should send the same prompts, run the same checks and give the owner the same review choices. Model output, timing, installed tools and available credentials can vary.

## Where to make a change

| Decision | Shared implementation | Adapter responsibility |
| --- | --- | --- |
| Which features the builder supports | [Capabilities](../server/capabilities.ts) | Report the CLI, paired machine, tested Claude connection or managed adapter capabilities. |
| How setup, source ranking, chat, preview and second opinions work | [Inspection policy](../server/inspection.ts) and [inspection execution](../server/inspect.ts) | Supply the pinned project, optional media and a private request lifetime. |
| How a Direct task or revision starts | [Task policy](../server/tasks.ts), [retry rules](../server/retry.ts) and [review queue](../server/review-queue.ts) | Resolve the branch and repositories, reserve slots, persist and dispatch. |
| Which discovery evidence can become work | [Source selection](../server/discovery.ts), [session policy](../server/standing.ts) and [ideas](../server/backlog.ts) | Wake the scheduler, resolve source at a pinned revision, validate connection ownership and store progress. |
| Which implementation, verification and review calls run | [Execution](../server/execute.ts), [single repository](../server/pipeline.ts), [linked repositories](../server/multi.ts) and [demo planning](../server/feature.ts) | Provide a builder, media, app host, cancellation signal and durable checkpoints. |
| How the builder sees the project | [Native checkout](../server/native.ts) and [builder protocol](../server/builder.ts) | Launch the provider directly or transfer the same assignment to its runner. |
| How evidence is produced | [Verifier](../server/verify.ts), [app runtime](../server/web-runtime.ts), [agent scenes](../server/agent-scene.ts) and [visual sheet](../server/providers/visual.ts) | Host processes or a guest container, save the files and expose authorized media. |
| How the owner’s decision takes effect | [Review transitions](../server/tasks.ts) and [publication checks](../server/git.ts) | Fast-forward a clean local branch or dispatch a separate GitHub publication job. |

The browser reads capabilities from the server. Use the actual capability when deciding whether a feature is available. The location of the runner belongs in labels that explain where code or data goes.

## Execution boundaries

- **Before submission**, a conversation can inspect a disposable checkout or discuss the selected sources. Questions and replies never create review candidates. The browser keeps the draft. The hosted adapter uses an expiring ticket to survive the delay of starting a job. Each answer is checked against the project and revision before delivery.
- **During a task**, pin the branch and settings, run the agent and verify the result. The [layers](../src/layers.ts) chosen for the task decide whether Slopworks also checks the baseline, plans criteria, repairs or challenges the change. Without them the [prompt](../server/cli-prompt.ts) is the owner’s text, and a failed check is [delivered as a warning](../server/advisory.ts). A retry can reuse a saved single-repository candidate together with its builder report, scene module and offline check. The owner can stop work. Further instructions belong to a new revision.
- **At review**, preserve independent evidence when a supplemental capture or advisory model fails. Keep the original open if a revision fails. A decision invalidates a pending second opinion. Only publish the exact verified commit after approval.

## Infrastructure differences

Local execution uses the checkout, a local state file and media directory. Hosted execution uses GitHub, D1 and private R2 objects. A hosted handoff can transfer up to 256 MiB of compressed native workspace, with a tracked snapshot fallback when Git history would put it over that limit. Local builds can copy matching installed dependencies. Fresh builders may need to install them. [App verification](guide.md#build-and-serve-in-cloudflare) can use a locked installation on either path. Cloudflare isolates each app in a separate guest container with restricted package downloads.

[Job creation and recovery](../cloud/jobs.ts) share repository selection and generate fresh credentials for each sandbox. Routine heartbeats and empty edit polls for ordinary tasks read only the job records. Session checks, expiry and edit delivery still use the full state. The [D1 transaction](../cloud/database.ts) compares the current version before advancing it and removes up to 128 older version rows on each save. Existing installations compact gradually without a schema migration.

The [runtime handler](../cloud/runtime-step.ts) controls the app container. The [artifact handler](../cloud/artifacts.ts) validates uploads, linked manifests and publication acknowledgements.

## Regression checks

Run `pnpm verify` from the repository root. The [test workflow](../.github/workflows/test.yml) runs the same suite on pushes and pull requests. This builds the browser assets and the Worker before exercising both adapters. Rebuild both after changing a protocol. The hosted tests use Miniflare, local D1 and R2, real Git remotes and Chromium, with stand-ins for external services.

- [Workflow parity](../tests/workflow-parity.test.ts) sends matching HTTP requests to both paths, deliberately fails a demo plan and a check, then compares the prompts, effort, repair, evidence, screenshot redirect, queued cancellation, review timing and approved file contents.
- [Adapter parity](../tests/parity.test.ts) covers setup, source ranking, runtime context, previews, file-based and managed chat, second opinions, verification retries, discovery, locked Vite projects and scheduling.
- [Native workspaces](../tests/agent-workspace.test.ts) and [repository transfers](../tests/repository.test.ts) exercise CLI tools, pinned history, linked projects, scene replay, media and approval.
- [Hosted planning](../tests/hosted-planning.test.ts) exercises the actual browser conversation, stale responses, cancellation and draft retention.

Release the frontend, Worker and job code together. [`pnpm cloud:deploy`](../cloud/personal.md#deploy-updates-without-interrupting-tasks) waits for running tasks first. For a container deployment, check the deployed image digest. Restart updated paired runners between tasks. Keep the same pairing and retest a changed Claude routine in **Agents**. [Hosted setup and recovery](../cloud/personal.md) covers connection-specific steps.
