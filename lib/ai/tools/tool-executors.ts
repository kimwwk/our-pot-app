/**
 * Client-side tool executors
 * These functions are called when the AI requests a tool
 * They are separate from tool schemas to support client-side execution
 *
 * Phase 1: Refactored to use transformation layer
 * Reference: doc/20251225-Implementation Plan-ChangeSet Rebuild.md
 */

import { ulid } from "ulid";
import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import { CategoryRepository } from "@/lib/data/repositories/CategoryRepository";
import { MemberRepository } from "@/lib/data/repositories/MemberRepository";
import { TransactionRepository, type TransactionFilters } from "@/lib/data/repositories/TransactionRepository";
import { validateAndConvertAmount, validateDate, validateTransactionProposal, validateCategoryProposal, type ValidationError } from "../validation";
import type { ChangeRequest } from "../types";
import type { Member } from "@/lib/data/types";
import { getTodayDateString } from "@/lib/utils";
import { statusForNewExpense } from "@/lib/data/expense-status";
import { ProposalClosedError } from "../proposal-closed";

// ============================================================================
// READ TOOL EXECUTORS
// ============================================================================

export async function executeGetCategories(db: SQLiteDBConnection, accountId: string) {
  const repo = new CategoryRepository(db);
  const categories = await repo.getAllByAccount(accountId);

  return {
    success: true,
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      icon: c.icon,
      color: c.color,
    })),
  };
}

export async function executeGetMembers(db: SQLiteDBConnection, accountId: string) {
  const repo = new MemberRepository(db);
  const members = await repo.getHumanMembersByAccount(accountId);
  // The pot is listed too: changing an expense to "the pot paid" needs its id.
  const pot = await repo.getKittyMember(accountId);

  return {
    success: true,
    members: [
      ...members.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        isPot: false,
      })),
      ...(pot ? [{ id: pot.id, name: "The Pot", isPot: true }] : []),
    ],
    note: 'To record that the pot paid, use the id of "The Pot" as memberId.',
  };
}

export async function executeSearchTransactions(
  db: SQLiteDBConnection,
  accountId: string,
  params: {
    query?: string;
    startDate?: string;
    endDate?: string;
    categoryId?: string;
    memberId?: string;
    type?: "EXPENSE" | "DEPOSIT";
    limit?: number;
  }
) {
  const repo = new TransactionRepository(db);

  const filters: TransactionFilters & { accountId: string } = {
    accountId,
    limit: params.limit || 20,
  };

  if (params.startDate) filters.startDate = params.startDate;
  if (params.endDate) filters.endDate = params.endDate;
  if (params.categoryId) filters.categoryId = params.categoryId;
  if (params.memberId) filters.memberId = params.memberId;
  if (params.type) filters.type = params.type;

  let transactions;
  if (params.query) {
    transactions = await repo.search(accountId, params.query);
  } else {
    transactions = await repo.getAllByAccount(accountId, filters);
  }

  return {
    success: true,
    transactions: transactions.map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount / 100, // Convert cents to decimal for AI
      merchant: t.merchant,
      description: t.description,
      categoryId: t.category_id,
      memberId: t.member_id,
      date: t.date,
    })),
    count: transactions.length,
  };
}

// ============================================================================
// HELPER: Get Kitty Member
// ============================================================================

export async function getKittyMemberId(db: SQLiteDBConnection, accountId: string): Promise<string> {
  const repo = new MemberRepository(db);
  const kitty = await repo.getKittyMember(accountId);

  if (!kitty) {
    throw new Error("Kitty member not found. Please create a default Kitty member for this account.");
  }

  return kitty.id;
}

// ============================================================================
// PROPOSAL TOOL EXECUTORS
// ============================================================================

// Executor result types
export type ExecutorResult =
  | { success: true; enrichedToolInput: Record<string, unknown>; [key: string]: unknown }
  | { success: false; error?: string; errors?: ValidationError[] };

/** The member who paid, if they are a live member of this pot (the pot itself included). */
async function findPayer(db: SQLiteDBConnection, accountId: string, memberId: string): Promise<Member | null> {
  const payer = await new MemberRepository(db).getById(memberId);
  return payer && payer.account_id === accountId && !payer.deleted_at ? payer : null;
}

function unknownPayer(memberId: string, operation: "create" | "update"): ExecutorResult {
  // On an update, leaving memberId out keeps the payer: it does not mean the pot paid.
  const potPaid = operation === "create"
    ? "or leave memberId out if the pot paid"
    : 'and if the pot paid, use the id of "The Pot" from getMembers()';
  return {
    success: false,
    errors: [{
      error: "BUSINESS_RULE_VIOLATION",
      field: "memberId",
      message: `No member with id "${memberId}" in this pot. Use getMembers() to find member IDs, ${potPaid}.`,
    }],
  };
}

