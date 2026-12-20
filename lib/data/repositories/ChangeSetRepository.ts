import { ulid } from "ulid";
import { BaseRepository } from "./BaseRepository";
import { TransactionRepository } from "./TransactionRepository";
import { ledgerIdOfProposal } from "../proposal-ids";
import { isGone, sameEntry, type EntryNow } from "../same-entry";
import { ChangeSet, ChangeRequest } from "../types";
import { classifyError } from "@/lib/ai/errorClassification";
import type { ExecutionError } from "@/lib/ai/types";

export class ChangeSetRepository extends BaseRepository {

    // SECURITY: Whitelist of allowed column names per entity type to prevent SQL injection
    // Column names from proposed_data JSON are validated against this whitelist
    private static readonly ALLOWED_COLUMNS: Readonly<Record<string, ReadonlySet<string>>> = {
        transaction: new Set(['id', 'account_id', 'member_id', 'category_id', 'type', 'amount', 'merchant', 'description', 'note', 'date', 'status', 'created_at', 'updated_at', 'deleted_at']),
        category: new Set(['id', 'account_id', 'name', 'icon', 'color', 'created_at', 'updated_at', 'deleted_at']),
        member: new Set(['id', 'account_id', 'name', 'role', 'is_kitty', 'avatar_url', 'email', 'created_at', 'updated_at', 'deleted_at']),
        account: new Set(['id', 'name', 'emoji', 'currency', 'balance', 'created_at', 'updated_at', 'deleted_at'])
    };

    // SECURITY: Validates column names against whitelist to prevent SQL injection
    private validateColumns(entityType: string, columns: string[]): void {
        const allowed = ChangeSetRepository.ALLOWED_COLUMNS[entityType];
        if (!allowed) {
            throw new Error(`Unknown entity type: ${entityType}`);
        }

        for (const col of columns) {
            if (!allowed.has(col)) {
                throw new Error(`Invalid column "${col}" for entity type "${entityType}"`);
            }
            // Additional regex check for identifier safety (defense in depth)
            if (!/^[a-z_][a-z0-9_]*$/i.test(col)) {
                throw new Error(`Invalid column name format: "${col}"`);
            }
        }
    }

    async create(changeset: ChangeSet, requests: ChangeRequest[]): Promise<void> {
        try {
            // Use executeSet for batch operations instead of manual transaction management
            // Capacitor SQLite handles atomicity internally for executeSet
            const statements: { statement: string; values: unknown[] }[] = [];

            // Insert changeset
            statements.push({
                statement: `INSERT INTO changesets (id, status, source, title, description, tool_call_id, proposed_at, reviewed_at, rejection_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                values: [changeset.id, changeset.status, changeset.source, changeset.title, changeset.description, changeset.tool_call_id, changeset.proposed_at, changeset.reviewed_at, changeset.rejection_reason]
            });

            // Insert change requests
            for (const req of requests) {
                statements.push({
                    statement: `INSERT INTO change_requests (id, changeset_id, operation_type, entity_type, entity_id, current_data, proposed_data, execution_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    values: [req.id, req.changeset_id, req.operation_type, req.entity_type, req.entity_id, req.current_data, req.proposed_data, req.execution_order, req.created_at]
                });
            }

            // Execute as a batch - Capacitor SQLite handles this atomically
            await this.db.executeSet(statements);
        } catch (error) {
            console.error('Failed to create changeset:', error);
            throw error;
        }
    }

    async getById(id: string): Promise<ChangeSet | null> {
        return this.executeSingle<ChangeSet>(
            `SELECT * FROM changesets WHERE id = ?`,
            [id]
        );
    }

    async getRequests(changesetId: string): Promise<ChangeRequest[]> {
        return this.executeQuery<ChangeRequest>(
            `SELECT * FROM change_requests WHERE changeset_id = ? ORDER BY execution_order ASC`,
            [changesetId]
        );
    }

    /** The user did not approve it. `reason`: what they asked for instead. The proposal itself is kept. */
    async reject(id: string, reason?: string): Promise<void> {
        await this.executeNonQuery(
            `UPDATE changesets SET status = 'rejected', reviewed_at = ?, rejection_reason = ? WHERE id = ? AND status = 'pending_approval'`,
            [new Date().toISOString(), reason ?? null, id]
        );
    }

