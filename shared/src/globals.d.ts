// TextEncoder exists both in browsers and in Node.js, but this package compiles without DOM or Node types.
// Only the part used here is declared. This file is not copied to dist.
declare class TextEncoder {
  encode(input?: string): Uint8Array
}
