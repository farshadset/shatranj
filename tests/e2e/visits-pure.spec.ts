import { expect, test } from '@playwright/test'

import { classifyUserAgent } from '../../src/lib/visits/classify'

/**
 * The device line of the visit counts: a class and an OS, never the agent
 * string. These are real strings from the three families the site is used on.
 */

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
const ANDROID_TABLET =
  'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

test('an iPhone is a mobile iOS device', () => {
  expect(classifyUserAgent(IPHONE)).toEqual({ device: 'mobile', os: 'iOS' })
})

test('an Android phone is mobile and an Android tablet is not', () => {
  expect(classifyUserAgent(ANDROID_PHONE)).toEqual({ device: 'mobile', os: 'Android' })
  expect(classifyUserAgent(ANDROID_TABLET)).toEqual({ device: 'tablet', os: 'Android' })
})

test('desktop agents keep their OS', () => {
  expect(classifyUserAgent(MAC)).toEqual({ device: 'desktop', os: 'macOS' })
  expect(classifyUserAgent(WINDOWS)).toEqual({ device: 'desktop', os: 'Windows' })
})

test('a missing agent is unknown rather than a guess', () => {
  expect(classifyUserAgent(null)).toEqual({ device: 'unknown', os: 'unknown' })
  expect(classifyUserAgent('')).toEqual({ device: 'unknown', os: 'unknown' })
})
