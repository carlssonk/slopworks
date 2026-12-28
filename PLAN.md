# Slopworks development plan

The owner should be able to steer projects by judging a small number of useful outcomes. Track review time per accepted outcome, regressions after approval, repeated corrections and spend.

See the [Managed Studio roadmap](docs/studio-roadmap.md#next-milestones) for Explore, Split and autonomous work. The [session handoff](docs/handoff.md) covers pickup instructions and independent Codex Cloud validation.

## 1. Local trust loop · implemented

- Inspect a trusted Git repository and save owner-approved project settings outside the checkout.
- Accept one objective, run one local builder and verify a pinned candidate independently.
- Show matched captures, check limitations, diff and decisions.
- Merge only the reviewed commit into a clean, unchanged local branch.
- Preserve the previous candidate when a redirect fails.

## 2. Feedback and trust · in progress

- [x] Verify preserved states alongside a demonstrated change and send missing evidence back to the planner before considering code repairs.

- [x] Optionally correct one clear visual defect in a new revision, replay the original checks and review fresh evidence before owner approval.
- [x] Offer an independent, opt-in visual reviewer for screenshots and recording frames. Show advisory findings separately from functional checks.

- [x] Retry failed runs from the feed and Activity, reuse saved work, check unconfirmed publications and dismiss individual warnings without losing history.
- [x] Record objective-specific browser demos after the saved regression scenario. Verify interactions on desktop and mobile, allow one repair, and re-record older reviews without edits.
- [x] Reapply a review to a changed branch with fresh evidence and a separate approval. Preserve the previous review on conflict or verification failure.
- [x] Mark one region on the desktop or mobile After screenshot per redirect, send the matching image and coordinates to the builder, and retain the selection in revision history.
- [x] Compare two independently verified local alternatives in one card. Pick one to approve or develop further, or keep the original. See [Explore](docs/studio-roadmap.md#m5--explore).
- [x] Attach a timestamp and the matching After frame to a redirect and revisit it from revision history.
- [x] Suggest visual preferences from approved objectives, redirects and rejection reasons. Group repeated feedback and apply only owner-confirmed preferences to future builds and visual reviews for that project.
- [ ] Add executable checks for recurring failures. Keep hard permissions and budgets outside builder control.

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
- [x] Review custom instructions, file permissions, execution commands and verification steps in Projects. Request optional checks from a local or paired agent.
- [x] Build and run browser apps in isolated Cloudflare containers with locked npm or pnpm installs, custom servers and independent Playwright recordings.

## 7. Parallel execution

- [x] Run up to three independent projects locally or in the cloud. Queue extra projects and reserve one objective per repository through review.
- [x] Keep approvals, cancellations, evidence and failures independent. Respect personal runner capacity and prioritize approved publications.
- [ ] Exercise simultaneous subscription builds against two separate live repositories.

## 8. Studio, collaboration and autonomy

Keep Solo as the default. One objective still produces one review card. The owner can choose how builders collaborate and, separately, whether to let Slopworks originate work.

- [x] M1 · Local browser Studio delegates from lead to builder to independent reviewer, shares one automatic correction and records delivery time. Tested with scripted providers, real Git and Playwright.
- [x] M2 · Hosted Studio scopes each assignment to its candidate and recovers from private checkpoints. Verified in the local cloud harness. Live deployment and provider validation remain open.
- [x] M3 · Agents has one editable Studio team with SVG avatars, role-specific guidance, compatible connections and per-revision snapshots.
- [x] M4 · Complete the directional Solo and Studio pilot. Keep Solo as the default. The [handoff](docs/handoff.md#solo-versus-studio-m4) records the scope, measurement limits and next experiment.

- [x] Verify interactive changes with matching starting screenshots by replaying the same demo against the pinned base. Cover reloads, invalid input and negative controls in [browser tests](tests/feature.test.ts).
- [x] Keep shared checks on both screen sizes, scope desktop and mobile requirements before implementation and verify [exact clipboard text and permission-denied fallbacks](tests/clipboard.test.ts) in isolation.

### Next milestones

- [x] **M5 · [Local Explore](docs/guide.md#compare-alternatives-with-explore).** Assign a builder to each of two approaches. Run both in parallel when slots are available, or sequentially with one slot. Compare verified results blind, approve one, develop it further or keep the original.
- [x] **M5 · [Atlas suggestions](docs/guide.md#compare-alternatives-with-explore).** Turn one objective into two editable approaches with trade-offs and visible differences. Keep manual directions and wait for the owner to launch the builds.
- [ ] **M5 · [Remaining Explore work](docs/studio-roadmap.md#m5--explore).** Add hosted comparisons. Validate approach quality and independent implementations with live agents.
- [x] **M6 · [Local Split](docs/guide.md#divide-one-objective-with-split).** Two builders share a plan, a time limit and one correction. Run independent parts in parallel, preserve successful work across retries and verify one combined commit before review.
- [ ] **M6 · [Remaining Split work](docs/studio-roadmap.md#m6--split).** Validate real provider handoffs and extend the workflow to hosted runners.
- [x] **M7 · [Local Autonomy](docs/guide.md#start-an-autonomy-session).** Give Solo a standing goal for selected browser projects. Start now, wait for capacity, schedule once or repeat daily. Bound time, calls, retries, objectives and open reviews. Discover and rank ideas, build eligible changes and leave the evidence for owner approval.
- [ ] **M7 · [Remaining work](docs/studio-roadmap.md#m7--autonomy).** Validate discovery with live providers, support durable hosted schedules and add team strategies. Require reliable usage accounting before offering monetary caps. Keep one review per project until the queue can revalidate changes against a new base.

Explore and Split are owner-selected strategies. Autonomy controls who chooses the objective and when work starts. It can start with Solo independently of M6. Keep publication under explicit owner approval.

### Recommended milestones after M7

These proposals are in priority order. Start with M8 and run [live M5–M7 trials on disposable Headlights copies](docs/studio-roadmap.md#headlights-validation-alongside-m8) alongside it. The [roadmap](docs/studio-roadmap.md#recommended-milestones) defines the completion checks.

- [ ] **M8 · Project intelligence.** Map dependencies, inspect the running app and select relevant files and tests within separate read and edit permissions.
- [ ] **M9 · Stronger verification.** Reproduce defects on the base, prove the fix and save regression checks.
- [ ] **M10 · Idea backlog.** Prioritize, refine, dismiss and promote ideas across sessions.
- [ ] **M11 · Project memory.** Turn recurring feedback and mistakes into owner-confirmed guidance and checks.
- [ ] **M12 · Autonomous teams.** Allow Studio, Explore and Split within owner-selected strategies and shared limits.
- [ ] **M13 · Multiple pending changes.** Queue independent reviews per project and revalidate them after each approval.
- [ ] **M14 · Hosted execution.** Run collaborative builds and scheduled sessions while the owner's computer is offline.
- [ ] **M15 · Performance and cost insights.** Compare acceptance, review time, regressions and measurable usage by builder and strategy.

## 9. Native cloud agents

- [x] Connect Claude Code Cloud from Agents, test the callback without project files and show per-stage sessions. Keep verification and publication in Slopworks.
- [x] Validate the owner-configured Claude trigger on Trail log and Colorpress.
- [x] Allow opt-in Claude builds and repairs in a filtered repository snapshot. Review multi-file edits and keep the builder’s observations separate from independent checks.
- [ ] Try repository access on a live disposable project and measure session duration and usage.
- [ ] Validate subscription-backed Codex Cloud sessions and expose progress.
