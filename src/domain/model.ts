// The event storming Model (process level, with Components for design level) and the changes Claude proposes to it.
// Terms follow GLOSSARY.md.

import type { Result } from "ts-results-es";
import {
    addField,
    allFields,
    changeField,
    copyFields,
    type Field,
    type FieldDescription,
    type InvalidField,
    removeField,
} from "./fields";

export const ELEMENT_KINDS = [
    "domain_event",
    "command",
    "actor",
    "policy",
    "read_model",
    "system",
    "component",
    "hot_spot",
] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

export type Role = "trigger" | "outcome" | null;

export interface Element {
    id: string;
    kind: ElementKind;
    label: string;
    role: Role;
    /** Hot Spot only: the Element it is attached to; absent or null when free-floating. */
    attachedTo?: string | null;
    /** Command only: the one System or Component that handles it. */
    handledBy?: string | null;
    /** Domain Event only: the Command it results from. */
    resultsFrom?: string | null;
    /** System only: marks the System under Design. */
    systemUnderDesign?: boolean;
    /** Hot Spot only: the question asking what the System under Design is called. */
    asksSystemUnderDesignName?: boolean;
    /**
     * Command, Domain Event and Read Model only: the data it carries (ADR 0013). Empty when a Modeler
     * said that it carries no data; left out while no fields are described.
     */
    fields?: Field[];
}

/**
 * A Link that is stored as such. The Links Command → System/Component and
 * System/Component → Domain Event are not stored here: they are recorded on the
 * Command (`handledBy`) and the Domain Event (`resultsFrom`), because the generator needs to know which Command a
 * Domain Event results from (SPEC §5.4, §7.3).
 */
export interface Link {
    from: string;
    to: string;
    /**
     * Read Model → Actor only, optional: the Command the Actor issues based on that
     * information. The generator draws an Actor once per Command they issue, and
     * this says which copy the Read Model feeds.
     */
    command?: string;
}

export interface Model {
    title: string | null;
    elements: Element[];
    links: Link[];
    /** The dictation language of the last Statement that changed a field, for the counts on the stickies. */
    fieldsLanguage?: string;
}

export type Change =
    | {
          op: "add_element";
          id: string;
          kind: ElementKind;
          label: string;
          role?: Role;
          attachedTo?: string | null;
          systemUnderDesign?: boolean;
      }
    | { op: "rename_element"; id: string; label: string }
    | { op: "remove_element"; id: string }
    | { op: "add_link"; from: string; to: string; command?: string | null }
    | { op: "remove_link"; from: string; to: string; command?: string | null }
    | { op: "set_role"; id: string; role: Role }
    | { op: "set_title"; title: string | null }
    | ({ op: "add_field"; id: string; of: string; parent?: string | null } & FieldDescription)
    | ({ op: "change_field"; id: string } & FieldDescription)
    | { op: "remove_field"; id: string }
    | { op: "copy_fields"; from: string; to: string }
    | { op: "set_carries_no_data"; id: string; carriesNoData: boolean };

const FIELD_CHANGES: ReadonlyArray<Change["op"]> = [
    "add_field",
    "change_field",
    "remove_field",
    "copy_fields",
    "set_carries_no_data",
];

export class ValidationError extends Error {
    override name = "ValidationError";
}

export const SYSTEM_UNDER_DESIGN_LABEL = "System under Design";

const SYSTEM_UNDER_DESIGN_QUESTION: Record<string, string> = {
    en: "What is the System under Design called?",
    de: "Wie heißt das System under Design?",
};

/** Links stored in `Model.links`, as [from kind, to kind]. */
const PLAIN_LINKS: ReadonlyArray<readonly [ElementKind, ElementKind]> = [
    ["actor", "command"],
    ["domain_event", "policy"],
    ["policy", "command"],
    ["domain_event", "read_model"],
    ["read_model", "actor"],
];

/** The kinds that handle a Command and produce its Domain Events. */
export const HANDLER_KINDS: ReadonlyArray<ElementKind> = ["system", "component"];
export const isHandler = (kind: ElementKind) => HANDLER_KINDS.includes(kind);

