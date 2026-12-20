import { Chat, type UIMessage } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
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
    }
    this.potId = this.app.openPotId;
    this.chat.sendMessage({ role: "user", parts: [{ type: "text", text }] });
  }

  /** Tells the AI what the user decided on the proposal that waits. */
  answer(output: Record<string, unknown>) {
    if (!this.waiting) return;
    this.chat.addToolOutput({ ...this.waiting, output });
    this.waiting = null;
  }

  /** Whether the AI is working, or there is a proposal that is not approved or rejected yet. */
  isUnfinished(proposal: ChangeSetStatus): boolean {
    const { status } = this.chat;
    return status === "submitted" || status === "streaming" || !["idle", "approved", "rejected"].includes(proposal);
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
