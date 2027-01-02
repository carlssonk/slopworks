# Slopworks

Review a proposed change before it lands. Slopworks compares a Git commit with its release branch and puts screenshots, recordings, command results and the diff in one place.

**Maintenance status** — This project is no longer maintained. The source is available under the [MIT license](LICENSE).

![Slopworks showing the Lofoten sample review beside a new chat](docs/review.jpg)

## Try the sample

Use Node.js 24, pnpm 10 and Git on macOS or Linux.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

Open [Slopworks](http://127.0.0.1:4317). The first run creates a sample project called **Fjord**. Switch between **Before** and **After** to see the landing page redesign, then open **View diff** to inspect the CSS. No AI account is required.

## Review your own changes

**Use trusted repositories and commits only.** Verification can run setup commands, tests and other project code before approval. Temporary working copies do not isolate that code from your machine.

1. Connect a clean Git checkout in **Projects** and confirm the release branch.
2. [Submit a commit](docs/guide.md#submit-a-change) from any tool, or install and sign in to Codex or Claude Code before starting Slopworks and choose **New chat**.
3. Check the evidence. Use **Feedback** to mark a screenshot or video frame and **Attach to chat** to discuss it with the agent.
4. Approve the reviewed commit to fast-forward the local checkout or publish it to GitHub. If the release branch moves, review the updated change first.

On desktop, drag the divider to resize the panes or double-click to reset them. On a phone, switch between **Chat** and **Review**.

## Optional workflows

- [Phone access](docs/phone.md) lets you review changes and send tasks to your Mac. Access is off by default. Keep the Mac awake while using it.
- [Autopilot](docs/guide.md#run-autopilot) lets an agent propose and build follow-ups within limits you set. Each change gets a separate review.
- [Hosted reviews](cloud/README.md) use Cloudflare and GitHub to verify and publish commits.

## Development

Run `pnpm verify` for lint, type checking, the browser build, both Worker dry runs and the [test suite](docs/milestone-validation.md). Restart `pnpm dev` after editing the source. If an instance is already running on the same port and data directory, the command prints its URL and exits.

[User guide](docs/guide.md) · [Review protocol](docs/review-engine.md) · [Upgrade notes](docs/handoff.md)