/** The kinds that carry data, described by fields. */
const DATA_KINDS: ReadonlyArray<ElementKind> = ["command", "domain_event", "read_model"];
export const carriesData = (kind: ElementKind) => DATA_KINDS.includes(kind);

const ALLOWED_LINKS_TEXT =
    "Actor → Command, Command → System or Component, System or Component → Domain Event, Domain Event → Policy, " +
    "Policy → Command, Domain Event → Read Model, Read Model → Actor";

const ROLE_KINDS: Record<"trigger" | "outcome", ReadonlyArray<ElementKind>> = {
    trigger: ["domain_event", "actor", "command"],
    outcome: ["domain_event", "read_model", "command"],
};

/**
 * Whether two Links are the same Link: the same ends and the same Command named, or none. The
 * Model holds each Link once.
 */
export function sameLink(a: Link, b: Link): boolean {
    return a.from === b.from && a.to === b.to && (a.command ?? null) === (b.command ?? null);
}

export function emptyModel(): Model {
    return { title: null, elements: [], links: [] };
}

export interface ApplyOptions {
    /** Language of the dictation (e.g. "en", "de"), for texts the backend writes itself. */
    language?: string;
}

/**
 * Applies a change list to a copy of the Model and returns the new Model.
 * Throws a ValidationError, naming the failing change, if any change breaks the
 * domain rules (SPEC §4). The given Model is never modified.
 */
export function applyChanges(model: Model, changes: Change[], options: ApplyOptions = {}): Model {
    const m = structuredClone(model);
    changes.forEach((change, i) => {
        try {
            applyChange(m, change);
        } catch (e) {
            if (e instanceof ValidationError) {
                throw new ValidationError(`change ${i + 1} (${JSON.stringify(change)}): ${e.message}`);
            }
            throw e;
        }
    });
    checkRoles(m);
    checkReadModelCommands(m);
    ensureSystemUnderDesign(m, options.language ?? "en");
    if (options.language && changes.some((c) => FIELD_CHANGES.includes(c.op))) m.fieldsLanguage = options.language;
    checkOutcomeCommands(m);
    checkOutcomeDomainEvents(m);
    return m;
}

function applyChange(m: Model, change: Change): void {
    switch (change.op) {
        case "add_element":
            return addElement(m, change);
        case "rename_element": {
            const e = find(m, change.id);
            const label = requireLabel(change.label);
            checkUniqueLabel(m, e.kind, label, e.id);
            e.label = label;
            return;
        }
        case "remove_element":
            return removeElement(m, change.id);
        case "add_link":
            return addLink(m, change.from, change.to, change.command ?? null);
        case "remove_link":
            return removeLink(m, change.from, change.to, change.command ?? null);
        case "set_role": {
            const e = find(m, change.id);
            checkRoleKind(e.kind, change.role);
            e.role = change.role;
            return;
        }
        case "set_title": {
            const title = change.title?.trim();
            m.title = title ? title : null;
            return;
        }
        case "add_field": {
            const e = findDataElement(m, change.of);
            if (typeof change.id !== "string" || change.id.trim() === "") {
                throw new ValidationError("a field needs an ID");
            }
            const taken = fieldOwner(m, change.id);
            if (taken) throw new ValidationError(`a field with ID "${change.id}" already exists, in "${taken.id}"`);
            e.fields = checked(addField(e.fields ?? [], change.id, change, change.parent));
            return;
        }
        case "change_field": {
            const { element, fields } = findFieldOwner(m, change.id);
            element.fields = checked(changeField(fields, change.id, change));
            return;
        }
        case "remove_field": {
            const { element, fields } = findFieldOwner(m, change.id);
            const left = removeField(fields, change.id);
            // Without its last field, nothing is described; "carries no data" is only ever dictated.
            if (left) element.fields = left;
            else delete element.fields;
            return;
        }
        case "copy_fields": {
            const from = findDataElement(m, change.from);
            const to = findDataElement(m, change.to);
            if (!from.fields?.length) throw new ValidationError(`"${from.id}" has no fields to copy`);
            const taken = new Set(m.elements.flatMap((e) => allFields(e.fields ?? [])).map((f) => f.id));
            to.fields = copyFields(from.fields, to.fields ?? [], (id) => {
                const copy = firstFree(`${to.id}.${id}`, (free) => taken.has(free));
                taken.add(copy);
                return copy;
            });
            return;
        }
        case "set_carries_no_data": {
            const e = findDataElement(m, change.id);
            if (change.carriesNoData) e.fields = [];
            else if (e.fields?.length === 0) delete e.fields;
            return;
        }
        default:
            throw new ValidationError(`unknown operation ${JSON.stringify((change as { op: unknown }).op)}`);
    }
}

