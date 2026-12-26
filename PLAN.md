# Slopworks development plan

The owner should be able to steer projects by judging a small number of useful outcomes. Track review time per accepted outcome, regressions after approval, repeated corrections and spend.

## 1. Local trust loop · implemented

- Connect a static site through a versioned project contract.
- Accept one objective, run one local builder and verify a pinned candidate independently.
- Show matched captures, check limitations, diff and decisions.
- Merge only the reviewed commit into a clean, unchanged local branch.
- Preserve the previous candidate when a redirect fails.

## 2. Feedback and trust · in progress

- [x] Mark one region on the desktop or mobile After screenshot per redirect, send the matching image and coordinates to the builder, and retain the selection in revision history.
- [ ] Compare alternative candidates for the same objective.
- [x] Attach a timestamp and the matching After frame to a redirect and revisit it from revision history.
- [ ] Propose scoped preferences from accepted and rejected examples. Let the owner confirm persistent rules.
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

## 5. Concurrency and autonomy

- Scale from one reliable builder to independent assignments with dependency tracking. Reverify integrated candidates.
- Limit pending reviews and total spend. Allow opt-in low-risk automation with a digest.
- Add persistent objectives and planning. Evaluate autonomous work against the owner's intended outcomes.