/** What approving means for whoever paid, in words for the AI. */
function describePayer(payer: Member): string {
  return payer.is_kitty
    ? "Paid from the pot."
    : `Paid by ${payer.name}: once approved, the pot owes ${payer.name} this amount until it is reimbursed.`;
}

/**
 * What a new payer means for an expense already in the ledger, in words for the
 * AI. Its status is kept, so a change from the pot to a person does not make the
 * pot owe them: the AI must not tell the user otherwise.
 */
async function describeKeptStatus(db: SQLiteDBConnection, transactionId: string, payer: Member): Promise<string> {
  const row = await new TransactionRepository(db).getById(transactionId);
  // Only an expense can be owed to whoever paid it; a deposit has nothing to say.
  if (!row || row.type !== "EXPENSE") return "";
  if (row.status === "pending_reimbursement") {
    return payer.is_kitty
      ? " Its status is unchanged: it is still marked as waiting to be reimbursed."
      : ` Its status is unchanged: it is still waiting to be reimbursed, so once approved the pot owes ${payer.name} this amount.`;
  }
  if (row.status === "reimbursed") return " Its status is unchanged: it was already reimbursed.";
  return payer.is_kitty
    ? " Paid from the pot."
    : ` Its status is unchanged, so it is not counted as owed to ${payer.name}: approving this does not make the pot owe ${payer.name} anything.`;
}

/** A transaction still in the proposal: created only when the user approves it. */
function isPendingProposal(transactionId: string): boolean {
  return transactionId.startsWith("temp-");
}

export async function executeCreateTransactionChangeRequest(
  db: SQLiteDBConnection,
  accountId: string,
  params: {
    type: "EXPENSE";
    amount: number;
    merchant?: string;
    description: string;
    categoryId: string;
    memberId?: string;
    date?: string;
  },
  currency?: string
): Promise<ExecutorResult> {
  // BUSINESS LOGIC: Validate
  const validation = validateTransactionProposal({
    type: params.type,
    amount: params.amount,
    merchant: params.merchant,
    description: params.description,
    categoryId: params.categoryId,
    memberId: params.memberId,
    date: params.date,
  }, currency);
  if (!validation.valid) {
    return { success: false, errors: validation.errors };
  }
  const converted = validation.converted!;

  // BUSINESS LOGIC: Apply defaults
  const memberId = converted.memberId || (await getKittyMemberId(db, accountId));
  const payer = await findPayer(db, accountId, memberId);
  if (!payer) return unknownPayer(memberId, "create");
  const date = converted.date || getTodayDateString();
  // Use "temp-" prefix for new proposals so they can be identified for buffer removal.
  // On approval the row keeps the ULID without the prefix (lib/data/proposal-ids.ts).
  const entityId = `temp-${ulid()}`;

  // BUSINESS LOGIC: Build enriched tool input (database format)
  const enrichedToolInput: Record<string, unknown> = {
    // Database format fields
    id: entityId,
    entityId: entityId, // Include for buffer key generation
    account_id: accountId,
    member_id: memberId,
    category_id: converted.categoryId,
    type: converted.type,
    amount: converted.amount, // Already in cents
    merchant: converted.merchant || null,
    description: converted.description,
    date,
    // Same as hand entry: paid by a person means the pot owes them.
    status: statusForNewExpense(payer),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    deleted_at: null,
  };

  return {
    success: true,
    enrichedToolInput,
    message: `Added transaction proposal to changeset. ${describePayer(payer)} Use entityId "${entityId}" to modify or remove this proposal.`,
    entityId,
    amount: params.amount,
  };
}

export async function executeUpdateTransactionChangeRequest(
  db: SQLiteDBConnection,
  accountId: string,
  params: {
    transactionId: string;
    amount?: number;
    merchant?: string;
    description?: string;
    categoryId?: string;
    memberId?: string;
    date?: string;
  },
  currency?: string
): Promise<ExecutorResult> {
  if (params.date !== undefined) validateDate(params.date);

  // BUSINESS LOGIC: Build enriched tool input (only changed fields in database format)
  const enrichedToolInput: Record<string, unknown> = {
    transactionId: params.transactionId, // For extractEntityId to find
  };

  if (params.amount !== undefined) enrichedToolInput.amount = validateAndConvertAmount(params.amount, currency); // Convert to cents
  if (params.merchant !== undefined) enrichedToolInput.merchant = params.merchant;
  if (params.description !== undefined) enrichedToolInput.description = params.description;
  if (params.categoryId !== undefined) enrichedToolInput.category_id = params.categoryId;
  if (params.date !== undefined) enrichedToolInput.date = params.date;

  const pending = isPendingProposal(params.transactionId);
  let paidBy = "";
  if (params.memberId !== undefined) {
    const payer = await findPayer(db, accountId, params.memberId);
    if (!payer) return unknownPayer(params.memberId, "update");
    enrichedToolInput.member_id = params.memberId;
    if (pending) {
      // Not written yet: it is created with the new payer's status, as hand entry would.
      enrichedToolInput.status = statusForNewExpense(payer);
      paidBy = ` ${describePayer(payer)}`;
    } else {
      // An expense already in the ledger keeps its status, as Edit Expense does.
      paidBy = await describeKeptStatus(db, params.transactionId, payer);
    }
  }
  enrichedToolInput.updated_at = new Date().toISOString();

  return {
    success: true,
    enrichedToolInput,
    message: pending
      ? `Changed the proposed transaction "${params.transactionId}"; it is still one new transaction, added only when the user approves.${paidBy}`
      : `Added update proposal to changeset (will be applied after approval).${paidBy}`,
    transactionId: params.transactionId
  };
}

