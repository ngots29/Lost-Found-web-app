const CLAIM_UPDATE_KINDS = new Set([
  'claim_approved',
  'claim_rejected',
  'schedule_proposed',
  'schedule_dispute',
  'schedule_agreed',
  'collected'
])

export function notificationDestination(kind, role) {
  if (kind === 'claim_submitted' && role === 'admin') return '/admin/claims?status=pending'
  if (CLAIM_UPDATE_KINDS.has(kind) && role === 'student') return '/my-claims'
  return null
}
