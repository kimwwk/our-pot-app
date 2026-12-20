/**
 * What the real AI SDK needs and jsdom does not have. Import this before anything that loads the SDK.
 */
import { ReadableStream, TextDecoderStream, TransformStream, WritableStream } from 'node:stream/web';

Object.assign(globalThis, {
    ReadableStream, TextDecoderStream, TransformStream, WritableStream,
    structuredClone: (value: unknown) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value))),
});
