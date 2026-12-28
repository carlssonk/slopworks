# Slopworks handoff · 28 December 2026

Managed Studio M1–M3 are implemented. The directional M4 pilot and the offline verifier follow-ups are complete. Local Explore supports editable Atlas suggestions and two parallel builders. Local Split returns one verified change from two builders. Local Autonomy can discover and implement a change with Solo. [Section C](#c-next-product-work) covers Explore, Split and Autonomy. Start the next product milestone with [M8 project intelligence](#d-recommended-next-step). Native Codex Cloud validation is a separate thread and can stay parked.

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

## B. Managed Studio

Read the [Managed Studio roadmap](studio-roadmap.md) and [overall plan](../PLAN.md). Keep Solo as the default. One objective still produces one card and one owner decision.

### Local M1

- Start in [Store](../server/store.ts) and [Studio](../server/studio.ts). Atlas provides the brief and acceptance criteria, Mika proposes edits, and Scout receives the original objective, brief, validated diff and check results. The verifier records desktop and mobile evidence. An optional image call uses the existing visual packet.
- The run stores assignment timing, the brief, current review and a single correction reservation shared by functional, code and visual findings. A correction reuses the baseline and original demo when available. A saved-candidate retry validates the Git ref and rechecks the candidate. Inspect the Studio summary in Checks and the assignments in Activity.
- At M1, all 81 tests passed with `pnpm verify`. The [local validation notes](studio-roadmap.md#local-validation--27-december-2026) distinguish deterministic provider responses from real Git and Playwright coverage. No live subscription, hosted deployment or native Codex Cloud access was used.

### Hosted M2

- [Worker assignments](../cloud/studio.ts) and the [hosted runner](../cloud/runner.ts) share the local Studio loop and [correction rules](../server/studio-contract.ts). The Worker checks each response against the active assignment. The runner checkpoints each candidate before verification. A correction reuses the baseline. A retry preserves the correction reservation.
- Run `pnpm cloud:demo --studio` to seed a [local preview](http://127.0.0.1:4320) with a scripted paired agent. See [hosted validation](studio-roadmap.md#hosted-harness-validation--27-december-2026) and [setup](../cloud/personal.md#studio-for-browser-projects).
- At M2, all 86 tests passed with `pnpm verify`, including five [hosted Studio tests](../tests/cloud-studio.test.ts). The seeded review opened on desktop and phone layouts.
- Live validation is still open. With owner authorization, use matching Worker and runner builds on a disposable project and check the existing saved Claude routine. The harness tests the callback format with scripted responses.

### Editable team M3

- See [Customize your team](guide.md#customize-your-team) and [profile validation](studio-roadmap.md#profile-validation--28-december-2026). Use `PORT=4321 pnpm cloud:demo --studio` for a disposable [Studio preview](http://127.0.0.1:4321) alongside an older preview on the default port.
- The [team model](../src/team.ts) keeps stable role IDs. Use the snapshot on each run for display and dispatch. Only the implementation role receives a filtered workspace. The planner uses the implementation connection. The image reviewer keeps its own separate packet. Profiles live in local Slopworks state or D1.
- All 88 tests passed with `pnpm verify`. No live providers were used. The tests establish routing and isolation with scripted agents. The quality of their decisions remains unmeasured.

### Solo versus Studio M4

- The [windscreen](http://127.0.0.1:4323/) and [three further scenes](http://127.0.0.1:4324/) have saved blind judgments. Read the private four-pair report in `.slopworks-local/m4-headlights-scenes/outcome.md` on the original Mac. Run `node outcome.mjs` there to regenerate it without provider calls. The forms measured paired preference and shared review time. Separate acceptance rates and owner minutes per mode remain unknown. No game changes were applied. The approvals covered only the completed schedules.
- Treat the six Trail log and Colorpress pairs as calibration. The owner found the simple apps difficult to judge. Keep the partial [review](http://127.0.0.1:4322/) and verifier findings in `.slopworks-local/m4-2026-12-28` separate. The original Claude Code approval covered those six pairs only.
- Keep Solo as the default and Studio available for optional code inspection. Keep the results outside Git. The owner has since requested explicit Explore and Split strategies. Automatic strategy selection remains deferred.

### Browser verification after M4

- [Verification](../server/verify.ts) keeps the screenshot check for visual work. When both frames match, all applicable demo checks must pass. Slopworks then reopens the pinned base in isolation and replays the same scenario and demo through the first unmet assertion on each screen size with an interactive result. It leaves the original recordings and candidate timings intact.
- [Demo execution](../server/providers/demo.ts) tracks results by step. A qualifying result starts false on both versions, becomes true on the candidate and stays false on the base, with different accessibility snapshots or a different clipboard outcome. A preservation check cannot qualify. Any replay error blocks delivery. **Checks** names the screen size, step and requirement for each proved difference.
- [Regression tests](../tests/feature.test.ts) exercise Solo and split verification, including a simulated web host. The private offline replay script is `.slopworks-local/m4-2026-12-28/verification-replay.ts`. From its directory run `../../node_modules/.bin/tsx verification-replay.ts`. Each invocation writes to a new directory. It uses saved plans and commits and leaves the original pilot decisions intact.
- [Acceptance criteria](../server/feature.ts) may specify `view` as `desktop` or `mobile`. Assertions inherit the criterion’s scope. An action can specify a view. Validation checks each resulting sequence separately, including preservation anchors. The project scenario and unscoped requirements still run on both screens.
- An interactive criterion can set `clipboard` to `write` or `fallback`. The demo must assert the complete string of 1–2,048 characters after a click or key press. The [isolated clipboard](../server/providers/clipboard.ts) simulates `writeText` and can deny the write to check the same text in a prompt or legacy copy selection. The [tests](../tests/clipboard.test.ts) include invalid scopes, stale writes and incorrect output. Existing plans retain their original checks.
- See `.slopworks-local/m4-2026-12-28/clipboard-replay.md` for the offline procedure. Use `node_modules/.bin/tsx .slopworks-local/copy-preview.ts` on the original Mac to recreate the disposable [Colorpress preview](http://127.0.0.1:4326/) when the port is free. The plans were adapted locally. Live agent selection of these checks remains unmeasured.

## C. Next product work

[Local Explore](guide.md#compare-alternatives-with-explore) is the first part of M5. [Store](../server/store.ts) reserves the project once. [Explore](../server/explore.ts) runs two owner-confirmed directions with independent local builder choices, private refs, separate evidence and shared browser criteria. Each attempt uses one slot. The second can join mid-run as capacity opens, or reuse the first slot. Both share one deadline and one code correction. [The comparison](../src/Explore.tsx) opens each verified alternative in the normal review flow. The [tests](../tests/explore.test.ts) use scripted providers, real Git and Playwright. No live provider validation or owner schedule has been started for these milestones.

[Atlas suggestions](../server/approaches.ts) use the saved lead profile and one available slot. The [form](../src/Approaches.tsx) keeps manual edits, shows a trade-off and an observable difference per direction and discards stale suggestions. The [tests](../tests/approaches.test.ts) cover restricted context, capacity, malformed replies, cancellation and editing. No run or private ref is created until the owner submits the objective.

On the original Mac, the disposable [Explore preview](http://127.0.0.1:4327/) replays saved Headlights kitchen and Fjord alternatives. Run `pnpm build` then `node_modules/.bin/tsx .slopworks-local/explore-preview.ts` with that port free to recreate it. The preview relies on local M4 evidence outside Git and cannot generate revisions.

An offline parallel replay of the saved kitchen variants passed seven checks per version. Both had desktop and mobile stills and recordings. Approving B advanced the disposable branch to its exact commit. The builder responses were scripted. This verifies the comparison mechanics and leaves live quality and speed unmeasured.

The [scripted Atlas demo](http://127.0.0.1:4329/) runs the full form and comparison with two fixed kitchen variants. Choose **New objective → Explore**, enter “Make the kitchen look like someone left in a hurry,” then choose **Suggest approaches → Build alternatives**. The prewritten suggestions and saved builds require no provider calls. On the original Mac, use `node_modules/.bin/tsx .slopworks-local/atlas-kitchen.ts` with that port free. Add `--test` for the disposable browser replay, including editing a direction and approving B.

For fresh comparisons on this Mac, the [local test instance](http://127.0.0.1:4328/) has disposable Headlights kitchen and Fjord projects, two slots and Claude Code as the default. **Suggest approaches** and **Build alternatives** make real provider requests there. To recreate it with the port free, build first, then run `data_dir="$(node_modules/.bin/tsx .slopworks-local/parallel-explore.ts)" && SLOPWORKS_DATA="$data_dir" PORT=4328 pnpm start` with the local fixtures available.

[Local Split](guide.md#divide-one-objective-with-split) uses the Studio team and the local two-slot scheduler. [Split](../server/split.ts) scopes each builder to its assignment, passes dependencies as read-only context and validates private refs before integration. Conflicts and failed checks share one correction. [Studio](../server/studio.ts) checks the combined commit and requires a passing Scout review. [Tests](../tests/split.test.ts) include a control that saves `rain` and a renderer that expects `rainy`. The real browser catches the mismatch and builder 2 repairs it. Individual parts are absent from review and approval routes.

On the original Mac, [the scripted demo](http://127.0.0.1:4330/) and [the live test instance](http://127.0.0.1:4331/) each have a disposable North Coast project. Choose **New objective → Split** and request “Add a rain toggle that changes the scene and stays on after a reload.” The scripted demo always runs that scenario. The live instance uses two slots and defaults to Claude Code. Starting a live run sends real provider requests. To recreate the live instance with the port free, build first and run `data_dir="$(node_modules/.bin/tsx .slopworks-local/split-live.ts)" && SLOPWORKS_DATA="$data_dir" PORT=4331 pnpm start` on this Mac.

[Local Autonomy](guide.md#start-an-autonomy-session) is opt-in under Agents or Activity. [Scheduling and idea selection](../server/autonomy.ts) share Store capacity with manual work. Schedules use saved local wall time. One Solo session at a time can visit several selected projects. The runner persists the window before discovery, reserves every call and keeps one candidate per project. [The tests](../tests/autonomy.test.ts) include a seeded control/renderer mismatch, rejected and dismissed ideas, restart, duplicate triggers, lost access, exhausted limits, stopping and daylight saving time.

On the original Mac, [the scripted Autonomy demo](http://127.0.0.1:4332/) and [the live instance](http://127.0.0.1:4333/) each start with a disposable North Coast project. In **Agents → Autonomy**, enter “Find small usability issues in the controls. Keep the existing visual style.” Select North Coast and both files. **Start session** on the live instance uses the Claude Code subscription. For a fresh project, build first and run `pnpm exec tsx tests/autonomy-demo.ts` or `data_dir="$(node_modules/.bin/tsx .slopworks-local/autonomy-live.ts)" && SLOPWORKS_DATA="$data_dir" PORT=4333 pnpm start` with the corresponding port free.

1. **[M5 · Explore](studio-roadmap.md#m5--explore)** continues with hosted comparisons and live validation. The local scheduler tests cover slot reuse, stop, recovery, duplicate edits, shared correction and shuffled provider routing with scripted CLIs.
2. **[M6 · Split](studio-roadmap.md#m6--split)** continues with live trials and hosted runner support. Check that the planned interface and responsibilities are clear enough for independent builders.
3. **[M7 · Autonomy](studio-roadmap.md#m7--autonomy)** continues with live idea validation and hosted scheduling. [The cloud scheduler](../cloud/schedule.ts) handles capacity for queued work. Add durable wake-ups and provider-specific accounting before enabling unattended hosted work. Preserve manual publication and the one-review limit per project.

## D. Recommended next step

Start with [M8 project intelligence](studio-roadmap.md#m8--project-intelligence). In a disposable Headlights copy, map one visible control to its handler, renderer and tests. Separate readable context from editable files and test what happens when the base or permissions change. This first step can run locally without a provider call.

Use the [Headlights validation plan](studio-roadmap.md#headlights-validation-alongside-m8) to evaluate Explore, Split and Autonomy with authorized live agents. Track how many results the owner would keep and how much review time they take. Follow with M9 stronger verification. The [M8–M15 checklist](../PLAN.md#recommended-milestones-after-m7) records the proposed order.
