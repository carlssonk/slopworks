# Slopworks

Send a task to Claude Code or Codex from your phone, or submit a commit from any tool. Compare it with the release branch, ask for changes and approve the exact version you reviewed.

![Slopworks comparing a proposed change to the Fjord landing page](docs/review.jpg)

Slopworks captures matching screenshots and recordings, compares command results and shows the Git diff. Approval fast-forwards a clean local checkout or publishes the exact reviewed commit to GitHub. A changed base requires a new review.

## Try it locally

Use Node.js 24, pnpm 10 and Git on macOS or Linux.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm setup:agents
pnpm dev
```

Open [Slopworks](http://127.0.0.1:4317) to try the sample review. No AI account required.

If Slopworks is already running on the same port with the same data directory, `pnpm dev` prints its URL and exits successfully. To pick up code changes, stop the original server and run `pnpm dev` again.

## Work from your phone

Open **/mac/** on your Slopworks site and sign in with the owner email. Enter the code from your inbox. Use **+** to send a task to Codex or Claude Code, answer questions, mark a screenshot and approve the result. You can do this from anywhere the phone is online.

[Connect your Mac once](docs/phone.md#one-time-setup). It runs the coding tools and keeps your local projects, so leave it awake with Slopworks running. Access starts off. The [phone guide](docs/phone.md) also covers temporary QR access, Home Screen notifications and revoking a session.

## Receive a change from an agent

1. In **Projects → Connect project**, choose a clean Git checkout on your release branch. Check the suggested verification settings. Do this once per project.
2. Ask your agent to work on a separate branch or worktree. Tell it “When you're done, commit the change, send it to Slopworks and return the review link and any warnings.” **Agent setup** has a copyable prompt for any coding tool.
3. Open the link or the review feed. Compare the evidence, inspect the diff and give feedback, reject or approve. Local approval leaves pushing and deployment to you.

The agent runs one command from its worktree on the same machine.

```sh
slopworks push --wait
```

This submits the current clean commit for review. It leaves the Git remote and release branch alone. The optional setup command links the CLI and one shared skill for Codex and Claude Code. See the [guide](docs/guide.md#submit-a-change) for revisions, JSON output, manual submission, hosted projects and uninstall instructions.

## Autopilot

Ask your coding agent to keep going after the first change.

> Use Slopworks Autopilot to add search to the menu. Recommend and build the best follow-ups for that feature. Stop after five changes or one hour, whichever comes first.

The agent submits each change separately. Review and approve the changes in order. Choose **New task → Autopilot** to run from the Mac, or **Agent setup → Autopilot** to copy instructions into an existing agent session. Keep Slopworks running. See [running Autopilot](docs/guide.md#run-autopilot) for deadlines, continuous mode and resuming a session.

**Use only trusted repositories and commits.** Verification can execute project code, including setup and test commands, before approval. A temporary copy keeps verification separate from the checkout. It does not isolate malicious code from the machine.

[Guide](docs/guide.md) · [Review protocol](docs/review-engine.md) · [Hosted setup](cloud/README.md) · [Product principle](PLAN.md) · [MIT license](LICENSE)
