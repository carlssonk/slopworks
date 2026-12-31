# Validating review and release

The HTTPS test uses the `openssl` command for a one-day local certificate. Run `pnpm verify` after installing Chromium as described in the [README](../README.md). It type-checks the code, builds the browser app, produces a Worker dry run and runs the test suite. No AI account or live project is required.

| What to verify | Tests |
| --- | --- |
| One-time phone pairing, cross-origin rejection, revocation, session persistence and push subscriptions | [Phone access](../tests/phone.test.ts) |
| Agent questions, isolated commits, limits, cancellation and safe retries | [Local tasks](../tests/tasks.test.ts) |
| Desktop pairing, mobile HTTPS, notification handling, marked feedback, approval and remote stop | [Phone workflow](../tests/phone-ui.test.ts) |
| Agent submission into the open mobile feed, annotated feedback, revision history and an explicit merge | [Browser workflow](../tests/review-ui.test.ts) |
| Autopilot limits, ranked recommendations, retries, linked dependencies, interruptions and ordered approval | [Agent loop](../tests/autopilot.test.ts) and [Autopilot controls](../tests/autopilot-ui.test.ts) |
| CLI and skill installation, detached worktrees, retry safety, release constraints, feedback and linked repositories | [Local reviews](../tests/reviews.test.ts) |
| Hosted permissions, private evidence, cancellation, stale branches, exact publication and interrupted releases | [Hosted reviews](../tests/cloud.test.ts) |
| Project scope, changed permissions, disconnecting and reconnecting | [Project settings](../tests/profiles.test.ts) |
| Preservation of open reviews, rejected legacy requests and interrupted processes | [History](../tests/history.test.ts) and [recovery](../tests/recovery.test.ts) |
| Application startup, isolated command execution, screenshots and game recordings | [Runtime](../tests/runtime.test.ts) and [portability](../tests/portability.test.ts) |
| Evidence and comparisons | [Regression checks](../tests/proof.test.ts), [clipboard](../tests/clipboard.test.ts), [scenes](../tests/scenes.test.ts) and [diff](../tests/diff.test.ts) |
| Container permissions, hold and resume, transient failures | [Sandbox](../tests/sandbox.test.ts) and [deployment](../tests/deploy.test.ts) |

The phone tests use local HTTPS, substitute CLI executables, a simulated tunnel and push delivery, and disposable Git checkouts. They do not contact model accounts or establish delivery to a physical phone.

The hosted harness runs the bundled Worker with local D1 and R2, a private test identity, simulated GitHub endpoints, real temporary Git repositories and the actual job runner. It cannot establish that production Access policies, repository protections, Actions secrets, container images or account permissions are configured correctly.

For a manual check, connect a disposable repository, run `slopworks push` from a separate committed worktree, inspect before and after, attach feedback, commit a fix and run `slopworks push --revision REVIEW_ID`. Verify the previous evidence remains available. Approve and compare the resulting Git SHA with the review. Repeat with an unrelated update to the target branch and confirm publication is blocked.