function addElement(m: Model, c: Extract<Change, { op: "add_element" }>): void {
    if (typeof c.id !== "string" || c.id.trim() === "") throw new ValidationError("an Element needs an ID");
    if (m.elements.some((e) => e.id === c.id)) throw new ValidationError(`an Element with ID "${c.id}" already exists`);
    if (!ELEMENT_KINDS.includes(c.kind)) {
        throw new ValidationError(`unknown Element kind "${c.kind}"; allowed: ${ELEMENT_KINDS.join(", ")}`);
    }
    const role = c.role ?? null;
    checkRoleKind(c.kind, role);
    const element: Element = { id: c.id, kind: c.kind, label: requireLabel(c.label), role };
    checkUniqueLabel(m, c.kind, element.label, null);

    if (c.attachedTo != null) {
        if (c.kind !== "hot_spot") throw new ValidationError("only a Hot Spot can be attached to an Element");
        const target = find(m, c.attachedTo);
        if (target.kind === "hot_spot") throw new ValidationError("a Hot Spot cannot be attached to another Hot Spot");
        element.attachedTo = c.attachedTo;
    }
    if (c.systemUnderDesign) {
        if (c.kind !== "system") throw new ValidationError("only a System can be the System under Design");
        const existing = m.elements.find((e) => e.systemUnderDesign);
        if (existing) {
            throw new ValidationError(
                `there already is a System under Design ("${existing.id}"); rename it instead of adding another`,
            );
        }
        element.systemUnderDesign = true;
    }
    m.elements.push(element);
}

function removeElement(m: Model, id: string): void {
    find(m, id);
    const removed = new Set([id]);
    for (const e of m.elements) if (e.kind === "hot_spot" && e.attachedTo === id) removed.add(e.id);
    m.elements = m.elements.filter((e) => !removed.has(e.id));
    m.links = m.links.filter(
        (l) => !removed.has(l.from) && !removed.has(l.to) && !(l.command && removed.has(l.command)),
    );
    for (const e of m.elements) {
        if (e.handledBy === id) e.handledBy = null;
        if (e.resultsFrom === id) e.resultsFrom = null;
    }
}

