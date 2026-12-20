/**
 * Transformation Layer: Tool Input → Standard ChangeRequest
 *
 * This layer provides clean separation between:
 * - AI-facing tool schemas (entity-specific, natural parameters)
 * - Internal ChangeRequest format (standardized, execution-ready)
 *
 * Reference: doc/references/20251221-concept-changeset-transformation-layer.md
 */

import { ulid } from 'ulid';
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import type {
  ChangeRequest,
  ChangeSetMetadata,
  OperationType,
  EntityType,
} from './types';
import type { ExecutorResult } from './tools/tool-executors';
import { ledgerIdOfProposal } from '@/lib/data/proposal-ids';

/** A change request before the ChangeSet context gives it an id and an order. */
type NewChangeRequest = Omit<ChangeRequest, 'id' | 'createdAt' | 'executionOrder' | 'changesetId'>;

// ============================================================================
// Tool Name Parsing
// ============================================================================

/**
 * Parse tool name to extract entity and operation
 *
 * Pattern: {operation}{EntityType}ChangeRequest
 * Example: "createTransactionChangeRequest" → { entity: "transaction", operation: "create" }
 *
 * @param toolName - The tool name from AI
 * @returns Parsed entity type and operation type
 */
export function parseChangeRequestToolName(toolName: string): {
  entity: EntityType;
  operation: OperationType;
} {
  // Match pattern: {operation}{Entity}ChangeRequest
  const match = toolName.match(/^(create|update|delete)([A-Z][a-zA-Z]+)ChangeRequest$/);

  if (!match) {
    throw new Error(`Invalid changeset tool name: ${toolName}. Expected pattern: {operation}{Entity}ChangeRequest`);
  }

  const [, operation, entityPascal] = match;
  const entity = entityPascal.toLowerCase() as EntityType;

  // Validate entity type
  const validEntities: EntityType[] = ['transaction', 'category', 'account', 'member'];
  if (!validEntities.includes(entity)) {
    throw new Error(`Unknown entity type: ${entity}. Valid types: ${validEntities.join(', ')}`);
  }

  return {
    entity,
    operation: operation as OperationType,
  };
}

// ============================================================================
// Entity ID Extraction
// ============================================================================

/**
 * Extract entity ID from tool input based on entity type and operation
 *
 * @param entity - The entity type
 * @param operation - The operation type
 * @param toolInput - The raw tool input
 * @returns Entity ID or null for creates
 */
export function extractEntityId(
  entity: EntityType,
  operation: OperationType,
  toolInput: Record<string, unknown>
): string | null {
  // Creates have no existing entity ID (null or temp ID for upsert)
  if (operation === 'create') {
    // Check if this is an upsert (modifying a previous proposal)
    const entityId = toolInput.entityId as string | undefined;
    return entityId || null;
  }

  // For updates/deletes, entity ID is required
  const entityIdFields: Record<EntityType, string> = {
    transaction: 'transactionId',
    category: 'categoryId',
    account: 'accountId',
    member: 'memberId',
  };

  const idField = entityIdFields[entity];
  const entityId = toolInput[idField];

  if (!entityId) {
    throw new Error(`Missing ${idField} for ${operation} operation on ${entity}`);
  }

  return String(entityId);
}

// ============================================================================
// Proposed Data Building
// ============================================================================

/**
 * Build proposed data from tool input
 * Removes metadata fields (reasoning, action) and entity ID fields
 *
 * @param entity - The entity type
 * @param operation - The operation type
 * @param toolInput - The raw tool input
 * @returns Proposed data object or null for deletes
 */
export function buildProposedData(
  entity: EntityType,
  operation: OperationType,
  toolInput: Record<string, unknown>
): Record<string, unknown> | null {
  // Deletes don't have proposed data
  if (operation === 'delete') {
    return null;
  }

  // Clone and remove metadata fields
  const { reasoning, action, entityId, ...data } = toolInput;

  // Remove entity-specific ID fields
  const entityIdFields: Record<EntityType, string> = {
    transaction: 'transactionId',
    category: 'categoryId',
    account: 'accountId',
    member: 'memberId',
  };

  const idField = entityIdFields[entity];
  delete data[idField];

  return data;
}

