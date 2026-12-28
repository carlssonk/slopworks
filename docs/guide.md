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

## Try Studio

Run `pnpm cloud:demo --studio` and open the [local cloud preview](http://127.0.0.1:4320) once recording finishes. The preview uses a disposable Trail log repository and scripted agents. Open **Studio · Corrected once** to see why Scout flagged the first version and how Mika changed it. Restart the preview to reset the example.

For your own browser project, choose **New objective → Studio**. Use a planning-capable local builder or [configure a hosted connection](../cloud/personal.md#studio-for-browser-projects). Leave visual review off or use the builder’s connection. Solo is the default.

Atlas writes a brief, Mika makes the change and Scout independently checks the diff against the goal. Studio waits for passing checks and all enabled reviews before showing one card. Functional, code and eligible visual findings share one correction. Check the card for any remaining concerns and **Activity** for individual assignments.

### Customize your team

In **Agents → Studio team**, choose a teammate. Edit the display name, specialty, role instructions and connection. Choose a shape, palette, eyes and accessory to change the avatar. Open **Instructions and allowed inputs** to preview the role guidance. **Reset to defaults** restores the starting profile in the editor. Choose **Save profile** to apply it.

**Use default** follows the builder setting in Agents. You can also select a specific subscription on the same runner. The implementation connection plans the demo. Optional image review stays on the separately configured visual connection. In **New objective**, expand each teammate to check what goes to each provider before starting. Profiles never change file access, checks or approval rights. Keep secrets out of the text.

The roster shows who is working or blocked. Select the faces on a review to see the saved team, responsibilities and connections. **Activity** shows individual assignments. New objectives, redirects and **Edit & retry** use the current team. Queued work, unedited retries, re-recordings and branch refreshes keep the original team. Profiles live in Slopworks settings outside the project repository.

## Parallel execution

1. Under **Agents**, choose **Parallel jobs** locally or **Parallel jobs across projects** in the cloud and save. Start with two if you want to compare independent results. The default is one, with a maximum of three.
2. Submit an objective for each project. Additional projects wait in order when capacity is full. A project with a run or an open review stays locked to that objective. You can still redirect the review.
3. Select a project in the sidebar to focus on its progress or use the full feed. **Cancel** removes a queued request. **Stop** interrupts an active build. Each project has its own evidence and approval.

Increasing the limit starts eligible work immediately. Lowering it lets active jobs finish. The timer excludes queue time. A branch change while waiting invalidates the run. Quitting the local server interrupts local work, including queued runs.

In the cloud, queued work persists in D1. Approved publications go first and can be withdrawn until publishing starts. A personal runner may have fewer slots than the cloud limit. [Runner capacity](../cloud/personal.md#capacity-and-cost) explains how to adjust it.

## Compare alternatives with Explore

1. For parallel builds, set **Agents → Parallel jobs** to **2** or **3** and save. Choose **New objective** → **Explore** on a local static site or a local browser project with editable files and a planning connection. Enter a goal and any required visible text.
2. Write two directions or choose **Suggest approaches**. Atlas uses the lead profile and connection shown in the form. One request sends the objective, project settings, saved preferences, permitted guidance and editable files to that connection. Each suggestion includes a trade-off and something to look for in the result. For example, improve visibility in heavy rain by changing how water clears in one version and adjusting the scene lighting in the other.
3. Edit either direction. **Suggest again** makes another call and keeps your own edits. Choose **Use suggestion** to replace a manual entry. Changing the goal or required text clears generated suggestions. **Cancel suggestions** stops a pending request. Planning uses one free slot and starts no builds.
4. Choose a builder for each approach. Keep the configured connection for both or pick a local Codex or Claude Code subscription. A custom adapter uses two separate sessions on that adapter. Each builder receives the shared objective, allowed files and its own direction. Browser projects use the configured agent for shared acceptance criteria and each builder for its own demo.
5. Select **Build alternatives**. Each attempt starts from the same commit and uses one slot through verification. If only one slot is free, the second waits until a slot opens or the first finishes. Both share one time limit and at most one automatic code correction. You can raise capacity while a build is running. **Stop** interrupts both attempts and keeps any verified result.
6. Compare A and B on the same device. **Original** shows the baseline. For recordings, **Replay both** restarts both videos. The shuffled labels stay fixed across reloads. **Reveal approaches** shows the builders, directions and any errors. If one fails, you can retry it while keeping the verified version.
7. Open **Review A** or **Review B** to inspect checks and the diff. **Compare alternatives** takes you back. **Redirect** uses the current default builder, starts from that version and keeps the comparison in revision history. **Approve** merges only the selected commit after confirmation. **Keep original** rejects both without changing your branch.

## Divide one objective with Split

1. Choose **New objective → Split** for a local browser project with editable files and a Studio planning connection. Use **Agents → Parallel jobs** to allow two slots. With one slot, builders take turns.
2. Enter a goal that needs both parts to work together. For example, “Add a rain toggle that changes the scene and stays on after a reload.” Use the Studio builder for both sessions or choose local Codex or Claude Code subscriptions separately. A configured adapter handles both sessions itself.
3. Choose **Start split**. Atlas uses the permitted sources to assign files, describe the interface, identify the integrator and specify end-to-end checks. If Atlas cannot find a safe division, **Try Solo** opens the same objective for you to confirm.
4. Open **Activity** for the assignments, ownership, shared interface and progress. Independent builders work from the same commit. A dependency or shared file makes the second builder wait and gives it the first contribution as read-only context. **Retry failed part** keeps completed work when the branch and settings still match. **Edit & retry** starts a fresh plan.
5. The team has one correction across conflict resolution and all checks. The integrator handles conflicts. For a failed check or review, the builder responsible for the first reported file gets the correction. Shared or unclear ownership goes to the integrator. The combined commit goes through project checks, the browser demo and Scout review again. Unresolved problems block delivery.
6. Only the combined change appears in the review feed. Open the **Split** summary to inspect the plan, findings and checks. **Approve** merges that exact commit. **Redirect** starts a Studio revision with one builder working from the integrated result.

For a [scripted demo](../tests/split-demo.ts), run `pnpm build` and `pnpm exec tsx tests/split-demo.ts`, then open [North Coast](http://127.0.0.1:4330/). Use the rain objective above. The scripted renderer initially misunderstands the saved value. Watch the browser check catch it and the second builder correct it. This demo uses a disposable repository and makes no provider requests. Restart it for a fresh project.

## Start an Autonomy session

Open **Agents → Autonomy** or **Activity → Autonomy** on the local runner. Nothing runs until you submit a plan. The first version uses Solo on local browser projects. Select a Codex or Claude Code subscription in Agents, or use the configured local adapter. A plan uses the same connection for discovery, implementation and demo planning. There is no automatic switch to another billing method.

1. Write a standing goal, such as “Find small usability issues in the controls. Keep the existing visual style.” Add any areas to avoid. These are instructions to the agent. For an enforced boundary, select each project and uncheck files the agent must leave alone. The plan pins the branch and project settings.
2. Choose optional context. You can include repository guidance, confirmed preferences, previous decisions and failed run diagnostics. Diagnostics and feedback can contain excerpts from earlier work. The workflow always uses project instructions, check settings, selected sources, proposed changes and observations of the rendered UI. Verification runs the configured project checks and a desktop and mobile demo. Autonomous sessions skip optional visual review.
3. Choose **Start now** for a single attempt. **When a slot opens** waits within this session’s time budget. **Once** and **Daily** use the browser’s time zone, saved with the plan. Set the first start in the future. The end of each window is its start plus the minute limit. Waiting uses that budget. The local server must be running and the computer awake. A missed window expires. A session interrupted by a restart stays in history. External adapter plans pause on restart.
4. Set limits per session. A discovery call can return up to five ideas. One successful change normally uses three calls including discovery, implementation and demo planning. Demo replanning and code repair both spend retry and call budgets. Minutes apply across selected projects and the usual per-run timeout still applies. The open-review limit counts all projects. Calls are reserved before dispatch, including failed attempts. Subscription and adapter costs are unavailable.
5. The runner works through the projects in order. It checks each idea against the selected sources, filters duplicates and ranks by impact, confidence, risk and effort. Only a source match with high confidence, low risk and at least medium impact can start work. These ratings come from the agent. A project can produce at most one candidate and stays reserved through review. A session may end with suggestions only.
6. In **Autonomy**, inspect the session’s evidence, checks, usage and stopping reason. **Dismiss idea** keeps a suggestion out of later selection. **View change** opens the normal review with **Approve**, **Redirect** and **Reject**. Approval is always manual. **Pause** suspends future starts. **Stop** interrupts the current session and disables future starts for that plan. Completed reviews stay available. **Use again** copies the goal and limits into a new form for you to confirm.

To try the [scripted demo](../tests/autonomy-demo.ts), run `pnpm build`, then `pnpm exec tsx tests/autonomy-demo.ts`. Open [North Coast](http://127.0.0.1:4332/), use the goal above, select the project with both files checked and choose **Start session**. The scripted agent checks for a seeded defect. Git and the browser verifier run locally. Restart the demo for a fresh project.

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
- **Activity** retains past outcomes, changes and feedback. **Agents** controls the time limit. Local and hosted modes support up to three slots. Local Explore and Split can use two slots for one objective.

## Recover a failed run

- Choose **Retry** in the feed or Activity. Slopworks starts a separate attempt and keeps the original error. It reuses accepted criteria when available. **Retry verification** checks the saved commit again and can request a new demo plan. Solo skips code edits. Studio can still use an unspent correction. Older failures without saved work start from the objective.
- **Edit & retry** opens the original objective and required text. Submitting starts a fresh build with current settings. A failed redirect keeps its feedback and attachment while the original review remains open.
- **Dismiss** hides that warning across devices. The attempt stays in Activity and a later failure gets its own warning.
- **Retry publication** checks GitHub first. If the reviewed commit is already on the branch, Slopworks records success. It only pushes if the branch still points to the reviewed base.

## Browser demos

For browser objectives, **Before** plays the saved project scenario. **After** repeats it, takes the matched screenshot, then demonstrates the requested change on desktop and mobile. Open **Checks** for the feature results, exact demo steps and regression checks. For an older pending browser review, choose **Record feature demo** to verify the same commit in a new revision. If recording fails, the original stays open.

Slopworks asks the selected agent for acceptance criteria before implementation. A separate call uses those criteria, the objective, the diff and a summary of the rendered page to plan a short demonstration. Playwright runs a limited set of actions and assertions. Each interaction must change an observed result. A separate preservation check can use `unchangedDuring` to name the test that changes in the same action. For example, clicking the star on one hike must mark it, while a second named hike must show the expected star state both before and after the click. A button that does nothing cannot pass this check.

The project scenario always runs on both screen sizes. Demo requirements also apply to both by default. A requirement for a desktop shortcut can be marked **desktop only** before implementation. Its assertions then run on desktop, while shared checks like updating the footer still run on both. Open **Checks** to see which requirements apply to one screen size.

For a clipboard requirement, Slopworks simulates a text write and checks the full expected value, including spaces, case and line breaks. Expand **Demo steps** to inspect the expected string. A “Copied” message alone cannot pass this check. A separate fallback requirement simulates permission denial and checks the text offered through a manual prompt or a legacy copy command. These checks use an isolated browser and do not test your operating system clipboard.

Some changes only appear after an interaction, such as saving entries across a reload. When both starting screenshots match and all applicable checks pass, Slopworks replays the interactive steps on a fresh copy of the original commit. **Checks** lists the screen size, demo step and requirement where the original missed a result that the change produced. The **Before** recording still shows the original project scenario.

At least one screen size must show a new result in the browser’s accessibility tree or the captured clipboard output at that step. A missing action target, an interaction that already works, or a renamed selector with the same output cannot demonstrate the change. Visual-only work still needs a screenshot difference. The extra replay runs within the existing time limit without another agent call.

Budget two extra agent calls per browser objective. Slopworks can request one corrected plan for an invalid response, a selector problem or a missing demonstration and one code repair for a failed candidate, within the original time limit. Re-recording never requests edits. A branch update replays any saved demo without a model call. Scripted samples, static captures, CLI and game scenarios retain their existing checks.

## Visual review

Under **Agents → Visual reviewer**, select an image-capable agent and save. This is off by default. Choose a different agent from the builder or use the same one in a fresh session. Hosted installations support paired runners and Claude Code Cloud. Local installations support Codex, Claude Code and the configured adapter.

After functional checks pass, Slopworks requests a visual review for each new site, browser or game revision. Branch updates, CLI runs and scripted samples skip it. The reviewer gets the objective, criteria, current feedback and a labeled image of both versions. Recorded projects add four timestamped frames per After recording, favoring the first and last demo actions. The reviewer gets no repository or publishing access from this task.

Open **Checks** for the objective, visual regressions, design and evidence findings. Concerns appear first. **Unclear** means the available pixels were inconclusive. Brief interactions may fall between samples. **Visuals unrated** means no usable response was available, including when the reviewer could not read the image ID or exceeded three minutes. In Solo, you can decide while the reviewer is working. Only you can approve publication.

**Visual corrections** defaults to **Report only**. Select **Repair clear defects once** and save to enable it for new work. A reviewer can flag new clipping, overlap, overflow or unreadable text in an After screenshot. Subjective preferences, uncertain findings and gaps in a recording stay advisory.

A qualifying concern can use one extra build and visual review. The builder receives the matching screenshot and the defect type and location. Slopworks reruns the original checks and demo, captures fresh evidence and asks the reviewer to check again. Compare revisions in the card. A remaining concern never starts another repair.

In Solo, deciding before the finding arrives skips the repair. While a repair runs, use **Stop** to return to the original review. If the build or functional checks fail, the original stays open. Re-recording, branch updates and Solo verification-only retries never start automatic edits.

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