function addLink(m: Model, fromId: string, toId: string, commandId: string | null): void {
    const from = find(m, fromId);
    const to = find(m, toId);

    if (from.kind === "command" && isHandler(to.kind)) {
        if (from.handledBy && from.handledBy !== to.id) {
            throw new ValidationError(
                `Command "${from.id}" already goes to "${from.handledBy}"; every Command goes to exactly one System or Component, ` +
                    "so remove that Link first",
            );
        }
        from.handledBy = to.id;
        return;
    }

    if (isHandler(from.kind) && to.kind === "domain_event") {
        const handler = kindName(from.kind);
        if (!commandId) {
            throw new ValidationError(
                `a Link ${handler} → Domain Event must name the Command (field \`command\`) that the ${handler} handled`,
            );
        }
        const command = find(m, commandId);
        if (command.kind !== "command") throw new ValidationError(`"${commandId}" is not a Command`);
        if (command.handledBy && command.handledBy !== from.id) {
            throw new ValidationError(`Command "${commandId}" goes to "${command.handledBy}", not to "${from.id}"`);
        }
        if (to.resultsFrom && to.resultsFrom !== command.id) {
            throw new ValidationError(
                `Domain Event "${to.id}" already results from Command "${to.resultsFrom}"; remove that Link first`,
            );
        }
        command.handledBy = from.id;
        to.resultsFrom = command.id;
        return;
    }

    if (!PLAIN_LINKS.some(([f, t]) => f === from.kind && t === to.kind)) {
        throw new ValidationError(
            `a Link ${kindName(from.kind)} → ${kindName(to.kind)} is not allowed; allowed Links: ${ALLOWED_LINKS_TEXT}. ` +
                "Hot Spots are attached, not linked",
        );
    }
    if (commandId) {
        if (from.kind !== "read_model" || to.kind !== "actor") {
            throw new ValidationError(
                "only Links System/Component → Domain Event and Read Model → Actor name a Command; use command null for this one",
            );
        }
        if (find(m, commandId).kind !== "command") throw new ValidationError(`"${commandId}" is not a Command`);
    }
    const link: Link = commandId ? { from: fromId, to: toId, command: commandId } : { from: fromId, to: toId };
    if (from.kind === "read_model" && to.kind === "actor") {
        if (commandId) {
            // Now it is known which decision the information is for.
            m.links = m.links.filter((l) => !(l.from === fromId && l.to === toId && !l.command));
        } else {
            const named = m.links.filter((l) => l.from === fromId && l.to === toId && l.command).map((l) => l.command);
            if (named.length > 0) {
                throw new ValidationError(
                    `Read Model "${fromId}" already informs Actor "${toId}" about Command(s) ${named.map((c) => `"${c}"`).join(", ")}; ` +
                        "add a Link naming the Command instead of one naming none",
                );
            }
        }
    }
    if (m.links.some((l) => sameLink(l, link))) {
        const forCommand = commandId ? ` for Command "${commandId}"` : "";
        throw new ValidationError(`the Link "${fromId}" → "${toId}"${forCommand} already exists`);
    }
    m.links.push(link);
}

function removeLink(m: Model, fromId: string, toId: string, commandId: string | null): void {
    const from = find(m, fromId);
    const to = find(m, toId);

    if (from.kind === "command" && isHandler(to.kind)) {
        if (from.handledBy !== to.id) throw new ValidationError(`Command "${fromId}" does not go to "${toId}"`);
        from.handledBy = null;
        return;
    }
    if (isHandler(from.kind) && to.kind === "domain_event") {
        const command = to.resultsFrom ? m.elements.find((e) => e.id === to.resultsFrom) : undefined;
        if (!command || command.handledBy !== from.id) {
            throw new ValidationError(`Domain Event "${toId}" does not result from a Command handled by "${fromId}"`);
        }
        to.resultsFrom = null;
        return;
    }
    const before = m.links.length;
    m.links = m.links.filter(
        (l) => !(l.from === fromId && l.to === toId && (commandId === null || l.command === commandId)),
    );
    if (m.links.length === before) throw new ValidationError(`there is no Link "${fromId}" → "${toId}"`);
    // An Actor who no longer issues a Command decides nothing on it any more.
    if (from.kind === "actor" && to.kind === "command") {
        m.links = m.links.filter((l) => !(l.to === fromId && l.command === toId));
    }
}

function checkRoleKind(kind: ElementKind, role: Role): void {
    if (role === null) return;
    if (role !== "trigger" && role !== "outcome") throw new ValidationError(`unknown role "${role}"`);
    if (!ROLE_KINDS[role].includes(kind)) {
        const allowed = ROLE_KINDS[role].map(kindName).join(", ");
        throw new ValidationError(`a ${kindName(kind)} cannot be a ${capitalize(role)}; allowed: ${allowed}`);
    }
}

