# Using Slopworks

## Run locally

Use Node 24, pnpm 10, Git and macOS or Linux. Run these commands in the repository root.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

Open [Slopworks](http://127.0.0.1:4317). The first launch initializes a separate Git repo for the fictional Fjord site, applies a bundled stylesheet as a candidate and captures four screenshots. The sample uses no model calls. The landscape is an original AI-generated image.

Run `pnpm demo` to open a separate [recording demo](http://127.0.0.1:4318) with a trail report, a hike log and a two-player game. Its first launch creates three Git repos in `.slopworks-demo` and verifies bundled changes without calling a model. Reviews persist between launches. Approvals change only the selected demo checkout. New tasks and redirects use your configured agent. On Linux, install Bubblewrap at `/usr/bin/bwrap` with user namespaces enabled for commands, the demo and the full test suite.

If the local runner stops unexpectedly, restart it with `pnpm start`. Slopworks recovers a stale PID file automatically. Only one runner can use a data directory at a time. Open **Activity** to review interrupted tasks.

## Choose a project

Use the project switcher above the feed on mobile or in the sidebar on desktop. Choose **All projects** for a combined Review feed, Runs, Scheduled, Ideas and Insights. Choose one project to focus those views on its work. The numbers in the switcher count changes awaiting review.

Each tab remembers its selection across reloads. New visits use the last choice saved in this browser. With multiple connected projects and no saved choice, Slopworks opens **All projects**. You can also use this view to find history from disconnected projects.

**New task** opens directly for the selected project. In **All projects**, choose a project for the task first. Starting work leaves the switcher on **All projects**. To change one project's settings from this view, open **Projects → Edit settings**.

## Work across repositories

A project owns the outcome, goals, principles, constraints, memory and review history. A repository owns its branch, file access and runtime checks.

1. [Connect the first repository](#connect-a-project) and give the project a name, such as “Shop”.
2. On **Projects**, select the repository count on the Shop card. Choose **Add repository**, inspect the API repository and review its permissions. Set **Read only** for sources the builder may consult but must leave unchanged. Keep at least one repository writable. To move a repository from a standalone project, disconnect that project first. Its existing reviews stay with the original project.
3. Use the settings icon for an individual repository to change files or runtime commands. Use **Edit settings** on the project card for shared goals and constraints. Move repositories up to choose the publication order. For example, put a backwards-compatible API change before the web client that uses it.
4. Open **New task**. All repositories are selected initially. Expand the selection to exclude an unrelated repository from this run. Names such as `web/index.html` and `api/index.html` distinguish files with identical paths. A native builder can inspect each selected checkout. File-based builders receive a bounded selection of sources. Naming a relevant file in the request helps prioritize it.
5. Inspect **View diff** for each affected repository and **Checks** for the results. The feed shows one preview, labeled with the repository. Slopworks pins every selected branch, including read-only sources, and checks each changed repository. A successful check in each repository alone cannot show that their interfaces still agree.

For a shared contract test, open the repository count and expand **Integration check**. Enter a command such as `node web/check-api.js`. Its working directory contains the repository folders shown in settings. Slopworks runs it offline on separate sets of tracked snapshots, first on the originals and then on the combined proposal. The command can read all tracked files in those copies. Only enable trusted code. With this check, a backend command can succeed silently when its effect is verified by the shared test. This check requires every repository on each run. Recheck folder names after changing membership.

**Approval is sequential.** Slopworks checks the branches before applying the first commit. A later branch can still refuse a push. Applied commits stay in place. Resolve the cause and choose **Finish publication** to retry the remaining steps. If a branch moves before publication begins, open **Approve → Update review** to reapply the changes and rerun checks. If a branch already contains the same edits under a different commit, Slopworks leaves it unchanged and verifies the remaining changes. You still decide on the new review.

Explore and Autopilot inherit the project selection. Changing membership or permissions invalidates the plan’s saved scope. Create a new plan after reviewing the updated settings. You can attach written evidence to linked tasks. Planning chat, preview attachments, re-recording and saving a new regression from a review currently require a single repository in either environment.

## Start with an outcome

Choose **New task → Direct**, confirm the project and describe the outcome. Include anything that must stay true. For example, “Fix logging a second hike. Both entries should remain visible after reload.” Choose **Start task**. Slopworks uses the current project settings, selects relevant approved files, checks one candidate and shows the evidence for your decision.

On a single-repository project, **Talk through a change** lets you ask questions before you start. It works with local and managed builders, paired runners and tested Claude Code Cloud connections. A file-based connection can discuss the supplied source excerpts. A checkout-capable connection can also run project tools. In **Direct**, your first message appears in the task preview as you type. Choose **Start task** to submit it immediately without a planning call. Press Enter or click the arrow to send it to chat instead. Shift+Enter adds a new line. Each message starts a provider request with the current description, selected evidence and up to 12 recent exchanges. Native agents can inspect the pinned project and run tools in a fresh checkout. Each message uses one available runner slot. The chat keeps the answer and discards checkout changes. Commands can still affect other files or services accessible to the runner. Discuss options, then tell the agent what you want to change. Check the updated description, undo an unwanted revision or choose **Edit** and **Save** to change it yourself. Send or discard any unsent follow-up before you start. Starting a task hands off the description and attached evidence. The conversation stays out of the build request.

With a local Codex or Claude Code connection, the chat, the build and any feedback on the result are **one conversation**. The agent remembers what you discussed, and feedback is sent as the next message instead of a new prompt. Slopworks copies the session each time, so you can still give different feedback on an earlier result. It starts again with the full prompt if you change agent or project settings, or if the CLI has deleted the session. Acceptance criteria, challenges and visual reviews always run separately.

While a local agent works, the task card and the chat show its messages, the commands it runs and the files it reads or edits. Command output is not shown. This view is not saved and disappears when the agent finishes.

If the agent only answers or asks something, the Review feed shows its message with a **Reply** box. Your reply continues the same task. When you gave feedback on a change, that change stays open until the agent delivers a new version. A task waiting for this one keeps waiting. Dismiss the message if you have nothing to add. Hosted and paired runs still report an answer without changes as a failed run. Hosted and paired tasks don’t continue conversations yet.

Reopen **New task** to resume your draft in the same browser, project configuration and builder. The browser saves the conversation, description and unsent message. Reattach evidence and review scheduling before starting. The **…** button opens **More planning options**, including **Clear draft**, **Improve prompt** and **Interview me**. After submission, expand **Planning conversation** in **Activity** to read the chat on this browser.

- **Add evidence → Preview app** runs the configured checks on the pinned commit and shows desktop and mobile screenshots. Open the image to inspect it at full size. No agent is called. Check for sensitive content before selecting **Share screenshots**. This sends the same image to subsequent messages, interviews, prompt drafts and the builder for this run. If Slopworks requests an independent review, sharing also includes the verified before and after screenshots. Unsubmitted previews expire after 15 minutes or when the preview cache fills. Refresh the preview if the project or agent changes. Retries and redirects do not inherit this permission. Available for static sites and browser projects. Hosted previews use private object storage. The preview is removed on submission or expiration.
- **Add evidence** accepts up to 6,000 characters of reproduction steps, logs or crash reports. Use **Import a local crash report** to prefill the editor from a text file. Only the first 6,000 characters fit. Remove sensitive data first. The agent gets this text during refinement, verification planning, building and a requested challenge. Submitted evidence lives in run history. Retries and revisions with the same builder retain the written evidence. Editing a failed task or switching builders starts without the old report. The goal becomes the Git commit message, so review any proposed wording for private details. Direct prompts can contain up to 12,000 characters. You can shorten a longer proposal in the editor without generating it again.
- **Improve prompt** proposes an editable outcome and explains the most consequential assumption. **Use prompt** puts the wording into the draft. You decide when to start.
- **Interview me** asks up to three project-specific questions. Answer the ones that matter and select **Draft prompt**. Each request uses a provider call and a runner slot. No build starts or Git reference changes until submission.

### Automatic checks

A normal task sends your prompt to the agent as you wrote it, followed by one short paragraph on leaving the result in the checkout and not publishing it. Evidence, feedback, screenshots and saved project instructions are added when you supply them. File-based and snapshot connections also need the source or transfer limits in the prompt. The agent uses its own settings, effort and tools. Its closing message is in **Review evidence**.

After the build Slopworks runs the project’s checks and captures on both commits. **A failed check does not discard the change.** The review opens with a warning and the failure is listed again when you approve. You cannot save a check that did not pass.

Open **Extras** in **New task** to add more. Each one applies to that task and its revisions. If you usually want the same ones, choose **Use these for new tasks**. The project then starts every new task with them selected, and you can still clear them for a single task. This only fills in the form. Scheduled tasks and existing tasks are unchanged.

To see what Slopworks sends, open **Exact prompt** in **New task** and select **Show prompt**. It lists anything that is only known once the task runs, such as acceptance criteria. After the run, **Exact prompts** in **Activity** and in **Review evidence** shows the recorded text of every request, including repairs and challenges. The CLI adds its own system prompt and instruction files to that. Recorded prompts can contain your evidence. They stay in the local data folder. Both views need a local runner, and the messages from the planning chat are not recorded there.

| Extra | What it adds |
| --- | --- |
| Project guidance | Goals, principles, confirmed memory and visual preferences in the prompt. |
| Agent screenshots | A request to capture the affected scene before and after. |
| Acceptance criteria and demo | A check of the original before the build, generated criteria and a planned browser demo. |
| Automatic repair | One attempt to fix a failed demo. Turns on acceptance criteria. |
| Independent challenge | A separate critique of the finished change. |

Explore, Autopilot and tasks started from Ideas keep their full workflow. Tasks created before this change keep theirs when you retry them without edits. Scheduled Direct tasks run without extras.

With acceptance criteria on, Slopworks plans browser checks before implementation. For a reported broken interaction it can replay the failing action on the original commit and check the same outcome on the proposed version. A visual change can use a direct visual assertion. For a launch crash, include the exact error in the request or attached evidence and name the text you expect to see once the app opens. A matching startup check requires the original to throw and the fixed app to load and pass its checks on both screens.

**Manual review** identifies outcomes without an applicable automated assertion. **Check by eye** identifies requirements covered only by a visibility assertion. For example, detecting a canvas does not tell you what was drawn. Independent challenges can flag gaps for review. Read the actual assertions and inspect the recordings before deciding.

Direct tasks use the effort configured in your CLI. Slopworks no longer raises it based on the wording of the request. Explore, Autopilot and older tasks can still raise effort for a risky change or a failed check.

File-based adapters receive an optional `effort` field. On a high-effort run an adapter can request an investigation by returning only the virtual `@investigate` path with a question of at most 600 characters. The helper can only return a short finding. The final builder response must use the original editable paths.

### Get a second opinion before approval

Open **Checks → Second opinion** on a pending Direct review. Claude Code can review Codex changes and Codex can review Claude Code changes. Sign into the other subscription locally, or connect a compatible paired runner or tested Claude Code Cloud routine in **Agents**. Each request uses one call and a runner slot. Your builder setting stays unchanged.

Before choosing **Ask**, review the request, feedback, criteria, checks, demo steps and diff. Slopworks sends those items, with the diff capped at 60,000 characters. It leaves out the separate evidence field, previous findings and builder conversation. For browser and static projects, you can explicitly include the verified desktop and mobile before and after screenshots. This choice is separate from sharing a preview with the builder.

The reviewer looks for a counterexample and suggests a test. It cannot run commands, edit the candidate or approve it. A completed opinion stays with that revision alongside any earlier challenge. **Draft revision** turns a concern into editable feedback. Review it before choosing **Start revision**. You can cancel a pending request, and Slopworks discards late results after a branch change or decision.

### Try a crash fix without a provider

Run `pnpm build` and `pnpm exec tsx tests/objective-demo.ts`, then open [Trail log](http://127.0.0.1:4333/). Choose **New task**, ask “Why does a second hike crash the app?” and press Enter. Ask to keep both hikes with the newest first. Press Enter again, review the description and select **Start task**. This demo always fixes the same seeded second-hike exception. The replies are scripted. Git and the desktop and mobile verifier run locally. Restart the demo for a fresh checkout.

### Keep a verified behavior

Open **Checks** to inspect what ran. When approving, choose **Save this demo** or **Save this example** to keep a regression check. Hosted checks are saved after the remote push is confirmed. Slopworks replays them on the original and the candidate in future runs and keeps up to eight per project. To remove one, clear it in **Projects → Edit settings** and save. If a check fails on the original, resolve that failure or remove the check before requesting a new fix. Recreate standing plans that pin the previous project version.

## Parallel execution

Single-repository projects can run two independent Direct tasks at once by default. Change **Project settings → Parallel tasks** to choose a limit from one to five. Lowering the limit lets active builds finish. Queued and running tasks keep their original build settings. Approval checks current file permissions. Linked repositories, automated sessions and revisions still require exclusive access.

Projects share runner capacity. Built-in local runners use up to two slots. A custom local adapter uses one. A paired runner advertises its own capacity. Other requests wait in the queue, with approved publications taking priority in hosted mode.

**Cancel** removes a queued request. **Stop** interrupts an active build. When a branch advances, Slopworks checks whether a queued request still applies.

### Queue independent changes

You can submit another Direct task during a build or review. Each project has room for five open tasks, including queued tasks, active builds and pending reviews. Independent tasks start from the approved branch tip and have isolated files, checks and previews.

For work that needs another change, open **New task** and choose **After approval** for that task. It waits without occupying a runner slot, follows revisions and starts from the approved commit. Rejection, failure or cancellation of the prerequisite cancels the waiting task. Screenshot attachments require an independent task.

You can approve while another independent build runs. Approvals wait for ordinary queued builds to start and for any publication to finish.
On a single-repository project, after you approve a change, Slopworks tries to reapply remaining proposals to the new commit and reruns the checks. Each updated proposal needs a fresh decision. Conflicts leave the earlier evidence available.

## Schedule a task

Open **New task** and confirm the project. Describe what you want to accomplish, then choose an **Approach**. Direct and Explore share the same prompt. Switching to Autopilot hides the prompt and leaves it out of the request. Switch back before submitting to restore your text.

| Approach | What you provide | What happens each time |
| --- | --- | --- |
| Direct | An outcome (up to 12,000 characters), selected repositories and any supporting notes | The agent works on that exact request and verifies the result. It skips discovery. |
| Explore | A direction (up to 400 characters), optional exclusions and a time limit | The agent finds relevant ideas and can implement one that meets the checks. |
| Autopilot | Optional exclusions and a time limit | The agent chooses what to improve using repository evidence and your saved goals and principles. |

Use **When** to start now, wait for capacity, schedule once or repeat daily. Times use the zone shown in the dialog. For a busy project, choose **Schedule for later**. Review runs in **Activity → Runs**, manage schedules and session history in **Activity → Scheduled**, and revisit suggestions in **Activity → Ideas**.

Scheduled Direct tasks use the latest commit on the saved branch at execution time. The scheduling window is 30 minutes or the normal run limit, whichever is longer. The normal run limit still applies once building starts. Screenshot attachments are tied to the previewed revision and require **Start now**. Scheduled tasks skip a project that is busy or awaiting review. Every proposed change needs your approval.

### Explore and Autopilot

Open **New task**. Choose a linked project or a single browser project. Explore and Autopilot work with a selected file list or a full repository and with a configured app server. Use the current Codex CLI login, a subscription or a planning-capable adapter locally, or [configure hosted scheduling](../cloud/personal.md#hosted-schedules). A session uses the saved connection throughout. Switching between the current CLI login and a subscription changes that connection. The separate visual reviewer and automatic visual repair are off for discovery sessions. A lost connection stops the work.

Choose **Explore** to give the agent a direction, such as “Find small usability issues in the controls. Keep the existing visual style.” Choose **Autopilot** to let the agent decide what to build, improve or fix. Autopilot needs no prompt. The agent explains why the change matters and proposes a check. It can skip a project if the evidence is weak. Both approaches can implement changes and leave them for your approval. When discovery identifies a visual check that needs human judgment, Slopworks still runs the project checks and records the configured starting views. **Checks → Manual review** describes what to inspect. You may need to open the scene yourself. A visible canvas alone cannot confirm how the scene looks.

1. Confirm the active project and add any areas to avoid. Your wording guides the builder. Review **Files and permissions** for each repository in **Projects**. Sessions inherit all editable paths, approved guidance, read-only sources, project goals, design principles, confirmed preferences and project memory. Unconfirmed suggestions, past error messages and runtime output are excluded from new plans. Reusing an old plan creates a new proposal using current permissions. A saved schedule cannot gain access when settings change.
2. Choose **Start now**, **When a slot opens**, **Once** or **Daily**. Scheduled times use the time zone shown in the form. Waiting for capacity counts against the session. A missed window expires.
3. Set **Minutes** from 1 to 240 and submit the plan. Minutes sets the maximum elapsed time. The runner can finish early. It skips the project if it is busy or awaiting review. Each session can implement up to one change, with up to five calls and one retry. Check actual provider usage in the session.
4. The runner checks ideas against the selected sources and filters duplicates. Explore ranks ideas by impact, confidence, risk and effort. Autopilot uses the agent’s priority order. The first eligible idea can proceed to implementation. Only a source match with high confidence, low risk and at least medium impact can start work. These ratings come from the agent. A session visits each project once. Ideas that need more evidence or exceed the remaining budget stay in the inbox. A session may end with suggestions only.
5. In **Activity → Scheduled**, inspect the session’s evidence, checks, usage and stopping reason. **Dismiss idea** keeps a suggestion out of later selection. **View change** opens the normal review with **Approve**, **Redirect** and **Reject**. Approval is always manual. **Pause** suspends future starts. **Stop** interrupts the current session and disables future starts for that plan. Completed reviews stay available. **Use again** opens a fresh task for the schedule’s project with the previous inputs and **Start now** selected. Confirm the current permissions, builder and start time before submitting.

**No build started** means the session ended without starting an implementation. The session reports the reason, including review limits, repeated ideas, or missing context. After discovery, expand the file count to see the first 20 supplied paths. If a relevant file is missing, choose **Use again** and include its permitted path in the goal. The time and call limits are ceilings. A session can end after just one discovery call.

Before spending a discovery call, local sessions check that the full tracked snapshot fits on the temporary disk and contains at most 5,000 files. Selecting fewer editable files does not shrink that snapshot. Use **Test setup** to confirm the browser can run the app. Local Vite apps can build offline with the dependencies installed in the checkout.

### Give Autopilot a basis for decisions

In **Projects → Edit settings → Goals and principles**, add the outcomes and constraints you have settled on. Enter one goal or principle per line. These apply to all three approaches. A principle guides decisions across features. A goal describes how you will recognize success.

| Design principle | Project goal | Evidence to look for |
| --- | --- | --- |
| Preserve the user's work when input is invalid. | Signup — Correct a bad email without retyping the name. | Submit a bad email, correct it, then check that the original name is still present. |
| Keep important controls accessible by keyboard. | Navigation — Reach every primary destination without a mouse. | Open the menu by keyboard, choose a destination and check the resulting page. |

Autopilot must cite an entry from each populated list and quote an approved source file. Missing or invalid references keep an idea out of automatic implementation. The agent explains the expected benefit and proposes a browser check before the build. Fixes identified as such must demonstrate a failing interaction on the original and a passing result on the candidate.

Open **Evidence and checks** in the session or the review’s **Checks** panel to compare the original wording, source evidence and observed results. A valid reference confirms which guidance the agent cited. You still judge whether the choice fits that guidance. Browser verification can demonstrate a shorter signup flow. An increase in signup completion requires separate usage data.

Refine the lists as you review changes. Saving project settings changes the project version, so create a new plan for the updated guidance. **Use again** shows the current approved file count and flags newly included files.

### Try a complete session offline

Run `pnpm build` and `pnpm exec tsx tests/autonomy-demo.ts`. Open [North Coast](http://127.0.0.1:4332/) and choose **New task → Explore**. The [scripted adapter](../tests/autonomy-demo.ts) handles two preset changes on a temporary Git repository. The checks, approvals and history are real within this disposable project.

1. Enter the controls goal above. Confirm North Coast is active and choose **Start task**. Verify that Rain changes the scene and survives a reload. Approve the change and save its demo.
2. In **Activity**, record whether you kept the change and a note on a behavior to preserve. In **Projects → Project memory**, review and confirm the suggestion or write a rule.
3. In **Activity → Ideas**, open the suggestion about the button label and choose **Start change**. It starts at the approved commit. Inspect the guidance, the saved check and the button changing from Rain to Clear and back. Decide on this change, then open **Activity → Insights**.

## Work through ideas

Open **Activity → Ideas**. Inspect a suggestion's source quote, proposed check, expected benefit and risk. Repeated goals or source matches share a decision. Prioritize, refine, defer, dismiss or reopen a group. Open an existing change from its linked idea.

**Turn into a task → Start change** is a new manual request using the connection shown. It checks the current branch, project permissions and cited text again. If the source has moved, inspect it and collect fresh evidence. Promoting an idea never approves it.

## Teach a project

Open **Projects → Project memory**. Add **Guidance**, a **Good example** or an example to **Avoid**. Inspect the source decisions behind suggestions from approvals, redirects, rejections and follow-ups. Edit the wording before confirming it. Suggestions stay out of future prompts until you confirm them. Dismiss, edit or forget entries at any time.

The review preserves a snapshot of guidance for that revision. Tasks with **Project guidance** on use the project’s confirmed entries. Older plans keep their saved permissions.

## Measure results

Open an approved change in **Activity** and record **Kept**, **Caused a regression** or **Reverted** with an optional note. A follow-up records what happened. It never changes Git.

**Activity → Insights** compares accepted outcomes, wait and delivery times, redirects, retries, failures, follow-ups and reported usage. Use the project switcher to change projects. Group by builder, origin or additional work and inspect the underlying runs. One task can include several attempts. Approval percentages count only decided tasks. Queue wait ends at the first slot reservation. Time to first review includes that wait. Review sample sizes and follow-up coverage alongside approvals per active review minute. Difficult tasks can attract more work, so a group difference alone cannot establish what caused it.

Use **Follow-up after approval** to count reports made any time, or at least one, seven or thirty days after approval. With multiple groups, switch the chart between **Approvals per review minute** and **Kept per review hour**. The latter uses active review time, including earlier revisions and rejections. An hour reviewing two changes, one kept and one rejected, yields one kept change per hour. If a timed approval lacks a qualifying report, the rate stays unknown. Look at the coverage counts before comparing groups.

Active time accumulates across visits in the same tab. Counting pauses when the review leaves view, the tab loses focus or 30 seconds pass without activity. A decision submits the duration. Unknown time and unknown cost stay separate from zero. The report separates discovery from builds and excludes pre-launch drafts. Reported token counts and dollar estimates can cover only some requests. They are unsuitable for enforcing spend.

## Review a change

- Slopworks starts in dark mode. Open **Settings** in the sidebar or tap the gear on a phone to change it. Your browser remembers the theme. Review actions sit beside the preview on desktop and inside its right edge on phones.
- **For review** contains pending decisions. **Reviewed** brings back approved and rejected changes with their evidence. Scroll between posts or use ↑ and ↓ when several posts are available. On a phone, tap the center plus button to start a task.
- Each review fits one screen. Tap the caption to read the full prompt and feedback. **View diff** and the checks open over the preview. Close the panel or select a comparison mode to return to the screenshot.
- Choose **Before** or **After** to play a recording. Switch devices or choose **Host** or **Guest** for a game. Select the picture icon to compare screenshots, then choose **Compare** and drag the divider. The film icon returns to playback. Expand the checks to see the limits of the evidence.
- To comment on a moment, pause the After recording, choose **Redirect**, adjust the playhead and choose **Attach frame**. Add your feedback and start a revision. Your agent receives the selected frame, timestamp and view. Open the next revision’s caption to replay the original moment.
- After a redirect, use the revision menu or arrows in the card or expanded comparison to revisit any verified version. Each version shows its own screenshots, feedback, checks and diff against the original baseline. Only the latest pending revision offers review actions. Failed runs remain in Activity.
- **Approve** and **Merge locally** advance the selected project's checked-out branch. The sample lives under `.slopworks-local/fjord`, separate from Slopworks's source.
- **Reject** archives a change with your reason. The checked-out branch stays untouched.
- **Redirect** starts the agent from the candidate files, keeping the original baseline. The prior review stays available if the revision fails.
- To point out a specific change, switch to screenshots, choose a view, click **Redirect**, and tap or drag on the After screenshot. You can move the selection with the arrow keys and resize it with Shift + arrow keys. Marking a region sends the **entire selected screenshot** and pixel coordinates to your agent. Use **Clear selection** for text-only feedback. Open the new revision’s caption to revisit the marked area on the previous revision.
- **New task → Direct** starts fresh from the project's HEAD. Wait for in-progress work on the same project to finish.
- **Activity** retains past outcomes, changes and feedback. Each run records the builder and any reported usage.

### Compare a scene locally

For manual visual tasks, Explore and Autopilot can include known browser steps to reach the same view on both commits. A manual browser recording with scenario steps holds the final scene for six seconds. An identical app capture without proposed navigation opens as stills. Use the film button to see the original recordings.

When a scene requires a project-specific renderer, capture both commits at the same camera pose, dimensions and simulation time. For a local review with existing media, place the paired files beside the original captures in `.slopworks-local/<run-id>/`. For example, use `scene-shoulder-before.png` and `scene-shoulder-after.png`. For motion, also provide matching WebM clips with the same names and timing. Write `scenes.json` last, using the full commit IDs from the run.

```json
{
  "base": "<original commit>",
  "candidate": "<proposed commit>",
  "scenes": [
    { "id": "shoulder", "label": "Shoulder", "width": 1280, "height": 720, "video": true }
  ]
}
```

Set `video` to false for stills. The first complete pair opens in Compare. Drag the divider or select Before or After. Use the view menu to return to the original recordings for frame or region feedback. Supplemental media does not change check results.

## Recover a failed run

- Choose **Retry** in the feed or Activity. Slopworks starts a separate attempt and keeps the original error. It reuses accepted criteria when available. **Retry verification** checks the saved commit again and can request a new demo plan. It skips code edits. Older failures without saved work start from the request.
- For linked projects, **Retry** requires the original branch and commit in every selected repository. **Retry update** checks the latest branches against the original review.
- **Edit & retry** opens the original prompt. Submitting starts a fresh build with current settings. A failed redirect keeps its feedback and attachment while the original review remains open.
- **Dismiss** hides that warning across devices. The attempt stays in Activity and a later failure gets its own warning.
- **Retry publication** checks GitHub first. If the reviewed commit is already on the branch, Slopworks records success. It only pushes if the branch still points to the reviewed base.

## Browser demos

By default browser tasks capture the entry page on desktop and mobile. A planner can propose navigation to an existing scene for this task. Slopworks tries those steps on the original before implementation. **Before** and **After** use the same starting steps. A candidate demo, when applicable, follows the matched screenshot. Open **Checks** for the feature results, exact demo steps and regression checks. For an older pending browser review, choose **Record feature demo** to verify the same commit in a new revision. If recording fails, the original stays open.

This section applies when **Acceptance criteria and demo** is on. Slopworks asks the selected agent for acceptance criteria before implementation. For a change requiring human judgment the planner can request manual review, skipping the demonstration call. For an automated demonstration a separate call uses those criteria, the request, the diff and a summary of the rendered page to plan a short demonstration. Playwright runs a limited set of actions and assertions. Each interaction must change an observed result. A separate preservation check can use `unchangedDuring` to name the test that changes in the same action. For example, clicking the star on one hike must mark it, while a second named hike must show the expected star state both before and after the click. A button that does nothing cannot pass this check.

A configured browser scenario runs on both screen sizes. Demo requirements also apply to both by default. A requirement for a desktop shortcut can be marked **desktop only** before implementation. Its assertions then run on desktop, while shared checks like updating the footer still run on both. Open **Checks** to see which requirements apply to one screen size.

For a clipboard requirement, Slopworks simulates a text write and checks the full expected value, including spaces, case and line breaks. Expand **Demo steps** to inspect the expected string. A “Copied” message alone cannot pass this check. A separate fallback requirement simulates permission denial and checks the text offered through a manual prompt or a legacy copy command. These checks use an isolated browser and do not test your operating system clipboard.

An explicit reproduction request or a planned reproduction runs the demo against the pinned original even if the screenshots differ. Words such as “fails” in the task description do not require a bug reproduction. If an outcome depends on simulating network faults, inspecting audio or other behavior the browser steps cannot exercise, the planner can mark it for human review. A single browser exception during the action can accompany a missing expected result. The exception alone is insufficient. Missing interaction targets and unrelated replay failures block delivery. A launch crash needs its own [startup check](#start-with-an-outcome) with the reported exception and expected text. A candidate that only restyles working behavior is labeled **Defect not reproduced**.

Some changes only appear after an interaction, such as saving entries across a reload. When both starting screenshots match and all applicable checks pass, Slopworks replays the interactive steps on a fresh copy of the original commit. **Checks** lists the screen size, demo step and requirement where the original missed a result that the change produced. The **Before** recording still shows the original project scenario.

An explicit reproduction needs an observable difference. For other tasks a failed optional replay is marked unavailable. An identical picture or unchanged command output is a valid observation. A different picture by itself says nothing about whether the change is better.

Allow for two planning calls on browser tasks with automated demos. Slopworks can request one corrected plan for an invalid response, a selector problem or a missing demonstration and one code repair for a failed candidate, within the original time limit. Re-recording never requests edits. A branch update replays any saved demo without a model call. Scripted samples, static captures, CLI and game scenarios retain their existing checks.

## Visual review

Under **Agents → Visual reviewer**, select an image-capable agent and save. This is off by default. Choose a different agent from the builder or use the same one in a fresh session. Hosted installations support paired runners and Claude Code Cloud. Local installations support Codex, Claude Code and the configured adapter.

When captures are available, Slopworks requests a visual review for each new site, browser or game revision. Branch updates, CLI runs and scripted samples skip it. The reviewer gets the request, criteria, current feedback and a labeled image of both versions. Recorded projects add four timestamped frames per After recording, favoring the first and last demo actions. The sheet includes labeled supplemental scene captures when available. The reviewer gets no repository or publishing access from this task.

Open **Checks** for the requested outcome, visual regressions, design and evidence findings. Concerns appear first. **Unclear** means the available pixels were inconclusive. Brief interactions may fall between samples. **Visuals unrated** means no usable response was available, including when the reviewer could not read the image ID or exceeded three minutes. You can decide while the reviewer is working. Only you can approve publication.

**Visual corrections** defaults to **Report only**. Select **Repair clear defects once** and save to enable it for new work. A reviewer can flag new clipping, overlap, overflow or unreadable text in an After screenshot. Subjective preferences, uncertain findings and gaps in a recording stay advisory.

A qualifying concern can use one extra build and visual review. The builder receives the matching screenshot and the defect type and location. Slopworks reruns the original checks and demo, captures fresh evidence and asks the reviewer to check again. Compare revisions in the card. A remaining concern never starts another repair.

Deciding before the finding arrives skips the repair. While a repair runs, use **Stop** to return to the original review. If the build or functional checks fail, the original stays open. Re-recording, branch updates and verification-only retries never start automatic edits.

## Visual preferences

Open **Projects → Visual preferences** for a site, browser app or game. Add a preference directly or review a suggestion from Activity. After a decision, **Remember…** opens the same editor when the suggestion is available. You can also use **Activity → Remember a preference** later.

Slopworks uses your approved tasks, redirect feedback and rejection reasons as starting points. Repeated wording appears first with a count. Suggestions come from your history without an extra model call. Dismiss an example to hide it while keeping the original review.

Rewrite a one-time request as a reusable design choice. For example, turn “The mobile controls take up too much space” into “Keep the mobile toolbar on one row.” Select **Save preference** to confirm. Each project can have up to 12 preferences of 240 characters each. Edit or remove them at any time.

Tasks with **Project guidance** on send the saved text to the builder and optional visual reviewer. Your current request takes priority. Preferences guide design and never change permissions or functional checks. Automatic repairs, re-recordings and unedited retries keep the original preferences. See **Checks → Preferences used** for the exact text on a revision. Removing a preference leaves that history intact.

Preferences live in Slopworks alongside project settings. They stay separate across projects and survive disconnecting and reconnecting the same repository.

## Native builds

Treat every connected project as trusted. Local Claude Code and Codex, managed Codex and updated paired CLIs run with tool approvals disabled. Codex also disables its sandbox. Project scripts, plugins and tools can read and modify files accessible to the runner account and use its network. A disposable checkout separates Git changes. Rejecting a review cannot undo side effects elsewhere.

Each build starts from the pinned commit or the candidate being revised. Native checkouts include reachable Git history in a fresh repository. This can include deleted files and earlier secrets. Remotes, workstation Git settings, other branches and hooks stay behind. A remote archive that exceeds the transfer limit retries as a snapshot. Linked repositories get named directories. The builder can inspect tracked files, use project instructions, install packages, start servers, discover capture scripts, examine results and iterate. Local builds copy compatible installed Node dependencies when available. The [hosted runner guide](../cloud/personal.md#repository-access-for-claude) describes remote snapshots and provider limits.

Slopworks collects changes from the resulting Git tree, including commits, staged edits and new nonignored files. Only regular UTF-8 edits can enter review. Keep the entry file, existing modes and read-only repositories intact. The review limits are 100 paths, four million replacement characters and 400,000 diff characters. Stop temporary servers and keep generated output out of the patch. Slopworks checks the candidate independently. **Checks** shows the builder’s self-reported notes separately. Approval merges or publishes the exact reviewed commit.

Native planning and discovery sessions can use the runner’s tools and network without approval. Native Direct chat uses the full pinned project. Discovery can inspect the selected repositories while each idea still needs a source quote from the supplied file selection. Verification and visual review use separate requests. External adapters, older paired runners and delegated Codex Cloud still use the file-based protocol. One native invocation can involve several model turns and tool calls.

For an initial browser build in one repository, the agent can use project capture scripts to save a matched pair of PNGs in `.git/slopworks-before.png` and `.git/slopworks-after.png`. Each image may be up to 3 MiB and 4,096 pixels per side. Slopworks decodes both images, checks the dimensions match, rejects identical pixels and strips metadata. **Agent capture** in Review shows the submitted pair. Check that the viewpoint and timing match. The independent screenshots and recordings remain available. Missing or unusable captures leave the original review intact.

For a manual visual task with one repository and a root `index.html`, a native builder can supply a browser module in `.git/slopworks-scene.js`. Slopworks runs the same module against both revisions, using the project renderer with the offline Vite build or configured app runtime. Each side gets a 1280 × 720 still. **Agent scene** is supplemental evidence. Failed or identical captures leave the independent app evidence in place. Recording a new executable demo for the same pair of commits keeps the matched views.

## Choose a coding agent

Demos use scripted edits. Open **Agents** to select a builder for new tasks and redirects. A time limit does not cap spending.

- **Subscription** — Sign in through [Codex](https://learn.chatgpt.com/docs/non-interactive-mode) with ChatGPT or [Claude Code](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) with your own plan. Run `pnpm runner status` to check detection. Select the corresponding subscription in Agents and save. This requires a recognized login and never falls back to an API key. Provider limits and extra usage settings still apply.
- **Current CLI login** — The local default uses the saved Codex login, which can be a subscription or a metered API key.
- **Hosted feed** — [Pair a Mac or VPS](../cloud/personal.md) to use the same subscriptions remotely.
- **Custom adapter** — Set `SLOPWORKS_BUILDER` to an executable that speaks the protocol below. You can wrap a CLI, a hosted model, or a local model. Slopworks runs the file directly without a shell or arguments.

```sh
SLOPWORKS_BUILDER=/absolute/path/to/adapter pnpm dev
```

On browser projects the adapter also receives planning prompts. The schema limits those replies to a virtual `verification.json` file whose content is the JSON array requested in the prompt. Slopworks validates the array and keeps it outside the repository.

The adapter reads one JSON object from standard input. The `prompt` string contains the instructions, request, editable sources and feedback. The `schema` object describes the expected response and allowed paths. An optional `imagePath` points to a local PNG for visual feedback. Read the file while the adapter is running.

Write a single JSON object to standard output and exit with code zero. Include complete replacement text for each changed file. Each path may appear once. Output is capped at 4 MiB. For example, an adapter could return this edit for a project that allows `style.css`.

```json
{ "edits": [{ "path": "style.css", "content": "body { color: navy; }" }] }
```

Choose only trusted executables. Custom adapters run with your OS permissions in a temporary working directory. They inherit PATH, HOME and TMPDIR. Set `SLOPWORKS_BUILDER_KEY` through your secret manager if your adapter needs a credential. Never put secrets in project files. See [the adapter test](../tests/builder.test.ts) for a working example and [the cloud guide](../cloud/README.md) for hosted jobs.

## Connect a project

1. Open **Projects → Connect project**. Enter the absolute path of a clean local Git checkout or search for a GitHub repository by owner or name. If your GitHub App access changes, choose **Refresh**. Choose **Inspect project**.
2. Slopworks scans committed files, HTML, and package metadata to suggest a name, entry point, editable files and runtime. Inspecting runs no commands and makes no model calls. No Slopworks files are required in the repository.
3. Under **Files and permissions**, check the entry file and select sources for planning and file-based adapters. Native builds have access to the whole repository. Review read-only guidance and any runtime access separately. Under **Goals and principles**, you can describe success, design principles and project constraints.
4. Check the detected runtime. Changing the entry file updates the suggested runtime and keeps compatible runtime commands. **Restore runtime defaults** resets customized checks and commands for that entry. Both actions keep your file permissions and guidance intact. Review the commands before saving.
5. Choose **Test setup** to exercise your draft on the inspected commit. This runs configured commands, scenarios and saved regression checks in isolation without sending data to an agent. The result belongs to that draft and commit.
6. Choose **Connect project**, then **New task**. Change the profile later in **Projects → Edit settings**. Settings are locked during a job or pending review.

Remove additional repositories from the project first. Then choose **Projects → Edit settings → Disconnect** once any runs or pending reviews are resolved. Slopworks hides the project from new tasks and keeps past reviews in **Activity**. Reconnecting opens the saved settings for review. Disconnecting leaves GitHub permissions and repository files unchanged.

To find a starting set of files, go to **Projects → Edit settings → Files and permissions → Find files for a task**. Enter a concrete outcome such as “Make Join reject blank codes” and select **Scan locally** or **Scan project**. This optional scan reads eligible committed source and test files, including unselected files. It makes no agent request. It supports up to 1,500 files, 200 KB each, with an 18 MB batch limit. Large projects can use the manual file picker.

Review the suggested edit targets and supporting files. **Use suggested files** replaces both lists in the draft. Adjust the selections and choose **Save project** or **Connect project** to grant access. The scan uses names, matching text and common import patterns. It can miss dynamic references or suggest unrelated files. Recognized tests are suggested as read-only. Finding a test does not run it or change the project's checks.

The following file controls apply to planning, discovery and file-based adapters.

Use **Allow read & write to all files** to select all eligible source files in the current scan, including those hidden by a filter. This moves matching read-only sources into the editable list. Static sites only allow HTML and CSS. Review the list for sensitive content, then choose **Save project**. You can undo the selection before saving, or clear it and choose individual files later. This permission covers existing files only. It leaves guidance, runtime access, and approval settings unchanged.

**Read-only sources** allows up to 64 explicitly selected files without granting edit access. The builder and prompt assistant receive the selected editable files that fit the request budget and up to ten read-only excerpts centered on relevant matches, limited to 12,000 characters per file and 48,000 total. This selection uses only approved sources at the pinned commit. Guidance and runtime sharing have separate controls.

**Show the running app to the agent** is separately opt-in. It runs the configured checks before refinement and standard builds, sharing rendered text and controls or terminal output. Use synthetic data. Output may include information from outside selected source files. The runner controls these full-project commands. Native builders can also run the app themselves.

Slopworks stores profiles in its own local state or hosted D1. A file-based adapter receives your instructions, the verification settings, up to 12 initially selected editable files, and up to 8,000 characters per selected `AGENTS.md`, `CLAUDE.md` or `README.md` from the pinned commit. Guidance is read-only. You can select every eligible source in the scan. The builder receives complete files up to 90,000 serialized characters in total per request. For larger selections, Slopworks prioritizes paths named in the request, the entry file and relevant sources. Name specific paths when a change depends on them. Adding a file to Git does not give the agent permission to edit it. If a selected file moves, review the profile again.

For [Claude Code Cloud](../cloud/personal.md#repository-access-for-claude), update the scheduled task instructions and test the connection to enable native builds.

Project constraints guide the builder. Saved checks exercise behavior on both commits. Describe candidate-only outcomes in your prompt.

### Automatic project checks

Slopworks records what it can observe on isolated revisions. There is no project health score. Open **Review evidence** to see who selected each check, which revisions ran it and what happened. **New failure** means the same check passed on the original and failed on the candidate. A check that fails on both revisions may still have changed. Compare exit codes and output excerpts. A candidate-only failure has no baseline. A dash means no result was collected for that revision.

Review the actual assertions and the diff. A test chosen by an agent may pass while checking the wrong thing. The report flags changed files with common test or test configuration names using the Git diff. This is a naming heuristic and can miss tests or flag unrelated files. A claim or visual judgment is separate from an observed command exit or browser assertion.

No interaction script or Slopworks configuration file is required. Use **Runtime commands** to supply a check. For a web project, select **Review code and commands without browser captures** to work from a diff. Leave the terminal command empty to skip terminal playback too. Without any checks the review says so explicitly.

On a trusted single repository you can enable **Allow one agent-proposed offline command**. Native builders can provide `.git/slopworks-check.json`. File-based adapters can provide a virtual edit named `@verification`. Use a JSON object containing a short `claim`, an optional `command` argument array and an optional `compare` boolean. If the metadata is malformed, the review shows the optional check as skipped. Project checks still run. The command runs on the candidate by default. Use `compare` only when the same command is meaningful on both commits. Slopworks consumes the metadata before creating the commit and runs the command in a separate tracked snapshot without setup hooks, untracked dependencies, inherited credentials or network access. The command can read tracked files beyond the editable selection. Keep secrets out of the repository. Local commands have a 30-second limit and a 64 KiB output limit. The review retains the last 1,200 characters of each output.

| Type                                | Verification and evidence                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| Static site                         | HTML and CSS only. JavaScript is disabled. Compare desktop and mobile screenshots.                |
| [Browser app](../examples/browser)  | JavaScript runs on local assets. Record the same steps on desktop and mobile.                     |
| [Terminal](../examples/cli)         | Compare command exits and output. A terminal invocation also produces a replay and still. |
| [Two-player game](../examples/game) | Run host and guest tabs with the same seed. Record both perspectives.                             |



For offline verification, use self-contained projects with tracked dependencies. Runners stream up to 5,000 tracked regular files per commit from Git into a temporary directory. Local snapshots have no fixed byte limit. Allow enough disk space for each concurrent job and its build outputs. [Hosted workspace uploads](../cloud/personal.md) have separate limits. Verification snapshots omit the Git directory and untracked files and reject symlinks and submodules. Native builder workspaces also include the available Git history. Browser apps load local assets from those copies. This default mode runs without an app server or dependency installation. Recordings are silent WebM files.

### Local Vite projects

For a new Vite browser project with a root `index.html` and an npm or pnpm lockfile, both local and hosted setup suggest **Build and serve**. This mode installs the locked dependencies in a fresh directory, then uses the build script or the Vite CLI. Review the suggestion before saving. Existing settings stay unchanged.

To use the installed dependencies offline, turn off **Build and serve** in the local app.

For a browser or game profile with a root `index.html` and Vite listed in `dependencies` or `devDependencies`, leave **Setup command** empty. Slopworks copies the checkout’s installed `node_modules` into a temporary snapshot, runs the local Vite CLI in the offline sandbox and serves only the generated files. Use a trusted project. Vite loads its configuration and plugins. Offline mode uses the dependencies already present in the checkout. It builds each revision separately, leaving your checkout and existing `dist` untouched.

Install dependencies in the checkout before running **Test setup**. Keep the package manifest and lockfile in sync with the pinned commit. A custom setup command overrides the automatic build. For a game or an app with a welcome screen, describe how to reach the view you want in your request. Check that the captures show that view. Slopworks does not infer a required selector or submit forms from the HTML.

### Build and serve in Cloudflare

For a browser app or two-player game, open **Projects → Edit settings → Runtime commands**. Choose **Build and serve** on the local runner, in GitHub Actions or in Cloudflare. Use trusted projects only. Local and Actions commands run with network access in a fresh directory on the runner. Cloudflare uses a separate guest container with restricted package downloads. This choice is independent of the builder.

For a migration from plain HTML to React and Vite, leave both command fields blank. Keep the port at `4173` and page path at `/`. The existing version can serve its original HTML. The new version should commit a root `package.json`, one npm or pnpm lockfile and a build script producing `dist/index.html`. Enable [repository access](../cloud/personal.md#repository-access-for-claude) if Claude needs to add those files.

Slopworks prepares a fresh app for each revision and repeats the following steps for a repair.

1. Extract the filtered tracked snapshot. For projects with dependencies, run `npm ci` or `pnpm install --frozen-lockfile`. Only public npm package archives are available. Install lifecycle scripts are disabled.
2. Run optional setup, the configured build command or detected build script, then the optional check command. Each command has up to three minutes within the overall job deadline.
3. Start the configured server. With no override, Slopworks first looks for a built `index.html` in `dist`, `build` or `out`, then a `start` or `preview` script. A plain site with no build can use its HTML entry.
4. Wait up to 45 seconds for a successful response on the selected path. Playwright runs the saved scenario and records the result. Inspect the install, build and server results under **Checks**.

For a custom server, enter a command such as `node server.mjs`, set the port it listens on and choose a page path such as `/hikes`. Slopworks sets `HOST=127.0.0.1` and `PORT`. For an app with no HTML entry, select a tracked source such as `package.json` as the entry. Both versions use the same settings. Use a production server or a static build. Same-origin HTTP requests are supported. External APIs, external assets, WebSockets and private registries are unavailable.

## When the branch changes

Open **Approve** or **Redirect**. If the branch has moved, **Update review** creates a new revision from the current branch tip and the saved edits. It reruns the same checks and captures fresh evidence. The original remains in revision history. Review the new comparison and approve it separately.

If the edits conflict or verification fails, the original review stays open. Check **Activity** for the failure. You can resolve the conflict on the branch and retry, or reject the review and start a new task. An update never publishes a commit.

## How a run works

1. The task engine pins the branch, base commit and project settings. Before implementation it checks that the original can run in isolation. Missing assets, setup failures and broken builds stop the run early. An ordinary project check that exits nonzero, a page exception or horizontal overflow is evidence to compare. Explicit owner examples and saved regression checks remain required.
2. The builder works in a temporary directory and identifies its proposed changes. Slopworks validates changes against the task’s access rules, writes a private Git index and records the candidate under `refs/slopworks/<run-id>`. The builder receives no merge tool from Slopworks.
3. The verifier runs applicable checks against isolated snapshots and opens fresh browser contexts for visual reviews. Required text, planned demo assertions and requested defect reproductions must hold. If a recording is unavailable, the reviewer can still inspect the screenshots or diff. Slopworks only reports changes detectable through the checks that ran.
4. Approval requires the original branch, original base and exact verified candidate. A local fast-forward updates a clean checkout. Hosted approval publishes that commit in a separate job. If the branch moved, use **Update review** to reapply the edits and verify them against its latest commit.

Only connect trusted repositories and review commands before starting work. Project commands and browser scenarios can execute proposed code before approval. Offline commands use sandbox-exec on macOS or Bubblewrap on Linux. The Cloudflare app server runs in a separate container. Keep the single-user loopback server private. Passing checks establish only what the saved scenario and any feature assertions cover. Review the diff for data handling, security, performance and other behavior outside the recording.

## Development

The UI uses React, Tailwind CSS 4 and [shadcn/ui](https://ui.shadcn.com/). Shared controls live in `src/components/ui`, with theme tokens in `src/style.css` and Tailwind mappings in `src/app.css`. The client build includes [third-party notices](../public/third-party-notices.txt) and generates `dependency-licenses.md` for bundled dependencies.

- `pnpm verify` runs TypeScript checks, a frontend build, a Worker dry run and integration tests with local D1, R2, temporary Git repositories and Chromium. Tests substitute a deterministic builder and use no account.
- `pnpm dev` builds the frontend once, then starts the server. Restart after changes. `pnpm start` reuses an existing build.
- The default port is 4317. Set `PORT` or `SLOPWORKS_DATA` to choose another port or data directory. Use a separate data directory for each instance.
- The ignored data directory stores local JSON state, screenshots, recordings, diffs and the sample repo. Keep it private. Old review refs and artifacts are retained. For a fresh demo use a new data directory.
- See [PLAN.md](../PLAN.md) for what comes next.
