// The field panel: the fields of one Command, Domain Event or Read Model, next to the diagram and
// in place of the Statements. Pure, like page.tsx. The page script opens it from any diagram that
// says which of its aliases open which Element (`Openers`), so it knows nothing of the two Views.

import type { Field, FieldType } from "../../domain/fields";
import { type Gap, gapsInFields, gapsOf } from "../../domain/gaps";
import { carriesData, type Element, type ElementKind, type Model } from "../../domain/model";
import { modelName, type Original } from "../../domain/references";
import { otherModelUrl } from "./urls";

/** The request header that names the open Element, percent-encoded: its ID may hold any character. */
export const OPEN_ELEMENT = "Open-Element";

/** The Element ID in the header of that name, or null when no panel is open. */
export function openElementOf(header: string | undefined): string | null {
    // Reads percent-encoding like a query does, and so never fails on a broken one.
    return header ? new URLSearchParams(`id=${header}`).get("id") || null : null;
}

const KIND_NAMES: Partial<Record<ElementKind, string>> = {
    command: "Command",
    domain_event: "Domain Event",
    read_model: "Read Model",
};

const TYPE_NAMES: Record<Exclude<FieldType, "group">, string> = {
    text: "text",
    whole_number: "whole number",
    decimal_number: "decimal number",
    yes_no: "yes/no",
    date: "date",
    time_of_day: "time of day",
    date_and_time: "date and time",
    amount_of_money: "amount of money",
    choice: "choice",
    id: "ID",
};

/**
 * The panel of the open Element, or, with null, the closed one: hidden, and there only so that it
 * can be opened. The script opens it by naming the Element on it; then it fetches itself. Polling
 * brings it again for as long as it is open, also after the Element was removed.
 */
export const FieldPanel = ({
    base,
    model,
    element,
    oob = false,
}: {
    base: string;
    model: Model;
    element: string | null;
    oob?: boolean;
}) => (
    <section
        id="field-panel"
        aria-label="Fields"
        data-element={element ?? undefined}
        hx-get={`${base}/field-panel`}
        hx-trigger="openFieldPanel"
        hx-swap="outerHTML"
        hx-sync="this:replace"
        hx-swap-oob={oob ? "true" : undefined}
        hidden={element === null}
    >
        {element !== null && <Content base={base} model={model} element={element} />}
    </section>
);

const Content = ({ base, model, element }: { base: string; model: Model; element: string }) => {
    const shown = model.elements.find((e) => e.id === element && carriesData(e.kind));
    return (
        <>
            <header>
                <h2>{shown && <Name of={shown} />}</h2>
                <button type="button" id="close-field-panel" aria-label="Close the fields" title="Close (Esc)">
                    ✕
                </button>
            </header>
            <div id="field-panel-body">
                {shown ? (
                    <>
                        {shown.original && <Origin base={base} original={shown.original} />}
                        <Fields of={shown} gaps={gapsShown(model, shown)} />
                    </>
                ) : (
                    <p>This Element was removed from the Model.</p>
                )}
            </div>
        </>
    );
};

/**
 * The Gaps the panel marks. An original in another Model shows its own here; that it was removed is said by
 * `Origin`.
 */
function gapsShown(model: Model, of: Element): Gap[] {
    if (!of.original) return gapsOf(model).filter((gap) => gap.element === of.id);
    return of.original.removed ? [] : gapsInFields(of);
}

/** Where the original of the Element is, with a link to its Model. */
const Origin = ({ base, original }: { base: string; original: Original }) => {
    const link = <a href={otherModelUrl(base, original.model)}>{modelName(original.model, original.title)}</a>;
    return original.removed ? <p class="gap">No longer in {link}</p> : <p>↗ {link}</p>;
};

const Name = ({ of }: { of: Element }) => (
    <>
        {of.label} <small>{KIND_NAMES[of.kind]}</small>
    </>
);

