/**
 * A change to the proposal that was refused because the user is deciding on
 * it, or has just decided. Its message is the reason, written for the AI.
 */
export class ProposalClosedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProposalClosedError";
  }
}
