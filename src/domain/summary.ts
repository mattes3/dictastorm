// The one-line summary of a change list: the check on Claude's words (SPEC §6.3), and what the backend
// adds, because only it knows that for sure: about references to other Models (ADR 0015), about fields that
// are undecided again, about what an operation creates or no longer ends, and about a Domain Event that was made private.

import type { Note, StateSetting } from "./model";

/** Why the summary is unusable, or null if it is fine. */
export function summaryProblem(summary: string): string | null {
    const text = summary.trim();
    if (text.split(/\s+/).length < 2 || text.length < 8) {
        return `the summary ${JSON.stringify(summary)} does not describe the changes; write one line saying what the change list does`;
    }
    return null;
}

const quoted = (names: string[]) => names.map((name) => `“${name}”`).join(", ");

/** What a Component loses that was said about its state as a whole. */
const SETTINGS: Record<"en" | "de", Record<StateSetting, string>> = {
    en: {
        keepsNoData: "“keeps no data”",
        onlyOne: "“there is only one”",
        state_based: "“state-based”",
        event_sourced: "“event-sourced”",
    },
    de: {
        keepsNoData: "„speichert keine Daten“",
        onlyOne: "„es gibt nur ein Exemplar“",
        state_based: "„state-based“",
        event_sourced: "„event-sourced“",
    },
};

/** What a note says, per dictation language; any other language gets the English words. */
const NOTE_TEXTS: Record<string, (note: Note) => string> = {
    en: (note) => {
        switch (note.kind) {
            case "changedAtOriginal":
                return note.component
                    ? `“${note.element}” is described in “${note.model}”: dictate changes to its name, data and rules there.`
                    : `“${note.element}” stays as it is here: dictate changes to its name or fields in “${note.model}”.`;
            case "droppedForReference":
                return `“${note.element}” is now described in “${note.model}”, so here it lost ${[
                    ...(note.fields.length > 0 ? [`its fields ${quoted(note.fields)}`] : []),
                    ...(note.module ? [`its Module ${quoted([note.module])}`] : []),
                    ...(note.settings ? [note.settings.map((s) => SETTINGS.en[s]).join(", ")] : []),
                    ...(note.inside ? [`what was inside it: ${quoted(note.inside)}`] : []),
                    ...(note.valueObjects ? [`its Value Objects ${quoted(note.valueObjects)}`] : []),
                    ...(note.sentences ? [`its Business Rules, steps and Rejections ${quoted(note.sentences)}`] : []),
                    ...(note.links.length > 0 ? [`the Links to ${quoted(note.links)}`] : []),
                ].join(" and ")}.`;
            case "endedWithoutState":
                return `“${note.element}” keeps its name and its Commands here. Its data and rules stay in “${note.model}”, so nothing describes them here yet.`;
            case "stillReferredTo":
                return `Still referring to “${note.element}”: ${[
                    ...(note.fields ?? []).map(({ name, of }) => `“${name}” of “${of}”`),
                    ...note.models.map((name) => `“${name}”`),
                ].join(", ")}.`;
            case "undecidedAgain":
                return `Undecided again without “${note.element}”: ${note.fields
                    .map(({ name, of }) => `“${name}” of “${of}”`)
                    .join(", ")}.`;
            case "tiesLost":
                return `“${note.element}” moved, so it no longer belongs to ${quoted(note.to)}.`;
            case "originLost":
                return `It is open again where these come from: ${note.fields
                    .map(({ name, of }) => `“${name}” of “${of}”`)
                    .join(", ")}.`;
            case "createsEachTime":
                return `“${note.command}” creates a new “${note.aggregate}” each time.`;
            case "noLongerEnds":
                return `“${note.command}” moved, so it no longer ends “${note.aggregate}”.`;
            case "noLongerOutcome":
                return `“${note.element}” is private now, so it is no longer an Outcome.`;
            case "privateButReferredTo":
                return `“${note.element}” is private now, but still referred to in ${quoted(note.models)}.`;
            case "saidElsewhere":
                return `“${note.field}” of “${note.actor}” still holds, because it was said in ${quoted(note.models)}: dictate changes to it there.`;
        }
    },
    de: (note) => {
        switch (note.kind) {
            case "changedAtOriginal":
                return `„${note.element}“ bleibt hier, wie es ist: Name und Felder bitte in „${note.model}“ ändern.`;
            case "droppedForReference":
                return `„${note.element}“ ist jetzt in „${note.model}“ beschrieben. Hier entfallen: ${german([
                    ...note.fields.map((name) => `Feld ${germanQuoted(name)}`),
                    ...(note.valueObjects ?? []).map((name) => `Value Object ${germanQuoted(name)}`),
                    ...(note.sentences ?? []).map(germanQuoted),
                    ...(note.module ? [`Module ${germanQuoted(note.module)}`] : []),
                    ...(note.settings ?? []).map((s) => SETTINGS.de[s]),
                    ...(note.inside ?? []).map(germanQuoted),
                    ...note.links.map((name) => `Link zu ${germanQuoted(name)}`),
                ])}.`;
            case "endedWithoutState":
                return `„${note.element}“ behält hier Name und Commands. Daten und Regeln bleiben in „${note.model}“ und fehlen hier noch.`;
            case "stillReferredTo":
                return `Darauf verweisen noch („${note.element}“): ${german([
                    ...(note.fields ?? []).map(({ name, of }) => `${germanQuoted(name)} von ${germanQuoted(of)}`),
                    ...note.models.map(germanQuoted),
                ])}.`;
            case "undecidedAgain":
                return `Ohne „${note.element}“ wieder offen: ${german(
                    note.fields.map(({ name, of }) => `${germanQuoted(name)} von ${germanQuoted(of)}`),
                )}.`;
            case "tiesLost":
                return `„${note.element}“ ist umgezogen und gehört nicht mehr zu ${german(note.to.map(germanQuoted))}.`;
            case "originLost":
                return `Wieder offen ist, woher das kommt: ${german(
                    note.fields.map(({ name, of }) => `${germanQuoted(name)} von ${germanQuoted(of)}`),
                )}.`;
            case "createsEachTime":
                return `„${note.command}“ legt jedes Mal neu an: „${note.aggregate}“.`;
            case "noLongerEnds":
                return `„${note.command}“ ist umgezogen und beendet nicht mehr: „${note.aggregate}“.`;
            case "noLongerOutcome":
                return `„${note.element}“ ist jetzt privat und damit kein Outcome mehr.`;
            case "privateButReferredTo":
                return `„${note.element}“ ist jetzt privat, aber darauf verweisen noch: ${german(note.models.map(germanQuoted))}.`;
            case "saidElsewhere":
                return `„${note.field}“ von „${note.actor}“ gilt weiter, denn es wurde hier gesagt: ${german(note.models.map(germanQuoted))}. Änderungen bitte dort diktieren.`;
        }
    },
};
const germanQuoted = (name: string) => `„${name}“`;
const german = (parts: string[]) => parts.join(", ");

/** Claude's summary, followed by the notes; only the notes, if none of the changes did anything. */
export function withNotes(summary: string, notes: Note[], nothingDone: boolean, language: string): string {
    const text = NOTE_TEXTS[language] ?? NOTE_TEXTS.en!;
    const own = summary.trim();
    const claudes = nothingDone ? [] : [notes.length > 0 && !/[.!?]$/.test(own) ? `${own}.` : own];
    return [...claudes, ...notes.map(text)].join(" ");
}
