import type { ProjectLocation } from '../../../src/contracts/project'

export function projectPath(locations: readonly ProjectLocation[], locationId: string | null): ProjectLocation[] {
  if (!locationId) return []
  const byId = new Map(locations.map(location => [location.id, location]))
  const path: ProjectLocation[] = []
  let id: string | null = locationId
  while (id && path.length < locations.length) {
    const location = byId.get(id)
    if (!location) return []
    path.push(location)
    id = location.parentId
  }
  return id ? [] : path.reverse()
}