const Fields = ({ of, gaps }: { of: Element; gaps: Gap[] }) => (
    <>
        {gaps
            .filter((gap) => gap.field === undefined)
            .map(({ reason }) => (
                <p class="gap">{capitalized(reason)}</p>
            ))}
        {of.fields?.length === 0 && <p>Carries no data</p>}
        {of.fields && of.fields.length > 0 && <FieldList fields={of.fields} gaps={gaps} />}
    </>
);

const FieldList = ({ fields, gaps }: { fields: Field[]; gaps: Gap[] }) => (
    <ul class="fields">
        {fields.map((field) => {
            const gap = gaps.find((g) => g.field === field.id);
            return (
                <li>
                    <span>
                        {field.name}
                        {field.optional && <small> optional</small>}
                    </span>
                    <span class={gap ? "gap" : "type"}>{typeText(field, gap)}</span>
                    {field.fields && <FieldList fields={field.fields} gaps={gaps} />}
                </li>
            );
        })}
    </ul>
);

/** The field's type in words, with what is still undecided about it. */
function typeText(field: Field, gap: Gap | undefined): string {
    const { type, list } = field;
    if (type === null) return list ? "list, undecided" : "undecided";
    if (type === "group") return `${list ? "list of groups" : "group"}${gap ? `, ${gap.reason}` : ""}`;
    const detail =
        type === "choice" ? `: ${field.allowedValues?.join(", ")}` : type === "id" ? ` of ${field.identifies}` : "";
    return `${list ? "list of " : ""}${TYPE_NAMES[type]}${detail}`;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The Element each alias in a diagram opens: every copy of those that carry data, and no other. */
export function openedBy(model: Model, aliases: Record<string, string[]>): Record<string, string> {
    const open = model.elements.filter((e) => carriesData(e.kind));
    return Object.fromEntries(open.flatMap((e) => (aliases[e.id] ?? []).map((alias) => [alias, e.id])));
}

/**
 * Tells the page script which Element each alias opens in the drawing with this hash. It counts only
 * while the page shows that drawing: in a drawing of an older Model, the same alias may be another
 * Element.
 */
export const Openers = ({
    model,
    aliases,
    hash,
    oob = false,
}: {
    model: Model;
    aliases: Record<string, string[]>;
    hash: string | undefined;
    oob?: boolean;
}) => (
    <div
        id="openers"
        hidden
        data-hash={hash}
        data-elements={JSON.stringify(openedBy(model, aliases))}
        hx-swap-oob={oob ? "true" : undefined}
    ></div>
);

/** While the panel is open, it covers the Statements, which stay where they are scrolled to. */
export const FIELD_PANEL_STYLE = `
#side-panel { position: relative; }
#side-panel:has(> #field-panel:not([hidden])) { width: min(360px, 40%); }
#side-panel:has(> #field-panel:not([hidden])) > :not(#field-panel) { visibility: hidden; }
#field-panel:not([hidden]) { position: absolute; inset: 0; display: flex; flex-direction: column; font-size: .875rem; }
#field-panel header { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 8px 0 8px 10px; }
#field-panel h2 { margin: 0; font-size: 1rem; overflow-wrap: anywhere; }
#field-panel small { font-size: .75rem; font-weight: normal; color: var(--muted); }
#field-panel-body { flex: 1; min-height: 0; overflow: auto; padding: 8px 10px; }
#field-panel-body p { margin: 0 0 8px; }
.fields { margin: 0; padding: 0; list-style: none; }
.fields li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 12px; padding: 4px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
.fields .fields { flex-basis: 100%; padding-left: 16px; }
.fields .fields li:last-child { border-bottom: none; padding-bottom: 0; }
.fields .type { color: var(--muted); }
#field-panel .gap { color: var(--danger); }
#diagram g.opens { cursor: pointer; }
@media (max-width: 900px) {
  #side-panel:has(> #field-panel:not([hidden])) { width: min(360px, 60%); }
}
`;
