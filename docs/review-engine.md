# Review protocol

One submission represents one decision on an exact Git change. Local Git and the hosted Worker share [input validation and state transitions](../server/reviews.ts), [comparison](../server/multi.ts), and [release validation](../server/git.ts).

## Intake

Use the [local CLI](guide.md#submit-from-the-terminal) for a terminal integration. Browsers and other trusted clients can use the JSON API. Write requests must include the same origin and `Content-Type: application/json`. The local server binds to loopback. Hosted requests require an authenticated owner session.

- `GET /api/state` returns the projects, reviews under `runs`, and available evidence metadata.
- Local `GET /api/projects` lists connected projects and repository identities. The CLI matches the current worktree by its shared Git directory.
- Local `GET /api/reviews/:id` returns the pinned commits, status, warnings, feedback and any error for a single review. The CLI uses it for polling and reading feedback without loading other reviews or their diffs.
- `GET /api/projects/:id/branches` returns the configured release branch, current base SHA and suggested source branches per repository. Suggestions can be incomplete. A full branch name can be entered directly.
- `POST /api/reviews` accepts a finished change and returns HTTP 202 with a review `id`. Open `/#<id>` on this server. An accepted submission can still fail verification.

An identical retry returns the existing ID while queued, verifying or open. The project version, release bases, proposed commits, source refs, parent and review requirements must match. A conflicting request for the same change cannot silently replace an open review. A follow-up submission should set `parent` to the review being revised.

```json
{
  "project": "<project id>",
  "head": "feature/menu",
  "base": "main",
  "goal": "Keep the menu visible on narrow screens",
  "criteria": "Menu"
}
```

Only `project` and `head` are required for a single repository. A full commit ID may replace the branch name. `base` is a guard against a different branch or starting SHA. `goal` is a review title. `criteria` checks for visible text after the change. The optional [structured proof](../server/proof.ts) specifies a browser interaction, a startup error, terminal output or a seeded game example. `parent` links a replacement to an open review and carries over its checks unless overridden.

For linked projects replace `head` with `heads`, an object keyed by repository IDs from the branches response. Specify only changed repositories. The others are pinned as dependencies. Per-submission checks and `base` are single-repository options. Linked projects use saved settings and the optional integration command.

## Direct tasks and phone access

The local app advertises installed coding tools under `agents` and conversations under `tasks` in state. The [phone listener](../server/phone.ts) uses its own loopback port and accepts the configured HTTPS host. A one-use QR fragment is exchanged for a secure host-only cookie. Only authenticated devices can read review data, start tasks, control their own subscription and make decisions. Project settings, code issuance and revocation stay on the desktop listener.

- Local desktop `POST /api/projects/:id/terminal` takes `enabled` and the current project `version` (or its ID for older projects). The phone cannot grant this access. Command access is tied to that project version.
- `POST /api/tasks` takes `project`, an optional writable `repository`, `agent` (`codex` or `claude`) and `text`. New chats inherit command access from the project. Clients cannot select a mode. Existing conversations retain their original capabilities subject to revocation. Pass `autopilot` with `limit`, `until` in epoch milliseconds, or explicit `continuous: true`. For Autopilot only, `text` may be omitted or blank and `autopilot.mode` may be `focused` (default) or `open-ended`. For a revision, pass `review` instead of Autopilot. A marked request may include a region or moment and an `image` PNG data URL. New tasks and replies may also include a reference `image`. Use a fresh UUID as `requestId` for each message. Repeat it on a network retry to recover the existing task ID.
- `POST /api/tasks/:id` takes `action` of `reply` with `text`, `stop` or `retry`. Use `/#task/<id>` to open the conversation.
- A [turn](../server/task-turn.ts) starts from a pinned commit, invokes one installed agent and accepts a question, answer or explicit file list. A chat with [command access](phone.md#agent-permissions) can resume a CLI session and retain a question’s draft at the same base. Only a change enters the normal review pipeline. The CLI has no approval operation in its response schema.

## Local Autopilot

An existing agent session can run the loop using the [agent commands](guide.md#agent-commands). A direct task uses the same server controls. In both paths the coding agent recommends follow-ups and the owner sets the limit.

- `POST /api/autopilot` accepts an `action`. Use `start` with `project`, `repository`, optional `goal`, optional `mode` (`focused` or `open-ended`) and a positive `limit`, a future `until` in epoch milliseconds, or explicit `continuous: true`. A limit and deadline can be combined. Use `status` or `stop` with the session `id`. Stop accepts an optional `reason`.
- A missing or blank goal returns the `choose` phase. Send `action: "choose"` with the session `id`, a concrete `goal` and a `reason` (each 1–512 characters) before submitting. Retrying the same selection is safe. The first goal is fixed for the session. Focused recommendations stay within it and Open-ended recommendations can explore other features.
- `POST /api/autopilot/:id/reviews` accepts `project`, `repository` and a full commit ID as `head`. The server chooses the task and base. It returns HTTP 202 and the review ID. Retrying an accepted commit returns the original review.
- Use `next` on the control endpoint with the latest verified `review` ID and one to three ordered `suggestions`. The first title becomes the only current task. A duplicate request keeps its original selection. No task text runs as a command.

A session records the mode, goal, optional selection reason, project settings version, starting commits and stopping rule. Each review stores its step, preceding review ID and any suggestions. Progress is derived from these records. The verifier compares each proposal with the preceding pinned commit. Approval checks that the preceding task is approved and the actual release branch matches the expected commit. An Autopilot step is distinct from a replacement revision. Normal submissions and the hosted API keep their existing contract.

## Verification

The service pins branch names to immutable Git object IDs at intake. Local imports use an explicit heads namespace. GitHub imports use [an exact branch reference](https://docs.github.com/en/rest/git/refs#get-a-reference) or a full commit ID. Verification requires a nonempty linear extension of the release base. Every intermediate commit and the combined change must fit the configured scope. See the [limits](guide.md#data-and-limits).

The verifier uses isolated snapshots. It records matched observations, unavailable checks and media when applicable. A command failure or incomplete capture stays visible as a warning alongside the diff. Invalid history and policy violations end verification. A delivered revision supersedes its parent. A cancelled or failed import cannot consume the previous review.

Local state is saved in a private directory. Local Git retains candidates under `refs/slopworks/<id>`. Hosted dispatch uses D1 version checks, a private R2 bundle and private evidence. The verifier has read access. Only the separately dispatched publisher gets write access.

## Decision and release

- `GET /api/runs/:id/head` checks the current release branch or linked branches.
- `POST /api/runs/:id` supports `feedback`, `reject`, `cancel` or `approve` in the `action` field. Feedback requires `reason` and may include a screenshot region or recording moment. It never starts another job. Cancellation applies only before review. Rejection closes the review. Only an explicit approval can advance the branch.
- `GET /api/media/:id/:file` serves evidence for the selected review, including byte ranges for recordings. It cannot serve a Git bundle.

Local approval checks the working tree, active branch, candidate ref, pinned base and exact diff. Hosted publication restores the reviewed bundle, validates it again, pushes with an expected branch tip, and confirms the resulting remote SHA. Neither path rebases or creates a replacement commit. For several repositories all targets are checked before the first update, then each updated repository is recorded separately. A multi-commit review shows the combined diff and releases all commits in the range.

Run `pnpm verify` for the [regression suite](milestone-validation.md).
