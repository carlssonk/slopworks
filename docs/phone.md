# Slopworks on your phone

## Sign in from anywhere

Open `https://reviews.example.com/mac/` on your phone, using your Slopworks domain. Enter the owner email, tap **Send login code** and enter the code from your inbox. If you already have an active Cloudflare Access session, you may go straight to the feed. Bookmark this address or add it to your Home Screen. Updated hosted clients also offer **Settings → Open Mac feed** when the route is available. There is no QR code or new approval on the Mac for each login.

The site at `/` holds your hosted GitHub reviews. The address ending in `/mac/` opens the same projects, tasks and local reviews you see on the Mac. You can sign in while the Mac is asleep. The page reconnects automatically when Slopworks is reachable. Keep the Mac online and awake to run coding tasks or review local changes. No work is queued while the connection is down.

**Anyone who can sign in as the owner can see the feed, start paid coding work and approve real changes.** Protect your mailbox and use a trusted phone. Connecting repositories, changing verification commands and enabling access stay on the Mac.

## One-time setup

Use the [hosted Slopworks site](../cloud/README.md#cloudflare) and its existing Cloudflare Access application. This setup adds a private connection and a Worker for `/mac/`. It leaves the existing GitHub Worker, jobs, credentials and database alone.

1. In Cloudflare, protect the whole hostname, including `/mac` and `/mac/*`, with the same owner application. Allow **only your exact email** and enable [One-time PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/). Keep the existing Service Auth policy limited to `/jobs/*`. Check the owner address, team, application audience and HTTPS address in the ignored `wrangler.personal.jsonc` or `wrangler.production.jsonc`.
2. Create a dedicated, remotely managed [Cloudflare Tunnel and HTTP VPC service](https://developers.cloudflare.com/workers-vpc/get-started/). Use **127.0.0.1** on **HTTP port 4319** as the only target. Leave public hostnames and network routes empty. The phone Worker reaches just this service through a private binding. **Never forward the desktop port 4317.** If you use `SLOPWORKS_PHONE_PORT`, change the service port to match.
3. On the Mac, run `pnpm setup:phone` to install the Cloudflare helper locally. Save just the [tunnel token](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/remote-tunnel-permissions/) in `.slopworks-local/phone-tunnel.token` using a secure editor. Set permissions with `chmod 600 .slopworks-local/phone-tunnel.token`. Use your data directory instead if customized. Slopworks starts and stops the private tunnel with phone access. If the dedicated connector already runs as a system service on this Mac, skip this step and manage it separately. Never put the token in Git or a chat.
4. Sign in to Wrangler and use the **VPC service ID** from step 2. Run these commands in the trusted Slopworks checkout. If you created only the tunnel in the dashboard, create its service with `pnpm exec wrangler vpc service create slopworks-mac --type http --tunnel-id TUNNEL_ID --ipv4 127.0.0.1 --http-port 4319` first.

```sh
pnpm phone:init VPC_SERVICE_ID
```

Check the generated, ignored `wrangler.phone.local.json`. Both routes must point to the existing protected hostname and only cover `/mac` and `/mac/*`. The config contains the site address, owner email, Access team and audience and the service ID. The setup command keeps existing files and leaves access off.

```sh
pnpm phone:deploy
```

5. Restart Slopworks on the Mac with `pnpm dev`. Connect a trusted checkout in **Projects** and sign in to your coding CLI on the Mac. Choose **Settings → Connect phone → Enable email sign-in** once. The same setup reconnects when Slopworks restarts. If the hostname or owner policy changes, enable it again.
6. In a private browser, check that both `/mac/` and `/mac/api/state` require sign-in. Sign in on the phone and check that your local projects appear. The Worker and Mac each [validate the signed Access assertion](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) on data requests. An email header or a QR session alone cannot open this feed.

### End a session

On the phone, **Settings → Sign out** ends this phone session and [logs you out of Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/) across its apps. On the Mac, **End session** blocks that session until it expires. A new owner sign-in can reconnect. For a lost phone, revoke access in Cloudflare too and secure the email account.

**Turn off access** closes the listener and drops active subscriptions. It leaves hosted GitHub reviews available. Stop running tasks separately. To remove the route, delete the phone Worker and its dedicated service and tunnel in Cloudflare. Remove the local phone config and tunnel token after turning access off.

## Optional QR pairing

Use this for a short test or a private HTTPS address without the hosted setup. A Mac configured for email sign-in disables pairing.

1. On the Mac, start Slopworks with `pnpm dev`. Connect a trusted project in **Projects**. Keep the Mac awake while you use the phone.
2. Open **Settings → Connect phone**. Choose a temporary link for a short test, or set up a stable private address below.
3. Scan the QR code with the phone camera. Confirm the device name and tap **Pair this phone**. You can also open the displayed address and enter the code manually. Each code works once for five minutes. **New code** replaces the previous one.
4. To remove a phone, use **Revoke** on the Mac or **Disconnect this phone** on the device. **Turn off access** closes the phone listener and invalidates its pairings. Stop any running task separately.

### Temporary link

Run `pnpm setup:phone` once if `cloudflared` is missing. This installs a [pinned Cloudflare release](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2) under `.slopworks-local/bin` after a checksum check. Installation leaves access off.

Choose **Start temporary link** to create a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/). Cloudflare processes the HTTPS traffic. The random address exposes the pairing page publicly. The data API also requires a paired session. Use this for testing. Stopping Slopworks or losing the tunnel ends the session. A new tunnel has a new address, so pair again and replace any old Home Screen shortcut.

### Stable private address

For a permanent private address with one-time pairing, put the dedicated phone listener behind a trusted HTTPS proxy. **Never forward the desktop port 4317.** With [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve), sign in on both devices, limit access to your devices and run the following in a terminal on the Mac.

```sh
tailscale serve 4319
```

Leave Serve running. Copy the HTTPS address it prints, without a path. In the Slopworks directory, start the app with that origin. Replace the example address with yours.

```sh
SLOPWORKS_PHONE_ORIGIN=https://my-mac.example.ts.net pnpm dev
```

Choose **Settings → Connect phone → Enable pairing**. The proxy should forward the original Host to `http://127.0.0.1:4319`. Set `SLOPWORKS_PHONE_PORT` to change this local port. A stable address remembers enabled access and paired devices for up to 30 days when you restart with the same origin. Turning access off removes these sessions. Shut down the proxy separately if you no longer need it.

## Agent permissions

On the Mac, open **Settings → Agent permissions**, select the project and choose **Allow commands**. This grants access to all signed-in and paired devices for that project. Only enable it for trusted projects and devices. A task can run commands, access the network, read repository history and use tools and skills configured on the Mac. Those actions can have effects before you approve a review. The temporary directory and file filters do not isolate malicious code.

New chats use the project's permissions. Existing chats keep their original capabilities. **Disable commands** blocks future command-enabled turns, including replies, until you grant access again. Stop active work first. Changing the project settings version resets access.

## Send work and review it

1. Install and sign in to [Codex](https://learn.chatgpt.com/docs/non-interactive-mode) or [Claude Code](https://code.claude.com/docs/en/headless) on the Mac. Restart Slopworks after installing a CLI.
2. Tap **+** in the feed. Select the project and coding agent, describe a change and send. For example, “Show the number of results next to the search field.” Attach or paste an image for reference. For a linked project, choose one writable repository. Turn on [Autopilot](guide.md#run-autopilot) to keep going within a limit. Leave the request blank for the agent to choose the first task. Focused keeps improving that feature. Open-ended can explore the rest of the project.
3. Reply to questions in the conversation. You can switch views or lock the phone. Reopen a chat from **Chats** or the speech bubble on its review. A task waiting for an answer pauses until you respond, stop it or reach its deadline.
4. Use **View change** to inspect the screenshots, verification and diff. **Feedback** lets you mark an area or video frame. Use **Attach to chat** in the current review to add the selection to your reply. Choose **Save feedback only** for a manual handoff. A new revision replaces the open one only once it has its own evidence.
5. **Approve → Merge locally** updates the Mac’s release branch. The agent cannot approve. Releases to a Git remote or a deployment service remain separate.

<img src="phone.jpg" alt="Example phone conversation leading to a review of a hike duration filter" width="325">

## Notifications

Open **Settings → Enable notifications** on the signed-in phone. [iPhone and iPad web push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) requires iOS or iPadOS 16.4 or newer and a Home Screen web app. Use Safari’s **Share → Add to Home Screen**, then open Slopworks from its icon. If asked, sign in with your email there. For QR access, use **New code** on the Mac to pair that window.

An alert opens a task or review. Push payloads include the event type and a random record ID. The app loads project content after checking the session. Notifications use your browser’s push service for the current session. If the session expires, sign in and enable notifications again. Turn them off in Settings. They are optional. The feed refreshes while visible.

## Where the work happens

A direct task uses your installed CLI and its account. Normal usage limits and charges apply. Slopworks saves conversations and reference images in local storage. Eligible source, messages and screenshots can reach the agent provider. Keep secrets out of the repository and prompt.

Without command access, Slopworks supplies the last 20 messages, review summary and relevant image to a fresh CLI turn. It exports [eligible tracked files](../server/repository.ts) without Git metadata. Codex uses workspace writes with user configuration and web search disabled. Claude Code uses restricted mode with file edits enabled. These turns have a 30-minute limit.

With command access, Slopworks runs [Codex in non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) with workspace writes and network access, or [Claude Code in auto mode](https://code.claude.com/docs/en/permission-modes). CLI policies, sign-in, model availability and tool permissions still apply. The agent can run builds, tests and temporary servers. It has a private Git index and refs at the pinned base, with access to the connected repository’s Git objects, including history of files excluded from the working copy. It has no configured Git remote. Slopworks passes a limited environment to the CLI. Interactive terminal prompts are unavailable.

Turns with command access have a three-hour limit. Slopworks resumes the native session when available and shows activity without streaming command output. A question keeps the working copy until you reply or stop. Answering without changes, submitting a change or stopping discards the temporary files. Follow-ups start from the latest applicable pinned commit. After a failure, **Retry task** uses the saved conversation in a fresh CLI session. Restarting Slopworks never automatically starts a paid turn.

Slopworks submits only declared text edits through a temporary Git index and runs the [same checks and release limits](guide.md#data-and-limits) as terminal submissions. Approval stays separate. CLI sessions can also be retained by your coding tool according to its settings.

Use trusted projects and devices. Project checks can execute code on the Mac before release. File filtering and temporary directories cannot isolate a malicious repository. The CLI and local releases stay on the Mac. Hosted GitHub reviews keep their own publishing flow.
