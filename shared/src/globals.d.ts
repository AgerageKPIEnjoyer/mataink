// TextEncoder exists both in browsers and in Node.js, but this package compiles without DOM or Node types.
// Only the part used here is declared. This file is not copied to dist.
declare class TextEncoder {
  encode(input?: string): Uint8Array
}

// The same for URL, which parseSocialLinks needs.
declare class URL {
  constructor(input: string)
  readonly protocol: string
  readonly href: string
}
