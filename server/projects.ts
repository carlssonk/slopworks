import { repositories, busy, type Project, type State } from '../src/model.ts'

// Keep the project ID so old review cards and recordings still resolve.
export function projectLists(state: State) {
  return {
    projects: state.projects.filter((p) => !p.disconnected),
    disconnected: state.projects.filter((p) => p.disconnected),
  }
}

export function connected(state: State, id: string) {
  const project = state.projects.find((p) => p.id === id && !p.disconnected)
  if (!project) throw new Error('Project is not connected.')
  return project
}

export function ensureAvailable(state: State, repo: Project) {
  const match = (r: Project) =>
    repo.github ? r.path.toLowerCase() === repo.path.toLowerCase() : r.path === repo.path
  if (state.projects.some((p) => !p.disconnected && repositories(p).some(match)))
    throw Error('Already connected.')
  return state.projects.find(match)
}

export function attach(state: State, project: Project) {
  const previous = ensureAvailable(state, project)
  if (!previous) state.projects.push(project)
  else {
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
