FROM node:24-bookworm
WORKDIR /opt/slopworks
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Keep stable tools cached across changes to the project lockfile.
RUN apt-get update && apt-get install -y --no-install-recommends git bubblewrap \
    && rm -rf /var/lib/apt/lists/*
RUN --mount=type=cache,target=/root/.npm npm install --global pnpm@10.24.0
RUN --mount=type=cache,target=/root/.npm npm install --global @openai/codex@0.180.0

COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm exec playwright install-deps chromium && rm -rf /var/lib/apt/lists/*
RUN pnpm exec playwright install --only-shell chromium

COPY server ./server
# The runner imports shared contracts and review policies at runtime.
COPY src/*.ts ./src/
COPY cloud ./cloud
USER node
# Node 24 loads the runner directly, including under Linux CPU emulation.
ENTRYPOINT ["node","cloud/remote.ts"]
