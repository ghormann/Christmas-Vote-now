import { describe, it, expect } from 'vitest'
import { inviteToCountdown } from '@/lib/countdown'

describe('inviteToCountdown', () => {
  it.each([
    ['late on Christmas Eve', new Date(2026, 11, 24, 23, 59), true],
    ['Christmas morning', new Date(2026, 11, 25, 0, 0), false],
    ["New Year's Day", new Date(2027, 0, 1, 12), false],
    ['January 15', new Date(2027, 0, 15, 23, 59), false],
    ['January 16', new Date(2027, 0, 16, 0, 0), true],
    ['the next November', new Date(2027, 10, 23, 18), true],
  ])('%s', (_label, now, expected) => {
    expect(inviteToCountdown(now)).toBe(expected)
  })
})
