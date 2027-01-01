import type { Member } from "./types";

const comparable = (name: string) => name.trim().toLowerCase();

/**
 * Whether someone else in the pot already has this name. Spaces around it and
 * upper or lower case make no difference.
 *
 * `members` are the members of that pot, The Pot itself included. `member` is the
 * one being renamed: keeping their own name is always fine, also in a pot that
 * already has two people with that name.
 */
export function isMemberNameTaken(name: string, members: Member[], member?: Member | null): boolean {
    if (member && comparable(member.name) === comparable(name)) return false;
    return members.some((other) => comparable(other.name) === comparable(name));
}
