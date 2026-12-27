import { busy, type Project, type State } from '../src/model.ts'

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

export function attach(state: State, project: Project) {
  const previous = state.projects.find((p) =>
    project.github ? p.path.toLowerCase() === project.path.toLowerCase() : p.path === project.path,
  )
  if (!previous) state.projects.push(project)
  else {
    if (!previous.disconnected) throw new Error('Already connected.')
    project.id = previous.id
    state.projects[state.projects.indexOf(previous)] = project
  }
  return project
}

export function disconnect(state: State, id: string) {
  const project = connected(state, id)
  if (state.runs.some((r) => r.project === id && (busy(r) || r.status === 'review')))
    throw new Error('Finish this project’s runs and pending reviews before disconnecting.')
  project.disconnected = true
}
