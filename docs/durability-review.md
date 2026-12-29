# Slopworks when models are ten times better

Product review · 28 December 2026 · Snapshot before the [M1–M15 implementation pass](milestone-validation.md)

**Build Slopworks around the decision to accept a change.** A capable agent can write the patch, plan its work and run tests. You still need to decide whether it solved the right problem, preserved what you care about and deserves permission to change your project. Each decision should make the next one easier.

The risk for Slopworks is that **manual review can age too**. If the model reliably fixes a typo, watching two recordings is work. If it changes the mood of a game scene, the comparison may be the whole reason to use Slopworks. Keep approval explicit, show the smallest useful evidence first and let the owner expand it.

The strongest product test is to imagine that tomorrow your favorite coding agent delivers an excellent commit outside Slopworks. **Would you still bring it here before merging?** I would for a replay of the original bug, a comparison against my own examples, checks from past decisions, a clear account of what remains uncertain and approval tied to that exact commit. I would have little reason to recreate the team that produced it.

This assumes models get much better at planning, coding, using tools, understanding images and checking themselves. They still need access to the actual project, a source of truth for your preferences and authority to act. A feature can remain useful and still be easy for every provider to offer. The best investment is the history of decisions, examples and executable checks that carries over when the provider changes.

## Current product decision

The original review below evaluates the earlier feature set. Slopworks subsequently [retired its fixed workflows](studio-roadmap.md) and moved to one build and verification path. See the [current plan](../PLAN.md) for ongoing work.

## Historical implementation notes

The [implementation pass](milestone-validation.md) added the remaining milestone features, including hosted Split and optional standing teams. The durability judgments below still describe where I would invest. Keep the strategies optional. The parts I would protect when changing models are the owner's examples, project permissions, confirmed memory, decision history, regression checks and the link from every approval to the exact evidence and commit.

