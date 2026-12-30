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
  /** "closed": the card had nothing left to approve, and the user closed it. */
  did: "wrote_note" | "asked_for_changes" | "approved" | "approval_failed" | "rejected" | "closed";
  words?: string;
  /** With "approval_failed": the pot in which the user was first told. */
  potId?: string;
}

/** Steps after which the user has nothing more to do. */
const DECISIONS: UserStep["did"][] = ["approved", "rejected", "closed"];
/** Statuses in which the AI has nothing suggested or begun to suggest. */
const NOTHING_SUGGESTED: ChangeSetStatus[] = ["idle", "approved", "rejected"];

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
  /** What to do once the request that is being stopped has ended. */
  private whenEnded: (() => void) | null = null;

  lastStep: UserStep | null = null;

  readonly chat: Chat<UIMessage> = new Chat<UIMessage>({
    // The body is added to every request, automatic resends after tool outputs included.
    transport: new DefaultChatTransport({
      api: process.env.NEXT_PUBLIC_BACKEND_URL + "/api/chat",
      body: () => potContextBody(this.pot()),
    }),
    // Tool results go back to the AI on their own, until its tool calls have
    // failed a few rounds in a row: each resend is another paid AI call. Not
    // after Stop: the whole answer may have been here when the user tapped it.
    sendAutomaticallyWhen: (chat) => !this.stopped && shouldResendToAi(chat),
    onToolCall: ({ toolCall }) => this.runTool(toolCall),
    onFinish: ({ isAbort, isError }) => {
      this.stopped = isAbort;
      if (isAbort || isError) this.chat.messages = withoutHalfAnswer(this.chat.messages);
      if (this.whenEnded) queueMicrotask(this.whenEnded); // the chat has to finish this request first
      this.whenEnded = null;
    },
  });

  /** The open Agent tab calls this on every change. While it is closed, the AI works with what it had last. */
  update(app: App) {
    this.app = app;
  }

  /**
   * Sends what the user wrote, about the pot that is open, and calls `onSent`.
   * If the AI is still answering a decision, that ends first. If it has asked
   * for approval by then, the note is not sent: the card goes first.
   */
  sendNote(text: string, onSent: () => void) {
    if (this.isWorking()) {
      if (!this.isDecided()) return;
      this.whenEnded = () => {
        if (!this.waiting) this.sendNote(text, onSent);
      };
      this.stop();
      return;
    }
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
    onSent();
  }

  /** Tells the AI what the user decided on the proposal that waits. */
  answer(step: UserStep, output: Record<string, unknown>) {
    if (!this.waiting) return;
    this.lastStep = step;
    this.stopped = false;
    this.chat.addToolOutput({ ...this.waiting, output });
    this.waiting = null;
  }

  /** Ends the request, for a user who does not want to wait any longer. */
  stop() {
    this.chat.stop();
  }

  /** Sends what the AI has not answered once more. A second tap does nothing. */
  sendAgain() {
    if (this.brokeOff()) this.chat.sendMessage();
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

  /**
   * What the user decided last, for as long as the AI has nothing new. It may
   * still be answering, but the user does not have to wait for that.
   */
  decision(proposal: ChangeSetStatus): UserStep | null {
    return this.isDecided() && NOTHING_SUGGESTED.includes(proposal) ? this.lastStep : null;
  }

  /** Whether the last thing the user did was a decision that is carried out. */
  isDecided(): boolean {
    return !!this.lastStep && DECISIONS.includes(this.lastStep.did);
  }

  /** Whether the last thing the user did was an approval that could not be saved. */
  approvalFailed(): boolean {
    return this.lastStep?.did === "approval_failed";
  }

  /**
   * What the user did last, for the tab in this pot. An approval that could not be saved is said only in
   * the first pot where the user can see that (`isSeen`): they may have left the pot while it was being saved.
   */
  lastStepIn(potId: string, isSeen: boolean): UserStep | null {
    const step = this.lastStep;
    if (step?.did !== "approval_failed") return step;
    if (isSeen) step.potId ??= potId;
    return !step.potId || step.potId === potId ? step : null;
  }

  /**
   * Whether the AI is working or has to be asked again, or there is a proposal that is not approved or
   * rejected yet, or an approval was not saved: the user may have been in another tab when it failed.
   */
  isUnfinished(proposal: ChangeSetStatus): boolean {
    return this.isWorking() || (this.brokeOff() && !this.decision(proposal)) || !NOTHING_SUGGESTED.includes(proposal) || this.approvalFailed();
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