    async getByStatus(status: string): Promise<ChangeSet[]> {
        return this.executeQuery<ChangeSet>(
            `SELECT * FROM changesets WHERE status = ? ORDER BY proposed_at DESC`,
            [status]
        );
    }

    async getApprovedByAccount(limit: number = 20): Promise<ChangeSet[]> {
        // Audit trail mainly
        return this.executeQuery<ChangeSet>(
            `SELECT * FROM changesets WHERE status = 'approved' ORDER BY reviewed_at DESC LIMIT ?`,
            [limit]
        );
    }

    // Atomic Application of Changeset
    // BUG-011 FIX: Ensures atomicity by setting intermediate 'executing' state
    // before batch execution, preventing orphaned changesets in 'pending_approval'
    // BUG-012 FIX: Returns classified ExecutionError for AI recovery strategies
    //
    // `shown` holds the entries to change or delete as the user saw them on the card, by id.
    // If one is different by now, nothing is written. An entry not in it counts as seen the
    // way it was when the AI proposed the change. An entry that was already deleted is left
    // alone and its id is in `skipped`.
    async applyChangeSet(
        id: string,
        shown?: ReadonlyMap<string, EntryNow>
    ): Promise<{ success: true; skipped?: string[] } | { success: false; error: ExecutionError }> {
        // Step 1: Validate changeset exists and is in correct state
        const changeset = await this.getById(id);
        if (!changeset) {
            return {
                success: false,
                error: classifyError(new Error(`Changeset ${id} not found`)),
            };
        }
        if (changeset.status !== 'pending_approval') {
            return {
                success: false,
                error: classifyError(new Error(`Changeset ${id} is in '${changeset.status}' state, expected 'pending_approval'`)),
            };
        }

        const requests = await this.getRequests(id);
        if (!requests || requests.length === 0) {
            return {
                success: false,
                error: classifyError(new Error(`No change requests found for changeset ${id}. The changeset may not have been persisted to the database.`)),
            };
        }

        // Step 2: Transition to 'executing' state BEFORE batch execution
        // This prevents orphaned changesets - if batch fails, status is 'executing' not 'pending_approval'
        // Only from 'pending_approval': another save of it may have started since it was read above.
        const marked = await this.executeNonQuery(
            `UPDATE changesets SET status = 'executing' WHERE id = ? AND status = 'pending_approval'`,
            [id]
        );
        if (!marked?.changes) {
            return {
                success: false,
                error: classifyError(new Error(`Changeset ${id} is already being applied, so it was not applied again`)),
            };
        }

        try {
            // Step 3: Build all SQL statements for batch execution
            const statements: { statement: string; values: unknown[] }[] = [];

            // New categories (and other records an expense points at) are written
            // first. A change keeps its place in the order when it is changed again,
            // so an expense drafted before the category it was moved into comes
            // earlier, and inserting it first would fail its foreign key.
            const writtenFirst = (req: ChangeRequest) => req.operation_type === 'create' && req.entity_type !== 'transaction';
            const ordered = [
                ...requests.filter(writtenFirst),
                ...requests.filter((req) => !writtenFirst(req)),
            ];

            // The id each proposed record gets in the ledger. A proposal made by the AI
            // keeps its ULID, so its temp- id still leads to it after approval.
            const ledgerIds = new Map<string, string>();
            for (const req of ordered) {
                const proposedId = req.operation_type === 'create' && req.proposed_data ? JSON.parse(req.proposed_data).id : null;
                if (typeof proposedId === 'string' && proposedId.startsWith('temp-')) {
                    ledgerIds.set(proposedId, ledgerIdOfProposal(proposedId) ?? ulid());
                }
            }
            // An expense in a category proposed in the same changeset points at the
            // category's temp- id: point it at the category's ledger id instead.
            const toLedgerId = (value: unknown) =>
                typeof value === 'string' && value.startsWith('temp-')
                    ? ledgerIds.get(value) ?? ledgerIdOfProposal(value) ?? value
                    : value;

            const ledger = new TransactionRepository(this.db);
            const skipped: string[] = [];

            for (const req of ordered) {
                if (req.entity_type === 'transaction' && req.operation_type !== 'create') {
                    const entryId = req.entity_id ?? '';
                    const now = await ledger.getById(entryId);
                    const proposedOn: EntryNow = req.current_data ? JSON.parse(req.current_data) : null;
                    const seen = shown?.has(entryId) ? shown.get(entryId)! : proposedOn ?? now;
                    if (!sameEntry(seen, now)) {
                        throw new Error('A transaction was modified after the user saw it, so nothing was written');
                    }
                    // Keep with the proposal what the user decided on, not an older version of it.
                    if (now && !sameEntry(proposedOn, now)) {
                        statements.push({
                            statement: `UPDATE change_requests SET current_data = ? WHERE id = ?`,
                            values: [JSON.stringify(now), req.id]
                        });
                    }
                    if (isGone(now)) {
                        skipped.push(entryId);
                        continue;
                    }
                }

                const data = req.proposed_data ? JSON.parse(req.proposed_data) : {};
                for (const key of Object.keys(data)) {
                    if (key === 'id' || key.endsWith('_id')) data[key] = toLedgerId(data[key]);
                }

                // SECURITY: Validate entity type before any SQL construction
                const validEntityTypes = ['transaction', 'category', 'member', 'account'];
                if (!validEntityTypes.includes(req.entity_type)) {
                    return {
                        success: false,
                        error: classifyError(new Error(`Invalid entity type: ${req.entity_type}`)),
                    };
                }

                switch (req.operation_type) {
                    case 'create':
                        // Temp IDs were replaced with ledger IDs above.
                        // SECURITY: Validate column names before building SQL
                        const createColumns = Object.keys(data);
                        this.validateColumns(req.entity_type, createColumns);
                        const columns = createColumns.join(', ');
                        const placeholders = createColumns.map(() => '?').join(', ');
                        const values = Object.values(data);
                        statements.push({
                            statement: `INSERT INTO ${this.getTableName(req.entity_type)} (${columns}) VALUES (${placeholders})`,
                            values: values
                        });
                        break;

                    case 'update':
                        // SECURITY: Validate column names before building SQL
                        const updateColumns = Object.keys(data).filter(k => k !== 'id');
                        this.validateColumns(req.entity_type, updateColumns);
                        const updateFields = updateColumns.map(k => `${k} = ?`).join(', ');
                        const updateValues = updateColumns.map(k => data[k]);
                        statements.push({
                            statement: `UPDATE ${this.getTableName(req.entity_type)} SET ${updateFields} WHERE id = ?`,
                            values: [...updateValues, req.entity_id]
                        });
                        break;

                    case 'delete':
                        // Soft delete - no dynamic columns, safe
                        const now = new Date().toISOString();
                        statements.push({
                            statement: `UPDATE ${this.getTableName(req.entity_type)} SET deleted_at = ? WHERE id = ?`,
                            values: [now, req.entity_id]
                        });
                        break;
                }
            }

            if (skipped.length === ordered.length) {
                throw new Error('The transactions to change were not found: they are already deleted');
            }

            // Step 4: Update changeset status to approved (included in batch for atomicity)
            statements.push({
                statement: `UPDATE changesets SET status = 'approved', reviewed_at = ? WHERE id = ?`,
                values: [new Date().toISOString(), id]
            });

            // Step 5: Execute all statements atomically using executeSet
            // Capacitor SQLite handles transaction management internally
            await this.db.executeSet(statements);

            return skipped.length ? { success: true, skipped } : { success: true };

        } catch (error) {
            console.error(`Failed to apply changeset ${id}`, error);

            // BUG-012: Classify the error for AI recovery
            // Try to determine which request failed based on error context
            const classifiedError = classifyError(error, {
                // Note: SQLite batch doesn't tell us which statement failed
                // We classify based on error message patterns
            });

            // Step 6: Mark as failed - changeset is already in 'executing' state,
            // so even if this fails, it won't be orphaned in 'pending_approval'.
            // Only from 'executing', so a record that says 'approved' stays so.
            try {
                await this.executeNonQuery(
                    `UPDATE changesets SET status = 'execution_failed', reviewed_at = ? WHERE id = ? AND status = 'executing'`,
                    [new Date().toISOString(), id]
                );
            } catch (updateError) {
                // Changeset remains in 'executing' state - not ideal but recoverable
                // A cleanup job could find 'executing' changesets older than X minutes
                console.error(`Failed to update changeset status to execution_failed:`, updateError);
            }

            return { success: false, error: classifiedError };
        }
    }

    private getTableName(entityType: string): string {
        switch (entityType) {
            case 'transaction': return 'transactions';
            case 'category': return 'categories';
            case 'member': return 'members';
            case 'account': return 'accounts';
            default: throw new Error(`Unknown entity type: ${entityType}`);
        }
    }
}