/** A Trigger Actor and the Command they issue form a Trigger together (SPEC §4.5). */
function checkRoles(m: Model): void {
    const byId = new Map(m.elements.map((e) => [e.id, e]));
    for (const e of m.elements) {
        if (e.role !== "trigger") continue;
        if (e.kind === "command") {
            const hasActor = m.links.some(
                (l) => l.to === e.id && byId.get(l.from)?.kind === "actor" && byId.get(l.from)?.role === "trigger",
            );
            if (!hasActor) {
                throw new ValidationError(
                    `Trigger Command "${e.id}" needs a linked Actor who issues it, also marked as Trigger`,
                );
            }
        }
        if (e.kind === "actor") {
            const hasCommand = m.links.some(
                (l) => l.from === e.id && byId.get(l.to)?.kind === "command" && byId.get(l.to)?.role === "trigger",
            );
            if (!hasCommand) {
                throw new ValidationError(
                    `Trigger Actor "${e.id}" needs a linked Command they issue, also marked as Trigger`,
                );
            }
        }
    }
}

/**
 * An Outcome Command leaves the process: it goes to a System other than the System
 * under Design, and nothing comes back from it (no Domain Event results from it).
 */
function checkOutcomeCommands(m: Model): void {
    // Report every broken Outcome Command at once, so one retry can fix them all.
    const problems: string[] = [];
    for (const e of m.elements) {
        if (e.kind !== "command" || e.role !== "outcome") continue;
        const handler = m.elements.find((s) => s.id === e.handledBy);
        if (handler?.kind === "component") {
            problems.push(
                `Outcome Command "${e.id}" goes to Component "${handler.id}", which is part of the System under Design, so it ` +
                    "does not leave the process; only a Command sent to another System can be an Outcome. Set its role to null",
            );
        }
        if (handler?.systemUnderDesign) {
            problems.push(
                `Outcome Command "${e.id}" goes to the System under Design "${handler.id}", so it does not leave the process; ` +
                    "only a Command sent to another System can be an Outcome. Set its role to null, or send it to another System",
            );
        }
        const back = m.elements.find((x) => x.kind === "domain_event" && x.resultsFrom === e.id);
        if (back) {
            problems.push(
                `Outcome Command "${e.id}" does not leave the process: Domain Event "${back.id}" comes back from it. ` +
                    "Set the Command's role to null; if the process ends with that Domain Event, mark the Domain Event as Outcome instead",
            );
        }
    }
    if (problems.length > 0) throw new ValidationError(problems.join("\n"));
}

/**
 * A Domain Event that leads only to Outcome Read Models ends the process, so it is an
 * Outcome too: the Read Models are the Outcome for the user, the Domain Event is the
 * Outcome for other Systems.
 */
function checkOutcomeDomainEvents(m: Model): void {
    const byId = new Map(m.elements.map((e) => [e.id, e]));
    const problems: string[] = [];
    for (const e of m.elements) {
        if (e.kind !== "domain_event" || e.role === "outcome") continue;
        const next = m.links.filter((l) => l.from === e.id).map((l) => byId.get(l.to));
        if (next.length === 0 || !next.every((x) => x?.kind === "read_model" && x.role === "outcome")) continue;
        problems.push(
            `Domain Event "${e.id}" ends the process: it leads only to Outcome Read Model(s) ` +
                `${next.map((x) => `"${x!.id}"`).join(", ")}. Mark it as Outcome too (set_role "${e.id}" outcome): ` +
                "the Read Model is the Outcome for the user, the Domain Event the Outcome for other Systems",
        );
    }
    if (problems.length > 0) throw new ValidationError(problems.join("\n"));
}

/** A Read Model → Actor Link may only name a Command that Actor issues. */
function checkReadModelCommands(m: Model): void {
    for (const l of m.links) {
        if (!l.command) continue;
        if (!m.links.some((x) => x.from === l.to && x.to === l.command)) {
            throw new ValidationError(
                `Read Model → Actor Link "${l.from}" → "${l.to}" names Command "${l.command}", ` +
                    `but Actor "${l.to}" does not issue it; add the Link "${l.to}" → "${l.command}" or use another Command`,
            );
        }
    }
}

/**
 * Every Command goes to exactly one System or Component; a Command without one goes to the
 * System under Design, which is created as a placeholder when first needed.
 * While it carries the placeholder label, a Hot Spot attached to it asks what it
 * is called; once it has a real name, that Hot Spot goes away.
 */
