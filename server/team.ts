import { z } from 'zod'
import type { State, Studio } from '../src/model.ts'
import {
  accessories,
  connections,
  defaults,
  eyes,
  palettes,
  roles,
  shapes,
  titles,
  type Team,
  type Teammate,
} from '../src/team.ts'

const profile = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(24)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  specialty: z.string().trim().min(1).max(64),
  instructions: z.string().trim().max(800),
  connection: z.string().min(1).max(80),
  shape: z.enum(shapes),
  palette: z.enum(palettes),
  eyes: z.enum(eyes),
  accessory: z.enum(accessories),
})
function resolve(state: State, team: Team, role: Teammate) {
  const choice = connections(state).find((c) => c.key === team[role].connection)
  if (!choice)
    throw Error('Choose a compatible ' + titles[role].toLowerCase() + ' connection in Agents.')
  return choice.label
}
export function editTeam(state: State, body: unknown) {
  const edit = z.strictObject({ role: z.enum(roles), profile }).safeParse(body)
  if (!edit.success) throw Error('Invalid Studio profile. Check the name, avatar and instructions.')
  const { role, profile: person } = edit.data
  const team = { ...(state.team ?? defaults), [role]: person }
  resolve(state, team, role)
  const names = roles.map((r) => team[r].name.toLowerCase())
  if (new Set(names).size !== roles.length || names.includes('slopworks'))
    throw Error('Choose a distinct name for each teammate.')
  return team
}
export function snapshot(state: State, prior?: Studio) {
  const team = structuredClone(prior ? (prior.team ?? defaults) : (state.team ?? defaults))
  const connections = {
    Atlas: resolve(state, team, 'Atlas'),
    Mika: resolve(state, team, 'Mika'),
    Scout: resolve(state, team, 'Scout'),
  }
  return { team, connections: prior?.connections ?? connections }
}
