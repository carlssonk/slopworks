# Retired workflow experiments

This page records a product decision. The [development plan](../PLAN.md) and [guide](guide.md) describe the current product.

Slopworks previously offered Solo, Studio, Explore and Split. They tried different ways to budget work across one or more coding agents. Studio assigned a lead, builder and reviewer. The former Explore workflow generated alternatives. Split divided an objective into separate edits and integrated them. Those choices and their dispatch paths have been removed.

## What we learned

The owner can define a durable outcome, share examples and decide what to publish. The builder can choose how to reach that outcome. Keeping separate paths added configuration and duplicated handling for verification, retries, cancellation and approval.

The earlier pilot collected blind preferences and shared review time across four Headlights pairs. Six Trail log and Colorpress pairs served as calibration. The study could not establish per-mode acceptance rates or owner minutes. The [disposable Join trial](milestone-validation.md#disposable-project-trials) measured scripted requests and browser checks. The results describe those particular runs.

## What remains

- Independent checks on a pinned original and candidate, recordings and diff inspection.
- One review decision on an exact commit, with redirects and revision history.
- Parallel work across independent projects and fresh checks after a branch change.
- [Explore and Autopilot](guide.md#explore-and-autopilot) use project guidance, approved files and a time budget. Today’s Explore finds an improvement toward a goal and can implement one change per session.
- Follow-up outcomes, active review time and reported usage in Insights.

For existing reviews and schedules, see [upgrading](handoff.md#b-execution-and-upgrades). The previous design document is retained in Git history.
