# Managed Studio roadmap

**Status · 28 December 2026** — Solo is the default. M1–M3 run locally and in the local cloud harness. The M4 comparison is complete. M5 Explore, M6 Split and M7 Autonomy work locally. Live provider validation and hosted execution for these milestones remain open. [Recommended milestones](#recommended-milestones) start with M8 project intelligence.

**One objective → one review card → one owner decision.** The owner sets direction, watches the result and approves, redirects or rejects. A better team should deliver more changes the owner would keep, with less supervision. Count the wait for evidence, rework and time spent judging the result.

## The smallest useful team

Use Football Manager for the roster and RimWorld for the experience of watching people get on with work. Names, faces and assignments should explain who is responsible and what is happening. Keep the feed as the home screen. A separate management game, task inbox or hierarchy editor can wait.

| Default profile  | Decision it owns                                                                     | Result handed on                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Atlas · Lead     | What needs to change, what must keep working, where to start                         | Short brief for Mika with scope, constraints, relevant files, risks and 1–5 observable acceptance criteria |
| Mika · Builder   | How to implement the brief within project permissions                                | One candidate, checks attempted and any known gaps                                                         |
| Scout · Reviewer | Does the candidate satisfy the original objective, including cases the brief missed? | Evidence-backed findings, a verdict and at most one consolidated request for corrections                   |

Names and profile details are starting defaults. Keep the three responsibilities fixed for the experiment. Only Mika proposes edits. Slopworks owns the verifier, credentials, permissions and publishing. Atlas cannot grant access, Mika cannot certify a change and Scout cannot loosen a check. Only the owner approves.

**Solo remains the default and the control.** The existing browser path can already make separate calls for acceptance criteria, edits and demo planning. It also supports independent Playwright checks and optional visual review. Count those calls in the comparison. Studio earns its overhead if a repository-aware brief or an independent challenge changes the outcome.

## One run, end to end

1. **Choose Solo or Studio when starting an objective.** Show the selected team, connections and data each receives. Pin the goal, base commit, project configuration, confirmed preferences, team settings, provider targets and limits when queued. Keep the current reservation for that project through review.
2. **Atlas delegates once.** Read the owner's exact words, selected guidance, permitted source context, saved regression steps and redirect feedback. Identify important constraints and likely failure cases. Generate the brief and criteria together, replacing the existing criteria call. Store the validated brief before dispatching Mika. Pause with a specific reason if required context or permissions are missing.
3. **Mika builds.** Send the original request alongside the brief. Provide the allowed files or the existing filtered repository workspace. Let the builder run checks where supported and report what actually ran. Validate edits, produce the diff against the pinned base and save the exact candidate before verification.
4. **Scout challenges the result.** Give a fresh session the original objective, brief, allowed diff and check results. Use the existing demo planner and Playwright to exercise the feature and preserve regression coverage. Include verified media when the owner has enabled an image-capable connection. Scout should cite a file, failed interaction or frame for each material finding. Show unexamined areas explicitly. Keep subjective suggestions advisory.
5. **Resolve once.** Combine actionable findings and functional failures into one correction request for Mika. Repeat independent checks and review on the corrected candidate. A failed mandatory check blocks approval. If checks pass but Scout still objects, show the concern and supporting evidence on the card for the owner.
6. **Return one result.** Show matched Before and After media, checks, the compact team summary and any unresolved issues. Expand for the brief, findings, diff and timing. Put individual assignments and intermediate attempts in Activity. Preserve the existing revision picker, redirect annotations, reject, retry and refresh behavior.

### Worked example for the first test

Use an isolated Trail log fixture with starring already present. Ask “Let me filter to starred hikes and make it easy to get back to all hikes.” Atlas should notice that filtering must preserve entries and identify the empty state as a risk. Mika receives that brief and the original goal.

Record the existing logging flow on the base. On the candidate, add two distinct hikes, star one, select Starred, confirm only that hike remains, unstar it, inspect the empty state, then return to All and show both entries intact. Run on desktop and mobile. Use deterministic assertions for the counts and names. Leave visual judgment of the empty state to the reviewer or owner. Never ask the base to click a control it lacks.

Seed a bad edit that deletes a hidden entry. The test should catch it, send Mika a precise correction and show a single corrected result. Separately, seed a diff that drops keyboard support outside the recorded path. A scripted Scout finding should exercise the same correction path even when Playwright is green. Real reviewer detection is a question for the pilot.

## Execution rules

### Keep the implementation small

- Extend the existing run and revision model. Treat an absent mode as Solo. Store an optional Studio snapshot plus a short list of assignments. Each assignment needs an ID, role, input revision, dependencies, attempt, state, start/end timestamps and a validated result or failure. Use a fixed sequence initially. No general workflow engine or new service.
- Keep the lead brief structured and short. Reuse the existing acceptance schema and demo limits. Retain the brief beyond verification even where transient planning fields are cleared. Reviewer output should distinguish pass, request changes and incomplete review. Bound finding count and size. Validate references against the candidate and available evidence.
- Separate a persistent person from a provider session. Fresh role contexts can use the same subscription connection. Expose which providers receive code, instructions or images. An existing image-only permission does **not** authorize sharing a diff. Enforce scope in Slopworks regardless of profile text. Keep raw credentials and provider transcripts out of cards and logs. Never switch to paid API usage silently.

### Bound failures and rework

| Event                                                            | Required behavior                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invalid brief, invalid reviewer output or unavailable connection | Identify the role and failed step. Preserve valid work. Retry the missing step where safe. Never imply that a missing review passed.                                                                                                                       |
| Baseline, infrastructure or demo planning failure                | Report the failing stage. Keep the bounded existing planner retry distinct from a code correction. Avoid changing code to fix an unavailable verifier.                                                                                                     |
| Candidate failure or specific material review finding            | Spend at most one automatic code correction across functional, code and optional visual review per owner brief. Reserve it atomically before dispatch. Retrying or replaying a callback cannot reset it.                                                   |
| Corrected candidate                                              | Keep the original criteria and regression checks. Capture fresh proof and rerun Scout. Discard stale findings as current verdicts. If required checks still fail, retain diagnostics and block approval.                                                   |
| Reviewer unavailable after checks pass                           | Proposed default for the pilot is an explicit incomplete state with a retry using the saved candidate. Do not silently downgrade to Solo.                                                                                                                  |
| Redirect, refresh or re-record                                   | A new owner redirect goes through Atlas with the feedback and a new correction allowance. Refresh rechecks the new base. Re-record keeps the same code. Neither operation grants another automatic edit. Preserve the prior review if a replacement fails. |
| Stop, timeout, restart or delayed callback                       | Cancel pending work, release capacity and reject stale results by run, assignment, attempt and revision. Recover saved checkpoints or report interruption. Repeated events must never publish or generate duplicate cards.                                 |

Only the current verified candidate can be approved. Preserve branch checks at publication and the existing explicit approval flow. A clean browser recording alone cannot establish data integrity, security or performance.

## Roadmap and completion gates

### M1 · Prove real delegation locally

In **New objective**, select a local browser project and choose **Studio**. Solo remains the default. M1 uses fixed roles with separate calls to the selected builder. Projects requiring hosted app startup or repository access are ineligible. Optional visual review must use the same connection. It receives a separate evidence packet. A visual-only connection never receives the diff.

Open the Studio summary or Checks to see the brief, current findings, unexamined areas, correction and timing. Activity shows assignment attempts. Only a candidate with passing checks and a completed review can reach the owner. If Scout still requests changes after the allowance is spent, the card shows the concern. Missing review results leave a failed run with a saved candidate for retry.

- [x] Trace `Store.start`, `execute` and `decide` in [store](../server/store.ts) and `produce` in [pipeline](../server/pipeline.ts). Add optional Studio state to [the model](../src/model.ts), local persistence and the [local API](../server/api.ts). Add a minimal per-objective mode choice and a readable brief and review summary.
- [x] Write the worked example as a failing integration test first. Assert that Atlas receives allowed code context, Mika receives the exact stored brief, and Scout receives the original goal independently. Prove a finding changes the next builder input. Reject prohibited reads or writes even if requested by a profile.
- [x] Reuse [feature planning](../server/feature.ts), [builder adapters](../server/builder.ts), [Git validation](../server/git.ts) and [verification](../server/verify.ts). Route Studio repairs through one decision point. Check [visual review](../server/visual.ts) for the existing optional second repair path. Keep Solo behavior intact.
- [x] Capture stage durations and queue time from the first run. Start independent baseline preparation during building where isolation allows. Save the verified base result for the same pinned inputs. Stop speculative work if its parent is cancelled.
- [x] Exercise first-pass success, failed checks after repair, a reviewer-only correction, malformed responses, cancellation and retry from a saved candidate. Confirm one card, immutable older revisions and no publication before approval. Run `pnpm verify` and inspect a local desktop and mobile run.

**Exit** — An owner can choose Studio, see a real delegation change the result, inspect why, and act on one verified candidate. The same fixture still runs in Solo. Record any simulated providers separately from live results. Stop here for the first implementation session unless asked to continue.

#### Local validation · 27 December 2026

- [Trail log fixture](../tests/studio-fixture.ts) starts from an isolated Git repository with starring. The existing logging scenario creates the first hike. The demo adds Reine, filters, unstars and verifies both entries by count and name after returning to All. Playwright records desktop and mobile. The base never uses the new controls.
- [Correction tests](../tests/studio.test.ts) exercise a real assertion failure after a hidden entry is deleted and a scripted Scout finding for lost keyboard focus with green browser checks. Both produce one corrected card. The branch stays unchanged until approval.
- [Recovery tests](../tests/studio-recovery.test.ts) cover scope violations, malformed responses, cancellation, duplicate dispatch, a failed correction, retry from a saved commit, a failed redirect, Solo and a shared visual correction reservation across restart. [UI coverage](../tests/studio-ui.test.ts) exercises first-pass success and the review controls on desktop and phone.
- A separate local smoke test used a shorter demo and a scripted unresolved concern. Re-recording kept the same commit, refreshing verified a new base and both preserved the concern without another edit.
- The baseline runs in an isolated snapshot alongside Mika and is reused for the correction. A new verification attempt captures it again. Durations include queue time and wall time per attempt. In one local keyboard run the card was ready in 63.3 s, including 7.6 s for the baseline and 28.7 s and 26.8 s for the two candidate checks. These numbers include real recording delays and scripted provider latency.
- Provider replies were deterministic. Real reviewer detection, live image interpretation, subscription usage, cost and relative quality versus Solo remain unmeasured. The combined visual reservation was tested with a supplied assessment. M1 validation covered local jobs only.

### M2 · Bring the same loop to the hosted runner

- [x] Trace [scheduling](../cloud/schedule.ts), [job protocol](../cloud/protocol.ts), [runner](../cloud/runner.ts), [Worker](../cloud/app.ts), [database](../cloud/database.ts) and [visual jobs](../cloud/visual.ts). Persist assignment progress and correction reservations through existing versioned writes. Store private evidence against immutable candidate IDs.
- [x] The current job has one mutable agent handoff. Keep one live provider request per job initially. Model role changes explicitly and scope responses to the active assignment. Account for the existing independent visual job, which can finish after a Solo card becomes actionable. For Studio, settle required reviews and any enabled auto-correction decision before allowing approval.
- [x] Support the paired runner and Claude Code Cloud wherever they have the required capabilities. Update [paired dispatch](../runner/client.ts), [personal tasks](../cloud/personal.ts) and [routine instructions](../src/ClaudeCloud.tsx) together. Preserve [filtered repository](../server/repository-builder.ts) restrictions. Exercise the existing routine callback format in the harness. Native Codex Cloud access is independent.
- [x] Use the [cloud harness](../tests/cloud-harness.ts) to test duplicate callbacks, timeouts, machine capacity, stop and late visual responses. Check concurrent unrelated projects, publication priority and recovery after interruption. Run `pnpm verify`.
- [ ] With owner-authorized live access, confirm a disposable hosted browser run and an existing saved Claude routine before reporting live support.

**Exit** — Hosted and local runs follow the same ownership, correction and approval rules. No provider receives additional project data without explicit configuration.

#### Hosted harness validation · 27 December 2026

- The [Worker](../cloud/studio.ts) tracks the active task, input commit, dependencies and result in versioned D1 writes. It reserves the shared correction before dispatch. Private Git bundles and evidence use the run ID and candidate SHA. Approval requires passing checks and completed reviews of the final commit.
- The [hosted tests](../tests/cloud-studio.test.ts) exercise paired dispatch, filtered repository access through Claude callbacks, invalidated tasks, an expired correction, saved-commit recovery, visual repair and publication priority across projects. The paired test checks the published commit in a disposable Git remote.
- The harness runs the bundled Worker with Miniflare, D1, R2, Git and Chromium. Authentication, remote services and provider replies are simulated. No live provider, deployed Worker or production repository was used.
- Run `pnpm cloud:demo --studio` and open the [local hosted preview](http://127.0.0.1:4320) after recording finishes. Open **Studio · Corrected once** to inspect the scripted Trail log contrast finding and correction.

### M3 · Make the team recognizable and editable

- [x] Use [Agents](../src/Agents.tsx) for the Studio roster and keep provider connections easy to find. Start with one editable trio and reusable defaults. Edit display name, avatar, specialty, role instructions and compatible connection. Preview the actual instructions and allowed inputs. Save outside the project checkout. Changes affect future runs only.
- [x] Build small SVG characters from a shape, palette, eyes and optional accessory. Show idle, working and blocked states from actual assignments with accessible text. Make teammates recognizable without animation or color alone. Use a compact group on [the card](../src/Review.tsx). Open details on demand.
- [x] Test persistence, invalid connection choices, role boundaries and profile changes during a run. Verify previous revisions still show the original team. Check keyboard navigation, both themes, portrait phones and 812 × 375 landscape. Keep the media and decision controls within the viewport.

**Exit** — The owner can configure three people, identify who is working and trace a result back to its team without reading logs. M1–M3 together form the smallest product to compare.

#### Profile validation · 28 December 2026

- [Agents](../src/Agents.tsx) opens the [team editor](../src/Teammates.tsx). [Defaults and role guidance](../src/team.ts) use fixed responsibility IDs. The [server](../server/team.ts) validates each edit and saves a team snapshot with each new objective or redirect. Unedited retries, refreshes and re-recordings preserve that snapshot.
- [Profile tests](../tests/team.test.ts) exercise persistence, invalid connections, duplicate names, rejected permission changes and isolation of role guidance. [Local recovery](../tests/studio-recovery.test.ts) verifies a retry keeps its old reviewer. A separate disposable hosted run confirmed a successful redirect switched the reviewer from Scout to Wren and preserved the original revision.
- The [paired test](../tests/cloud-studio.test.ts) routes the build to scripted Codex and code review to scripted Claude Code on the same machine. Resetting the profile during the build leaves the original reviewer in charge of both passes. Optional images still use the configured visual connection.
- [Browser coverage](../tests/studio-ui.test.ts) edits and resets a profile, exercises keyboard controls and checks the original team, media and decisions at 1280 × 720, 390 × 844 and 812 × 375 across dark and light themes. Use the [guide](guide.md#customize-your-team) to try the roster.

### M4 · Run the Solo versus Studio pilot

The [pilot](handoff.md#solo-versus-studio-m4) used four blind Headlights comparisons. The simpler app trials remain separate calibration data. The pilot did not show a consistent Studio advantage. Keep Solo as the default and Studio available for independent code inspection. The verifier follow-ups are [implemented and tested offline](handoff.md#browser-verification-after-m4).

**Exit** — Decide where Studio is worth using, which step limits delivery and whether the next experiment should remove overhead, improve a role or split work.

## Velocity from the first run

Measure two different outcomes. **Latency** is how long one objective takes to reach a decision. **Throughput** is how much useful work gets accepted over time. Extra agents can increase waiting, usage and reconciliation work. Track owner attention separately.

1. Reuse the lead's criteria. Avoid a second planning conversation or an owner checkpoint between roles. Record elapsed time even on failures.
2. Overlap independent work. Prepare the base during the build. Once the diff exists, code inspection can overlap candidate setup and regression checks. Wait for actual observations before demo planning and fresh evidence before a final visual judgment. Serialize calls when provider capacity is limited. Avoid an extra model call solely to show a progress state.
3. Local Studio overlaps baseline preparation with building. Hosted preparation waits until the candidate is pinned. Keep it sequential unless early runtime access can be limited to the base. Never share writable workspaces between base and candidate.
4. Keep existing cross-project scheduling. Attribute wait time to the project queue, runner availability, provider, setup, checks and review. Use wall time for overlapping stages. Optimize the largest measured delay before adding more workers.

## Pilot protocol

**Proposed starting sample** — Six paired objectives across at least two real projects. Include a small copy or styling change, interactive filtering, persistence across reloads, a mobile layout problem, a multi-step feature and a bug with a subtle regression risk. Use equivalent tasks that make sense on the pinned commits. This is a directional experiment.

1. Write the objective, an independent owner checklist and any critical failure cases before either run. Keep the scoring checklist separate from agent-generated criteria. Fix the base SHA, project settings, confirmed preferences, provider and model where selectable, visual-review policy, time limit and usage ceiling for both attempts.
2. Use isolated copies or reset to the same snapshot between trials. Randomize which runs first. Do not feed the first attempt's code, feedback or new preferences into the second. Use fresh sessions. Record any unavoidable differences in provider, environment or queue pressure.
3. Judge anonymized media and diffs in mixed order where practical. Record would-approve, redirect or reject before revealing the mode. Do not publish both variants. Count failed, timed-out and incomplete attempts. Track actual regressions only for changes that shipped.
4. Report first-pass acceptance before automatic correction and owner acceptance before redirect separately. Compare time to first reviewable card, time to accepted result including rework, owner minutes, provider calls, measured usage and defects. Record unavailable subscription usage as unknown. Compare accepted results per elapsed hour and per hour of active owner attention. Exclude idle owner delay from system timing.

Copy one row per attempt into a private note. Keep project code and credentials out of the results.

| Pair / SHA | Mode   | First pass / repairs | Owner decision / redirects | Queue / ready / accepted | Owner min | Calls / usage | Misses / regressions |
| ---------- | ------ | -------------------- | -------------------------- | ------------------------ | --------- | ------------- | -------------------- |
| 01 / …     | Solo   |                      |                            |                          |           |               |                      |
| 01 / …     | Studio |                      |                            |                          |           |               |                      |

**Decision rule** — Review pairs individually. Keep Solo for work where quality is tied and Studio only adds delay. Favor Studio where it catches meaningful defects or saves owner effort at an acceptable cost. Investigate any serious regression before increasing autonomy. If results are mixed, repeat the disputed cases. Six pairs cannot justify automatic routing across every project.

## Next milestones

Local Explore, Split and Solo Autonomy are available. The remaining milestones, limits and delivery order are proposals for testing.

| Owner intent                                                   | Strategy                         | What comes back                                    |
| -------------------------------------------------------------- | -------------------------------- | -------------------------------------------------- |
| “I want a change and have a direction.”                        | Solo or the existing Studio team | One verified candidate                             |
| “I want to see genuinely different ways to solve this.”        | Explore                          | Several independent candidates in one comparison   |
| “I know what I want. Different parts can be built together.”   | Split                            | One integrated candidate                           |
| “Find useful improvements and work on them whenever I’m away.” | Autonomy, with a chosen strategy | A session summary linking to the resulting reviews |

Explore and Split share local scheduling and isolated Git commits. Autonomy uses Solo and saves plan windows and session reservations on the local runner. The owner chooses which strategy an autonomous run may use.

### Shared execution rules

- Reserve the repository once for the objective. Pin the base, owner request, permissions, acceptance criteria, project checks and team settings. Each builder gets a separate session, writable snapshot, private Git ref and evidence directory. Never use a sibling's changes as a starting point for an independent attempt.
- Charge all assignments, retries, reviews and corrections to the same objective limits. Respect available runner slots. Queue excess work and show when it is waiting. Preserve the existing single automatic correction allowance per owner brief. A retry or restart cannot replenish the allowance.
- Identify each result by objective, assignment, attempt and commit. Reject stale replies. Stop cancels queued and running work and keeps completed evidence. Test local execution first, then hosted dispatch, recovery and approval against the same rules.

### M5 · Explore

**Example.** Make the Headlights windscreen easier to read in heavy rain. One builder changes how rain gathers and clears. Another changes contrast and lighting behind the glass. Both must preserve the existing controls and driver visibility.

1. **Choose approaches.** Start with two builders. Let the owner supply directions or have Atlas propose distinct approaches, each with a trade-off and a concrete difference the owner can judge. Show them before launch and allow edits. Changing only the provider or random seed does not define a new approach.
2. **Build independently.** Give each builder the shared brief and its own direction. Keep sibling code, results and feedback private until comparison. Verify each candidate from the same base against the same requirements. Allow different demonstration steps when the implementations use different controls.
3. **Compare.** Use one card with the original and the verified alternatives. Match device, scenario and playback position where possible. Offer blind labels with a stable shuffled order. Hide builder identities and approach descriptions until reveal. Show each candidate’s checks, recordings, diff and limitations. A failed attempt remains visible with diagnostics and cannot be selected for approval.
4. **Decide.** Let the owner approve one exact candidate, continue from it with feedback, or keep the original. Choosing a favorite alone has no side effects on the branch. A follow-up starts from that candidate’s commit and keeps the alternatives accessible in history. If the branch moves, refresh and verify the selected change before a new approval.

**Implemented locally.** [New objective → Explore](guide.md#compare-alternatives-with-explore) accepts manual directions or editable [Atlas suggestions](../server/approaches.ts) on static sites and supported browser projects. Suggestions are optional. One request returns two directions, each with a trade-off and a visible difference. Only the final directions go into the comparison. Each approach can use a separate local subscription or the configured builder. Browser projects plan shared acceptance criteria once at launch. The second builder starts as soon as a slot is available and can reuse the first slot. Both attempts share one deadline and automatic correction. Stop waits for both sessions to close before releasing the project. The comparison preserves shuffled labels, rejects identical patches, retains verified work on partial failure and supports per-version review, retry of a failed version and follow-up revisions. [Tests](../tests/explore.test.ts) exercise disposable repositories and scripted builders.

**Remaining.** Add hosted execution and validate how meaningfully the proposed directions and completed versions differ with live providers. The local validator checks structure and normalized duplicates. Judging the practical difference between directions still requires review.

**Exit.** Swap A and B, restart, fail one builder and retry it. Prove the labels stay mapped to the right evidence, feedback goes to the chosen commit, and approval can publish only that commit once. Keep the original and failed alternatives available for inspection.

### M6 · Split

**Example.** Add a weather setting to Headlights. One builder owns the settings control and persistence. Another owns the renderer. Agree on the setting name, value range and default before either starts. Verify that changing the setting affects the scene and survives a reload.

1. Atlas defines the parts, dependencies, interfaces, file ownership and end-to-end acceptance examples. Identify the integrator. If the work cannot be divided safely, explain the overlap and offer a single builder.
2. Run independent assignments in parallel. Serialize dependencies and edits to shared files. Check each patch against its allowed scope. Show progress and failures in Activity. Preserve successful parts when another part needs a retry.
3. Combine patches in a fresh integration workspace in dependency order. A conflict or missing part blocks delivery. Give the integrator a bounded chance to resolve conflicts within the original scope. Escalate unresolved issues with the affected files and owners.
4. Run project checks, the full objective demo and independent review against the combined commit. Route a correction to the responsible builder, reintegrate and repeat verification. Only the integrated commit can appear for approval.

**Implemented locally.** [Split](guide.md#divide-one-objective-with-split) coordinates two builders on an editable browser project. [The coordinator](../server/split.ts) validates the plan, checkpoints each part on a private ref and combines changes using a fresh Git index. It merges shared files against the common base. [Studio](../server/studio.ts) runs checks and review on the combined candidate. [Tests](../tests/split.test.ts) exercise overlap, scoped edits, restart and retry, shared conflicts, integration failure and one approval target with scripted providers, real Git and Chromium.

**Remaining.** Validate the division of work and interface quality with live providers. Add hosted dispatch, durable part checkpoints and slot accounting on remote runners.

**Exit.** Demonstrate real overlap on disjoint work, a conflicting edit, and two individually passing parts with a broken interface. The combined check must catch the defect. Confirm one card, one correction budget and no way to approve a partial result.

### M7 · Autonomy

**Example standing goal.** “Improve readability and controls in Headlights. Look for issues I can see in the game. Preserve the art direction. Leave networking and dependencies alone.” The owner can step away without writing individual tasks.

1. **Set direction once.** Opt in per project. Save a standing goal, allowed sources, areas to avoid, strategy and agent connection. Allow the agent to start now, work whenever capacity is available, or follow an optional one-time or recurring schedule in the owner’s time zone. Show the next eligible start, time budget, permissions and workload limits. Let the owner pause or stop work.
2. **Find ideas.** Inspect permitted code, failed checks, redirects, rejection reasons and confirmed preferences. Look for reproducible bugs, friction and improvements that advance the goal. Record evidence, expected benefit, risk and a way to verify each idea. Deduplicate against pending, completed and dismissed work.
3. **Choose and act.** Rank the ideas by expected benefit, confidence, risk and effort. Select an eligible idea, write a concrete objective and acceptance criteria, then build and verify it without a per-idea owner checkpoint. Leave uncertain or out-of-scope ideas as suggestions. A session with no worthwhile change is a valid outcome.
4. **Bound the session.** Enforce the time budget and any scheduled stop, maximum objectives, provider calls, retries, available capacity and pending-review limit outside agent control. Enforce a spend cap only where usage can be measured and bounded. Preserve the chosen billing method. Persist reservations before dispatch so duplicate triggers and restarts cannot repeat work. When scheduled, a missed window expires. A local runner must be awake and reachable, or an available hosted runner must handle the work.
5. **Leave a session summary.** Show what the agent noticed, why it picked each change, matched evidence, risks, checks, time, known usage, deferred ideas and why it stopped. Link directly to approve, redirect, reject or dismiss an idea. Keep the working branch unchanged until explicit approval. Feed owner decisions back into future idea selection.

**First slice.** Start one on-demand session with Solo on a disposable project. Allow several ideas and at most one verified candidate per available repository, respecting the existing reservation through review. Continue on other eligible projects within the session limits. For multiple independent changes to the same project in one session, add a review queue with base tracking and revalidation after each approval before raising that limit.

**Implemented locally.** [Autonomy](guide.md#start-an-autonomy-session) supports a standing goal across selected local browser projects and a pinned subscription or adapter. [The runner](../server/autonomy.ts) stores schedules, advances the next window before dispatch, validates source evidence, ranks suggestions and reserves each call. The [session view](../src/Autonomy.tsx) links to the existing Solo review. [Tests](../tests/autonomy.test.ts) use scripted discovery and builders, a simulated clock, real Git and Chromium. File boundaries are enforced. Natural-language exclusions and quality ratings rely on agent judgment. Deduplication checks normalized objectives and source excerpts.

**Remaining.** Evaluate live idea quality, false positives and coverage. Extend dispatch to hosted runners and team strategies. Add durable server-side wake-ups for hosted schedules. Keep spending limits unavailable until a provider supports bounded, measurable spend. Multiple independent changes per project need a queue that rechecks each candidate after the preceding approval.

**Exit.** Seed a reproducible defect without giving the agent a task. Confirm it discovers the issue, implements a fix and leaves evidence in the review feed. Test an empty session, an already pending review, a dismissed idea, an offline runner, a duplicate wake-up, a restart, a revoked connection, exhausted limits and a stop during execution. No run may grant itself new permissions, publish or silently switch billing.

## Recommended milestones

M8–M15 are proposals in recommended order. Start with **M8 project intelligence** so Solo, Studio, Explore, Split and Autonomy can find the right files and tests for a real project. Follow with **M9 stronger verification** so the owner can judge whether a change worked. Collect review time and acceptance data from the first trial.

### Headlights validation alongside M8

Use disposable copies of `project-headlights` pinned to the same starting commit. Keep the original checkout untouched. Begin with a relevant scene, a small allowed file set and an agreed time and call budget. Run live trials only with owner authorization. The earlier blind pilot covered M4.

| Trial       | Question                                                  | Evidence to keep                                                                                          |
| ----------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| M5 Explore  | Do the builders produce meaningfully different solutions? | Matched blind captures, the owner's choice or decision to keep the original, and the revealed approaches. |
| M6 Split    | Do independently built parts work together?               | File ownership, the shared interface, conflicts, repairs and a demonstration that exercises both parts.   |
| M7 Autonomy | Does the agent discover useful work from a broad goal?    | Source evidence, a reproduction attempt, false positives, deferred ideas and the owner's decision.        |

Record verification misses, regressions, calls, elapsed time and owner review minutes alongside each result. Keep private captures, prompts and judgments outside Git. Use the results to decide which limits to change.

### M8 · Project intelligence

Give each project separate read and edit permissions. Build a reusable map of entry points, dependencies, tests and guidance from permitted files at a pinned commit. Use that map and observations from the running app to choose relevant context for each objective. Show why each file was selected and refresh stale entries after code or permission changes.

**First slice.** On a disposable Headlights copy, trace a visible control to its handler, renderer and relevant checks. Show the proposed read and edit sets before dispatch.

**Exit.** Starting with an objective and no handpicked files, find the relevant implementation and tests. Demonstrate that read-only files cannot be edited, excluded content stays out of prompts and revoking access invalidates cached context.

### M9 · Stronger verification

For a bug fix, reproduce the reported failure on the baseline and run the same check on the candidate. Keep a passing check for neighboring behavior. Offer to save checks for recurring failures as project regressions.

**Exit.** Show the defect on the base, the fix on the candidate and a later regression blocked by the saved check. Label defects that could not be reproduced.

### M10 · Idea backlog

Collect suggestions across sessions in a project inbox. Include evidence, expected benefit, risk and a proposed check. Let the owner prioritize, refine, defer, dismiss or turn an idea into an objective.

**Exit.** Preserve decisions across restarts, group duplicates and link a promoted idea to its review. Recheck old evidence before building.

### M11 · Project memory

Connect approvals, redirects, rejections and recurring mistakes to project-specific guidance and checks. Show where a proposed rule came from. Let the owner confirm, edit or remove it.

**Exit.** Demonstrate that an accepted rule influences a later build, a removed rule stops applying and guidance stays within its project.

### M12 · Autonomous teams

Let the owner allow Studio, Explore or Split alongside Solo for a standing goal. Explain each choice and count all builders, reviewers and corrections against the session budget. Preserve manual publication.

**Exit.** Exercise each allowed strategy and refuse a disallowed or over-budget dispatch. Record the choice, evidence and usage in the session summary.

### M13 · Multiple pending changes

Queue independent candidates for one project. Track each base and dependency. After an approval, reapply affected changes to the new base, refresh their evidence and surface conflicts.

**Exit.** Approve one of two changes in either order. Block stale approvals and show fresh checks or a conflict for the remaining change.

### M14 · Hosted execution

Extend Explore, Split and Autonomy to hosted runners. Persist scheduled starts, reservations, checkpoints and cancellation. Preserve the selected permissions, connection and billing method while the owner's computer is offline.

**Exit.** With the local runner offline, complete a scheduled hosted session on a disposable project. Verify duplicate triggers, interrupted work, expired windows and revoked access. Leave publication to the owner.

### M15 · Performance and cost insights

Compare builders and strategies by accepted outcomes, wait time, review effort, retries, regressions and measurable usage. Show sample sizes and distinguish missing cost data from zero cost. Offer spending caps only where the provider can enforce them.

**Exit.** Trace a comparison back to its runs, including failures and rejected candidates. Show whether additional work improved accepted outcomes per minute of owner review.

## Later experiments

- **If handoffs dominate**, streamline prompts and setup, reuse safe artifacts and test letting Atlas choose a direct builder path for simple work. Keep manual mode selection.
- **If different teams consistently help**, add starter organizations, editable reporting lines and specialists. An org change should alter delegation or review responsibility. Add tactics, deeper memory and performance history only when they help an owner make a choice.
- **If review becomes the bottleneck**, measure how many changes the owner keeps per minute of review. Tune the autonomous queue and idea ranking before increasing volume.

Return to the [session handoff](handoff.md) for the independent Codex Cloud work and [development plan](../PLAN.md) for the wider backlog.
