import type { UserStep } from "@/lib/ai/agent-chat";

const RESULTS: Partial<Record<UserStep["did"], string>> = {
  approved: "The changes you approved are saved.",
  approval_failed: "The changes could not be saved.",
  rejected: "Nothing was saved from the suggestion you rejected.",
};

/** What the app knows for certain about the user's decision on a card, whatever the AI says or does not say. */
export function decisionResult(lastStep: UserStep | null): string | undefined {
  return lastStep ? RESULTS[lastStep.did] : undefined;
}
