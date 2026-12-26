import type { Conversation, Space } from './Model'

// The personal space may arrive as null or as an omitted field.
// Callers pass only the user's own, already uploaded records.
export function moveChoices(records: Conversation[], target: Space | null, panel: string): Conversation[] {
  if (panel === 'create') return records
  const spaceId = target?.id ?? null
  return records.filter((row: Conversation) => {
    const here = (row.spaceId ?? null) === spaceId
    return panel === 'in' ? !here : here
  })
}

export function validDestination(source: Space | null, target: Space | null, spaces: Space[]): boolean {
  if (!target) return !!source
  return target.id !== source?.id && spaces.some((s: Space) =>
    s.id === target.id && s.name === target.name && s.partnerName === target.partnerName)
}

// Only keep a locally displayed one-time code while it still matches this
// space's server-side invitation. Other devices may replace it or revoke it.
export function activeInvitation(space: Space | null, now: number): string {
  const expiry = space?.inviteExpiresAt
  return space?.owner && !space.partnerName && expiry && Date.parse(expiry) > now ? expiry : ''
}