export async function executeDeleteTransactionChangeRequest(
  _db: SQLiteDBConnection,
  _accountId: string,
  params: {
    transactionId: string;
  }
): Promise<ExecutorResult> {
  // BUSINESS LOGIC: Build enriched tool input (for delete, only need ID)
  const enrichedToolInput = {
    transactionId: params.transactionId, // For extractEntityId to find
  };

  return {
    success: true,
    enrichedToolInput,
    message: `Added delete proposal to changeset (will be applied after approval)`,
    transactionId: params.transactionId
  };
}

export async function executeCreateCategoryChangeRequest(
  _db: SQLiteDBConnection,
  accountId: string,
  params: {
    name: string;
    icon?: string;
    color?: string;
  }
): Promise<ExecutorResult> {
  // BUSINESS LOGIC: Validate
  const validation = validateCategoryProposal({
    name: params.name,
    icon: params.icon,
    color: params.color,
  });
  if (!validation.valid) {
    return { success: false, errors: validation.errors };
  }
  const converted = validation.converted!;

  // BUSINESS LOGIC: Generate temp ID for buffer (will be replaced with real ULID at execution)
  const entityId = `temp-${ulid()}`;

  // BUSINESS LOGIC: Build enriched tool input (database format)
  const enrichedToolInput: Record<string, unknown> = {
    // Database format fields
    id: entityId,
    entityId: entityId, // Include for buffer key generation
    account_id: accountId,
    name: converted.name,
    icon: converted.icon || null,
    color: converted.color || null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    deleted_at: null,
  };

  return {
    success: true,
    enrichedToolInput,
    message: `Added category proposal to changeset. Use entityId "${entityId}" to modify or remove this proposal.`,
    entityId,
    name: converted.name
  };
}

// ============================================================================
// CONFIRMATION TOOL EXECUTORS
// ============================================================================

export interface ChangeSetConfirmationActions {
  transitionToPendingApproval: (metadata: {
    title: string;
    description?: string;
    toolCallId?: string;
  }, db: SQLiteDBConnection) => Promise<string>;
  resetChangeSet: () => void;
  getBufferAsArray: () => ChangeRequest[];
}

export async function executeConfirmChangeSet(
  changeSetActions: ChangeSetConfirmationActions,
  params: {
    title: string;
    description?: string;
  },
  toolCallId: string | undefined,
  db: SQLiteDBConnection // Database instance
) {
  // Check if there are changes
  const buffer = changeSetActions.getBufferAsArray();

  if (buffer.length === 0) {
    return {
      success: false,
      error: "No changes to confirm. Add change requests before calling confirmChangeSet.",
    };
  }

  if (!db) {
    return {
      success: false,
      error: "Database not available. Cannot persist changeset.",
    };
  }

  try {
    // Transition to pending_approval AND persist to database
    const changesetId = await changeSetActions.transitionToPendingApproval(
      {
        title: params.title,
        description: params.description,
        toolCallId: toolCallId,
      },
      db
    );

    return {
      success: true,
      message: "Changeset submitted for review. Waiting for user approval...",
      changesetId,
      changeCount: buffer.length,
      status: "pending_approval",
    };
  } catch (error) {
    // Refused because the user is deciding, or has just decided: the reason as it is.
    if (error instanceof ProposalClosedError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to persist changeset:", error);
    return {
      success: false,
      error: `Failed to persist changeset: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

export async function executeResetChangeSet(changeSetActions: ChangeSetConfirmationActions) {
  // Throws while the user is deciding on a proposal; the caller tells the AI why.
  changeSetActions.resetChangeSet();

  return {
    success: true,
    message: "Changeset cleared. Ready to start fresh.",
  };
}