// ============================================================================
// Main Transformation Function
// ============================================================================

/**
 * Generic transformer - converts tool input to standard ChangeRequest
 *
 * This is the main entry point for transformation layer.
 * Tool executors call this with enriched tool input (after validation, defaults, conversions).
 *
 * @param entity - The entity type
 * @param operation - The operation type
 * @param toolInput - The raw/enriched tool input from AI
 * @param currentData - Current data from database (for updates/deletes, Phase 3)
 * @returns Standard ChangeRequest structure
 */
export function transformToolInput(
  entity: EntityType,
  operation: OperationType,
  toolInput: Record<string, unknown>,
  currentData: Record<string, unknown> | null = null
): Omit<ChangeRequest, 'id' | 'createdAt' | 'executionOrder' | 'changesetId'> {
  // 1. Extract entity ID based on operation
  const entityId = extractEntityId(entity, operation, toolInput);

  // 2. Build proposed data (exclude ID fields and metadata)
  const proposedData = buildProposedData(entity, operation, toolInput);

  // 3. Return standard ChangeRequest structure
  // Note: id, createdAt, executionOrder will be added by ChangeSetContext
  return {
    operationType: operation,
    entityType: entity,
    entityId,
    currentData,
    proposedData,
  };
}

// ============================================================================
// Buffer Key Generation
// ============================================================================

/**
 * Generate keyed buffer key for a change request
 *
 * Format: "entityType:entityId"
 * Creates use temp IDs like "temp-xxx" generated by the executor
 *
 * @param entity - The entity type
 * @param entityId - The entity ID (temp-xxx for creates, real ID for updates/deletes)
 * @returns Buffer key for the keyed buffer Map
 */
export function makeBufferKey(entity: EntityType, entityId: string | null): string {
  if (!entityId) {
    // Fallback: generate temp key if somehow entityId is null
    return `${entity}:temp-${ulid()}`;
  }

  return `${entity}:${entityId}`;
}

/**
 * Generate buffer key from a ChangeRequest
 */
export function makeBufferKeyFromRequest(request: ChangeRequest): string {
  return makeBufferKey(request.entityType, request.entityId);
}

// ============================================================================
// Current Data Fetching
// ============================================================================

/**
 * Fetch current data from database for updates/deletes
 * This provides the "before" snapshot for the ChangeRequest
 */
async function fetchCurrentData(
  db: SQLiteDBConnection,
  entityType: EntityType,
  entityId: string
): Promise<Record<string, unknown> | null> {
  try {
    // Import repositories dynamically
    const { TransactionRepository } = await import('@/lib/data/repositories/TransactionRepository');
    const { CategoryRepository } = await import('@/lib/data/repositories/CategoryRepository');
    // Note: Add more repositories as needed

    switch (entityType) {
      case 'transaction': {
        const repo = new TransactionRepository(db);
        const transaction = await repo.getById(entityId);
        // Convert to plain object for ChangeRequest
        return transaction ? { ...transaction } as Record<string, unknown> : null;
      }
      case 'category': {
        const repo = new CategoryRepository(db);
        const category = await repo.getById(entityId);
        // Convert to plain object for ChangeRequest
        return category ? { ...category } as Record<string, unknown> : null;
      }
      // Add more entity types as needed
      default:
        console.warn(`fetchCurrentData not implemented for entity type: ${entityType}`);
        return null;
    }
  } catch (error) {
    console.error(`Failed to fetch current data for ${entityType}:${entityId}`, error);
    return null;
  }
}

// ============================================================================
// Buffer Management
// ============================================================================

/**
 * Check if an entity ID is a temp ID (proposal in current changeset)
 */
function isTempId(entityId: string | null): boolean {
  return entityId !== null && entityId.startsWith('temp-');
}

