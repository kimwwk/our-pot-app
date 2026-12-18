/**
 * A stand-in for the AI API (POST {NEXT_PUBLIC_BACKEND_URL}/api/chat).
 *
 * Each request the app sends gets the next scripted reply, streamed in the
 * AI SDK's UI message format. Tool calls are what the real model sends; the
 * app runs them on the phone, exactly as with the real API.
 */
import type { Page } from '@playwright/test';

type Chunk = Record<string, unknown>;
let nextId = 0;

/** One model step that calls the given tools. */
export function toolCalls(...calls: { toolName: string; input: Record<string, unknown> }[]): Chunk[] {
    return [
        { type: 'start' },
        { type: 'start-step' },
        ...calls.map(({ toolName, input }) => ({ type: 'tool-input-available', toolCallId: `call_${++nextId}`, toolName, input })),
        { type: 'finish-step' },
        { type: 'finish' },
    ];
}

/** One model step that answers with text. */
export function text(message: string): Chunk[] {
    const id = `text_${++nextId}`;
    return [
        { type: 'start' },
        { type: 'start-step' },
        { type: 'text-start', id },
        { type: 'text-delta', id, delta: message },
        { type: 'text-end', id },
        { type: 'finish-step' },
        { type: 'finish' },
    ];
}

/** Answer the app's AI requests in order. Returns the request bodies the app sent. */
export async function mockAiApi(page: Page, replies: Chunk[][]): Promise<unknown[]> {
    const requests: unknown[] = [];
    await page.route('**/api/chat', async (route) => {
        requests.push(route.request().postDataJSON());
        const reply = replies.shift() ?? text('Done.');
        await route.fulfill({
            status: 200,
            headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
            body: reply.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n',
        });
    });
    return requests;
}
