# Slopworks product principle

**Build anywhere. Review what changed. Release exactly what you approved.**

People can ask a coding agent for a change from their phone or send a finished commit from any tool. Either path ends at the same review. Slopworks helps the owner answer three questions.

1. What changed for the people who use this software?
2. What did we actually check, what failed and what still needs my attention?
3. Which exact commits will reach which branches if I approve?

## The product

- **Request** one change in the context of a project. Let people answer a question and send feedback on that same task from any signed-in device. The owner can sign in by email from anywhere after connecting the Mac once.
- **Receive** a finished commit from the author's worktree with one command. Keep manual import available. Pin the proposed revision and its release base. Apply the same evidence requirements whoever wrote the code.
- **Autopilot** lets an external coding agent keep sending useful follow-ups within a user-chosen limit. Keep the review for each task separate and make its dependencies visible. A recommendation never authorizes a release.
- **Review** the same journey on both revisions. Put screenshots, recordings, command results, gaps and diffs within reach of the decision.
- **Request changes** with precise, portable feedback. The owner chooses where to send it. A new commit gets fresh evidence. Keep the earlier review until the replacement is ready.
- **Release** only the reviewed commits, only on explicit approval. Stop when the target has changed. Retain the evidence and decision.

## Boundaries

The coding agent owns planning, recommendations and implementation. Slopworks can relay a task to one installed CLI on the owner’s Mac. The conversation belongs to that task and its reviews. Keep model accounts, agent configuration and general-purpose chat in the coding tools. Keep repository setup and device management on the Mac.

Autopilot advances after verification within the owner’s limits. A stopped server never starts paid work on its own. Verification may run the project’s own setup and tests in disposable snapshots.

Keep the review independent of the author. A more capable model should make submission easier without changing what approval means. A new feature earns its place by helping someone spot a regression, understand a change faster or release the right revision more reliably.

## Engineering priorities

Share the review contract and decision rules across local Git and hosted GitHub. Keep differences in repository access, verification infrastructure and publication explicit. Test the handoff with ordinary commits, moving branches, missing evidence, interrupted releases and revisions made outside Slopworks.

See the [guide](docs/guide.md) and [review protocol](docs/review-engine.md).
