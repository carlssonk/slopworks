import { repositories, busy, type Project, type State } from '../src/model.ts'

// Keep the project ID so old review cards and recordings still resolve.
export function projectLists(state: State) {
  return {
    projects: state.projects.filter((p) => !p.disconnected),
    disconnected: state.projects.filter((p) => p.disconnected),
  }
}

// Copy on the first settings change so queued runs and later worker callbacks
// see the same inputs as the original submission.
export function preserveBuildProfiles(state: State, project: Project) {
  for (const run of state.runs) {
    if (run.project === project.id && busy(run)) run.buildProfile ??= structuredClone(project)
  }
}

export function connected(state: State, id: string) {
  const project = state.projects.find((p) => p.id === id && !p.disconnected)
  if (!project) throw new Error('Project is not connected.')
  return project
}

export function attach(state: State, project: Project) {
  if (
    state.projects.some(
      (p) =>
        !p.disconnected &&
        repositories(p).some((r) =>
          project.github
            ? r.path.toLowerCase() === project.path.toLowerCase()
            : r.path === project.path,
        ),
    )
  )
    throw Error('Already connected.')
  const previous = state.projects.find((p) =>
    project.github ? p.path.toLowerCase() === project.path.toLowerCase() : p.path === project.path,
  )
  if (!previous) state.projects.push(project)
  else {
    if (!previous.disconnected) throw new Error('Already connected.')
    project.id = previous.id
    if (previous.linked?.length) throw Error('Remove linked repositories before disconnecting.')
    state.projects[state.projects.indexOf(previous)] = project
  }
  return project
}

export function disconnect(state: State, id: string) {
  const project = connected(state, id)
  if (state.runs.some((r) => r.project === id && (busy(r) || r.status === 'review')))
    throw new Error('Finish this project’s runs and pending reviews before disconnecting.')
  if (project.linked?.length)
    throw Error('Remove linked repositories before disconnecting the project.')
  project.disconnected = true
}
