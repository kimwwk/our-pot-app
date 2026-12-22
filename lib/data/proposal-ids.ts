const PROPOSAL_PREFIX = "temp-";
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The id a proposed record keeps in the ledger once it is approved: its
 * `temp-` id without the prefix.
 *
 * The AI only ever learns the `temp-` id, and after approval it is told just
 * that the changes were applied. Keeping the id lets a later "actually Ken
 * paid" by that id reach the row that was written, instead of nothing.
 * Returns null for anything that is not `temp-` followed by a ULID.
 */
export function ledgerIdOfProposal(proposalId: string): string | null {
    if (!proposalId.startsWith(PROPOSAL_PREFIX)) return null;
    const id = proposalId.slice(PROPOSAL_PREFIX.length);
    return ULID.test(id) ? id : null;
}
