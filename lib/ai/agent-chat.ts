import { Chat, type UIMessage } from "@ai-sdk/react";
import { DefaultChatTransport, isToolOrDynamicToolUIPart } from "ai";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import type { ChangeSetContextData } from "@/lib/data/contexts/ChangeSetContext";
import type { Account } from "@/lib/data/types";
import { potContextBody } from "./pot-context";
import { shouldResendToAi } from "./tool-error-rounds";
import { handleToolCall } from "./transformation";
import type { ChangeSetStatus } from "./types";

/** What the AI's requests and tool calls work with. */
interface App {
  db: SQLiteDBConnection | null;
  pots: Account[];
  openPotId: string | undefined;
  changeSet: ChangeSetContextData;
}

/** What the user did last in the conversation, with the words they typed. */
export interface UserStep {
  did: "wrote_note" | "asked_for_changes" | "approved" | "approval_failed" | "rejected";
  words?: string;
}

/**
 * The messages without what the AI had only half said when its answer broke
 * off: the AI service can refuse a conversation that ends in the middle of a
 * thought. Its whole tool calls stay, because the app has carried them out.
 */
function withoutHalfAnswer(messages: UIMessage[]): UIMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role !== "assistant") return messages;
  const isWholeToolCall = last.parts.map((part) => isToolOrDynamicToolUIPart(part) && part.state !== "input-streaming");
  const parts = last.parts.slice(0, isWholeToolCall.lastIndexOf(true) + 1);
  return [...messages.slice(0, -1), ...(parts.length > 0 ? [{ ...last, parts }] : [])];
}

/**
 * One conversation with the AI, and the proposal in it that waits for the
 * user's decision. It is an object of its own, and not state of the Agent tab,
 * because the user can leave the tab while the AI works or a card waits: the
 * ChangeSet context then keeps it, next to the proposal, for when they come back.
 */
export class AgentChat {
  private app: App | null = null;
  /** The pot the conversation is about: the one that was open when the user wrote the note. */
  private potId: string | undefined;
  /** The AI's request for approval. It gets its result when the user decides. */
  private waiting: { tool: string; toolCallId: string } | null = null;
  /** The user stopped the last request. */
  private stopped = false;

  lastStep: UserStep | null = null;

  readonly chat: Chat<UIMessage> = new Chat<UIMessage>({
    // The body is added to every request, automatic resends after tool outputs included.
    transport: new DefaultChatTransport({
      api: process.env.NEXT_PUBLIC_BACKEND_URL + "/api/chat",
      body: () => potContextBody(this.pot()),
    }),
    // Tool results go back to the AI on their own, until its tool calls have
    // failed a few rounds in a row: each resend is another paid AI call.
    sendAutomaticallyWhen: shouldResendToAi,
    onToolCall: ({ toolCall }) => this.runTool(toolCall),
    onFinish: ({ isAbort, isError }) => {
      this.stopped = isAbort;
      if (isAbort || isError) this.chat.messages = withoutHalfAnswer(this.chat.messages);
    },
  });

  /** The open Agent tab calls this on every change. While it is closed, the AI works with what it had last. */
  update(app: App) {
    this.app = app;
  }

  /** Sends what the user wrote, about the pot that is open. */
  sendNote(text: string) {
    if (!this.app) return;
    if (this.potId !== this.app.openPotId && this.chat.messages.length > 0) {
      // The ids and the draft of the other pot are of no use in this one.
      this.chat.messages = [];
      this.app.changeSet.resetChangeSet();
    } else if (this.unansweredNote() !== null) {
      // It went back to the text field, and this is what the user made of it.
      this.chat.messages = this.chat.messages.slice(0, -1);
    }
    this.potId = this.app.openPotId;
    this.lastStep = { did: "wrote_note", words: text };
    this.chat.sendMessage({ role: "user", parts: [{ type: "text", text }] });
  }

  /** Tells the AI what the user decided on the proposal that waits. */
  answer(step: UserStep, output: Record<string, unknown>) {
    if (!this.waiting) return;
    this.lastStep = step;
    this.chat.addToolOutput({ ...this.waiting, output });
    this.waiting = null;
  }

  /** Ends the request, for a user who does not want to wait any longer. */
  stop() {
    this.chat.stop();
  }

  /** Sends what the AI has not answered once more. */
  sendAgain() {
    this.chat.sendMessage();
  }

  /** Whether the last request ended before the AI was done: the user stopped it, or it failed. */
  brokeOff(): boolean {
    return this.chat.status === "error" || (this.chat.status === "ready" && this.stopped);
  }

  /** The user's note, if the AI has not begun to answer it and no longer tries to. */
  unansweredNote(): string | null {
    const last = this.chat.lastMessage;
    if (this.isWorking() || last?.role !== "user") return null;
    return this.lastStep?.words ?? null;
  }

  /** Whether the AI still has to answer what the user wrote, or correct what could not be saved. */
  canSendAgain(): boolean {
    return this.brokeOff() && !!this.lastStep && !["approved", "rejected"].includes(this.lastStep.did);
  }

  /** Whether the AI is working or can be asked again, or there is a proposal that is not approved or rejected yet. */
  isUnfinished(proposal: ChangeSetStatus): boolean {
    return this.isWorking() || this.canSendAgain() || !["idle", "approved", "rejected"].includes(proposal);
  }

  private isWorking(): boolean {
    return this.chat.status === "submitted" || this.chat.status === "streaming";
  }

  private pot(): Account | null {
    const id = this.potId ?? this.app?.openPotId;
    return this.app?.pots.find((pot) => pot.id === id) ?? null;
  }

  private async runTool({ toolName: tool, toolCallId, input }: { toolName: string; toolCallId: string; input: unknown }) {
    const pot = this.pot();
    const result = this.app?.db && pot
      ? await handleToolCall(tool, input, {
          db: this.app.db,
          accountId: pot.id,
          currency: pot.currency,
          changeSetActions: this.app.changeSet,
        })
      : { type: "error" as const, errorText: "Database or account not initialized" };

    // Not awaited: the chat handles one thing at a time, and this tool call is one.
    if (result.type === "pause") {
      this.waiting = { tool, toolCallId };
    } else if (result.type === "success") {
      this.chat.addToolOutput({ tool, toolCallId, output: result.output });
    } else {
      this.chat.addToolOutput({ tool, toolCallId, state: "output-error", errorText: result.errorText });
    }
  }
}
