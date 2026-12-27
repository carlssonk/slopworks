# Slopworks

A visual review feed for coding agents. Compare before-and-after screenshots and recordings, inspect the diff, then approve, redirect or reject the change.

*TikTok for pull requests. Doomscroll your way to production.*

![Slopworks reviewing a proposed redesign of the Fjord landing page](docs/review.jpg)

## Try it locally

Use Node.js 24, pnpm 10 and Git on macOS or Linux.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

Open [Slopworks](http://127.0.0.1:4317) and try **Split** on the sample review. No API key needed.

<details>
<summary>Connect your own project</summary>

1. [Configure a coding agent](docs/guide.md#choose-a-coding-agent).
2. Open **Projects → Connect project** and [inspect a trusted repository](docs/guide.md#connect-a-project). No setup files required.
3. Review the suggested settings, add any instructions and choose **New objective**.

Slopworks checks the proposal against the original commit. Approving locally fast-forwards your branch. Redirecting lets you mark a screenshot or attach a video frame.

</details>

[User guide](docs/guide.md) · [Cloud & personal runners](cloud/personal.md) · [Roadmap](PLAN.md) · [MIT license](LICENSE)
