# Upgrading to review and release

The old general chat, paired agent runner, discovery, automatic repair, schedules, model settings and usage dashboards have been retired. The optional [phone workflow](phone.md) uses the existing owner email sign-in or a paired device. It relays a task to an installed CLI and keeps the conversation with its reviews. Existing jobs and schedules stay retired. Run `pnpm setup:agents` to let authors send commits directly to the local review feed with [`slopworks push`](guide.md#submit-from-the-terminal). For manual submission choose **Settings → Agent permissions → Import manually** when chat is available locally, or **Import change** otherwise.

## Before switching

1. Finish or stop outstanding jobs. Preserve any work you need as Git commits outside Slopworks. Stop personal runners and disable any external triggers you configured for old workflows.
2. Keep a backup of local state and evidence, or of hosted D1 and R2. Retain the source repositories and private Git refs referenced by open reviews.
3. For hosted installations, update the Worker and job image or Actions workflow together. Keep the existing database and bucket bindings. Review your deployment configuration and remove obsolete model credentials, pairings and external routines from those services separately.

## What happens to existing work

The local service reads the existing state directory. It keeps a one-time `history-before-review-only.json` copy when converting older workflows. Verified reviews keep their IDs, Git refs and media. Previously grouped candidates become individual records. Incomplete authoring jobs stop. Old schedules have no executor. Existing data on disk can still include historical instructions, feedback or other private material.

Hosted history is read from existing records. Older options and verified bundles remain addressable. New writes retire stored plan flags. The old creation and provider routes are gone. No deployment, credential deletion or remote data cleanup happens by changing the source tree.

A single unambiguous historical branch becomes the local release target. For a project with no previous target or several branches, open project settings on the desired branch and save once to confirm it. Projects with narrow file permissions keep them until you edit the scope. Run an end-to-end check on a disposable branch before publishing real changes.

See the [guide](guide.md), [review protocol](review-engine.md) and [hosted setup](../cloud/README.md).
