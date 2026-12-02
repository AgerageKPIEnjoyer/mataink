// The top-up state machine with fake timers and fake requests.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransactionStatus } from '@mataink/shared'
import { ApiError, NETWORK_ERROR_MESSAGE } from '../../api/http.ts'
import {
  canCloseTopUp,
  DECLINED_MESSAGE,
  pollPayment,
  runTopUp,
  UNDELIVERED_MESSAGE,
} from './topUpFlow.ts'
import type { TopUpRequests, TopUpState } from './topUpFlow.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** Answers one status per call; the last one repeats. */
const statuses = (...values: (TransactionStatus | Error)[]) =>
  vi.fn(async (): Promise<TransactionStatus> => {
    const next = values.length > 1 ? values.shift()! : values[0]!
    if (next instanceof Error) throw next
    return next
  })

describe('pollPayment', () => {
  it('asks every second until the payment is settled', async () => {
    const fetchStatus = statuses('pending', 'pending', 'completed')
    const result = pollPayment({ fetchStatus, signal: new AbortController().signal })

    await vi.advanceTimersByTimeAsync(999)
    expect(fetchStatus).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1001)

    await expect(result).resolves.toBe('completed')
    expect(fetchStatus).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps asking after a failed request', async () => {
    const fetchStatus = statuses(new Error('offline'), 'failed')
    const result = pollPayment({ fetchStatus, signal: new AbortController().signal })

    await vi.advanceTimersByTimeAsync(1000)

    await expect(result).resolves.toBe('failed')
  })

  it('gives up after 15 seconds', async () => {
    const fetchStatus = statuses('pending')
    let settled: string | undefined
    void pollPayment({ fetchStatus, signal: new AbortController().signal }).then((value) => (settled = value))

    await vi.advanceTimersByTimeAsync(14_999)
    expect(settled).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)

    expect(settled).toBe('timeout')
    const calls = fetchStatus.mock.calls.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(fetchStatus).toHaveBeenCalledTimes(calls)
  })

  it('gives up even when a request never answers', async () => {
    const result = pollPayment({ fetchStatus: () => new Promise(() => undefined), signal: new AbortController().signal })

    await vi.advanceTimersByTimeAsync(15_000)

    await expect(result).resolves.toBe('timeout')
  })

  it('stops at once when aborted', async () => {
    const fetchStatus = statuses('pending')
    const controller = new AbortController()
    const result = pollPayment({ fetchStatus, signal: controller.signal })

    await vi.advanceTimersByTimeAsync(2000)
    controller.abort()

    await expect(result).resolves.toBe('aborted')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('asks nothing when already aborted', async () => {
    const fetchStatus = statuses('pending')
    const controller = new AbortController()
    controller.abort()

    await expect(pollPayment({ fetchStatus, signal: controller.signal })).resolves.toBe('aborted')
    expect(fetchStatus).not.toHaveBeenCalled()
  })
})

function setup(options: { status?: TransactionStatus; sandbox?: TopUpRequests['completeSandbox'] } = {}) {
  const requests = {
    createTopUp: vi.fn(async () => ({ transactionId: 7, status: 'pending' as const, providerPaymentId: 'sbx_1' })),
    getPayment: vi.fn(async () => ({ id: 7, status: options.status ?? ('completed' as TransactionStatus), coins: 500 })),
    completeSandbox: options.sandbox === undefined ? vi.fn(async () => undefined) : options.sandbox,
  }
  const states: TopUpState[] = []
  const controller = new AbortController()
  const run = (simulateFailure = false) =>
    runTopUp({
      request: { packageId: 2, method: 'google_pay' },
      simulateFailure,
      requests,
      signal: controller.signal,
      onState: (state) => states.push(state),
    })
  return { requests, states, controller, run }
}

describe('runTopUp', () => {
  it('goes from creating through waiting to success', async () => {
    const { requests, states, run } = setup()

    await run()

    expect(states).toEqual([{ step: 'creating' }, { step: 'waiting' }, { step: 'success', coins: 500 }])
    expect(requests.createTopUp).toHaveBeenCalledWith({ packageId: 2, method: 'google_pay' })
    expect(requests.completeSandbox).toHaveBeenCalledWith('sbx_1', 'succeeded')
  })

  it('reports a declined payment when the failure is simulated', async () => {
    const { requests, states, run } = setup({ status: 'failed' })

    await run(true)

    expect(requests.completeSandbox).toHaveBeenCalledWith('sbx_1', 'failed')
    expect(states.at(-1)).toEqual({ step: 'failed', message: DECLINED_MESSAGE })
  })

  it('returns to the form with the reason when the payment cannot be created', async () => {
    const { requests, states, run } = setup()
    requests.createTopUp.mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'Забагато запитів'))

    await run()

    expect(states.at(-1)).toEqual({ step: 'idle', error: 'Забагато запитів' })
    expect(requests.completeSandbox).not.toHaveBeenCalled()
  })

  it('fails at once, without waiting for a timeout, when the gateway cannot deliver the result', async () => {
    const undelivered = vi.fn(async () => {
      throw new ApiError(502, 'PAYMENT_GATEWAY_ERROR', 'шлюз')
    })
    const { requests, states, run } = setup({ status: 'pending', sandbox: undelivered })

    // No timers are advanced: the run must end by itself.
    await run()

    expect(states.at(-1)).toEqual({ step: 'failed', message: UNDELIVERED_MESSAGE })
    expect(requests.getPayment).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not call a payment failed when it was applied despite the error', async () => {
    const undelivered = vi.fn(async () => {
      throw new ApiError(502, 'PAYMENT_GATEWAY_ERROR', 'шлюз')
    })
    const { states, run } = setup({ status: 'completed', sandbox: undelivered })

    await run()

    expect(states.at(-1)).toEqual({ step: 'success', coins: 500 })
  })

  it('polls when the connection was lost, because the result may have arrived', async () => {
    const offline = vi.fn(async () => {
      throw new ApiError(0, 'NETWORK_ERROR', NETWORK_ERROR_MESSAGE)
    })
    const { states, run } = setup({ status: 'completed', sandbox: offline })

    await run()

    expect(states.at(-1)).toEqual({ step: 'success', coins: 500 })
  })

  it('times out with a real provider that stays silent', async () => {
    const { states, run } = setup({ status: 'pending', sandbox: null })
    const done = run()

    await vi.advanceTimersByTimeAsync(15_000)
    await done

    expect(states.at(-1)).toEqual({ step: 'timeout' })
  })

  it('reports nothing and stops asking once the window was closed', async () => {
    const { requests, states, controller, run } = setup({ status: 'pending' })
    const done = run()
    await vi.advanceTimersByTimeAsync(2000)

    controller.abort()
    await done
    const calls = requests.getPayment.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)

    expect(states.map((state) => state.step)).toEqual(['creating', 'waiting'])
    expect(requests.getPayment).toHaveBeenCalledTimes(calls)
  })
})

describe('canCloseTopUp', () => {
  it('blocks closing only while the payment is being created', () => {
    expect(canCloseTopUp({ step: 'creating' })).toBe(false)
    for (const state of [{ step: 'idle', error: null }, { step: 'waiting' }, { step: 'timeout' }] as TopUpState[]) {
      expect(canCloseTopUp(state)).toBe(true)
    }
  })
})
