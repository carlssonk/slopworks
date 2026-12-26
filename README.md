# Slopworks

Slopworks is a local review feed for coding agents. Give Codex an objective, compare screenshots of the proposed change against your current Git commit, then approve, redirect or reject it. This first version supports static HTML and CSS sites.

## Run locally

Use Node 24, pnpm 10, Git and macOS or Linux. Run these commands in the repository root.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

Open [Slopworks](http://127.0.0.1:4317). The first launch initializes a separate Git repo for the fictional Fjord site, applies a bundled stylesheet as a candidate and captures four screenshots. The sample uses no model calls. The landscape is an original AI-generated image.

- Slopworks starts in dark mode. Open **Settings** in the sidebar or tap the gear on a phone to change it. Desktop review actions sit beside the preview by default. Choose **Below the preview** in Settings to move them underneath. On phones the actions sit inside the right edge of the preview. Your browser remembers both preferences.
- **For review** contains pending decisions. **Reviewed** brings back approved and rejected changes with their evidence. Scroll between posts or use ↑ and ↓ when several posts are available. On a phone, tap the center plus button to start an objective.
- Each review fits one screen. Tap the caption to read the full objective and feedback. **View diff** and the checks open over the preview. Close the panel or select a comparison mode to return to the screenshot.
- Select **Split** and drag the divider. Switch between desktop and mobile. Expand the checks to see the limits of the evidence.
- After a redirect, use the revision menu or arrows in the card or expanded comparison to revisit any verified version. Each version shows its own screenshots, feedback, checks and diff against the original baseline. Only the latest pending revision offers review actions. Failed runs remain in Activity.
- **Approve** and **Merge locally** advance the selected project's checked-out branch. The sample lives under `.slopworks-local/fjord`, separate from Slopworks's source.
- **Reject** archives a change with your reason. The checked-out branch stays untouched.
- **Redirect** starts Codex from the candidate files, keeping the original baseline. The prior review stays available if the revision fails.
- To point out a specific change, choose **Desktop** or **Mobile**, click **Redirect**, and tap or drag on the After screenshot. You can move the selection with the arrow keys and resize it with Shift + arrow keys. Marking a region sends the **entire selected screenshot** and pixel coordinates to Codex. Use **Clear selection** for text-only feedback. Open the new revision’s caption to revisit the marked area on the previous revision.
- **New objective** starts fresh from the project's HEAD. Resolve any pending review on that project first. Try “Make the Explore trips button bright yellow and preserve the rest of the page.”
- **Activity** retains past outcomes, changes and feedback. **Agents** controls the time limit. There is one builder slot across all projects.

New objectives and redirects require the Codex CLI on PATH with an active login. Tested with Codex CLI 0.180.0. Check with `codex login status`. These actions use your Codex allowance and may incur costs depending on your plan. The timeout is not a spending limit.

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

Slopworks supplies the editable file contents, selectors, objective, required phrase and revision feedback to Codex. Marked redirects also send the full After screenshot for that device. Only allow files you can send to the provider. Keep secrets out of the input. The objective becomes the commit message. Review the diff before approving changes.

## How a run works

1. The local Hono service pins the branch, base commit and project settings. React renders the feed from its state.
2. The builder asks Codex for structured file replacements from a temporary directory in read-only mode. Slopworks validates paths against the editable list, writes a private Git index and records the candidate under `refs/slopworks/<run-id>`. The builder receives no merge tool from Slopworks.
3. Playwright loads assets directly from Git into fresh Chromium contexts. The verifier checks the configured elements, optional text, horizontal overflow and whether at least one captured viewport changed. Screenshots are 1280 × 580 and 390 × 844.
4. Approval requires the original branch, a clean checkout, the original base and the exact verified candidate. A fast-forward updates local files. Slopworks never pushes or deploys. If the branch moved, reject the stale change and start again.

The verifier disables JavaScript and blocks external assets. It cannot verify interactions, app servers, content below the fold, accessibility, performance or security. A changed screenshot does not establish that the objective was achieved. This is a trusted, single-user local tool. Git operations disable hooks. The runner is not a container or a security boundary for untrusted repositories. Keep the loopback server private.

## Development

The UI uses React, Tailwind CSS 4 and selected TypeScript components adapted from the owner's Tailwind Plus Catalyst kit under `src/catalyst`. Keep the commercial source private. The original download and demo are outside this repository.

- `pnpm verify` runs TypeScript checks, a production build and tests with temporary Git repositories and Chromium. Tests substitute a deterministic builder and use no account.
- `pnpm dev` builds the frontend once, then starts the server. Restart after changes. `pnpm start` reuses an existing build.
- The default port is 4317. Set `PORT` or `SLOPWORKS_DATA` to choose another port or data directory. Use a separate data directory for each instance.
- The ignored data directory stores local JSON state, screenshots, diffs and the sample repo. Keep it private. Old review refs and artifacts are retained. For a fresh demo use a new data directory.
- See [PLAN.md](PLAN.md) for what comes next.
