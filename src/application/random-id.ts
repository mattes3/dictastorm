/** 22 base64url characters from 128 random bits, which nobody can guess: a Room's ID, an agent's ID, or the secret of an invite link or a read-only link. */
export const randomId = (): string => crypto.getRandomValues(Buffer.alloc(16)).toString("base64url");