The [disposable Join trial](milestone-validation.md#disposable-project-trials) now covers the experiment proposed below. [Insights](guide.md#measure-results) can compare kept changes per active review hour at a chosen follow-up interval. A missing follow-up is still unknown. No data from a scripted run establishes that a particular strategy improves a real owner's results.

## What I would change first

1. **Make success visible before and after the build.** Give the owner a lightweight way to pin a must-pass example and something that must stay true. On review, show each requirement beside its result on the original and the candidate, the evidence and anything left to judge. Let the model fill in the rest. No mandatory planning meeting.
2. **Turn good decisions into reusable checks.** Offer to save a demonstrated behavior, a design example or a preference when it matters. Keep the source decision, scope and removal control. Make this history portable across builders.
3. **Offer three choices in the owner's language.** “Make this change,” “Show me alternatives” and “Work toward this goal within these limits.” Keep connections, access and billing explicit. Move team structure and reasoning settings out of the main decision.
4. **Measure whether the owner keeps the result.** Count time across attempts, redirects and reviews, then check for reversals and regressions. Use that evidence to decide which optional reviewers, automation and hosting work earn their cost.

## Feature review

Of 54 feature groups, **35 survive**, **15 have a narrower role** and **4 should stop growing as owner controls**. Those four are the fixed Studio sequence, the role editor, reasoning effort rules and manual Split. Existing experiments can remain available while their value is measured.

The ratings apply to the user need. **Yes** means keep it, **Partly** means simplify it or offer it on demand, and **No** means stop investing in it as a user-facing way to direct the work. The [milestone review](#roadmap-decisions) covers future work separately.

### Setting the objective and project context

| Feature | At 10× | What survives and what to change |
| --- | --- | --- |
| New objective, desired outcome, constraints and required text | Yes | You know who is affected and why it matters. Keep required text for exact copy. Allow richer examples of success and failure alongside it. |
| Add evidence, logs, crash reports and reproduction steps | Yes | A real incident can be invisible in the repository. Keep sensitive supporting material separate from the goal that becomes the commit message. |
| Improve objective and suggested assumptions | Partly | Surface consequential ambiguity or a simpler outcome. A generic rewrite has little lasting value. Retain the owner's wording and make proposed changes editable. |
| Interview me | Partly | Ask when two plausible answers would change the result. A better agent can resolve more questions from context. A fixed questionnaire adds work. |
| Generated acceptance criteria and demo planning | Partly | Keep a stable definition of success through repairs. Distinguish owner requirements, saved checks and model suggestions. The number and order of calls can change. |
| Local Git and GitHub discovery, inspect, refresh, disconnect and reconnect | Yes | The owner chooses the repository and authorizes access. Preserve history across reconnects and show when permissions change. Automate routine detection. |
| Project settings, guidance files, custom instructions and suggested checks | Yes | Keep conventions, non-goals, approved commands and examples. Let models suggest setup. Retire instructions that only prescribe thinking or a particular tool sequence. |
| Test setup on a pinned commit | Yes | A real rehearsal distinguishes a broken environment from a broken change. Reuse it while the relevant inputs still match. |
| Read-only excerpts, edit targets, guidance and runtime permissions | Yes | A model can identify useful files without having authority to read, share or edit them. Keep these decisions separate and invalidate stale access. |
| Find files, dependency map, test discovery and context preview | Partly | Keep explanations, source locations and commit freshness. Treat keyword scores, import heuristics and excerpt sizes as replaceable. Finding a test establishes no coverage. |
| Preview app, share screenshots and opt-in runtime observations | Yes | The running app reveals state missing from source. Preserve separate consent for text, images and recipients. A local preview should remain useful without a model call. |
| Visual preferences, repeated feedback and “Remember” | Yes | Save confirmed project taste with its origin and an edit or forget action. Add positive and negative visual examples. Repeated wording is a suggestion, never permission to create a permanent rule. |

See the [objective workflow](guide.md#start-with-an-outcome), [project map](../server/project-map.ts), [preference handling](../server/preferences.ts) and [context tests](../tests/project-map.test.ts).

### Reviewing and learning from a change

| Feature | At 10× | What survives and what to change |
| --- | --- | --- |
| One review card per objective, project filters, pending and reviewed feeds | Yes | Keep the unit of attention aligned with one decision. Put unresolved questions first. A better model may generate more changes than an owner wants to scroll through. |
| Vertical feed, keyboard and phone navigation, and themes | Partly | Keep fast, accessible controls. Judge the feed by how quickly someone finds the decision that matters. More scrolling is a poor success measure. |
| Matched before and after stills, draggable divider, recordings, replay and device or player switch | Yes | Taste, timing and side effects often need direct comparison. Jump to the changed moment. Use text or test results where they communicate the change faster. |
| Checks, diff, demo steps, self-reported notes and “Check by eye” | Yes | Expose the basis of each claim. A visible canvas says little about what was drawn. Keep observations, model opinions and missing evidence distinct. |
| Approve, redirect, reject, keep original and record a reason | Yes | These express authority and preference. A deliberate decision to keep the original is useful feedback, especially for autonomous work. |
| Screenshot marks and timestamped frame feedback | Yes | A quick mark identifies an exact problem even when the owner lacks the vocabulary to describe it. Show what image goes to the next provider. |
| Revision history, Activity, failed attempts, prior evidence and warning dismissal | Yes | Keep the last good candidate available and show what changed after feedback. Hide routine activity until needed for recovery or explanation. |
| Retry, edit and retry, verify saved work, re-record without edits | Yes | Rerun a flaky recording against the saved commit. Preserve the prior decision context and give the owner a separate way to change the request. |
| Update review after branch movement, conflict handling and fresh approval | Yes | Evidence belongs to a specific base and candidate. A clean merge can still change behavior. Recheck before asking the owner to approve again. |
| Exact local fast-forward, separate hosted publish, cancellation and publication recovery | Yes | Apply only what was reviewed. Preserve the distinction between local merge and remote push. Check the actual branch before repeating an uncertain publication. |
| Sample project, scripted demos and disposable fixtures | Partly | Keep a quick way to experience the decision and reproduce failures without credentials. Use the fixtures to test Slopworks itself. A scripted win says little about live agent quality. |

See the [review guide](guide.md#review-a-change), [review UI](../src/Review.tsx), [decision handling](../server/store.ts), [Git checks](../server/git.ts) and [branch refresh tests](../tests/refresh.test.ts).

### Proving the outcome

| Feature | At 10× | What survives and what to change |
| --- | --- | --- |
| Isolated snapshots, project setup, commands and saved scenarios on both commits | Yes | A reproducible environment gives the owner a result another agent can check. Preserve independently controlled commands and separate the original from the candidate. |
| Static site captures, visibility and overflow checks | Yes | Useful for layout and design review. A changed screenshot establishes a difference. The owner's examples establish whether it is desirable. |
| Browser demos, real interactions, desktop and mobile scopes | Yes | Exercise the requested behavior on the devices that matter. Let the model choose suitable actions within the verifier's supported operations. |
| Bug reproduction, same-action replay, reloads and negative controls | Yes | Show that the old version fails for the reported reason and the new one succeeds. Recognize already-working behavior and inconclusive reproduction. |
| Preservation checks, exact clipboard contents and permission-denied fallback | Yes | These encode details easy to miss. “Copied” and a correct payload are different claims. Label simulated clipboard behavior accurately. |
| Save a verified demo as a regression check | Yes | A fix can protect every later run. Save the intended behavior with the steps so a changed selector can be repaired without silently weakening the expectation. |
| Terminal output replay and CLI checks | Partly | Keep actual input, exit status, output and expected results. A recording of scrolling text is optional. Extend beyond comparing two successful outputs to failures and structured results. |
| Seeded host and guest game scenarios | Yes | Two perspectives reveal disagreements that one view misses. Keep matched state and actions. Two local tabs leave real network behavior and performance untested. |
| Using a visible difference as the default signal of progress | Partly | Browser replay already accepts a behavior change with identical starting screenshots. Extend this principle to performance targets, data invariants and other results that can leave every pixel unchanged. |
| Visual reviewer and sampled frames | Partly | Helpful for locating clipping or overlooked regressions. Keep findings linked to the image and label uncertainty. Samples can miss a brief glitch and cannot settle personal taste. |
| Fresh challenge, cross-provider second opinion and draft revision | Partly | Keep a way to challenge a specific claim and turn a counterexample into a test or editable redirect. Count confirmed problems found. Two models agreeing adds little by itself. |
| Demo correction, code repair and opt-in visual repair | Partly | Distinguish missing evidence from faulty code. Preserve the original requirements and rerun checks. Keep a hard resource ceiling. The exact “one repair” recipe is a tunable default. |

See [browser verification](../server/verify.ts), [demo planning](../server/feature.ts), [interaction tests](../tests/feature.test.ts), [clipboard tests](../tests/clipboard.test.ts) and [second opinions](../tests/second-opinion.test.ts).

### Choosing and coordinating the work

| Feature | At 10× | What survives and what to change |
| --- | --- | --- |
| Solo | Yes | Keep the simplest request as the default. One accountable outcome can involve as much internal delegation as the approved environment and budget permit. |
| Studio with a mandatory Atlas → Mika → Scout sequence | No | Keep the original request, criteria, evidence and any explicitly required independent review. Remove the assumption that three model sessions are necessary to produce them. |
| Editable names, avatars, specialties, role prompts and roster | No | Personality can be enjoyable. Freeze expansion unless people demonstrably value it. Preserve a clear record of which provider received which data and what it did. |
| Auto, Standard and High effort, keyword risk triggers and escalation rules | No | “Checkout” can mean a button color or payment capture. Ask about consequences, acceptable spend and required checks. Keep provider effort settings as an adapter detail where needed. |
| One read-only investigation via `@investigate` | Partly | Keep bounded access to extra information. A hidden file name, high-effort prerequisite and fixed call sequence are temporary workarounds. |
| Explore, suggested approaches, editable trade-offs, blind A/B and follow-up on the winner | Yes | Keep competing outcomes when the owner needs to see them to choose. Compare with the original under matched checks. Two named builders, simultaneous execution and manual model selection are optional. |
| Split, handoffs, file assignments and an appointed integrator | No | Let the executor decide when to divide work. Retain isolated edits, conflict detection, recovery and end-to-end verification of the **combined** commit. Never approve a partial result. |
| Autonomy standing goals, exclusions, project scope and schedules | Yes | Stronger agents make delegation more valuable. Pin the goal and allowed resources. Show which exclusions are guidance and which are enforced. Keep pause, stop and manual publication. |
| Idea discovery, ranking, deduplication and dismissal | Partly | Preserve evidence, reasons for declining and the option to do nothing. Replace fixed score arithmetic and self-rated confidence as evidence improves. A matching source quote alone cannot demonstrate a defect. |
| Session report, deferred ideas, limits and stop reason | Yes | Show what was attempted, why it mattered, what it consumed and which decisions remain. Keep empty sessions legitimate and quiet. |
| Parallel jobs, queue, per-project reservations, checkpoints and cancellation | Yes | Actual capacity, contention and stale results remain real. Keep resource limits and isolation. Slot counts and scheduling tactics can evolve. |
| Time, call, retry, objective and open-review limits | Yes | Enforce outside the model and count delegated work against the same budget. Protect owner attention as well as compute. Time and call limits cannot guarantee a monetary ceiling. |

See [effort rules](../src/effort.ts), [builder restrictions](../server/builder.ts), [the retired workflows](studio-roadmap.md) and [Autonomy](../server/autonomy.ts).

### Providers, hosting and measurement

| Feature | At 10× | What survives and what to change |
| --- | --- | --- |
| Codex, Claude Code, custom adapters, subscription and metered connections | Yes | Preserve explicit provider, billing and data choices. Keep one review experience across them. Avoid silent fallback to a paid account. |
| Selected-file edits and filtered repository workspaces | Yes | Preserve least access and validate the final patch. Offer a capable isolated workspace when authorized. Whole-file JSON replacements and small fixed file counts are implementation choices. |
| Personal runner pairing, capacity, pause and revoke | Yes | Owners decide where code runs and which accounts may be used. Keep a remote stop request distinct from confirmed termination. |
| Private hosted feed, media, review history and separate publisher | Yes | Reviewing away from the build machine remains valuable. Keep access control, durable decisions and recovery from duplicate or delayed events. |
| GitHub Actions, Cloudflare jobs, build and serve, dependency setup and config generator | Partly | Reproducible execution for real apps matters. Support backends that meet demonstrated deployment needs. Avoid multiplying every experiment across every backend. |
| Native Claude and Codex Cloud sessions, connection tests, progress, callbacks and runnerless work | Partly | Preserve visibility, cancellation status and result collection. Isolate provider-specific protocols. Pursue runnerless operation when it removes setup without changing data access or billing. |
| Delivery time, active review time, acceptance, retries, regressions and cost | Yes | Measure outcomes across revisions and providers. Show failures and sample sizes. Report missing usage as unknown. Compare approaches only with comparable tasks and complete measurements. |

See [personal runners and native cloud sessions](../cloud/personal.md), [hosted publication](../cloud/README.md), [review timing](../src/reviewTime.ts) and the [handoff](handoff.md). Hosted harness coverage and live provider validation are different. The handoff records an unresolved Codex Cloud access problem. Claude trigger trials do not establish full repository or hosted workflow parity.

## Roadmap decisions

The [development plan](../PLAN.md) already puts verified outcomes first. I would change the ordering in the [Studio roadmap](studio-roadmap.md) and stop treating hosted support for each strategy as a completion requirement.

| Milestone | At 10× | Recommendation and evidence that would justify further work |
| --- | --- | --- |
| M1 · Local Studio | Partly | Keep scoped assignments and optional independent inspection. Freeze the fixed sequence. Revisit if it catches consequential defects missed by simpler runs. |
| M2 · Hosted Studio | Partly | Reuse checkpoints, stale-response rejection and credential separation. Defer more role-specific infrastructure. |
| M3 · Team customization | No | Keep historical provider and input records. Park specialty prompts, reporting lines, starter organizations, tactics and additional roster features. |
| M4 · Solo versus Studio | Yes | Keep the blind evaluation method. The four-pair pilot showed no consistent Studio advantage. Measure decisions and review time per candidate in future trials. |
| M5 · Explore | Yes | Validate genuinely different directions locally. Ask whether seeing the second option changed the owner's decision enough to justify the extra review time before hosting it. |
| M6 · Split | Partly | Keep the combined-result tests. Defer hosted Split. Revisit if parallel work shortens time to a kept change after counting integration failures and repairs. |
| M7 · Autonomy | Yes | Test useful discovery and restraint on projects with known defects and on healthy controls. Count unwanted proposals, repeated ideas and owner time. |
| M8 · Project intelligence | Partly | Finish permissions, freshness and the real-project trial. Require fewer missed files or fewer manual permission edits before extending custom ranking. |
| M9 · Stronger verification | Yes | **First priority.** Extend browser proof to the failures owners actually see, including startup, CLI and games. Use read-only crash reports as optional evidence. Record unreproduced cases. |
| M10 · Idea backlog | Partly | Start with defer, dismiss, promote and recheck stale evidence. Build a full inbox only when good ideas are being lost between sessions. |
| M11 · Project memory | Yes | **Move ahead of the backlog.** Link decisions to editable preferences, good and bad examples and executable checks. Measure repeated corrections and regressions avoided. |
| M12 · Autonomous teams | No | Drop the strategy picker as a milestone. Carry allowed providers, data, delegation permissions, spending and review requirements into every delegated task. |
| M13 · Multiple pending changes | Yes | Add when the single-review lock measurably blocks useful work. Reapply and verify after each approval. Retain a limit on outstanding owner decisions. |
| M14 · Hosted execution | Yes | Prioritize reliable offline scheduling, expiry, cancellation and recovery for the core workflow. Test duplicate wake-ups and revoked access before expanding modes. |
| M15 · Performance and cost insights | Yes | **Start measurement now.** Build the dashboard later. Include rejected and interrupted work, repeat feedback and later defects. Offer money caps only where enforceable. |

## Three decisions that could change the product

**1. Who defines success?** In local browser Solo, [the pipeline](../server/pipeline.ts) can use the same provider for acceptance criteria, implementation and demo planning. Playwright independently executes the steps. If the original interpretation is wrong, all three requests can agree on the wrong thing. Let an owner pin one example in plain language. Keep it visible through every repair and distinguish model-added checks. When the evidence falls short, say exactly which part remains open.

**2. How much freedom can the executor actually use?** The [local selected-file builder](../server/builder.ts) asks for complete file replacements and disables tools in the built-in local adapters. Local Codex explicitly disables subagents. A shorter prompt alone cannot change that. Keep this constrained option. Where an isolated workspace can enforce the same data, time, cost and publication limits, allow the executor to choose its tools and delegation. Where limits cannot be enforced, preserve the restriction.

**3. Can the product verify work it did not originate?** As a small experiment, accept an existing candidate commit against a known base in a disposable project. Apply the same scope checks, run the owner's saved scenarios, collect evidence and show the usual decision. This is a proposed experiment. It would test whether Slopworks stays valuable when a provider takes over the entire implementation workflow.

## A practical next trial

Use the [Headlights Join case](milestone-validation.md#disposable-project-trials). The current scan identified plausible implementation and test files. That leaves the actual behavior open. An example owner brief could be this short.

> Prevent accidental joins from blank or whitespace-only codes. Show the player what to fix. Preserve valid joins. Use the approved project scope and budget. Leave publishing to me. Show what happened on the original and the proposed version, including any result you could not verify.

Observe the original first. If it already rejects whitespace, determine whether feedback is the actual gap. On both versions try empty, spaces-only and a known valid local test code. Check the visible message and whether a join was attempted, using a local test fixture where necessary. Label the network result unknown if it cannot be observed. Include a deliberately bad candidate that just changes the message while still attempting to join. The check should reject it. Save the verified behavior with owner consent and demonstrate that a later regression is blocked.

For the next few objectives, track **changes still kept after an agreed follow-up period per active owner hour**. Include time spent on discarded versions and redirects. Report regressions, repeat corrections, elapsed delivery and measured spend alongside it. When this review was written the timer covered one visit on eligible local reviews. The new report combines visits within one browser tab. Record off-screen work separately during trials.
