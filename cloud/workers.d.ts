// Expose the Worker-only module without adding Worker globals to Node and React.
declare module 'cloudflare:workers' {
  export const WorkerEntrypoint: typeof import('@cloudflare/workers-types').CloudflareWorkersModule.WorkerEntrypoint
}