function ensureSystemUnderDesign(m: Model, language: string): void {
    const orphans = m.elements.filter((e) => e.kind === "command" && !e.handledBy);
    let sud = m.elements.find((e) => e.systemUnderDesign);
    if (orphans.length > 0 && !sud) {
        sud = {
            id: freeId(m, "system-under-design"),
            kind: "system",
            label: SYSTEM_UNDER_DESIGN_LABEL,
            role: null,
            systemUnderDesign: true,
        };
        m.elements.push(sud);
    }
    for (const c of orphans) c.handledBy = sud!.id;
    if (!sud) return;

    const isPlaceholder = sud.label === SYSTEM_UNDER_DESIGN_LABEL;
    if (!isPlaceholder) {
        m.elements = m.elements.filter((e) => !e.asksSystemUnderDesignName);
    } else if (!m.elements.some((e) => e.asksSystemUnderDesignName)) {
        m.elements.push({
            id: freeId(m, "system-under-design-name"),
            kind: "hot_spot",
            label: SYSTEM_UNDER_DESIGN_QUESTION[language] ?? SYSTEM_UNDER_DESIGN_QUESTION.en!,
            role: null,
            attachedTo: sud.id,
            asksSystemUnderDesignName: true,
        });
    }
}

function freeId(m: Model, base: string): string {
    return firstFree(base, (id) => m.elements.some((e) => e.id === id));
}

/** The ID `base`, or if it is taken, the first one free of `base-2`, `base-3` and so on. */
function firstFree(base: string, isTaken: (id: string) => boolean): string {
    let id = base;
    for (let n = 2; isTaken(id); n++) id = `${base}-${n}`;
    return id;
}

/** Every thing appears once in the Model: no two Elements of a kind share a label (Hot Spots excepted). */
function checkUniqueLabel(m: Model, kind: ElementKind, label: string, exceptId: string | null): void {
    if (kind === "hot_spot") return;
    const key = label.toLowerCase();
    const same = m.elements.find((e) => e.kind === kind && e.id !== exceptId && e.label.toLowerCase() === key);
    if (same) {
        throw new ValidationError(
            `there already is a ${kindName(kind)} "${same.label}" (ID "${same.id}"); reuse that Element instead of adding another. ` +
                (kind === "actor" ? "The diagram draws an Actor once per Command they issue by itself." : ""),
        );
    }
}

function find(m: Model, id: string): Element {
    const e = m.elements.find((x) => x.id === id);
    if (!e) throw new ValidationError(`there is no Element with ID "${id}"`);
    return e;
}

/** The Element with this ID, if it is of a kind that carries data. */
function findDataElement(m: Model, id: string): Element {
    const e = find(m, id);
    if (!carriesData(e.kind)) {
        const allowed = DATA_KINDS.map(kindName).join(", ");
        throw new ValidationError(`a ${kindName(e.kind)} cannot have fields; allowed: ${allowed}`);
    }
    return e;
}

/** The Element that has the field with this ID, at any depth. */
const fieldOwner = (m: Model, fieldId: string): Element | undefined =>
    m.elements.find((e) => allFields(e.fields ?? []).some((f) => f.id === fieldId));

/** The Element that has the field with this ID, and all its fields. */
function findFieldOwner(m: Model, fieldId: string): { element: Element; fields: Field[] } {
    const element = fieldOwner(m, fieldId);
    if (!element?.fields) throw new ValidationError(`there is no field with ID "${fieldId}"`);
    return { element, fields: element.fields };
}

/** The value, or a ValidationError with the reason why the field is refused. */
function checked<T>(result: Result<T, InvalidField>): T {
    if (result.isErr()) throw new ValidationError(result.error.reason);
    return result.value;
}

function requireLabel(label: string): string {
    const trimmed = typeof label === "string" ? label.trim() : "";
    if (!trimmed) throw new ValidationError("an Element needs a non-empty label");
    return trimmed;
}

export function kindName(kind: ElementKind): string {
    return kind.split("_").map(capitalize).join(" ");
}

function capitalize(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
}
