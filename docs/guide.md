# Review and release

Use the editor or coding agent of your choice. Reviewing an existing commit requires no AI account. For direct coding tasks, see [Slopworks on your phone](phone.md).

## Connect a project

Follow the [local setup](../README.md#try-it-locally) or [hosted setup](../cloud/README.md). In **Projects → Connect project**, inspect a trusted repository. For local projects choose an absolute path to the root of a clean checkout, on the branch that should receive approvals. On GitHub the target is the default branch at connection time.

Check the entry file, release scope and suggested commands. **Test setup** tries them on the original commit. A project can use a static page, a browser or two-player scenario, a terminal invocation, or just a diff with optional command results. Expand **Recorded scenario** to add the actions that matter for a browser journey. Use CSS selectors for fields and buttons.

**Only connect trusted repositories and submit trusted commits.** Setup, build, server and test commands may run project code before you approve a release. Captured pages, diffs and command output can contain private information. Keep the data directory and hosted storage private. Local commands use macOS sandbox-exec or Linux Bubblewrap. Build and serve can install dependencies and use the network. A temporary copy is not a security boundary.

## Submit a change

Connect a trusted project once. Keep Slopworks running and ask the author to work on a separate branch or worktree. A worktree lets the release checkout stay on its original branch. The agent can send the finished commit directly to your review feed on the same machine.

### Set up your coding tool

Run `pnpm setup:agents` once from the Slopworks directory. It links the command at `~/.local/bin/slopworks` and the [shared skill](../skills/slopworks/SKILL.md) into both tools. It adds a marked block to your personal [Codex instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md) and [Claude Code instructions](https://code.claude.com/docs/en/memory). The usual locations are `~/.codex/AGENTS.md` and `~/.claude/CLAUDE.md`. Setup respects `CODEX_HOME`, an existing Codex override and `CLAUDE_CONFIG_DIR`. It leaves project files alone. Keep the Slopworks checkout in place.

Start a fresh session. Before edits the instructions ask the agent to check `slopworks context --json`, which matches this Git repository against the running server without making changes. Only one writable match enables automatic handoff. The agent should work from the reported release base in a separate worktree, test, commit the intended changes, submit them and report the link and warnings. Set `SLOPWORKS_PORT` when using a custom port. Keep the server running.

This depends on the agent following its instructions. There is no Git hook watching intermediate commits. Ask the agent to skip handoff for a particular request, run `pnpm setup:agents --manual` to remove the automatic instructions while keeping the links, or run `pnpm setup:agents --remove` to uninstall both. For other tools or an existing session, use the following instructions.

> Work on a separate branch or worktree. Commit the finished change and run `slopworks push --wait`. Return the review link and any warnings. Leave approval and release to me.

### Submit from the terminal

Run the command from the author's checkout. A linked or detached Git worktree shares the connected repository's Git objects. An independent clone does not.

```sh
slopworks push --wait --json
```

With no flags, `slopworks push` sends the current clean commit and prints a review link immediately. It never stages, commits, pushes to a Git remote or approves. The title defaults to the commit subject. A matching retry returns the same link while the review is queued, verifying or open.

- `--wait` waits for verification. A ready review can have warnings. Failed submissions and failed verification exit with a nonzero status.
- `--json` returns a single result including the review URL, commit, status and warnings. Omit it for human-readable output.
- `--title` sets a description. `--expect` adds expected text. `--base` guards against a different release branch name or tip.
- `--project /path/to/checkout` selects a project when the worktree matches several. `--head feature/menu` or a full commit ID explicitly selects committed work, even if unrelated edits remain on disk.
- `--port` or `SLOPWORKS_PORT` selects a local server. The default is 4317. A local review URL also supplies the port.

Without installing links, use `pnpm review --project /path/to/checkout --head feature/menu --wait` from the Slopworks directory.

### Submit manually or to a hosted project

Choose **Settings → Agent permissions → Import manually** when chat is available locally, or **Import change** otherwise. Enter a branch name or a full 40-character commit ID available in the connected repository. Fetch remote-only changes into the connected checkout first for local review. Hosted submissions require the commit in GitHub and an authenticated owner session. The CLI only connects to local Slopworks.

Check the release branch and base. **Additional checks** can look for text on the new version or check a browser interaction. **Start review** pins the change. The source branch can advance without changing an existing review.

## Run Autopilot

Give Autopilot an initial request or leave it blank. With a request, the agent works on it first. With a blank request, the agent inspects the project, chooses a first task and explains why in the Autopilot panel. Choosing a task uses no changes from your limit.

| Mode | With an initial request | With a blank request |
| --- | --- | --- |
| **Focused** (default) | Keep improving the requested feature. | Keep improving the feature the agent chose first. |
| **Open-ended** | Build the request first, then consider improvements anywhere in the project. | Choose the most valuable next change across the project each time. |

The mode guides the agent’s recommendations. Both modes keep the same repository permissions, stopping rules and approval process.

For a [direct task](phone.md#send-work-and-review-it), tap **+ → Autopilot**. Choose a change count, duration, local stop time or **Run until I stop it**. Clear the count to use only a time limit. Send the task once. The Mac starts the selected CLI, verifies each change, then uses the first recommendation to start the next turn. Keep the Mac awake. You may close the phone. **Stop Autopilot** interrupts the active coding turn and keeps submitted reviews.

For an existing terminal session, follow [agent setup](#set-up-your-coding-tool), work in a separate clean Git worktree based on the release branch and ask your agent directly.

> Use Slopworks Autopilot to add menu search. Keep improving the search experience. Stop after five changes or one hour, whichever comes first.

In chat, use **New chat → Autopilot**. On a Mac without a connected chat agent, select **Settings → Autopilot** to choose the mode, optional initial request and limits. **Copy Autopilot instructions** gives you text to paste into your agent. The session starts when the agent runs the command.

![A running Autopilot session showing the current task, two submitted changes and the Stop button](autopilot.jpg)

The first feature counts as change one. The agent suggests up to three tasks in priority order. Each verified change can lead to the next task on top of that commit. Open a review's description to see the full list. The agent can fix a failed check in a follow-up. Every warning remains visible in its original review.

Each task gets its own before and after evidence and diff against the previous task. Approve them in order. The agent can keep working while you review. Rejecting a change, requesting feedback-driven revisions, cancelling verification or failing to produce a review ends the loop. A dependent review cannot release a rejected or superseded change. Rebase the work you want to keep on the accepted branch and submit a fresh review.

For terminal sessions, **Stop** in the feed blocks further Autopilot submissions. Accepted changes finish verification and stay available. The coding agent checks for a stop between steps. To interrupt current edits immediately, also stop the agent in its own tool. A timer limits submission time and does not cap model charges.

For this terminal workflow, keep the local server and coding agent running. Slopworks cannot wake a closed chat, restart an agent, or keep it working past its own usage limits. Open **Autopilot → Copy resume instructions** to continue an active session in the same worktree. If verification was interrupted by a server shutdown, inspect the failed review and start again from the appropriate base.

### Agent commands

The shared skill handles these commands. Agents without the skill can follow the same steps.

```sh
slopworks autopilot start "Add menu search" --limit 5 --minutes 60 --json
slopworks autopilot status SESSION_ID --json
# Build the current task, test and commit it on the returned base.
slopworks push --autopilot SESSION_ID --wait --json
# Only when the returned phase is recommend, list the best choice first.
slopworks autopilot next REVIEW_ID "Explain empty results" "Add keyboard navigation" --json
```

Omit the initial request for agent selection. In the `choose` phase, inspect the project at the returned base, then record the first task and the reason before editing. For example, an Open-ended run could begin with these commands.

```sh
slopworks autopilot start --mode open-ended --limit 5 --json
slopworks autopilot choose SESSION_ID "Add menu search" "Long menus are difficult to scan" --json
```

Continue with the returned task. Check status before each task and before committing. After a push, read progress under `autopilot`. Phases are `choose`, `build`, `verify`, `recommend` and `stopped`. Wait during verification and stop on a blocker. To end early use `slopworks autopilot stop SESSION_ID "Reason"`. The CLI accepts `--until 17:00` for today, an ISO date and time for a later deadline, or `--continuous` for explicit manual-stop mode.

Autopilot runs locally with one active sequence per connected project. In a linked project, work in one writable repository. Slopworks pins the others and runs the project's usual checks. If project settings or an unrelated release changes the starting point, review the new base before starting a new sequence.

## Review evidence

The feed shows open reviews. Use **Before**, **Compare** and **After** for stills. Switch device or player, open the larger view and pause recordings to inspect a moment. **Review evidence** lists actual results, changed tests and gaps. **View diff** shows the proposed edits. A project without a visual example opens on its diff.

Slopworks compares disposable copies of both revisions with the same project settings. A failed or unavailable check is a warning in the evidence and approval dialog. You can decide whether to release despite a warning. A missing or invalid commit, unsupported history or scope violation cannot be approved. A passing example can be saved on approval to replay on future reviews.

## Ask for changes

Select **Feedback**, mark part of an After screenshot or choose a frame from a recording and describe what to change. **Send to Codex** or **Send to Claude Code** starts a revision and attaches the image. For a manual handoff, choose **Save feedback only** or **Save feedback**. On the Mac, **Copy feedback** creates text for the author. Download the PNG separately when you marked evidence. Use **Feedback** again to reopen or edit it.

Give your agent the review link or the copied instructions. The agent can retrieve the saved feedback, including coordinates and the original media URL when available. After committing the fix it sends a revision with the same review ID or link.

```sh
slopworks feedback REVIEW_ID_OR_URL
slopworks push --revision REVIEW_ID_OR_URL --wait --json
```

The previous review stays open while the replacement is checked. A successful revision preserves the earlier evidence in the revision picker. A cancelled or invalid revision leaves the original open. Check warnings on every revision. For manual submissions choose **Update** on the original review.

## Decide and release

- **Reject** closes the review and keeps the reason in the review history. It leaves branches and the author's work alone.
- **Approve → Merge locally** fast-forwards the clean connected checkout to the exact reviewed commit. It never pushes. Return to the original branch and finish any active Git operations first.
- **Approve → Publish to GitHub** updates the configured branch directly. The repository must allow that update. Existing GitHub workflows may deploy the result.

### When the branch changes

If another commit lands, rebase or recreate the change outside Slopworks. Submit a revision against the new base. If verification settings changed, submit a new revision to repeat the checks. The old approval cannot be transferred.

## Work across repositories

In **Projects**, choose the repository count. Connect additional repositories, choose which are read-only and set release order. Optionally add an integration command. It runs against the original and proposed snapshots in sibling directories named as shown in the project.

By default, `slopworks push` submits the current repository and pins the other release commits for comparison. A revision from one worktree keeps the other proposed commits from the previous review. To specify a complete set of changes explicitly, use `slopworks push --head web=feature/menu --head api=feature/menu` or enter the refs manually. All selected changes share one review and decision. The main preview shows one changed repository. Inspect each diff and the combined check results.

Publication happens in order and cannot be atomic across repositories. If a later step fails, earlier updates stay applied. Check the branches and reopen approval to finish the same release. A changed dependency or an unrelated branch update blocks release.

## Data and limits

Local state and evidence default to `.slopworks-local` in the Slopworks directory. Set `SLOPWORKS_DATA` to choose another directory. The optional `pnpm demo` uses `.slopworks-demo` and port 4318 for fixture projects. Normal local operation uses port 4317. Disconnecting a project preserves its history.

Use linear history with at most 100 new commits and 100 changed files. The combined diff limit is 400,000 characters. New projects allow eligible text changes by default. Hidden files, credential-like names, CI and agent control files, binary edits, file mode changes and deletion of the configured entry are restricted. A narrower scope can allow only changes to selected existing files. Every intermediate commit is checked. Split or squash unsuitable submissions in your authoring tool.

See the [review protocol](review-engine.md) for integration details and [upgrade notes](handoff.md) for older installations.
