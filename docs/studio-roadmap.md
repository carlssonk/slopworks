# Managed Studio roadmap

**Decision · 27 December 2026** — Keep Solo. Add an opt-in Studio that delegates one objective to a lead, one builder and an independent reviewer. Ship a small, editable team and compare it with Solo on real work before expanding it. This is a design and implementation plan. Studio is unbuilt.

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

Start here on the next implementation request. Limit the first slice to one local browser project, one supported connection shared across fresh sessions, fixed profiles and the existing review surface. Use deterministic provider doubles for tests and real Git and Playwright for the candidate. Keep unsupported combinations visibly unavailable. Solo CLI, game and hosted runs should continue unchanged.

- [ ] Trace `Store.start`, `execute` and `decide` in [store](../server/store.ts) and `produce` in [pipeline](../server/pipeline.ts). Add optional Studio state to [the model](../src/model.ts), local persistence and the [local API](../server/api.ts). Add a minimal per-objective mode choice and a readable brief and review summary.
- [ ] Write the worked example as a failing integration test first. Assert that Atlas receives allowed code context, Mika receives the exact stored brief, and Scout receives the original goal independently. Prove a finding changes the next builder input. Reject prohibited reads or writes even if requested by a profile.
- [ ] Reuse [feature planning](../server/feature.ts), [builder adapters](../server/builder.ts), [Git validation](../server/git.ts) and [verification](../server/verify.ts). Route Studio repairs through one decision point. Check [visual review](../server/visual.ts) for the existing optional second repair path. Keep Solo behavior intact.
- [ ] Capture stage durations and queue time from the first run. Start independent baseline preparation during building where isolation allows. Save the verified base result for the same pinned inputs. Stop speculative work if its parent is cancelled.
- [ ] Exercise first-pass success, failed checks after repair, a reviewer-only correction, malformed responses, cancellation and retry from a saved candidate. Confirm one card, immutable older revisions and no publication before approval. Run `pnpm verify` and inspect a local desktop and mobile run.

**Exit** — An owner can choose Studio, see a real delegation change the result, inspect why, and act on one verified candidate. The same fixture still runs in Solo. Record any simulated providers separately from live results. Stop here for the first implementation session unless asked to continue.

### M2 · Bring the same loop to the hosted runner

- [ ] Trace [scheduling](../cloud/schedule.ts), [job protocol](../cloud/protocol.ts), [runner](../cloud/runner.ts), [Worker](../cloud/app.ts), [database](../cloud/database.ts) and [visual jobs](../cloud/visual.ts). Persist assignment progress and correction reservations through existing versioned writes. Store private evidence against immutable candidate IDs.
- [ ] The current job has one mutable agent handoff. Keep one live provider request per job initially. Model role changes explicitly and scope responses to the active assignment. Account for the existing independent visual job, which can finish after a Solo card becomes actionable. For Studio, settle required reviews and any enabled auto-correction decision before allowing approval.
- [ ] Support the paired runner and Claude Code Cloud wherever they have the required capabilities. Update [paired dispatch](../runner/client.ts), [personal tasks](../cloud/personal.ts) and [routine instructions](../src/ClaudeCloud.tsx) together. Preserve [filtered repository](../server/repository-builder.ts) restrictions. Test an existing routine for compatibility before requiring owners to change it. Native Codex Cloud access is independent.
- [ ] Use the [cloud harness](../tests/cloud-harness.ts) to test duplicate callbacks, timeouts, machine capacity, stop and late visual responses. Check concurrent unrelated projects, publication priority and recovery after interruption. Run `pnpm verify`. With owner-authorized live access, confirm a disposable hosted browser run before reporting live support.

**Exit** — Hosted and local runs follow the same ownership, correction and approval rules. No provider receives additional project data without explicit configuration.

### M3 · Make the team recognizable and editable

- [ ] Use [Agents](../src/Agents.tsx) for the Studio roster and keep provider connections easy to find. Start with one editable trio and reusable defaults. Edit display name, avatar, specialty, role instructions and compatible connection. Preview the actual instructions and allowed inputs. Save outside the project checkout. Changes affect future runs only.
- [ ] Build small SVG characters from a shape, palette, eyes and optional accessory. Show idle, working and blocked states from actual assignments with accessible text. Make teammates recognizable without animation or color alone. Use a compact group on [the card](../src/Review.tsx). Open details on demand.
- [ ] Test persistence, invalid connection choices, role boundaries and profile changes during a run. Verify previous revisions still show the original team. Check keyboard navigation, both themes, portrait phones and 812 × 375 landscape. Keep the media and decision controls within the viewport.

**Exit** — The owner can configure three people, identify who is working and trace a result back to its team without reading logs. M1–M3 together form the smallest product to compare.

### M4 · Run the Solo versus Studio pilot

Use the [pilot protocol](#pilot-protocol) below. Save the results separately from the product. Skip a dashboard, automatic routing and parallel builders until the owner has judged real outcomes.

**Exit** — Decide where Studio is worth using, which step limits delivery and whether the next experiment should remove overhead, improve a role or split work.

## Velocity from the first run

Measure two different outcomes. **Latency** is how long one objective takes to reach a decision. **Throughput** is how much useful work gets accepted over time. Extra agents can increase waiting, usage and reconciliation work. Track owner attention separately.

1. Reuse the lead's criteria. Avoid a second planning conversation or an owner checkpoint between roles. Record elapsed time even on failures.
2. Overlap independent work. Prepare the base during the build. Once the diff exists, code inspection can overlap candidate setup and regression checks. Wait for actual observations before demo planning and fresh evidence before a final visual judgment. Serialize calls when provider capacity is limited. Avoid an extra model call solely to show a progress state.
3. The current verifier runs Before and After after edits. Split out base preparation only where it can be isolated and cancelled. Hosted runtime access currently assumes verification. Give early preparation a narrow base-only scope or keep it sequential until supported. Never share writable workspaces between base and candidate.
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

## After the pilot

- **If handoffs dominate**, streamline prompts and setup, reuse safe artifacts and test letting Atlas choose a direct builder path for simple work. Keep manual mode selection.
- **If divisible implementation dominates**, try two builders on one objective. Atlas defines dependencies, file ownership, acceptance examples and shared time and spend limits. Use isolated copies, serialize overlapping edits and escalate unresolved conflicts. Integrate once, then rerun the original checks and independent review on the combined candidate. Route redirects to the responsible builder. Preserve one card.
- **If different teams consistently help**, add starter organizations, editable reporting lines and specialists. An org change should alter delegation or review responsibility. Add tactics, deeper memory and performance history only when they help an owner make a choice.
- **If review becomes the bottleneck**, limit pending cards, cap spend and pause intake. Consider opt-in low-risk automation with a digest and persistent objectives after quality has been demonstrated. Keep project permissions and publication policy outside agent control.

Return to the [session handoff](handoff.md) for the independent Codex Cloud work and [development plan](../PLAN.md) for the wider backlog.
