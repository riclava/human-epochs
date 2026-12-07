import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectLocation } from '../../../src/contracts/project'
import { projectPath } from './project-path'

type ActiveLocation = { conversationId: string; locationId: string | null }
type LocationFocus = { id: string }

export function useConversationLocations(locations: readonly ProjectLocation[], conversationId: string | null, listedLocationId?: string | null) {
  const [expandedLocations, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [snapshotLocation, setSnapshotLocation] = useState<ActiveLocation | null>(null)
  const [locationToFocus, setLocationToFocus] = useState<LocationFocus | null>(null)
  // Older conversations can be opened from search without appearing in the recent list.
  const locationId = listedLocationId !== undefined ? listedLocationId
    : snapshotLocation?.conversationId === conversationId ? snapshotLocation.locationId : null
  const pathIds = useMemo(() => projectPath(locations, locationId).map(location => location.id), [locations, locationId])

  const expand = useCallback((ids: readonly string[]) => {
    setExpanded(current => ids.every(id => current.has(id)) ? current : new Set([...current, ...ids]))
  }, [])

  const previousPath = useRef('')
  useEffect(() => {
    const signature = [conversationId, ...pathIds].join('/')
    // A fresh read of the same path should not reopen a branch the user just collapsed.
    if (previousPath.current === signature) return
    previousPath.current = signature
    expand(pathIds)
  }, [conversationId, pathIds, expand])

  const readActiveLocation = useCallback((id: string, location: string | null) => {
    setSnapshotLocation(current => current?.conversationId === id && current.locationId === location
      ? current : { conversationId: id, locationId: location })
  }, [])

  function expandLocation(id: string) {
    expand(projectPath(locations, id).map(location => location.id))
  }

  function toggleLocation(id: string) {
    setExpanded(current => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  function requestLocationFocus(id: string) {
    expandLocation(id)
    setLocationToFocus({ id })
  }

  const finishLocationFocus = useCallback((request: LocationFocus) => {
    setLocationToFocus(current => current === request ? null : current)
  }, [])

  return { expandedLocations, expandLocation, toggleLocation, readActiveLocation, locationToFocus, requestLocationFocus, finishLocationFocus }
}
