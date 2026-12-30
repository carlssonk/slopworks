# Slopworks development plan

## Product principle · Replace the CLI without changing it

**A normal task in Slopworks should be as close as possible to giving the same prompt to Claude Code or Codex CLI.** The agent gets the owner's words, attachments and saved project instructions, then works with its own settings and tools. Slopworks adds orchestration around that run: isolated checkouts, parallel tasks, scheduling, comparison and approval of an exact commit.

Everything else is an extra that the owner turns on for the task. If it is off, Slopworks does not add it to the prompt, call another model for it or use it to withhold a finished change. A failed check is shown with the review.

Extras have to earn their place. Compare each one against the plain run on the same starting commit and prompt before recommending it.

Let agents discover the right tools for each task in the repository. When a game ships a scene renderer, the reviewer should see the affected scene on both commits without having to prescribe the capture command. When evidence falls short, give the agent a chance to improve it and make remaining gaps explicit.

Treat connected projects as trusted. Give local and hosted implementation agents their native tools and a disposable checkout of each selected repository. Keep verification independent and publish only the exact changes the owner approves. Evaluate improvements against a direct CLI run on the same starting commit and prompt. Compare the working result, regressions, evidence quality and how often the owner had to intervene.

The owner should be able to steer projects by judging a small number of useful outcomes. Track review time per accepted outcome, regressions after approval, repeated corrections and spend.

See the [guide](docs/guide.md) for the current interface, the [evidence](docs/milestone-validation.md) for what has been tested and the [handoff](docs/handoff.md) for deployment notes.

## Engineering principle · One product across local and hosted execution

**Local and hosted Slopworks should behave the same for the same project, task and agent capabilities.** Share task policy, prompts, verification and review decisions. Keep Git access, storage, dispatch and provider connections in adapters. Gate features by the capability they need. Document infrastructure limits and show an actionable explanation when a capability is unavailable.

Every feature ships with both paths. Run the same workflow against the local server and hosted Worker, including retries, errors and cancellation. A green local test alone cannot establish parity. See the [shared task engine and regression tests](docs/task-engine.md).

## Current priority · Verified outcomes

Give Slopworks an outcome and access to a project. The builder chooses how to implement it. Slopworks checks the resulting changes against the pinned revisions and gives the owner one decision on the exact commits for that outcome. The same contract applies to Direct, Explore, Autopilot and tasks started from Ideas.

### Projects and repositories · implemented

- Use one project switcher for Review feed, Activity and Insights. Remember the selection across reloads. In **All projects**, choose a destination for each new task.
- Share goals, principles, constraints and review history at the project level. Keep file permissions and runtime checks specific to each repository.
- Build one outcome across selected repositories, check each change and optionally verify the combined snapshots. Show the evidence together and track publication per branch so interrupted approvals can resume.
- Let Explore and Autopilot discover work across the same approved sources. Recheck permissions before using saved plans or retrying failed work.

