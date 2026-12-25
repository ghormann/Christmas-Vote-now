/**
 * Whether to invite people to the Christmas Eve countdown. Off from December 25
 * through January 15, when the event has just happened and the invitation would
 * read as stale; on the rest of the year. Keep in step with inviteToCountdown()
 * in src/lib/displayYears.ts in the thehormanns.net repo.
 */
export function inviteToCountdown(now = new Date()) {
  const month = now.getMonth()
  const day = now.getDate()
  return !((month === 11 && day >= 25) || (month === 0 && day <= 15))
}
