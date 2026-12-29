# Slopworks handoff · 28 December 2026

Slopworks now uses a single build and verification path. See the [current plan](../PLAN.md), [guide](guide.md) and [validation record](milestone-validation.md). The [earlier delegation experiments](studio-roadmap.md) are historical.

Start in the Slopworks checkout. Check Git status first and preserve unrelated changes. Local deployment settings and the Codex Cloud trial notes stay outside Git.

## A. Native Codex Cloud integration

The goal is to switch between Claude Code Cloud and Codex Cloud while retaining subscription billing, isolated verification, the same review cards and owner approval. Do not silently fall back to API billing.

1. **Validate the existing integration on Trail log. Blocked on Cloud access.** The CLI reported a ChatGPT login. Starting a Cloud thread without a saved environment failed with gRPC status 7 (permission denied), including with user config disabled. The cause remains unknown. No project files were sent to Codex Cloud and no Cloud candidate was produced. The isolated baseline passed install, build, server startup and the desktop and mobile logging scenario. A baseline is only a verifier check.
2. **Integrate session tracking.** Once step 1 works, inspect real CLI events. Surface progress, session links where supported, cancellation, timeouts and useful errors. Distinguish stopping the local listener from confirmed remote cancellation. Test stale callbacks and interrupted runs. Keep credentials and raw provider output out of logs.
3. **Enable repository-aware work and visual review.** Test multi-file changes, image attachments and reviewer responses independently. Preserve project permissions, the original base commit and the separate verifier. Check redirects and a bounded repair against the same criteria. Confirm a reviewable diff and fresh evidence before any publication.
4. **Investigate runnerless operation.** Look for a documented, subscription-backed way to start, observe, stop and collect Cloud work from the Worker. Keep the paired runner if the alternative needs personal ChatGPT credentials in Cloudflare, private endpoints or an API billing change.

### Where to resume step 1

- Check `.slopworks-cloud/codex-trial.md` on the original Mac for the disposable checkout and commands. That file is intentionally local. The owner was going to check **ChatGPT → Settings → Codex Cloud → Environments**. A usable published environment ID is still unconfirmed. Verify the current CLI flags and [Cloud setup](https://learn.chatgpt.com/docs/environments/cloud-environments) before retrying.
- The paired runner advertises Codex Cloud when the CLI reports a ChatGPT login and `SLOPWORKS_CODEX_ENV` is set **on the runner**. See [personal runners](../cloud/personal.md), `server/subscriptions.ts`, `server/builder.ts` and `runner/client.ts`. Detection alone does not establish access.
- Start with a harmless structured-output probe. Then exercise the real adapter with one editable Trail log file on an isolated copy. The hosted project uses full repository mode, currently restricted to Claude Code Cloud in `cloud/schedule.ts` and `cloud/runner.ts`. Keep the live project and existing runner configuration intact.
- Record the actual Cloud result separately from local verification. Validate the JSON edit scope, changed candidate, desktop and mobile checks, screenshots and recordings. Confirm dispatch and collection through a paired runner before calling the hosted path validated. Leave publication to the owner.

## B. Execution and upgrades

The New task dialog shares one prompt between Direct and Explore. Autopilot omits the prompt. The API still uses `objective`, `standing` and `wildcard`, respectively. Immediate Direct tasks use the run endpoint. Scheduled Direct tasks, Explore and Autopilot share the scheduler. Only Explore and Autopilot run discovery. The server derives authorized paths from the selected project version and repository scope. The local and hosted builders share [candidate production](../server/pipeline.ts) and [verification](../server/verify.ts). There is no workflow selector. A proposal remains private until its owner approves it.

[History upgrades](../server/history.ts) convert verified alternatives to individual reviews using their original evidence and Git IDs. They retain the selected outcome and relink feedback. Incomplete jobs fail closed. Explicit schedules that depended on removed workflows pause until resumed. Older plans retain their narrower inputs and budgets. New plans use current project permissions.

Before the first local upgrade of legacy work, the store saves a private `history-before-upgrade.json` in the data directory. Treat this copy as sensitive. The hosted database preserves archived comparison records and reads the old evidence locations. Upgrade the Worker, job image and paired clients together. Check the [migration tests](../tests/history.test.ts) before release.

## C. Browser verification

- [Verification](../server/verify.ts) keeps the screenshot check for visual work. When both frames match, all applicable demo checks must pass. Slopworks then reopens the pinned base in isolation and replays the same scenario and demo through the first unmet assertion on each screen size with an interactive result. It leaves the original recordings and candidate timings intact.
- [Demo execution](../server/providers/demo.ts) tracks results by step. A qualifying result starts false on both versions, becomes true on the candidate and stays false on the base, with different accessibility snapshots or a different clipboard outcome. A preservation check cannot qualify. Any replay error blocks delivery. **Checks** names the screen size, step and requirement for each proved difference.
- [Regression tests](../tests/feature.test.ts) exercise verified changes and baseline replay, including a simulated web host. The private offline replay script is `.slopworks-local/m4-2026-12-28/verification-replay.ts`. From its directory run `../../node_modules/.bin/tsx verification-replay.ts`. Each invocation writes to a new directory. It uses saved plans and commits and leaves the original pilot decisions intact.
- [Acceptance criteria](../server/feature.ts) may specify `view` as `desktop` or `mobile`. Assertions inherit the criterion’s scope. An action can specify a view. Validation checks each resulting sequence separately, including preservation anchors. The project scenario and unscoped requirements still run on both screens.
- Automatic checks can use a reported startup exception only when the owner supplied both the error and the expected visible outcome. The same checks run on desktop and mobile.

## D. Validation

Run `pnpm verify` for the local suite and bundled Worker. See [the deployment checks](milestone-validation.md#reproduce-the-offline-validation) for other targets. The offline suite uses scripted provider replies and temporary repositories. It does not publish to the live service.
