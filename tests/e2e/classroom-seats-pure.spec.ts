import { expect, test } from '@playwright/test'

import { canMoveForColour, type ClassroomSeatParticipant } from '@/lib/classroom/seats'

const host: ClassroomSeatParticipant = { role: 'host', control: 'full' }
const student = (control: ClassroomSeatParticipant['control']): ClassroomSeatParticipant => ({
  role: 'student',
  control,
})

test.describe('classroom seats', () => {
  test('the coach moves both colours until a student takes a seat', () => {
    expect(canMoveForColour(host, [host], 'white')).toBe(true)
    expect(canMoveForColour(host, [host], 'black')).toBe(true)

    const white = student('white')
    expect(canMoveForColour(host, [host, white], 'white')).toBe(false)
    expect(canMoveForColour(host, [host, white], 'black')).toBe(true)
  })

  test('the coach takes the free seat, and none when both are taken', () => {
    const white = student('white')
    const black = student('black')
    expect(canMoveForColour(host, [host, white, black], 'white')).toBe(false)
    expect(canMoveForColour(host, [host, white, black], 'black')).toBe(false)

    expect(canMoveForColour(host, [host, black], 'white')).toBe(true)
    expect(canMoveForColour(host, [host, black], 'black')).toBe(false)
  })

  test('a student moves only their colour, or both with full control', () => {
    const white = student('white')
    expect(canMoveForColour(white, [host, white], 'white')).toBe(true)
    expect(canMoveForColour(white, [host, white], 'black')).toBe(false)

    const full = student('full')
    expect(canMoveForColour(full, [host, full], 'white')).toBe(true)
    expect(canMoveForColour(full, [host, full], 'black')).toBe(true)

    const none = student('none')
    expect(canMoveForColour(none, [host, none], 'white')).toBe(false)
    expect(canMoveForColour(none, [host, none], 'black')).toBe(false)
  })

  test('full control does not take a seat from the coach', () => {
    const full = student('full')
    expect(canMoveForColour(host, [host, full], 'white')).toBe(true)
    expect(canMoveForColour(host, [host, full], 'black')).toBe(true)
  })

  test('an active match overrides the classroom seats', () => {
    const white = { ...student('none'), id: 'white-id' }
    const black = { ...student('full'), id: 'black-id' }
    const hostPlayer = { ...host, id: 'host-id' }
    const match = {
      status: 'active' as const,
      whiteId: 'host-id',
      blackId: 'black-id',
    }

    expect(canMoveForColour(hostPlayer, [hostPlayer, white, black], 'white', match)).toBe(true)
    expect(canMoveForColour(hostPlayer, [hostPlayer, white, black], 'black', match)).toBe(false)
    expect(canMoveForColour(black, [hostPlayer, white, black], 'black', match)).toBe(true)
    expect(canMoveForColour(white, [hostPlayer, white, black], 'white', match)).toBe(false)
  })

  test('a finished match freezes the board until the coach clears it', () => {
    const white = { ...student('white'), id: 'white-id' }
    const black = { ...student('none'), id: 'black-id' }
    const match = {
      status: 'finished' as const,
      whiteId: 'white-id',
      blackId: 'black-id',
    }

    expect(canMoveForColour(white, [host, white, black], 'white', match)).toBe(false)
    expect(canMoveForColour(black, [host, white, black], 'white', match)).toBe(false)
    expect(canMoveForColour(host, [host, white, black], 'white', match)).toBe(false)
    expect(canMoveForColour(host, [host, white, black], 'black', match)).toBe(false)

    expect(canMoveForColour(white, [host, white, black], 'white', null)).toBe(true)
    expect(canMoveForColour(host, [host, white, black], 'black', null)).toBe(true)
  })
})
