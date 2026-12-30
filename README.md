# Slopworks

A visual review feed for coding agents. Compare before-and-after screenshots and recordings, inspect the diff, then approve, redirect or reject the change.

*TikTok for pull requests. Doomscroll your way to production.*

![Slopworks reviewing a proposed redesign of the Fjord landing page](docs/review.jpg)

Open **Review evidence** to compare commands, exit codes and output on the pinned commits. Agent claims, observed results and items for human review are separate. Browser captures are optional. A library can use a diff and its existing test command. [How verification works](docs/guide.md#automatic-project-checks).

One project can include a frontend, API and other [linked repositories](docs/guide.md#work-across-repositories). Choose the project once. Each task gets one review with diffs, checks and commits for each changed repository.

**Connect only projects you trust.** [Native builds](docs/guide.md#native-builds) run Claude Code or Codex with command approvals disabled. The agent can use the runner account’s tools, files and network. A disposable checkout keeps task changes separate. Approval governs what Slopworks merges or publishes.

Local and hosted runs share [one task engine](docs/task-engine.md). The same project, request and agent capabilities should produce the same instructions, verification and review options. Local approval fast-forwards your checkout. Hosted approval publishes the reviewed commit to GitHub.

## Try it locally

Use Node.js 24, pnpm 10 and Git on macOS or Linux.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

Open [Slopworks](http://127.0.0.1:4317) and choose **Compare** on the sample review and drag the divider. No API key needed.

<details>
<summary>Connect your own project</summary>

1. [Configure a coding agent](docs/guide.md#choose-a-coding-agent).
2. Open **Projects → Connect project** and [inspect a trusted repository](docs/guide.md#connect-a-project). No setup files required.
3. Review the suggested settings and choose **Test setup**. Connect the project, then open **New task → Direct** to start directly or talk through the change with a planning-capable builder.

[Try a scripted crash fix](docs/guide.md#try-a-crash-fix-without-a-provider) or [review two connected changes](docs/guide.md#try-a-complete-session-offline) with a disposable project and no provider calls.

Slopworks checks the proposal against the pinned commits. Approving locally fast-forwards the affected branches in the order you chose. Redirecting lets you mark a screenshot or attach a video frame.

</details>

Start with [an outcome](docs/guide.md#start-with-an-outcome). In **New task**, choose **Direct** for a specific request, **Explore** to find an improvement toward a goal, or **Autopilot** to let the agent choose what to build. You can [schedule any approach](docs/guide.md#schedule-a-task). Each proposal includes evidence and waits for your approval. [Track what you keep](docs/guide.md#measure-results) over time.

[User guide](docs/guide.md) · [Milestone evidence](docs/milestone-validation.md) · [Cloud & personal runners](cloud/personal.md) · [Roadmap](PLAN.md) · [MIT license](LICENSE)
