# Using Slopworks

## Run locally

Use Node 24, pnpm 10, Git and macOS or Linux. Run these commands in the repository root.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

Open [Slopworks](http://127.0.0.1:4317). The first launch initializes a separate Git repo for the fictional Fjord site, applies a bundled stylesheet as a candidate and captures four screenshots. The sample uses no model calls. The landscape is an original AI-generated image.

Run `pnpm demo` to open a separate [recording demo](http://127.0.0.1:4318) with a trail report, a hike log and a two-player game. Its first launch creates three Git repos in `.slopworks-demo` and verifies bundled changes without calling a model. Reviews persist between launches. Approvals change only the selected demo checkout. New objectives and redirects use your configured agent. On Linux, install Bubblewrap at `/usr/bin/bwrap` with user namespaces enabled for commands, the demo and the full test suite.

## Review a change

- Slopworks starts in dark mode. Open **Settings** in the sidebar or tap the gear on a phone to change it. Desktop review actions sit beside the preview by default. Choose **Below the preview** in Settings to move them underneath. On phones the actions sit inside the right edge of the preview. Your browser remembers both preferences.
- **For review** contains pending decisions. **Reviewed** brings back approved and rejected changes with their evidence. Scroll between posts or use ↑ and ↓ when several posts are available. On a phone, tap the center plus button to start an objective.
- Each review fits one screen. Tap the caption to read the full objective and feedback. **View diff** and the checks open over the preview. Close the panel or select a comparison mode to return to the screenshot.
- Choose **Before** or **After** to play a recording. Switch devices or choose **Host** or **Guest** for a game. Select the picture icon to compare screenshots, then choose **Split** and drag the divider. The film icon returns to playback. Expand the checks to see the limits of the evidence.
- To comment on a moment, pause the After recording, choose **Redirect**, adjust the playhead and choose **Attach frame**. Add your feedback and start a revision. Your agent receives the selected frame, timestamp and view. Open the next revision’s caption to replay the original moment.
- After a redirect, use the revision menu or arrows in the card or expanded comparison to revisit any verified version. Each version shows its own screenshots, feedback, checks and diff against the original baseline. Only the latest pending revision offers review actions. Failed runs remain in Activity.
- **Approve** and **Merge locally** advance the selected project's checked-out branch. The sample lives under `.slopworks-local/fjord`, separate from Slopworks's source.
- **Reject** archives a change with your reason. The checked-out branch stays untouched.
- **Redirect** starts the agent from the candidate files, keeping the original baseline. The prior review stays available if the revision fails.
- To point out a specific change, switch to screenshots, choose a view, click **Redirect**, and tap or drag on the After screenshot. You can move the selection with the arrow keys and resize it with Shift + arrow keys. Marking a region sends the **entire selected screenshot** and pixel coordinates to your agent. Use **Clear selection** for text-only feedback. Open the new revision’s caption to revisit the marked area on the previous revision.
- **New objective** starts fresh from the project's HEAD. Resolve any pending review on that project first. Try “Make the Explore trips button bright yellow and preserve the rest of the page.”
- **Activity** retains past outcomes, changes and feedback. **Agents** controls the time limit. There is one builder slot across all projects.

## Choose a coding agent

Demos use scripted edits. For new objectives and redirects, you can use the built-in Codex CLI adapter or connect another agent. Provider charges may apply. The timeout limits elapsed time. It does not cap spending.

- **Built-in adapter** — Install the Codex CLI on your PATH, sign in, and confirm with `codex login status`. Start Slopworks normally.
- **Custom adapter** — Set `SLOPWORKS_BUILDER` to an executable that speaks the protocol below. You can wrap a CLI, a hosted model, or a local model. Slopworks runs the file directly without a shell or arguments.

```sh
SLOPWORKS_BUILDER=/absolute/path/to/adapter pnpm dev
```

The adapter reads one JSON object from standard input. The `prompt` string contains the instructions, objective, editable sources and feedback. The `schema` object describes the expected response and allowed paths. An optional `imagePath` points to a local PNG for visual feedback. Read the file while the adapter is running.

Write a single JSON object to standard output and exit with code zero. Include complete replacement text for each changed file. Each path may appear once. Output is capped at 4 MiB. For example, an adapter could return this edit for a project that allows `style.css`.

```json
{"edits":[{"path":"style.css","content":"body { color: navy; }"}]}
```

Choose only trusted executables. Custom adapters run with your OS permissions in a temporary working directory. They inherit PATH, HOME and TMPDIR. Set `SLOPWORKS_BUILDER_KEY` through your secret manager if your adapter needs a credential. Never put secrets in project files. See [the adapter test](../tests/builder.test.ts) for a working example and [the cloud guide](../cloud/README.md) for hosted jobs.

## Local data

Existing Frame installations keep their review history, Git references, browser preferences and project settings. Slopworks also reads `.frame/project.yaml`, `FRAME_DATA` and the old `.frame-local` data directory. New names take precedence.

## Connect a project

Use a trusted local Git checkout on a branch with no uncommitted changes. Commit a file named `.slopworks/project.yaml` in that repo. For example, for a portfolio with two files in its root, use the following configuration.

```yaml
name: Portfolio
entry: index.html
editable:
  - index.html
  - style.css
visible:
  - h1
  - nav
```

Open **Projects → Connect project** and enter its absolute path. Commit future config edits and use **Reload settings** after resolving pending reviews. List only existing regular files. Paths are relative to the repository root. Keep editable sources under 90,000 characters in total. The first element matching each selector must be visible on both desktop and mobile before and after the edit.

Slopworks supplies the editable file contents, runner configuration (including command arguments and form values), selectors, objective, required phrase and revision feedback to your agent. Marked redirects also send the full After screenshot for that device. Only allow files you can send to the provider. Keep secrets out of the input. The objective becomes the commit message. Review the diff before approving changes.

### Choose a runner

Omit `runner` for static HTML and CSS sites. This disables JavaScript and captures desktop and mobile screenshots. Add a `runner` block for recordings. The links below open complete project configurations.

| Example | What runs | What you see |
| --- | --- | --- |
| [Trail report](../examples/cli/.slopworks/project.yaml) | `kind: cli` runs `command` once per commit. Both invocations must succeed and produce different output. | A terminal replay of combined stdout and stderr, with a still of the first screen. The replay scrolls through up to 16 screens. It does not preserve output timing or accept input. |
| [Trail log](../examples/browser/.slopworks/project.yaml) | `kind: browser` enables JavaScript and runs the same steps on desktop and mobile. | A form submission at 1280 × 580 and 390 × 844. |
| [Relay](../examples/game/.slopworks/project.yaml) | `kind: game` opens two tabs in one context. Each receives the configured `seed` and its own `role` as query parameters. | Separate 1280 × 580 host and guest views of a signal exchange over BroadcastChannel. |

Browser and game steps run in order. Use `click` or `visible` with a selector, `fill` with a selector and a separate `value`, `press` with a key, or `text` with a visible phrase. Specify up to 32 steps that can succeed on **both** commits. Use the objective’s optional required phrase for a candidate-only assertion. Each game step needs a `role` of `host` or `guest`, including at least one text or visibility assertion per player. Each tab must expose its actual seed and role on one element, for example `<main data-seed="517" data-role="guest">`.

Runners can specify optional `setup` and `check` commands. Each runs once per commit, in that order, before the scenario. Pass each command as an argument list such as `check: [node, --check, report.mjs]`. Slopworks invokes Node using its own executable or resolves other executable names under `/usr/bin`. It supplies no shell, interactive input, network access or inherited credentials. Each command is limited to 30 seconds and 64 KiB of output.

Use self-contained projects with tracked dependencies. Runners copy tracked regular files from each commit to a separate temporary directory, up to 5,000 files and 128 MiB including Git export metadata. They omit the Git directory and untracked files and reject symlinks and submodules. Browser apps load local assets from those copies. There is no app server, dependency installation or external API. Recordings are silent WebM files.

## How a run works

1. The local Hono service pins the branch, base commit and project settings. React renders the feed from its state.
2. Slopworks runs the configured builder in a temporary directory and requests structured file replacements. Slopworks validates paths against the editable list, writes a private Git index and records the candidate under `refs/slopworks/<run-id>`. The builder receives no merge tool from Slopworks.
3. The verifier runs the project contract against both commits and captures evidence with Playwright in fresh Chromium contexts. Web projects must pass visibility and overflow checks and change at least one final screenshot. A transient change that disappears before the final screenshot will fail this check. CLI projects compare output instead.
4. Approval requires the original branch, a clean checkout, the original base and the exact verified candidate. A fast-forward updates local files. The local runner never pushes or deploys. If the branch moved, reject the stale change and start again.

Only connect trusted repositories and review commands before starting work. Project commands and browser scenarios can execute proposed code before approval. Commands use sandbox-exec on macOS or Bubblewrap on Linux. Keep the single-user loopback server private. Passing checks establish only what the configured scenario covers. Review the diff for data handling, security, performance and other behavior outside the recording.

## Development

The UI uses React, Tailwind CSS 4 and [shadcn/ui](https://ui.shadcn.com/). Shared controls live in `src/components/ui`, with theme tokens in `src/style.css` and Tailwind mappings in `src/app.css`. The client build includes [third-party notices](../public/third-party-notices.txt) and generates `dependency-licenses.md` for bundled dependencies.

- `pnpm verify` runs TypeScript checks, a frontend build, a Worker dry run and integration tests with local D1, R2, temporary Git repositories and Chromium. Tests substitute a deterministic builder and use no account.
- `pnpm dev` builds the frontend once, then starts the server. Restart after changes. `pnpm start` reuses an existing build.
- The default port is 4317. Set `PORT` or `SLOPWORKS_DATA` to choose another port or data directory. Use a separate data directory for each instance.
- The ignored data directory stores local JSON state, screenshots, recordings, diffs and the sample repo. Keep it private. Old review refs and artifacts are retained. For a fresh demo use a new data directory.
- See [PLAN.md](../PLAN.md) for what comes next.