/**
 * What the buffer keeps when a change request arrives for a key: the request
 * to store, or null to leave the buffer as it is.
 *
 * An update adds to what is already there: to a proposed create (it stays one
 * new record) or to an earlier update of the same row ("it was 30", then "Ken
 * paid"). A removal wins over a later update. The ChangeSet context runs this
 * inside its state update, so it sees every earlier request, also those made
 * in the same AI step before React has rendered them.
 */
export function mergeChangeRequest(
  existing: ChangeRequest | undefined,
  incoming: NewChangeRequest
): NewChangeRequest | null {
  if (incoming.operationType !== 'update') return incoming;
  if (!existing) {
    // A draft that is no longer in the proposal: there is no row to update.
    return isTempId(incoming.entityId) ? null : incoming;
  }
  if (existing.operationType === 'delete') return null;
  return {
    operationType: existing.operationType,
    entityType: existing.entityType,
    entityId: existing.entityId,
    // The row as it was for the latest suggestion: the card compares it with the row as it is now.
    currentData: incoming.currentData ?? existing.currentData,
    proposedData: { ...existing.proposedData, ...incoming.proposedData },
  };
}

/**
 * The ledger row a transaction proposal became once approved, when the AI
 * still uses the proposal's temp- id. After approval the AI is told only that
 * the changes were applied, so that temp- id is the only id it knows.
 */
async function approvedTransactionId(
  db: SQLiteDBConnection,
  accountId: string,
  transactionId: unknown
): Promise<string | null> {
  if (typeof transactionId !== 'string') return null;
  const ledgerId = ledgerIdOfProposal(transactionId);
  if (!ledgerId) return null;
  const { TransactionRepository } = await import('@/lib/data/repositories/TransactionRepository');
  const row = await new TransactionRepository(db).getById(ledgerId);
  return row && row.account_id === accountId && !row.deleted_at ? ledgerId : null;
}

/**
 * Helper to add a change request to the buffer using transformation layer
 */
async function addToBuffer(
  changeSetActions: {
    addChangeRequest: (key: string, request: NewChangeRequest) => void;
    removeChangeRequest: (key: string) => void;
    getBufferAsArray: () => ChangeRequest[];
  },
  entityType: EntityType,
  operation: OperationType,
  enrichedToolInput: Record<string, unknown>,
  db: SQLiteDBConnection
) {
  // Handle update with temp ID - change the proposed create instead. There is no
  // row with a temp ID to update: an update in its place would write nothing.
  if (operation === 'update') {
    const entityId = extractEntityId(entityType, operation, enrichedToolInput);
    if (entityId && isTempId(entityId)) {
      const key = makeBufferKey(entityType, entityId);
      const proposed = changeSetActions.getBufferAsArray().find(
        (request) => request.operationType === 'create' && makeBufferKeyFromRequest(request) === key
      );
      if (!proposed) {
        // Never point the AI at creating it again by itself: if the user approved it, that adds it twice.
        const finder = entityType === 'category' ? 'getCategories()' : 'searchTransactions()';
        throw new Error(
          `There is no proposed ${entityType} "${entityId}" in this changeset, so nothing was changed. ` +
          `If the user already approved it, it is in the ledger under another id: find it with ${finder} and change that id. ` +
          `If it was rejected or removed, ask the user before proposing it again.`
        );
      }
      // Merged into the proposed create by the context (mergeChangeRequest).
      changeSetActions.addChangeRequest(key, {
        operationType: 'update',
        entityType,
        entityId,
        currentData: null,
        proposedData: buildProposedData(entityType, operation, enrichedToolInput),
      });
      return;
    }
  }

  // Handle delete with temp ID - remove from buffer instead of creating delete operation
  if (operation === 'delete') {
    const entityId = extractEntityId(entityType, operation, enrichedToolInput);
    if (entityId && isTempId(entityId)) {
      const key = makeBufferKey(entityType, entityId);
      changeSetActions.removeChangeRequest(key);
      console.log('🗑️ [ChangeRequest] Removed proposal from buffer (temp ID delete)', { entityType, entityId, key });
      return;
    }
  }

  // Fetch current data for updates/deletes (only for real IDs)
  let currentData: Record<string, unknown> | null = null;
  if (operation !== 'create') {
    const entityId = extractEntityId(entityType, operation, enrichedToolInput);
    if (entityId && !isTempId(entityId)) {
      currentData = await fetchCurrentData(db, entityType, entityId);
    }
  }

  // Use transformation layer to create standard ChangeRequest structure
  // transformToolInput will use extractEntityId and buildProposedData
  const changeRequest = transformToolInput(
    entityType,
    operation,
    enrichedToolInput,
    currentData
  );

  // For buffer key: use entityId (for updates/deletes) or proposedData.id (for creates)
  const keyId = changeRequest.entityId || (changeRequest.proposedData?.id as string | null);
  const key = makeBufferKey(entityType, keyId);

  // A change to a row this proposal removes would be dropped (mergeChangeRequest
  // keeps the removal): say so instead of reporting success.
  if (operation === 'update') {
    const removal = changeSetActions.getBufferAsArray().find(
      (request) => request.operationType === 'delete' && makeBufferKeyFromRequest(request) === key
    );
    if (removal) {
      throw new Error(
        `${entityType} "${changeRequest.entityId}" is already proposed for removal in this changeset, so this change was not added. ` +
        `If the user wants to keep it after all, start the proposal again with resetChangeSet().`
      );
    }
  }

  // A second change to the same row is added to the first by the context (mergeChangeRequest).
  changeSetActions.addChangeRequest(key, changeRequest);

  // Get buffer state after adding
  const bufferSize = changeSetActions.getBufferAsArray().length;

  // Log the final prepared ChangeRequest
  console.log('✅ [ChangeRequest] Added to buffer', {
    operation: changeRequest.operationType,
    entity: changeRequest.entityType,
    entityId: changeRequest.entityId,
    key,
    proposedData: changeRequest.proposedData,
    currentData: changeRequest.currentData,
    bufferSize: `${bufferSize} total in changeset`,
  });
}

