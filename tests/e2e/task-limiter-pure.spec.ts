import { expect, test } from '@playwright/test'

import { TaskLimiter, taskLimiterEnvInt } from '@/lib/server/task-limiter'

test.describe('task limiter', () => {
  test('runs up to the limit, queues bounded work, and refuses overflow', async () => {
    const limiter = new TaskLimiter({ limit: 1, maxQueue: 1 })
    let releaseFirst: () => void = () => {}
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    const first = limiter.run(async () => {
      await firstGate
      return 'first'
    })
    const second = limiter.run(async () => 'second')

    expect(limiter.activeCount).toBe(1)
    expect(limiter.queuedCount).toBe(1)
    await expect(limiter.run(async () => 'third')).rejects.toMatchObject({
      code: 'SERVER_BUSY',
      status: 503,
    })

    releaseFirst()
    await expect(first).resolves.toBe('first')
    await expect(second).resolves.toBe('second')
    expect(limiter.activeCount).toBe(0)
    expect(limiter.queuedCount).toBe(0)
  })

  test('a queued task gives up when the wait timeout expires', async () => {
    const limiter = new TaskLimiter({
      limit: 1,
      maxQueue: 1,
      waitTimeoutMs: 1_000,
      retryAfterSeconds: 3,
    })
    let releaseFirst: () => void = () => {}
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const first = limiter.run(async () => {
      await firstGate
      return 'first'
    })
    const queued = limiter.run(async () => 'queued')

    await expect(queued).rejects.toMatchObject({
      code: 'SERVER_BUSY',
      retryAfterSeconds: 3,
    })
    expect(limiter.queuedCount).toBe(0)

    releaseFirst()
    await expect(first).resolves.toBe('first')
    expect(limiter.activeCount).toBe(0)
  })

  test('environment values are clamped and zero survives a zero minimum', () => {
    const name = 'CHILLICHESS_TEST_TASK_LIMIT'
    const previous = process.env[name]
    try {
      process.env[name] = '0'
      expect(taskLimiterEnvInt(name, 3, 0, 10)).toBe(0)
      process.env[name] = '99'
      expect(taskLimiterEnvInt(name, 3, 0, 10)).toBe(10)
      process.env[name] = '-1'
      expect(taskLimiterEnvInt(name, 3, 0, 10)).toBe(3)
      delete process.env[name]
      expect(taskLimiterEnvInt(name, 3, 0, 10)).toBe(3)
    } finally {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    }
  })
})