See [working across repositories](docs/guide.md#work-across-repositories) for setup and current limits.

### How we decide what to build

1. **Question the request.** Identify the outcome, who is affected, the evidence for the problem and what must keep working. Offer an interview when the owner is unsure or the consequences are high. Let the builder choose the implementation.
2. **Delete unnecessary work.** Check whether removing a feature, a requirement or a handoff solves the problem. Keep execution choices with the builder.
3. **Simplify what remains.** Give one builder responsibility for each independent outcome. Provide approved evidence, a reproducible way to run the project and a clear test of success. Keep verification independent.
4. **Reuse confirmed context.** Use the owner’s principles, goals, approved source and examples. Keep a proposed preference or idea separate from a decision the owner has confirmed.
5. **Automate repeatable work.** Save useful checks with owner approval. Require evidence that automation reduces review time or catches regressions before expanding it.

## 1. Local trust loop · implemented

- Inspect a trusted Git repository and save owner-approved project settings outside the checkout.
- Accept one objective, run one local builder and verify a pinned candidate independently.
- Show matched captures, check limitations, diff and decisions.
- Merge only the reviewed commit into a clean, unchanged local branch.
- Preserve the previous candidate when a redirect fails.

## 2. Feedback and trust · implemented

- [x] Verify preserved states alongside a demonstrated change and send missing evidence back to the planner before considering code repairs.

- [x] Optionally correct one clear visual defect in a new revision, replay the original checks and review fresh evidence before owner approval.
- [x] Offer an independent, opt-in visual reviewer for screenshots and recording frames. Show advisory findings separately from functional checks.

- [x] Retry failed runs from the feed and Activity, reuse saved work, check unconfirmed publications and dismiss individual warnings without losing history.
- [x] Record objective-specific browser demos after the saved regression scenario. Verify interactions on desktop and mobile, allow one repair, and re-record older reviews without edits.
- [x] Reapply a review to a changed branch with fresh evidence and a separate approval. Preserve the previous review on conflict or verification failure.
- [x] Mark one region on the desktop or mobile After screenshot per redirect, send the matching image and coordinates to the builder, and retain the selection in revision history.
- [x] Attach a timestamp and the matching After frame to a redirect and revisit it from revision history.
- [x] Suggest visual preferences from approved objectives, redirects and rejection reasons. Group repeated feedback and apply only owner-confirmed preferences to future builds and visual reviews for that project.
- [x] Save executable browser demos for recurring failures. Keep hard permissions and budgets outside builder control.

## 3. Portability · implemented locally

- [x] Run project-specific setup and checks against isolated copies of both commits. Keep static sites compatible.
- [x] Capture a CLI report and an interactive browser form as before and after recordings and stills.
- [x] Validate a two-player scenario in Relay with matching seeds, host and guest actions, checks and separate recordings.

Try all three with `pnpm demo`. Relay uses two local tabs. Connecting Headlights and testing its actual network and game build remain separate work.

## 4. Cloud · implemented and tested locally

- [x] Serve the private feed and API through a Worker with Cloudflare Access, D1 review transactions and private R2 media.
- [x] Dispatch isolated GitHub Actions jobs for builds and approved pushes. Separate read and write credentials, support stopping builds and preserve local operation.
- [x] Test the Worker with simulated external services, actual Git pushes to a disposable remote, Chromium and a local cloud preview.
- [ ] Provision live accounts and verify the hosted workflow on a disposable project. See the [deployment guide](cloud/README.md).

## 5. Personal runners and concurrency · tested locally

- [x] Support explicit Codex and Claude Code subscription logins locally and on an outbound-only paired machine. Keep managed builders optional.
- [x] Separate editable inputs from Git, verification and publication. Configure capacity, pause, revoke and run up to three different projects.
- [x] Add an optional Cloudflare Container per job, scoped GitHub App tokens and a fork-friendly config generator. Retain the Actions backend.
- [x] Exercise Codex Cloud invocation and Claude Code routine callbacks with test doubles.
- [ ] Build and deploy the image, verify Linux command isolation, test real subscription sessions and measure runtime costs on a disposable repository. See [setup](cloud/personal.md).

## 6. Project discovery

- [x] Discover GitHub App repositories, refresh access and disconnect projects without losing review history.
- [x] Discover entry points, editable files, guidance and proof settings from a pinned Git tree locally and on GitHub.
- [x] Let owners grant file access, describe success, test detected checks on either runner and explicitly authorize runtime commands. Preserve existing checks on unrelated edits.
- [x] Build and run browser apps in isolated Cloudflare containers with locked npm or pnpm installs, custom servers and independent Playwright recordings.

## 7. Parallel execution

- [x] Use available runner capacity across projects. Serialize active work on each project and recheck other open proposals after a merge.
- [x] Keep approvals, cancellations, evidence and failures independent. Respect personal runner capacity and prioritize approved publications.
- [ ] Exercise simultaneous subscription builds against two separate live repositories.

## 8. Tasks and scheduling

- [x] Offer Direct, Explore and Autopilot under **New task → Approach**. Share one prompt between Direct and Explore. Support one-time and daily scheduling for each. Send scheduled Direct tasks directly to the builder with the selected repositories.
- [x] Group runs, schedules, session history and ideas in **Activity**.

- [x] Offer an editable prompt, optional interview, app preview and attachments. Use the same approval path for all proposals.
- [x] Infer checks from the project and objective. Capture failures on the original, verify the proposed fix and let the owner keep useful regression examples.
- [x] Share project goals, design principles, constraints and confirmed memory. Recheck permissions before using approved files. Exclude runtime output from autonomous discovery.
- [x] Support discovery in Explore and Autopilot. Inspect evidence for each idea. Implement up to one qualifying change for the active project in a session. Explain skipped work.
- [x] Let owners schedule or stop a session and set its duration. Keep provider-call and retry limits internal. Require review before a local merge or remote push.
- [x] Preserve verified work when upgrading from the [retired workflows](docs/studio-roadmap.md). Pause schedules that requested them.
- [x] Measure delivery time, active review time, usage, outcomes and follow-ups. Distinguish missing observations from zero.

### Next validation

- [ ] Compare time to a decision and regressions on representative projects as models improve. Use the same acceptance criteria, project context, permissions and starting commits.
- [ ] Measure how often automatic checks capture the intended outcome. Record missed behavior, inaccessible projects and avoidable setup questions.
- [ ] Test live hosted scheduling and recovery with a bounded provider budget and a disposable project. Check that revoked permissions stop work, duplicate triggers do not repeat it, and publication still requires approval.

## 9. Native cloud agents

- [x] Connect Claude Code Cloud from Agents, test the callback without project files and show per-stage sessions. Keep verification and publication in Slopworks.
- [x] Validate the owner-configured Claude trigger on Trail log and Colorpress.
- [x] Launch local, managed and paired CLI builds with native tools and command approval prompts disabled. Give compatible Claude cloud tasks the same tracked sources, including linked repositories.
- [x] Derive changes from Git, verify each candidate and show builder observations separately from independent checks.
- [ ] Try repository access on a live disposable project and measure session duration and usage.
- [ ] Validate subscription-backed Codex Cloud sessions and expose progress.
