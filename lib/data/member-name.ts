import type { Member } from "./types";

/** NFKC makes one letter of "e" plus an accent, and ordinary letters of full-width ones. */
const comparable = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Whether someone else in the pot already has this name. Extra spaces, upper or
 * lower case and another way to write the same letters make no difference.
 *
 * `members` are the members of that pot, The Pot itself included. `member` is the
 * one being renamed: keeping their own name is always fine, also in a pot that
 * already has two people with that name.
 */
export function isMemberNameTaken(name: string, members: Member[], member?: Member | null): boolean {
    if (member && comparable(member.name) === comparable(name)) return false;
    return members.some((other) => comparable(other.name) === comparable(name));
}