// ============================================================================
// Tool Handler (Central Router)
// ============================================================================

/**
 * Tool handler result - either success/error or PAUSE for coordination tools
 */
export type ToolHandlerResult =
  | { type: 'success'; output: unknown }
  | { type: 'error'; errorText: string }
  | { type: 'pause' }; // For confirmChangeSet - widget will resume later

/**
 * Central tool handler that routes tool calls to appropriate executors
 *
 * Pattern from architecture doc:
 * - ChangeRequest tools: parse name, route to executor, return immediate result
 * - Coordination tools: confirmChangeSet returns PAUSE, reset returns immediate
 * - Read tools: execute immediately
 *
 * @param toolName - The tool name from AI
 * @param args - Tool arguments
 * @param context - Execution context (db, account, changeset actions)
 */
export async function handleToolCall(
  toolName: string,
  args: unknown,
  context: {
    db: SQLiteDBConnection;
    accountId: string;
    /** The pot's currency; AI amounts may not have more decimals than it uses. Defaults to GBP. */
    currency?: string;
    changeSetActions: {
      addChangeRequest: (key: string, request: NewChangeRequest) => void;
      removeChangeRequest: (key: string) => void;
      transitionToPendingApproval: (metadata: ChangeSetMetadata, db: SQLiteDBConnection) => Promise<string>;
      resetChangeSet: () => void;
      getBufferAsArray: () => ChangeRequest[];
    };
  }
): Promise<ToolHandlerResult> {
  // Import executors dynamically to avoid circular dependencies
  const executors = await import('./tools');

  try {
    // Check if it's a ChangeRequest tool
    if (toolName.endsWith('ChangeRequest')) {
      const { entity, operation } = parseChangeRequestToolName(toolName);

      // A change to an approved proposal by its old temp- id changes the row it became.
      let toolArgs = args as Record<string, unknown>;
      const approvedId = entity === 'transaction' && operation !== 'create'
        ? await approvedTransactionId(context.db, context.accountId, toolArgs?.transactionId)
        : null;
      if (approvedId) toolArgs = { ...toolArgs, transactionId: approvedId };

      // Route to appropriate executor based on entity and operation
      let result: ExecutorResult;

      if (entity === 'transaction' && operation === 'create') {
        result = await executors.executeCreateTransactionChangeRequest(
          context.db,
          context.accountId,
          args as Parameters<typeof executors.executeCreateTransactionChangeRequest>[2],
          context.currency
        );
      } else if (entity === 'transaction' && operation === 'update') {
        result = await executors.executeUpdateTransactionChangeRequest(
          context.db,
          context.accountId,
          toolArgs as Parameters<typeof executors.executeUpdateTransactionChangeRequest>[2],
          context.currency
        );
      } else if (entity === 'transaction' && operation === 'delete') {
        result = await executors.executeDeleteTransactionChangeRequest(
          context.db,
          context.accountId,
          toolArgs as Parameters<typeof executors.executeDeleteTransactionChangeRequest>[2]
        );
      } else if (entity === 'category' && operation === 'create') {
        result = await executors.executeCreateCategoryChangeRequest(
          context.db,
          context.accountId,
          args as Parameters<typeof executors.executeCreateCategoryChangeRequest>[2]
        );
      } else {
        return { type: 'error', errorText: `Unsupported changeset tool: ${toolName}` };
      }

      // Handle executor result
      if (!result.success) {
        return { type: 'error', errorText: result.error || JSON.stringify(result.errors) || 'Execution failed' };
      }

      // Add to buffer using transformation layer (fetches currentData for updates/deletes)
      await addToBuffer(
        context.changeSetActions,
        entity,
        operation,
        result.enrichedToolInput,
        context.db
      );

      if (approvedId) {
        const told = `"${String((args as Record<string, unknown>).transactionId)}" was approved and is now transaction "${approvedId}" in the ledger; use that id from now on.`;
        return { type: 'success', output: { ...result, message: `${told} ${String(result.message ?? '')}`.trim() } };
      }
      return { type: 'success', output: result };
    }

    // Read tools
    if (toolName === 'getCategories') {
      const result = await executors.executeGetCategories(context.db, context.accountId);
      return { type: 'success', output: result };
    }

    if (toolName === 'getMembers') {
      const result = await executors.executeGetMembers(context.db, context.accountId);
      return { type: 'success', output: result };
    }

    if (toolName === 'searchTransactions') {
      const result = await executors.executeSearchTransactions(
        context.db,
        context.accountId,
        args as Parameters<typeof executors.executeSearchTransactions>[2]
      );
      return { type: 'success', output: result };
    }

    // Coordination tools
    if (toolName === 'confirmChangeSet') {
      // Log the changeset being confirmed
      const changeset = context.changeSetActions.getBufferAsArray();
      console.log('📋 [ConfirmChangeSet] Agent confirming changeset:', {
        totalChanges: changeset.length,
        changes: changeset.map(change => ({
          operation: change.operationType,
          entity: change.entityType,
          entityId: change.entityId,
          proposedData: change.proposedData,
          currentData: change.currentData,
        })),
      });

      const result = await executors.executeConfirmChangeSet(
        context.changeSetActions,
        args as Parameters<typeof executors.executeConfirmChangeSet>[1],
        undefined, // toolCallId will be set by caller
        context.db
      );

      if (!result.success) {
        return { type: 'error', errorText: result.error || 'Failed to confirm changeset' };
      }

      // Return PAUSE - don't call addToolOutput yet
      // Widget will call it after user approval/rejection
      return { type: 'pause' };
    }

    if (toolName === 'resetChangeSet') {
      const result = await executors.executeResetChangeSet(context.changeSetActions);
      return { type: 'success', output: result };
    }

    // Unknown tool
    return { type: 'error', errorText: `Unknown tool: ${toolName}` };

  } catch (error) {
    console.error(`Tool execution error (${toolName}):`, error);
    return {
      type: 'error',
      errorText: error instanceof Error ? error.message : 'Tool execution failed'
    };
  }
}
