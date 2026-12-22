import type { UIMessage } from 'ai';
import { MAX_TOOL_ERROR_ROUNDS, gaveUpAfterToolErrors, shouldResendToAi, trailingToolErrorRounds } from '../tool-error-rounds';

type Part = UIMessage['parts'][number];
let nextId = 0;

const failed = (): Part => ({
  type: 'tool-createTransactionChangeRequest',
  toolCallId: `call_${++nextId}`,
  state: 'output-error',
  input: { amount: 1500.5 },
  errorText: 'JPY has no decimals',
});
const succeeded = (): Part => ({
  type: 'tool-createTransactionChangeRequest',
  toolCallId: `call_${++nextId}`,
  state: 'output-available',
  input: { amount: 1500 },
  output: { success: true },
});
const waiting = (): Part => ({
  type: 'tool-confirmChangeSet',
  toolCallId: `call_${++nextId}`,
  state: 'input-available',
  input: { title: 'Konbini' },
});
const decided = (): Part => ({
  type: 'tool-confirmChangeSet',
  toolCallId: `call_${++nextId}`,
  state: 'output-available',
  input: { title: 'Konbini' },
  output: { success: true },
});
const text = (value: string): Part => ({ type: 'text', text: value });

/** A conversation whose AI reply went through the given rounds, one array of parts per round. */
function conversation(...rounds: Part[][]): UIMessage[] {
  return [
    { id: 'user', role: 'user', parts: [{ type: 'text', text: 'Konbini 1500' }] },
    { id: 'assistant', role: 'assistant', parts: rounds.flatMap((parts) => [{ type: 'step-start' } as Part, ...parts]) },
  ];
}

const failedRounds = (count: number) => Array.from({ length: count }, () => [failed()]);

describe('trailingToolErrorRounds', () => {
  it('counts the failed rounds at the end of the AI reply', () => {
    expect(trailingToolErrorRounds(conversation(...failedRounds(2)))).toBe(2);
  });

  it('starts again after a round in which every tool call worked', () => {
    expect(trailingToolErrorRounds(conversation([failed()], [failed()], [succeeded()], [failed()]))).toBe(1);
    expect(trailingToolErrorRounds(conversation([failed()], [succeeded()]))).toBe(0);
  });

  it('counts a round in which only some tool calls failed', () => {
    expect(trailingToolErrorRounds(conversation([succeeded(), failed()], [failed(), succeeded()]))).toBe(2);
  });

  it('stops counting at a round without tool calls', () => {
    expect(trailingToolErrorRounds(conversation([failed()], [text('Which amount?')], [failed()]))).toBe(1);
  });

  it('is 0 when the last message is from the user', () => {
    const messages = conversation(...failedRounds(5));
    messages.push({ id: 'user-2', role: 'user', parts: [{ type: 'text', text: 'Konbini 1500 yen' }] });
    expect(trailingToolErrorRounds(messages)).toBe(0);
    expect(trailingToolErrorRounds([])).toBe(0);
  });
});

describe('shouldResendToAi', () => {
  it('sends tool results back while the AI is still under the cap', () => {
    expect(shouldResendToAi({ messages: conversation([succeeded()]) })).toBe(true);
    expect(shouldResendToAi({ messages: conversation(...failedRounds(MAX_TOOL_ERROR_ROUNDS - 1)) })).toBe(true);
  });

  it(`stops after ${MAX_TOOL_ERROR_ROUNDS} failed rounds in a row`, () => {
    expect(shouldResendToAi({ messages: conversation(...failedRounds(MAX_TOOL_ERROR_ROUNDS)) })).toBe(false);
    expect(gaveUpAfterToolErrors(conversation(...failedRounds(MAX_TOOL_ERROR_ROUNDS)))).toBe(true);
  });

  it('keeps going when a success comes between the failures', () => {
    const messages = conversation([failed()], [failed()], [succeeded()], [failed()], [failed()]);
    expect(shouldResendToAi({ messages })).toBe(true);
    expect(gaveUpAfterToolErrors(messages)).toBe(false);
  });

  it("always sends back the user's decision on a proposal, even in a third failed round", () => {
    // The AI proposed in the same round as a failed call: the review waits for the user.
    const proposed = conversation([failed()], [failed()], [failed(), waiting()]);
    expect(shouldResendToAi({ messages: proposed })).toBe(false);
    expect(gaveUpAfterToolErrors(proposed)).toBe(false);

    // The user approved or asked for changes: the decision goes to the AI, no "try rephrasing".
    const answered = conversation([failed()], [failed()], [failed(), decided()]);
    expect(trailingToolErrorRounds(answered)).toBe(0);
    expect(shouldResendToAi({ messages: answered })).toBe(true);
    expect(gaveUpAfterToolErrors(answered)).toBe(false);
  });

  it('does not resend while a tool call still waits for the user, or after a text answer', () => {
    expect(shouldResendToAi({ messages: conversation([succeeded()], [waiting()]) })).toBe(false);
    expect(shouldResendToAi({ messages: conversation([failed()], [text('Done.')]) })).toBe(false);
    expect(gaveUpAfterToolErrors(conversation([failed()], [text('Done.')]))).toBe(false);
  });
});
