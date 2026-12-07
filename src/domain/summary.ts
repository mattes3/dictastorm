// Checks Claude's one-line summary of a change list (SPEC §6.3).

/** Why the summary is unusable, or null if it is fine. */
export function summaryProblem(summary: string): string | null {
    const text = summary.trim();
    if (text.split(/\s+/).length < 2 || text.length < 8) {
        return `the summary ${JSON.stringify(summary)} does not describe the changes; write one line saying what the change list does`;
    }
    return null;
}
