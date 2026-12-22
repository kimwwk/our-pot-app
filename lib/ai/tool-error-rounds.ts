/**
 * A cap on the AI's automatic retries after failed tool calls.
 *
 * When a tool call fails (for example a yen amount with decimals), the app
 * sends the error back to the AI on its own so the AI can correct it. Every
 * resend is a new request to the API, so a model that keeps making the same
 * mistake would loop, paying for one AI call per round. After
 * MAX_TOOL_ERROR_ROUNDS failed rounds in a row the app stops resending and
 * asks the user to rephrase.
 *
 * All automatic resends continue the same assistant message, and each round
 * starts with a `step-start` part, so the rounds are counted inside the last
 * assistant message. A new message from the user starts the count again.
 */
import {
  getToolOrDynamicToolName,
  isToolOrDynamicToolUIPart,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from 'ai';

export const MAX_TOOL_ERROR_ROUNDS = 3;

/** The tool calls the app ran in each round of the message, oldest round first. */
function toolCallsPerRound(message: UIMessage) {
  const rounds: UIMessage['parts'][] = [[]];
  for (const part of message.parts) {
    if (part.type === 'step-start') rounds.push([]);
    else rounds[rounds.length - 1].push(part);
  }
  return rounds.map((parts) => parts.filter(isToolOrDynamicToolUIPart).filter((part) => !part.providerExecuted));
}

/**
 * How many of the last assistant message's latest rounds in a row had a tool call fail.
 * A round that carries the user's approval or rejection of a proposal ends the count:
 * that decision must always go back to the AI, even if another tool call in the
 * same round failed.
 */
export function trailingToolErrorRounds(messages: UIMessage[]): number {
  const message = messages[messages.length - 1];
  if (!message || message.role !== 'assistant') return 0;
  let count = 0;
  for (const toolCalls of toolCallsPerRound(message).reverse()) {
    if (toolCalls.some((part) => getToolOrDynamicToolName(part) === 'confirmChangeSet' && part.state === 'output-available')) break;
    if (!toolCalls.some((part) => part.state === 'output-error')) break;
    count++;
  }
  return count;
}

/** True when the AI's last tool calls all have results and the cap is not reached: send them back to it. */
export function shouldResendToAi({ messages }: { messages: UIMessage[] }): boolean {
  return lastAssistantMessageIsCompleteWithToolCalls({ messages }) && trailingToolErrorRounds(messages) < MAX_TOOL_ERROR_ROUNDS;
}

/** True when the app stopped resending because the AI's tool calls kept failing. */
export function gaveUpAfterToolErrors(messages: UIMessage[]): boolean {
  return lastAssistantMessageIsCompleteWithToolCalls({ messages }) && trailingToolErrorRounds(messages) >= MAX_TOOL_ERROR_ROUNDS;
}
