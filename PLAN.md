# Slopworks development plan

The owner should be able to steer projects by judging a small number of useful outcomes. Track review time per accepted outcome, regressions after approval, repeated corrections and spend.

See the [Managed Studio roadmap](docs/studio-roadmap.md) for the next building experiment and the [session handoff](docs/handoff.md) for pickup instructions and independent Codex Cloud validation.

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
- [ ] Compare alternative candidates for the same objective.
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

## 8. Autonomy

Keep Solo as the control. Follow the [Managed Studio roadmap](docs/studio-roadmap.md) in order. One objective still produces one review card.

- [ ] M1 · Prove local delegation from lead to builder to independent reviewer. Bound automatic corrections to one and measure delivery time.
- [ ] M2 · Carry the same loop through the hosted runner with scoped assignments and safe recovery.
- [ ] M3 · Add editable profiles, simple avatars and visible responsibilities.
- [ ] M4 · Compare Solo and Studio on matched real objectives. Judge quality, speed, owner effort and usage before expanding.

After the pilot, consider parallel assignments with dependency tracking and integrated verification, customizable organizations and templates, persistent objectives and opt-in low-risk automation with a digest. Limit pending reviews and total spend.

## 9. Native cloud agents

- [x] Connect Claude Code Cloud from Agents, test the callback without project files and show per-stage sessions. Keep verification and publication in Slopworks.
- [x] Validate the owner-configured Claude trigger on Trail log and Colorpress.
- [x] Allow opt-in Claude builds and repairs in a filtered repository snapshot. Review multi-file edits and keep the builder’s observations separate from independent checks.
- [ ] Try repository access on a live disposable project and measure session duration and usage.
- [ ] Validate subscription-backed Codex Cloud sessions and expose progress.
