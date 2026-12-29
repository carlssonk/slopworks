# Milestone evidence

28 December 2026 · [Current plan](../PLAN.md) · [User guide](guide.md) · [Retired experiments](studio-roadmap.md)

All new work uses one candidate and one owner decision. Previous milestones included several dispatch models that have since been removed. The current checks below cover what remains.

## What was exercised

Use `pnpm verify` to check TypeScript, build the production frontend, bundle the Worker and run the integration suite.

The offline suite uses temporary Git repositories, actual branch checks, Chromium, a local Worker with D1 and R2, and pushes to disposable Git remotes. Providers and external services use controlled responses. The earlier M4 pilot included human judgments. Its private evidence and the latest disposable captures stay outside version control.

The [phone walkthrough](../tests/outcomes.test.ts) follows one project through discovery, review, follow-up and insights. The [upgrade tests](../tests/history.test.ts) exercise saved local and hosted reviews, legacy permissions and rejection of obsolete requests.

| Milestone | Evidence to inspect | What it establishes |
| --- | --- | --- |
| M7 · Autonomy | [Local](../tests/autonomy.test.ts), [hosted](../tests/cloud-autonomy.test.ts) | Source evidence, time and usage bounds, stopping, schedules and owner approval. |
| M8 · Project context | [Map](../tests/project-map.test.ts), [objective](../tests/objective.test.ts) | Permission checks, relevant source and evidence selection, draft review and interviews. |
| M9 · Verification | [Examples](../tests/proof.test.ts), [browser](../tests/feature.test.ts) | Check observable changes and reproduce reported failures. |
| M10 · Idea inbox | [Ideas](../tests/ideas.test.ts) | Group decisions survive restart. A promoted objective must still have permission and matching source evidence. |
| M11 · Project memory | [Memory and outcomes](../tests/learning.test.ts), [preferences](../tests/preferences.test.ts) | Owner confirmation, traceable feedback, removal, project isolation and phone controls. |
| M12 · Project delegation | [Plans](../tests/standing.test.ts) | The server resolves project access. Discovery and builds share guidance and keep private files excluded. |
| M13 · Multiple changes | [Local queue](../tests/review-queue.test.ts), [hosted queue](../tests/cloud.test.ts) | Recheck remaining edits after approval and block stale decisions. |
| M14 · Hosted execution | [Scheduled Worker](../tests/cloud-autonomy.test.ts), [protocol](../cloud/personal.md#hosted-schedules) | A scheduled session can reach review with no personal runner. The [image test](../tests/sandbox.test.ts) loads the runner from a restricted source tree. Duplicate triggers, missing permissions, cancellation, interruptions and expiry do not authorize a second attempt. |
| M15 · Insights | [Reports](../tests/learning.test.ts), [meter](../server/meter.ts), [grouping](../src/metrics.ts) | Trace accepted, failed and rejected work to attempts. Separate queue time from delivery and unknown usage from zero. Require a qualifying follow-up on each timed approval for the kept-per-hour measure. |

## Disposable project trials

These observations predate the workflow removal. The Join trials used isolated copies of the same committed Headlights start screen. An instrumented adapter supplied scripted responses.

An empty field failed native validation. Spaces reached the handler, which already suppressed the join but showed no explanation. A valid padded code reached the callback trimmed and uppercased. The check therefore required feedback for spaces, zero invalid join attempts and a successful neighboring input. A deliberately broken patch printed the right message while calling Join. Verification rejected it. A correct scripted patch passed on desktop and phone. Saving its check in the disposable repository caught a subsequent reversion.

| Exercise | Scripted requests | Peak concurrent requests | Time to review | Observation |
| --- | ---: | ---: | ---: | --- |
| Explore | 5 | 2 | 32.0 s | One implementation used the status area and the other used an inline warning. Both reached one comparison. |
| Split | 5 | 2 | 31.5 s | A handler and a DOM helper were built concurrently. The combined behavior passed before independent review. |
| Solo standing goal | 3 | 1 | 32.3 s | Of three proposals one had adequate evidence, one lacked a source match and one had low confidence. One change reached review. |

These single observations include Git and browser verification with scripted responses. They do not measure live discovery, creative diversity, networked gameplay, model speed, owner preference, review effort or actual cost. No changes were applied to the source project.

## Earlier hosted build checks

Both Worker configurations passed dry runs. A synthetic upgrade preserved the existing database and bucket, added the timer to the generated configuration and left an existing private file alone on a second invocation. For an existing installation, [add the trigger explicitly](../cloud/personal.md#hosted-schedules).

The Dockerfile passed its static check. Local Linux tests used the current source on cached dependency images. Node 24 loaded the job entrypoint on ARM64 and emulated x86-64. Headless Chromium inspected a test page on native ARM64. Chromium crashed under x86 emulation. The local Docker kernel policy denied Bubblewrap user namespaces. Slopworks reported a setup error before accepting any CLI evidence. The offline image build could not download system packages. A clean image build, native deployment tests and successful Linux command isolation remain open.

## Reproduce the offline validation

Use the [development prerequisites](guide.md#run-locally). Run `pnpm verify` for the whole suite. For a smaller check of the new paths, run the following from the repository root.

```sh
pnpm build
pnpm cloud:bundle
pnpm exec tsx --test --test-concurrency=4 \
  tests/project-map.test.ts tests/proof.test.ts tests/ideas.test.ts \
  tests/learning.test.ts tests/standing.test.ts tests/review-queue.test.ts \
  tests/outcomes.test.ts \
  tests/cloud-proof.test.ts tests/cloud.test.ts \
  tests/history.test.ts tests/cloud-autonomy.test.ts
```

The Worker command is a dry run. To check the container configuration without starting a rollout, also run the following.

```sh
pnpm exec wrangler deploy --dry-run --config wrangler.sandbox.jsonc \
  --containers-rollout none --outdir .slopworks-cloud/sandbox-check
docker build --check .
```

The [scripted crash](guide.md#try-a-crash-fix-without-a-provider) and [Explore session](guide.md#try-a-complete-session-offline) can be exercised without a provider.

## What still needs a live environment

1. Use a disposable revision with agreed files, provider, time window and call budget. Record whether the accepted result holds up after use.
2. On an isolated deployment, install matching Worker and job code and confirm the scheduled trigger. Close the feed and disconnect the owner machine. Check one remote session, duplicate notifications, cancellation and revoked access. Confirm the branch is unchanged before approval. Publish only to a disposable remote with explicit authorization.
3. Compare provider statements with the subset of requests that reported usage. Request counts and dollar estimates cannot guarantee a spending ceiling. Keep monetary caps disabled until a provider can enforce them.
