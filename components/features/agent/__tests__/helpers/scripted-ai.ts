/**
 * The AI API with scripted answers, for tests that run the real AI SDK: each
 * request the app sends gets the next answer, in the SDK's stream format.
 */
import { act } from '@testing-library/react';
import { ReadableStream } from 'node:stream/web';

type Chunk = Record<string, unknown>;
export type Call = [toolName: string, input: Record<string, unknown>];

/** A tool call in a request: its name, what the AI asked for and what the app answered. */
type ToolPart = { type: string; toolCallId: string; state?: string; output?: Record<string, unknown>; errorText?: string };
type Request = { messages: { role: string; parts: (ToolPart & { text?: string })[] }[]; potContext?: { currency: string } };

/** How an answer ends after its last chunk: an Error is a lost connection, and one that hangs never ends. */
type End = 'done' | 'hangs' | Error;

let nextId = 0;

export class ScriptedAi {
    /** What the app sent, oldest first. */
    requests: Request[] = [];
    private answers: { chunks: Chunk[]; end: End }[] = [];
    private held: Promise<void> | null = null;

    constructor() {
        globalThis.fetch = (async (_url: string, init: { body: string; signal: AbortSignal }) => {
            this.requests.push(JSON.parse(init.body));
            await this.held;
            const { chunks, end } = this.answers.shift() ?? { chunks: says('Done.'), end: 'done' };
            const stopped = new Promise<never>((_, reject) => {
                init.signal.addEventListener('abort', () => reject(new DOMException('The request was stopped', 'AbortError')));
            });
            stopped.catch(() => {});
            if (chunks.length === 0 && end === 'hangs') return stopped;
            if (chunks.length === 0 && end instanceof Error) throw end;
            return {
                ok: true,
                body: new ReadableStream({
                    async start(stream) {
                        stream.enqueue(Buffer.from(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')));
                        if (end === 'done') return stream.close();
                        if (end === 'hangs') return stopped.catch((reason) => stream.error(reason));
                        setTimeout(() => stream.error(end), 50); // once the app has read the chunks
                    },
                }),
            };
        }) as unknown as typeof fetch;
    }

    /** The answers to the next requests. An Error is a request that does not get through. */
    willAnswer(...answers: (Chunk[] | Error)[]) {
        this.answers.push(...answers.map((answer) =>
            answer instanceof Error ? { chunks: [], end: answer } : { chunks: answer, end: 'done' as const }));
    }

    /** The answer to the next request begins with these chunks, if any, and then breaks off. */
    willBreakOff(end: Exclude<End, 'done'>, chunks: Chunk[] = []) {
        this.answers.push({ chunks, end });
    }

    /** The AI takes its time: its next answer comes when the returned function is called. */
    hold() {
        let release = () => {};
        this.held = new Promise<void>((resolve) => { release = resolve; });
        return () => act(async () => { this.held = null; release(); });
    }

    /** What the last request says the user decided on the proposals in it, oldest first. */
    toldDecisions() {
        return (this.requests.at(-1)?.messages ?? []).flatMap((message) => message.parts)
            .filter((part) => part.type === 'tool-confirmChangeSet').map((part) => part.output);
    }

    /** What the last request says the AI did: a tool call with its result, or the kind of thing it said. */
    toldItsOwnParts() {
        return (this.requests.at(-1)?.messages ?? []).filter((message) => message.role === 'assistant')
            .flatMap((message) => message.parts).filter((part) => part.type !== 'step-start')
            .map((part) => [part.type, part.state]);
    }

    /** What the user wrote, in the last request. */
    toldNotes() {
        return (this.requests.at(-1)?.messages ?? []).filter((message) => message.role === 'user').map((message) => message.parts[0].text);
    }
}

/** One AI step that calls these tools. */
export const calls = (...toolCalls: Call[]): Chunk[] => [
    { type: 'start' }, { type: 'start-step' },
    ...toolCalls.map(([toolName, input]) => ({ type: 'tool-input-available', toolCallId: `call_${++nextId}`, toolName, input })),
    { type: 'finish-step' }, { type: 'finish' },
];

/** The beginning of an AI step: these tool calls, and then half a thought and half a tool call. */
export const halfAnswer = (...toolCalls: Call[]): Chunk[] => [
    ...calls(...toolCalls).slice(0, -2),
    { type: 'reasoning-start', id: 'thought' }, { type: 'reasoning-delta', id: 'thought', delta: 'The user' },
    { type: 'tool-input-start', toolCallId: `call_${++nextId}`, toolName: 'confirmChangeSet' },
];

/** One AI step that only says something. */
export const says = (delta: string): Chunk[] => [
    { type: 'start' }, { type: 'start-step' },
    { type: 'text-start', id: 'text' }, { type: 'text-delta', id: 'text', delta }, { type: 'text-end', id: 'text' },
    { type: 'finish-step' }, { type: 'finish' },
];
