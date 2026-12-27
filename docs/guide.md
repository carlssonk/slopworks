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

## Parallel execution

1. Under **Agents**, choose **Parallel jobs across projects** and save. Start with two if you want to compare independent results. The default is one, with a maximum of three.
2. Submit an objective for each project. Additional projects wait in order when capacity is full. A project with a run or an open review stays locked to that objective. You can still redirect the review.
3. Select a project in the sidebar to focus on its progress or use the full feed. **Cancel** removes a queued request. **Stop** interrupts an active build. Each project has its own evidence and approval.

Increasing the limit starts eligible work immediately. Lowering it lets active jobs finish. The timer excludes queue time. A branch change while waiting invalidates the run. Quitting the local server interrupts local work, including queued runs.

In the cloud, queued work persists in D1. Approved publications go first and can be withdrawn until publishing starts. A personal runner may have fewer slots than the cloud limit. [Runner capacity](../cloud/personal.md#capacity-and-cost) explains how to adjust it.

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
- **Activity** retains past outcomes, changes and feedback. **Agents** controls the time limit. Local mode has one builder slot. Hosted mode supports up to three concurrent projects.

## Recover a failed run

- Choose **Retry** in the feed or Activity. Slopworks starts a separate attempt and keeps the original error. It reuses accepted criteria when available. **Retry verification** checks the saved commit again and can request a new demo plan without asking for code edits. Older failures without saved work start from the objective.
- **Edit & retry** opens the original objective and required text. Submitting starts a fresh build with current settings. A failed redirect keeps its feedback and attachment while the original review remains open.
- **Dismiss** hides that warning across devices. The attempt stays in Activity and a later failure gets its own warning.
- **Retry publication** checks GitHub first. If the reviewed commit is already on the branch, Slopworks records success. It only pushes if the branch still points to the reviewed base.

## Browser demos

For browser objectives, **Before** plays the saved project scenario. **After** repeats it, takes the matched screenshot, then demonstrates the requested change on desktop and mobile. Open **Checks** for the feature results, exact demo steps and regression checks. For an older pending browser review, choose **Record feature demo** to verify the same commit in a new revision. If recording fails, the original stays open.

Slopworks asks the selected agent for acceptance criteria before implementation. A separate call uses those criteria, the objective, the diff and a summary of the rendered page to plan a short demonstration. Playwright runs a limited set of actions and assertions. Each interaction must change an observed result. A separate preservation check can use `unchangedDuring` to name the test that changes in the same action. For example, clicking the star on one hike must mark it, while a second named hike must show the expected star state both before and after the click. A button that does nothing cannot pass this check.

Budget two extra agent calls per browser objective. Slopworks can request one corrected plan for an invalid response, a selector problem or a missing demonstration and one code repair for a failed candidate, within the original time limit. Re-recording never requests edits. A branch update replays any saved demo without a model call. Scripted samples, static captures, CLI and game scenarios retain their existing checks.

## Visual review

Under **Agents → Visual reviewer**, select an image-capable agent and save. This is off by default. Choose a different agent from the builder or use the same one in a fresh session. Hosted installations support paired runners and Claude Code Cloud. Local installations support Codex, Claude Code and the configured adapter.

After functional checks pass, Slopworks requests a visual review for each new site, browser or game revision. Branch updates, CLI runs and scripted samples skip it. The reviewer gets the objective, criteria, current feedback and a labeled image of both versions. Recorded projects add four timestamped frames per After recording, favoring the first and last demo actions. The reviewer gets no repository or publishing access from this task.

Open **Checks** for the objective, visual regressions, design and evidence findings. Concerns appear first. **Unclear** means the available pixels were inconclusive. Brief interactions may fall between samples. **Visuals unrated** means no usable response was available, including when the reviewer could not read the image ID or exceeded three minutes. You can decide while the reviewer is working. Only you can approve publication.

**Visual corrections** defaults to **Report only**. Select **Repair clear defects once** and save to enable it for new work. A reviewer can flag new clipping, overlap, overflow or unreadable text in an After screenshot. Subjective preferences, uncertain findings and gaps in a recording stay advisory.

A qualifying concern can use one extra build and visual review. The builder receives the matching screenshot and the defect type and location. Slopworks reruns the original checks and demo, captures fresh evidence and asks the reviewer to check again. Compare revisions in the card. A remaining concern never starts another repair.

Deciding before the finding arrives skips the repair. While a repair runs, use **Stop** to return to the original review. If the build or functional checks fail, the original stays open. Re-recording, branch updates and verification-only retries never start automatic edits.

## Visual preferences

Open **Projects → Visual preferences** for a site, browser app or game. Add a preference directly or review a suggestion from Activity. After a decision, **Remember…** opens the same editor when the suggestion is available. You can also use **Activity → Remember a preference** later.

Slopworks uses your approved objectives, redirect feedback and rejection reasons as starting points. Repeated wording appears first with a count. Suggestions come from your history without an extra model call. Dismiss an example to hide it while keeping the original review.

Rewrite a one-time request as a reusable design choice. For example, turn “The mobile controls take up too much space” into “Keep the mobile toolbar on one row.” Select **Save preference** to confirm. Each project can have up to 12 preferences of 240 characters each. Edit or remove them at any time.

New objectives and redirects send the saved text to the builder and optional visual reviewer. Your current request takes priority. Preferences guide design and never change permissions or functional checks. Automatic repairs, re-recordings and unedited retries keep the original preferences. See **Checks → Preferences used** for the exact text on a revision. Removing a preference leaves that history intact.

Preferences live in Slopworks alongside project settings. They stay separate across projects and survive disconnecting and reconnecting the same repository.

## Choose a coding agent

Demos use scripted edits. Open **Agents** to select a builder for new objectives and redirects. A time limit does not cap spending.

- **Subscription** — Sign in through [Codex](https://learn.chatgpt.com/docs/non-interactive-mode) with ChatGPT or [Claude Code](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) with your own plan. Run `pnpm runner status` to check detection. Select the corresponding subscription in Agents and save. This requires a recognized login and never falls back to an API key. Provider limits and extra usage settings still apply.
- **Current CLI login** — The local default uses the saved Codex login, which can be a subscription or a metered API key.
- **Hosted feed** — [Pair a Mac or VPS](../cloud/personal.md) to use the same subscriptions remotely.
- **Custom adapter** — Set `SLOPWORKS_BUILDER` to an executable that speaks the protocol below. You can wrap a CLI, a hosted model, or a local model. Slopworks runs the file directly without a shell or arguments.

```sh
SLOPWORKS_BUILDER=/absolute/path/to/adapter pnpm dev
```

On browser projects the adapter also receives planning prompts. The schema limits those replies to a virtual `verification.json` file whose content is the JSON array requested in the prompt. Slopworks validates the array and keeps it outside the repository.

The adapter reads one JSON object from standard input. The `prompt` string contains the instructions, objective, editable sources and feedback. The `schema` object describes the expected response and allowed paths. An optional `imagePath` points to a local PNG for visual feedback. Read the file while the adapter is running.

Write a single JSON object to standard output and exit with code zero. Include complete replacement text for each changed file. Each path may appear once. Output is capped at 4 MiB. For example, an adapter could return this edit for a project that allows `style.css`.

```json
{ "edits": [{ "path": "style.css", "content": "body { color: navy; }" }] }
```

Choose only trusted executables. Custom adapters run with your OS permissions in a temporary working directory. They inherit PATH, HOME and TMPDIR. Set `SLOPWORKS_BUILDER_KEY` through your secret manager if your adapter needs a credential. Never put secrets in project files. See [the adapter test](../tests/builder.test.ts) for a working example and [the cloud guide](../cloud/README.md) for hosted jobs.

## Connect a project

1. Open **Projects → Connect project**. Enter the absolute path of a clean local Git checkout or search for a GitHub repository by owner or name. If your GitHub App access changes, choose **Refresh**. Choose **Inspect project**.
2. Slopworks scans committed files, HTML, and package metadata to suggest a name, entry point, editable files and proof type. Inspecting runs no commands and makes no model calls. No Slopworks files are required in the repository.
3. In **Custom instructions**, describe the conventions and outcomes you care about. Under **Files and permissions**, choose what the agent may edit and which root guidance files it may read. Keep secrets out of the selected files and instructions.
4. Review **Verification checks**. With local Codex, Claude Code or a paired runner, **Suggest checks** asks the agent for a draft based on your instructions, file names and excerpts from the selected guidance, package manifest and entry file. This consumes model usage. Inspect commands and assertions before saving.
5. Choose **Connect project**, then **New objective**. Change the profile later in **Projects → Edit settings**. Resetting the draft uses the latest scan and retains your instructions. Settings are locked during a job or pending review.

Choose **Projects → Disconnect** once any runs or pending reviews are resolved. Slopworks hides the project from new objectives and keeps past reviews in **Activity**. Reconnecting opens the saved settings for review. Disconnecting leaves GitHub permissions and repository files unchanged.

Slopworks stores profiles in its own local state or hosted D1. By default, the builder receives your instructions, the verification settings, up to 12 editable files (90,000 serialized characters total), and up to 8,000 characters per selected `AGENTS.md`, `CLAUDE.md` or `README.md` from the pinned commit. Guidance is read-only. Adding a file to Git does not give the agent permission to edit it. If a selected file moves, review the profile again.

For a trusted hosted project, [Claude Code Cloud repository access](../cloud/personal.md#repository-access-for-claude) lets the builder explore a filtered snapshot, run the app, and add, rename or delete text files. Enable it per project under **Files and permissions**. The builder’s self-reported test notes appear in **Checks** alongside the independent verification results.

Instructions guide the builder. Saved checks enforce behavior on **both** versions. Use the objective’s required text field for a candidate-only requirement. Marked redirects send the full After screenshot for that device. The objective becomes the commit message.

### Choose a proof type

| Type                                | Verification and evidence                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| Static site                         | HTML and CSS only. JavaScript is disabled. Compare desktop and mobile screenshots.                |
| [Browser app](../examples/browser)  | JavaScript runs on local assets. Record the same steps on desktop and mobile.                     |
| [Terminal](../examples/cli)         | Run a command on both commits. Compare successful, changed output in a terminal replay and still. |
| [Two-player game](../examples/game) | Run host and guest tabs with the same seed. Record both perspectives.                             |

Browser steps support clicking, filling, pressing keys and checking visible selectors or text. Prefer unique selectors such as `form button[type="submit"]`. Game steps need a player and at least one assertion per role. Each tab must expose its actual seed and role on one element, for example `<main data-seed="517" data-role="guest">`.

By default, optional setup and check commands run in that order on each commit. Enter a command such as `node --check report.mjs`, with double quotes around arguments containing spaces. Slopworks invokes Node using its own executable or resolves other executable names under `/usr/bin`. There is no shell expansion, interactive input, network access or inherited credentials. Each command is limited to 30 seconds and 64 KiB of output.

For offline verification, use self-contained projects with tracked dependencies. Runners copy tracked regular files from each commit to a separate temporary directory, up to 5,000 files and 128 MiB including Git export metadata. They omit the Git directory and untracked files and reject symlinks and submodules. Browser apps load local assets from those copies. This default mode runs without an app server or dependency installation. Recordings are silent WebM files.

### Build and serve in Cloudflare

On a Cloudflare Containers deployment, choose **Projects → Edit settings → Verification checks → Build and serve in Cloudflare** for a browser app or two-player game. Use trusted projects only. This setting is independent of the builder and is off by default.

For a migration from plain HTML to React and Vite, leave both command fields blank. Keep the port at `4173` and page path at `/`. The existing version can serve its original HTML. The new version should commit a root `package.json`, one npm or pnpm lockfile and a build script producing `dist/index.html`. Enable [repository access](../cloud/personal.md#repository-access-for-claude) if Claude needs to add those files.

Slopworks creates a fresh app container for each revision and repeats the following steps for a repair.

1. Extract the filtered tracked snapshot. For projects with dependencies, run `npm ci` or `pnpm install --frozen-lockfile`. Only public npm package archives are available. Install lifecycle scripts are disabled.
2. Run optional setup, the configured build command or detected build script, then the optional check command. Each command has up to three minutes within the overall job deadline.
3. Start the configured server. With no override, Slopworks first looks for a built `index.html` in `dist`, `build` or `out`, then a `start` or `preview` script. A plain site with no build can use its HTML entry.
4. Wait up to 45 seconds for a successful response on the selected path. Playwright runs the saved scenario and records the result. Inspect the install, build and server results under **Checks**.

For a custom server, enter a command such as `node server.mjs`, set the port it listens on and choose a page path such as `/hikes`. Slopworks sets `HOST=127.0.0.1` and `PORT`. For an app with no HTML entry, select a tracked source such as `package.json` as the entry. Both versions use the same settings. Use a production server or a static build. Same-origin HTTP requests are supported. External APIs, external assets, WebSockets and private registries are unavailable.

## When the branch changes

Open **Approve** or **Redirect**. If the branch has moved, **Update review** creates a new revision from the current branch tip and the saved edits. It reruns the same checks and captures fresh evidence without a model call. The original remains in revision history. Review the new comparison and approve it separately.

If the edits conflict or verification fails, the original review stays open. Check **Activity** for the failure. You can resolve the conflict on the branch and retry, or reject the review and start a new objective. An update never publishes a commit.

## How a run works

1. The local Hono service pins the branch, base commit and project settings. React renders the feed from its state.
2. Slopworks runs the configured builder in a temporary directory and requests structured file replacements. Slopworks validates paths against the editable list, writes a private Git index and records the candidate under `refs/slopworks/<run-id>`. The builder receives no merge tool from Slopworks.
3. The verifier runs the saved checks against both commits and captures evidence with Playwright in fresh Chromium contexts. Web projects must pass visibility and overflow checks and change at least one final screenshot. A transient change that disappears before the final screenshot will fail this check. CLI projects compare output instead.
4. Approval requires the original branch, a clean checkout, the original base and the exact verified candidate. A fast-forward updates local files. The local runner never pushes or deploys. If the branch moved, use **Update review** to reapply the edits and verify them against its latest commit.

Only connect trusted repositories and review commands before starting work. Project commands and browser scenarios can execute proposed code before approval. Offline commands use sandbox-exec on macOS or Bubblewrap on Linux. The Cloudflare app server runs in a separate container. Keep the single-user loopback server private. Passing checks establish only what the saved scenario and any feature assertions cover. Review the diff for data handling, security, performance and other behavior outside the recording.

## Development

The UI uses React, Tailwind CSS 4 and [shadcn/ui](https://ui.shadcn.com/). Shared controls live in `src/components/ui`, with theme tokens in `src/style.css` and Tailwind mappings in `src/app.css`. The client build includes [third-party notices](../public/third-party-notices.txt) and generates `dependency-licenses.md` for bundled dependencies.

- `pnpm verify` runs TypeScript checks, a frontend build, a Worker dry run and integration tests with local D1, R2, temporary Git repositories and Chromium. Tests substitute a deterministic builder and use no account.
- `pnpm dev` builds the frontend once, then starts the server. Restart after changes. `pnpm start` reuses an existing build.
- The default port is 4317. Set `PORT` or `SLOPWORKS_DATA` to choose another port or data directory. Use a separate data directory for each instance.
- The ignored data directory stores local JSON state, screenshots, recordings, diffs and the sample repo. Keep it private. Old review refs and artifacts are retained. For a fresh demo use a new data directory.
- See [PLAN.md](../PLAN.md) for what comes next.
