// The field panel: the fields of one Command, Domain Event or Read Model, how a Read Model is found and updated, and
// where a Domain Event comes from, next to the diagram and in place of the Statements. Pure, like page.tsx. The page script opens it from any diagram that
// says which of its aliases open which Element (`Openers`), so it needn't know which one is open.

import type { Child } from "hono/jsx";
import { shownFields, shownLookup } from "../../domain/ddd";
import { eventOriginInWords } from "../../domain/event-origins";
import { type Field, type IdReference, typeInWords } from "../../domain/fields";
import { type Gap, gapsInLookup, gapsShown } from "../../domain/gaps";
import { carriesData, type Element, type ElementKind, type Model } from "../../domain/model";
import { originInWords, otherReads } from "../../domain/origins";
import { type Projection, projectionsOf } from "../../domain/read-models";
import { modelName, type Original, placeOf } from "../../domain/references";
import type { View } from "../../domain/views";
import { DiagramLink, openQuery, stepInside } from "./diagram-link";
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

/**
 * The panel of the open Element, or, with null, the closed one: hidden, and there only so that it
 * can be opened. The script opens it by naming the Element on it; then it fetches itself. Polling
 * brings it again for as long as it is open, also after the Element was removed. `view` is the open
 * tab, which stays open when a Modeler steps inside from here.
 */
export const FieldPanel = ({
    base,
    model,
    view,
    element,
    oob = false,
}: {
    base: string;
    model: Model;
    view: View;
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
        {element !== null && <Content base={base} model={model} view={view} element={element} />}
    </section>
);

type ContentProps = { base: string; model: Model; view: View; element: string };

const Content = ({ base, model, view, element }: ContentProps) => {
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
                        <Handler base={base} model={model} view={view} of={shown} />
                        <Fields
                            base={base}
                            view={view}
                            fields={shownFields(model, shown)}
                            gaps={gapsShown(model, shown)}
                        />
                        {shown.kind === "read_model" && !shown.original?.removed && (
                            <ReadModel base={base} model={model} view={view} of={shown} />
                        )}
                    </>
                ) : (
                    <p>This Element was removed from the Model.</p>
                )}
            </div>
        </>
    );
};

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

/**
 * The Component or System that handles the Command or produces the Domain Event, as a link inside it. For a Domain
 * Event that none produces, where it comes from.
 */
const Handler = ({ base, model, view, of }: Omit<ContentProps, "element"> & { of: Element }) => {
    const said = eventOriginInWords(model, of.id);
    if (said) return <p>{capitalized(said)}</p>;
    const byId = (id: string | null | undefined) => model.elements.find((e) => e.id === id);
    const command = of.kind === "command" ? of : byId(of.resultsFrom);
    const handler = byId(command?.handledBy);
    if (!handler) return null;
    return (
        <p>
            {of.kind === "command" ? "Handled by " : "Produced by "}
            <DiagramLink base={base} open={stepInside(view, handler)} id="step-inside-handler">
                {handler.label}
            </DiagramLink>
        </p>
    );
};

type Where = { base: string; view: View };

const Fields = ({ fields, gaps, ...where }: Where & { fields: Field[] | undefined; gaps: Gap[] }) => (
    <>
        {gaps
            .filter((gap) => gap.field === undefined)
            .map(({ reason }) => (
                <p class="gap">{capitalized(reason)}</p>
            ))}
        {fields?.length === 0 && <p>Carries no data</p>}
        {fields && fields.length > 0 && <FieldList {...where} fields={fields} gaps={gaps} />}
    </>
);

const FieldList = ({ fields, gaps, ...where }: Where & { fields: Field[]; gaps: Gap[] }) => (
    <ul class="fields">
        {fields.map((field) => {
            const gap = gaps.find((g) => g.field === field.id);
            return (
                <li>
                    <span>
                        {field.name}
                        {field.optional && <small> optional</small>}
                    </span>
                    <span class={gap ? "gap" : "type"}>{typeInWords(field, gap)}</span>
                    {field.refersTo && <Referred {...where} to={field.refersTo} />}
                    {field.fields && <FieldList {...where} fields={field.fields} gaps={gaps} />}
                </li>
            );
        })}
    </ul>
);

