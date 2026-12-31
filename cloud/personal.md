# Cloudflare Containers and a private GitHub App

The [hosted review flow](README.md#what-runs) can use a separate container for each verification and publication. It needs no GitHub Actions control repository. Never install the GitHub App on projects you do not trust. Verification can run project code before review.

## 1. Prepare the Worker

Use Node 24, pnpm 10, Git, Docker and a Cloudflare account with [Containers](https://developers.cloudflare.com/containers/configuration/wrangler/) enabled. Run these commands from your trusted Slopworks checkout.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm exec wrangler login
pnpm cloud:init
```

The last command creates an ignored `wrangler.personal.jsonc`. It reuses the hostname, D1, R2 and Access variables from `wrangler.production.jsonc` if present. It never replaces an existing file or deploys anything. Deploying the same Worker name and route updates the existing service. Let pending jobs finish before switching backends.

For a new installation, [create D1, private R2 and Access](README.md#cloudflare). Update the generated config with your database ID, bucket name, custom hostname, HTTPS origin, owner email, Access team and owner application AUD. [Configure each project](../docs/guide.md#connect-a-project) in the feed. Project settings live in D1.

Use an owner-only Access application for the hostname and a more specific Service Auth application for `/jobs/*`. Allow a separate [service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) for the containers. Keep the two standard Access client headers enabled. Slopworks uses Authorization for a separate, scoped credential.

## 2. Grant GitHub access

Create a private GitHub App, turn off webhooks and grant repository Contents read and write. Install it only on the target repositories. Put its numeric ID as a string in `vars.GITHUB_APP_ID`. Store the generated private key outside the checkout. The picker uses a metadata-only token to list repositories from each active installation. For repository contents the Worker issues [installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) for one repository at a time. Verification jobs receive read access. Only publication requests write access.

To add a repository later, grant access in [GitHub App settings](https://github.com/settings/installations), then choose **Projects → Connect project → Refresh**. Search and inspect the repository before saving. No redeployment is needed. GitHub App deployments ignore the old `PROJECTS` variable. If you previously used it to limit a broad installation, narrow the installation in GitHub before upgrading.

### Projects with several repositories

Grant the installation access to every repository that belongs to the project. In **Projects**, open the repository count to [link and configure them](../docs/guide.md#work-across-repositories). Use read-only access for dependencies that should only participate in checks.

The Sandbox requests a read token per selected repository during verification. A publication job requests write access only for repositories with a reviewed commit. If you use the Actions runner, ensure its read and publication credentials cover the relevant repositories. Each push checks the expected branch tip. A failure on a later push leaves earlier changes published. Restore the required access or resolve the branch protection issue and retry publication from the review.

## 3. Deploy

Review the ignored file and confirm the hostname is protected before deploying. The Worker checks Access independently. Use the container service token for these two Access secrets and replace the example key path.

```sh
pnpm verify
pnpm exec wrangler d1 migrations apply DB --remote -c wrangler.personal.jsonc
pnpm exec wrangler deploy -c wrangler.personal.jsonc
pnpm exec wrangler secret put ACCESS_CLIENT_ID -c wrangler.personal.jsonc
pnpm exec wrangler secret put ACCESS_CLIENT_SECRET -c wrangler.personal.jsonc
openssl pkcs8 -topk8 -nocrypt -in /path/to/app.pem | pnpm exec wrangler secret put GITHUB_APP_KEY -c wrangler.personal.jsonc
```

Check signed-out access to the homepage, an asset and `/api/state`. Keep R2 private and retain evidence and the Git bundle for each review. Test Chromium and command checks on a disposable project before using the installation for real releases. CLI scenarios and setup commands require Bubblewrap and Linux user namespaces.

## Deploy updates

Use a clean checkout, Docker and Wrangler access. Apply any pending D1 migrations first.

```sh
pnpm cloud:deploy
```

The deploy command builds first, holds new jobs, waits for running jobs, deploys and lets the new Worker resume verification. Submissions during the hold show **Queued · Slopworks is updating**. Setup tests and publication require a retry after the hold. `DEPLOY_WAIT_MINUTES` controls how long to wait for active jobs. A failed deployment releases its hold. A stale hold expires.

The [test workflow](../.github/workflows/test.yml) can deploy passing changes on `main` when you configure a `production` environment limited to that branch. Use environment secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `WRANGLER_CONFIG`. The latter contains the complete ignored configuration. See the [upgrade notes](../docs/handoff.md) before replacing an older Worker.
