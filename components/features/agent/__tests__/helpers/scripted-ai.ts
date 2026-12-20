/**
 * The AI API with scripted answers, for tests that run the real AI SDK: each
 * request the app sends gets the next answer, in the SDK's stream format.
 */
import { act } from '@testing-library/react';
import { ReadableStream } from 'node:stream/web';

type Chunk = Record<string, unknown>;
export type Call = [toolName: string, input: Record<string, unknown>];

/** A tool call in a request: its name, what the AI asked for and what the app answered. */
type ToolPart = { type: string; toolCallId: string; state: string; output?: Record<string, unknown>; errorText?: string };
type Request = { messages: { role: string; parts: (ToolPart & { text?: string })[] }[]; potContext?: { currency: string } };

let nextId = 0;

export class ScriptedAi {
    /** What the app sent, oldest first. */
    requests: Request[] = [];
    private answers: (Chunk[] | Error)[] = [];
    private held: Promise<void> | null = null;

    constructor() {
        globalThis.fetch = (async (_url: string, init: { body: string }) => {
            this.requests.push(JSON.parse(init.body));
            await this.held;
            const answer = this.answers.shift() ?? says('Done.');
            if (answer instanceof Error) throw answer;
            const bytes = Buffer.from(answer.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(''));
            return { ok: true, body: new ReadableStream({ start(stream) { stream.enqueue(bytes); stream.close(); } }) };
        }) as unknown as typeof fetch;
    }

    /** The answers to the next requests. An Error is a request that does not get through. */
    willAnswer(...answers: (Chunk[] | Error)[]) {
        this.answers.push(...answers);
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

/** One AI step that only says something. */
export const says = (delta: string): Chunk[] => [
    { type: 'start' }, { type: 'start-step' },
    { type: 'text-start', id: 'text' }, { type: 'text-delta', id: 'text', delta }, { type: 'text-end', id: 'text' },
    { type: 'finish-step' }, { type: 'finish' },
];