/** The aggregate or Entity that an ID refers to, with a link to its Component, or that it is gone. */
const Referred = ({ base, view, to }: Where & { to: IdReference }) => {
    const { model, target } = to;
    if (!target) {
        const place = model === undefined ? placeOf(to) : <a href={otherModelUrl(base, model)}>{placeOf(to)}</a>;
        return <span class="refers gap">No longer in {place}</span>;
    }
    const { id, name } = target.component;
    const open = stepInside(view, { id, kind: "component" });
    return (
        <span class="refers">
            ↗ {target.kind === "entity" ? `Entity ${target.name} in ` : "Aggregate "}
            {model === undefined ? (
                <DiagramLink base={base} open={open}>
                    {name}
                </DiagramLink>
            ) : (
                <>
                    <a href={`${otherModelUrl(base, model)}?${openQuery(open)}`}>{name}</a>, from “{placeOf(to)}”
                </>
            )}
        </span>
    );
};

/** How the Read Model is found, and its Projections. */
const ReadModel = ({ model, of, ...where }: Where & { model: Model; of: Element }) => {
    const lookup = shownLookup(model, of);
    const gaps = gapsInLookup(of.id, lookup);
    return (
        <>
            <h3>Lookup</h3>
            {lookup?.onlyOne && <p>There is only one</p>}
            {lookup?.inputs && <p>Found by</p>}
            <Fields {...where} fields={lookup?.inputs} gaps={gaps} />
            {projectionsOf(model, of).map((projection) => (
                <ProjectionSteps of={of} projection={projection} />
            ))}
        </>
    );
};

const ProjectionSteps = ({ of, projection }: { of: Element; projection: Projection }) => {
    const { event, reads, origins, steps } = projection;
    const others = otherReads(reads, origins).map((r) => r.label);
    return (
        <>
            <h3>On {event.label}</h3>
            {origins.map((o) => (
                <p>{capitalized(originInWords(o, of))}</p>
            ))}
            {others.length > 0 && <p>Reads {others.join(", ")}</p>}
            {steps ? (
                <ol class="steps">
                    {steps.map(({ text }) => (
                        <li>{text}</li>
                    ))}
                </ol>
            ) : (
                <p class="undescribed">Steps not described</p>
            )}
        </>
    );
};

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The Element each alias in a diagram opens: every copy of those that carry data, and no other. */
export function openedBy(model: Model, aliases: Record<string, string[]>): Record<string, string> {
    const open = model.elements.filter((e) => carriesData(e.kind));
    return Object.fromEntries(open.flatMap((e) => (aliases[e.id] ?? []).map((alias) => [alias, e.id])));
}

/**
 * Tells the page script which Element each alias opens in the drawing with this hash. It counts only
 * while the page shows that drawing: in a drawing of an older Model, the same alias may be another
 * Element. The children are links for the Elements that open another diagram instead of the panel.
 */
export const Openers = ({
    model,
    aliases,
    hash,
    oob = false,
    children,
}: {
    model: Model;
    aliases: Record<string, string[]>;
    hash: string | undefined;
    oob?: boolean;
    children?: Child;
}) => (
    <div
        id="openers"
        hidden
        data-hash={hash}
        data-elements={JSON.stringify(openedBy(model, aliases))}
        hx-swap-oob={oob ? "true" : undefined}
    >
        {children}
    </div>
);

/** While the panel is open, it covers the Statements, which stay where they are scrolled to. */
export const FIELD_PANEL_STYLE = `
#side-panel { position: relative; }
#side-panel:has(> #field-panel:not([hidden])) { width: min(360px, 40%); }
#side-panel:has(> #field-panel:not([hidden])) > :not(#field-panel) { visibility: hidden; }
#field-panel:not([hidden]) { position: absolute; inset: 0; display: flex; flex-direction: column; font-size: .875rem; }
#field-panel header { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 8px 0 8px 10px; }
#field-panel h2 { margin: 0; font-size: 1rem; overflow-wrap: anywhere; }
#field-panel h3 { margin: 16px 0 4px; font-size: .875rem; overflow-wrap: anywhere; }
#field-panel .steps { margin: 0 0 8px; padding-left: 20px; overflow-wrap: anywhere; }
#field-panel .undescribed { color: var(--muted); }
#field-panel small { font-size: .75rem; font-weight: normal; color: var(--muted); }
#field-panel-body { flex: 1; min-height: 0; overflow: auto; padding: 8px 10px; }
#field-panel-body p { margin: 0 0 8px; }
.fields { margin: 0; padding: 0; list-style: none; }
.fields li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 12px; padding: 4px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
.fields .fields { flex-basis: 100%; padding-left: 16px; }
.fields .fields li:last-child { border-bottom: none; padding-bottom: 0; }
.fields .type { color: var(--muted); }
.fields .refers { flex-basis: 100%; font-size: .75rem; }
#field-panel-body a { color: var(--accent); }
#field-panel .gap { color: var(--danger); }
#diagram g.opens { cursor: pointer; }
@media (max-width: 900px) {
  #side-panel:has(> #field-panel:not([hidden])) { width: min(360px, 60%); }
}
`;
