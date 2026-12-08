// Answering a request that is refused while its body may still be on the way.
//
// Uploads are refused (401, 403, 404, 409, 413, 429) before their body has arrived. For a client that asked for
// "Connection: close", as reverse proxies do, Node closes the connection as soon as the answer is complete, while the
// client is still writing: it sees a broken connection (502 behind a proxy) instead of the answer, and cannot react to
// it. So the rest of the body is read and dropped first, within limits of size and time.
import type { Request, Response } from 'express'
import { ARCHIVE_MAX_BYTES } from '@mataink/shared'
import type { ApiErrorBody } from '@mataink/shared'

const MB = 1024 * 1024

export interface DrainLimits {
  /** For everybody else: guests, bad or expired tokens, requests that no per-user rate limit has let through. */
  smallBytes: number
  /** For a signed-in user whose request passed a rate limit: the largest upload of the API, with its framing. */
  largeBytes: number
  /** The longest silence of the sender. */
  idleMs: number
  /** The longest time for reading all that is left. */
  totalMs: number
  /** How long the connection stays open after an answer that did not wait for the body, so that it can arrive. */
  lingerMs: number
}

export const DEFAULT_DRAIN_LIMITS: DrainLimits = {
  smallBytes: MB,
  largeBytes: ARCHIVE_MAX_BYTES + 10 * MB,
  idleMs: 15_000,
  totalMs: 120_000,
  lingerMs: 1_000,
}

/** 'complete': nothing is left. 'too_large': more than allowed is left unread. 'gone': there is nobody to answer. */
export type Drained = 'complete' | 'too_large' | 'gone'

/**
 * Reads and drops what is left of the body, at most `maxBytes`. A sender that is silent for too long, or takes too
 * long altogether, loses the connection.
 */
export function drainBody(req: Request, maxBytes: number, limits: DrainLimits): Promise<Drained> {
  if (req.complete) return Promise.resolve('complete')
  if (req.destroyed) return Promise.resolve('gone')
  if (Number(req.headers['content-length']) > maxBytes) return Promise.resolve('too_large')

  return new Promise((resolve) => {
    let received = 0
    const finish = (result: Drained): void => {
      clearTimeout(idle)
      clearTimeout(total)
      req.off('data', count).off('end', ended).off('close', gone).off('error', gone)
      resolve(result)
    }
    const ended = (): void => finish('complete')
    const gone = (): void => finish('gone')
    const cutOff = (): void => {
      finish('gone')
      req.socket.destroy()
    }
    const idle = setTimeout(cutOff, limits.idleMs)
    const total = setTimeout(cutOff, limits.totalMs)
    const count = (chunk: Buffer): void => {
      received += chunk.length
      if (received > maxBytes) {
        req.pause()
        finish('too_large')
      } else {
        idle.refresh()
      }
    }
    req.on('data', count).on('end', ended).on('close', gone).on('error', gone)
    req.resume()
  })
}

/**
 * The answer of a refused request. When the body is too large to be waited for, the answer goes out at once with
 * "Connection: close", nothing more is read, and the connection is closed a moment later. Closing it together with
 * the answer would reset it while the client is writing, and the reset can destroy the answer on its way.
 */
export async function sendRefusal(
  req: Request,
  res: Response,
  status: number,
  body: ApiErrorBody,
  limits: DrainLimits,
): Promise<void> {
  const maxBytes = req.withinUserLimit ? limits.largeBytes : limits.smallBytes
  const drained = await drainBody(req, maxBytes, limits)
  if (drained === 'gone') return
  if (drained === 'complete') {
    res.status(status).json(body)
    return
  }
  const payload = JSON.stringify(body)
  res.status(status).set({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(payload)),
    Connection: 'close',
  })
  res.write(payload)
  const timer = setTimeout(() => res.end(), limits.lingerMs)
  res.once('close', () => clearTimeout(timer))
}
