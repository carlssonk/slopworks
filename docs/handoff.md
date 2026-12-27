# Slopworks handoff · 27 December 2026

The owner chose a small Managed Studio experiment. [Section B](#b-managed-studio) is the starting point for the next building session. Studio is planned only. Native Codex Cloud validation is a separate thread and can stay parked.

Start in the Slopworks checkout. Check Git status first and preserve unrelated changes. The implementation passed all 71 tests in a clean copy with a frozen lockfile. Local deployment settings and the Codex Cloud trial notes stay outside Git.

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

## B. Managed Studio

Read the [Managed Studio roadmap](studio-roadmap.md) and [overall plan](../PLAN.md). The owner wants better software at high velocity with one objective, one review card and one owner decision. Keep Solo as the default. Studio adds a lead, one builder and an independent reviewer. The next implementation request should start with M1.

### Suggested prompt for the next session

> Implement M1 of docs/studio-roadmap.md in Slopworks. Start with the local Trail log fixture, deterministic provider doubles and real Git and Playwright. Prove the brief reaches the builder and an independent reviewer can trigger one bounded correction. Preserve Solo and the existing approval and revision flow. Measure time to review. Run `pnpm verify`, inspect desktop and mobile, and update the roadmap with what actually works and what remains simulated. Leave hosted rollout, profile editing and parallel builders for later milestones.

### What to inspect first

- Trace `server/store.ts`, `server/pipeline.ts`, `server/feature.ts` and `server/verify.ts`. Browser runs already generate acceptance criteria and demo plans. Reuse these stages. Keep the lead brief available after verification.
- Check `tests/feature.test.ts`, `tests/visual-repair.test.ts`, `tests/retry.test.ts` and `tests/parallel.test.ts`. Functional and visual repairs currently have separate paths. Studio gets one combined correction per owner brief. Existing concurrency is across projects.
- Start with one available connection and fresh contexts per role. No Codex Cloud access, production deployment or paid live trial is needed for the local fixture. Record any missing live coverage explicitly.
- Finish the small editable team before comparing Solo and Studio on real matched objectives. Use the [pilot protocol](studio-roadmap.md#pilot-protocol) to decide whether parallel subtasks would improve delivery.
