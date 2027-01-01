// The field panel: the fields of one Command, Domain Event, Read Model or Actor, how a Read Model is found and updated, and
// where a Domain Event comes from, next to the diagram and in place of the Statements. Pure, like page.tsx. The page script opens it from any diagram that
// says which of its aliases open which Element (`Openers`), so it needn't know which one is open.

import type { Child } from "hono/jsx";
import { type KnownElsewhere, knownFields, type SuppliedField, suppliedName, suppliesOf } from "../../domain/actors";
import { producerOf, shownFields, shownLookup } from "../../domain/ddd";
import { eventOriginInWords } from "../../domain/event-origins";
import { type Field, type IdReference, typeInWords } from "../../domain/fields";
import {
    type Gap,
    gapId,
    gapsInLookup,
    gapsInMissing,
    gapsInPanel,
    gapsInUnstored,
    gapsShown,
    isOfEventStorming,
} from "../../domain/gaps";
import { missingInputs } from "../../domain/lookup-inputs";
import { type Element, type Model, mayHaveFields } from "../../domain/model";
import { offeredInPanel } from "../../domain/offered-sentences";
import { originInWords, originsOf, otherReads, returnedNames } from "../../domain/origins";
import { type Projection, projectionsOf } from "../../domain/read-models";
import { isWithheld, modelName, type Original, placeOfId, type Reference, whyWithheld } from "../../domain/references";
import { sentenceLanguage } from "../../domain/sentences";
import type { View } from "../../domain/views";
import { idInWhole, otherPlace } from "../../domain/whole-components";
import { capitalized, enumerated, kindName, reactionName, sameWord } from "../../domain/words";
import { DiagramLink, type Open, openQuery, stepInside } from "./diagram-link";
import { Explained, ExplainedGap, OfferedSentences } from "./sentences";
import { otherModelUrl } from "./urls";

/** The request header that names the open Element, percent-encoded: its ID may hold any character. */
export const OPEN_ELEMENT = "Open-Element";

/** The Element ID in the header of that name, or null when no panel is open. */
export function openElementOf(header: string | undefined): string | null {
    // Reads percent-encoding like a query does, and so never fails on a broken one.
    return header ? new URLSearchParams(`id=${header}`).get("id") || null : null;
}

/**
 * The panel of the open Element, or, with null, the closed one: hidden, and there only so that it
 * can be opened. The script opens it by naming the Element on it; then it fetches itself. Polling
 * brings it again for as long as it is open, also after the Element was removed. `open` is the open
 * diagram: its tab stays open when a Modeler steps inside from here. In a View, only the Gaps of the
 * Event Storming Layer are red, and those of the DDD Layer are one folded line.
 */
export const FieldPanel = ({
    base,
    model,
    open,
    element,
    oob = false,
}: {
    base: string;
    model: Model;
    open: Open;
    element: string | null;
    oob?: boolean;
}) => (
    <section
        id="field-panel"
        aria-label="Fields"
        data-element={element ?? undefined}
        hx-get={`${base}/field-panel`}
        hx-trigger="openFieldPanel"
        hx-swap="outerMorph"
        hx-sync="this:replace"
        hx-swap-oob={oob ? "outerMorph" : undefined}
        hidden={element === null}
    >
        {element !== null && <Content base={base} model={model} open={open} element={element} />}
    </section>
);

const Content = ({ base, model, open, element }: { base: string; model: Model; open: Open; element: string }) => {
    const shown = model.elements.find((e) => e.id === element && mayHaveFields(e.kind));
    const isRed = open.inside ? () => true : isOfEventStorming;
    const where: Where = { base, model, view: open.view, isRed };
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
                        {shown.original && <OriginalLine {...where} of={shown} original={shown.original} />}
                        <Handler {...where} of={shown} />
                        {shown.private && <p>Private: it never leaves its Component</p>}
                        {shown.kind === "actor" ? (
                            <KnownBy {...where} of={shown} />
                        ) : (
                            <Fields {...where} fields={shownFields(model, shown)} gaps={gapsShown(model, shown)} />
                        )}
                        {shown.kind === "command" && <Supplied {...where} of={shown} />}
                        <Returned {...where} of={shown} />
                        {shown.kind === "read_model" && !shown.original?.removed && <ReadModel {...where} of={shown} />}
                        <DesignGaps {...where} gaps={gapsInPanel(model, shown).filter((gap) => !isRed(gap))} />
                        <AlsoSay model={model} of={shown} />
                    </>
                ) : (
                    <p>This Element was removed from the Model.</p>
                )}
            </div>
        </>
    );
};

/** Where something is shown: in which Model, under which tab, and which Gaps are red there. */
interface Where {
    base: string;
    model: Model;
    view: View;
    isRed: (gap: Gap) => boolean;
}

/** The Gaps of the DDD Layer in a View, where business people needn't care: one gray line that unfolds. */
const DesignGaps = ({ base, model, gaps }: Where & { gaps: Gap[] }) =>
    gaps.length === 0 ? null : (
        <details id="design-gaps">
            <summary>
                {gaps.length} more question{gaps.length === 1 ? "" : "s"} for the design
            </summary>
            {gaps.map((gap) => (
                <Explained base={base} model={model} gap={gap} />
            ))}
        </details>
    );

/** What is optional about the Element, folded, so that it disturbs nobody. */
const AlsoSay = ({ model, of }: { model: Model; of: Element }) => {
    const sentences = offeredInPanel(model, of);
    if (sentences.length === 0) return null;
    return (
        <details id="also-say">
            <summary>You can also say…</summary>
            <OfferedSentences sentences={sentences} language={sentenceLanguage(model)} />
        </details>
    );
};

/** The red text of a Gap, which unfolds what to say about it. */
const Unfolds = ({ base, model, gap, children }: Where & { gap: Gap; children: Child }) => (
    <details id={gapId(gap)}>
        <summary>{children}</summary>
        <ExplainedGap base={base} model={model} gap={gap} />
    </details>
);

/** Where the original of the Element is, with a link to its Model, behind its Bounded Context if that is another one. */
const OriginalLine = ({ of, original, ...where }: Where & { of: Element; original: Original }) => {
    const { base } = where;
    const link = <a href={otherModelUrl(base, original.model)}>{modelName(original.model, original.title)}</a>;
    const reason = whyWithheld(original);
    if (!reason) {
        return (
            <p>
                ↗ {original.boundedContext && `${original.boundedContext.name}: `}
                {link}
            </p>
        );
    }
    const before = {
        "original removed": "No longer in",
        "original is private": "Private in",
        "original in another Bounded Context": "In another Bounded Context:",
    }[reason];
    return (
        <Unfolds {...where} gap={{ element: of.id, reason }}>
            <span class="gap">
                {before} {link}
            </span>
        </Unfolds>
    );
};

/** For a Component whose original is in another Model: where that is. The link leads inside the original. */
const WhereDescribed = ({ of, ...where }: Where & { of: Element }) => {
    const { original } = of;
    if (of.kind !== "component" || !original) return null;
    if (isWithheld(original)) return <OriginalLine {...where} of={of} original={original} />;
    return (
        <p>
            ↗ <OriginalInside base={where.base} view={where.view} original={original} />
        </p>
    );
};

/** A link inside the original of a Component, in its own Model. */
export const OriginalInside = ({ base, view, original }: { base: string; view: View; original: Original }) => (
    <a href={originalInsideUrl(base, view, original)}>{modelName(original.model, original.title)}</a>
);
const originalInsideUrl = (base: string, view: View, { model, element: id }: Reference): string =>
    `${otherModelUrl(base, model)}?${openQuery(stepInside(view, { id, kind: "component" }))}`;

/** Links for what the inside of the Component shows of other Models: each leads inside the same Component in that Model. */
export const OpenersElsewhere = ({
    base,
    view,
    inside: { whole },
    aliases,
}: {
    base: string;
    view: View;
    inside: Element;
    aliases: Record<string, string[]>;
}) =>
    whole?.places.map((place) => {
        const its = Object.entries(aliases).filter(([id]) => otherPlace(whole, idInWhole(whole, id)) === place);
        const of = its.flatMap(([, alias]) => alias);
        return (
            of.length > 0 && (
                <a href={originalInsideUrl(base, view, place)} data-opened-by={of.join(" ")}>
                    {modelName(place.model, place.title)}
                </a>
            )
        );
    });

const Name = ({ of }: { of: Element }) => (
    <>
        {of.label} <small>{kindName(of.kind)}</small>
    </>
);

/**
 * The Component or System that handles the Command or produces the Domain Event, as a link inside it. For a Domain
 * Event that none produces, where it comes from.
 */
const Handler = ({ of, ...where }: Where & { of: Element }) => {
    const { base, model, view } = where;
    const said = eventOriginInWords(model, of.id);
    if (said) return <p>{capitalized(said)}</p>;
    const handler = of.kind === "command" ? model.elements.find((e) => e.id === of.handledBy) : producerOf(model, of);
    if (!handler) return null;
    return (
        <>
            <p>
                {of.kind === "command" ? "Handled by " : "Produced by "}
                <DiagramLink base={base} open={stepInside(view, handler)} id="step-inside-handler">
                    {handler.label}
                </DiagramLink>
            </p>
            <WhereDescribed {...where} of={handler} />
        </>
    );
};

/** The fields of an Actor, also those that other Models say. Nobody has to describe them, so nothing is red without them. */
const KnownBy = ({ of, ...where }: Where & { of: Element }) => {
    const known = knownFields(where.model, of);
    if (known.length === 0) return <p class="undescribed">Nobody has said what this Actor is known by</p>;
    const saidIn = new Map(known.flatMap((k) => (k.saidIn ? [[k.field.id, k.saidIn] as const] : [])));
    return (
        <>
            <p>Known by</p>
            <FieldList
                {...where}
                fields={known.map((k) => k.field)}
                gaps={gapsShown(where.model, of).filter(where.isRed)}
                saidIn={saidIn}
            />
        </>
    );
};

const Fields = ({ fields, gaps, ...where }: Where & { fields: Field[] | undefined; gaps: Gap[] }) => (
    <>
        {gaps
            .filter((gap) => gap.field === undefined && where.isRed(gap))
            .map((gap) => (
                <Unfolds {...where} gap={gap}>
                    <span class="gap">{capitalized(gap.reason)}</span>
                </Unfolds>
            ))}
        {fields?.length === 0 && <p>Carries no data</p>}
        {fields && fields.length > 0 && <FieldList {...where} fields={fields} gaps={gaps.filter(where.isRed)} />}
    </>
);

/**
 * For each Actor who issues the Command, which fields come from the Actor, which are entered and which are left out. The
 * same for the inputs by which an Actor finds a Read Model. What Dictastorm asks about is red with its question, unless `isRed` leaves it to the gray line for the design.
 */
const Supplied = ({ of, ...where }: Where & { of: Element }) => {
    const { model, isRed } = where;
    const gaps = gapsInPanel(model, of).filter(isRed);
    const supplies = suppliesOf(model, of).map(({ id, actor, supplied }) => ({
        actor,
        supplied,
        gap: supplied.question && gaps.find((g) => g.element === id && g.field === supplied.field.id),
    }));
    return [...Map.groupBy(supplies, (s) => s.actor).entries()].map(([actor, its]) => {
        const all = its.map((s) => s.supplied);
        const inWords = (f: SuppliedField) => suppliedInWords(f, all);
        const red = its.flatMap(({ gap, supplied }) => (gap ? [{ gap, supplied }] : []));
        const named = (isIt: (f: SuppliedField) => boolean) =>
            its.filter(({ gap, supplied }) => isIt(supplied) && !gap).map(({ supplied }) => inWords(supplied));
        const lines = [
            { what: "From the Actor", names: named((f) => f.origin === "from_actor") },
            { what: "Entered", names: named((f) => f.origin === "entered") },
            { what: "Left out", names: all.filter((f) => f.origin === "left_out").map(inWords) },
            { what: "Origin unknown", names: named((f) => f.origin === "unknown" && !f.disputed) },
            // The Gap is at the Actor, and red in a View too.
            { what: "Origin unknown", names: named((f) => !!f.disputed), isRed: true },
        ];
        return (
            <>
                <h3>
                    When {actor.label} {of.kind === "read_model" ? "sees" : "issues"} it
                </h3>
                {lines
                    .filter(({ names }) => names.length > 0)
                    .map(({ what, names, isRed }) => (
                        <p class={isRed ? "gap" : undefined}>
                            {what}: {names.join(", ")}
                        </p>
                    ))}
                {red.map(({ gap, supplied }) => (
                    <details id={gapId(gap)}>
                        <summary>
                            <span class="gap">
                                {capitalized(gap.reason)}: {suppliedName(supplied)}
                            </span>
                        </summary>
                        <Explained base={where.base} model={model} gap={gap} />
                    </details>
                ))}
            </>
        );
    });
};

/**
 * "sender ID (their customer ID)", or only its name if the field of the Actor has the same one. "the rest of recipient" if
 * something else is said about a field inside.
 */
function suppliedInWords(supplied: SuppliedField, all: SuppliedField[]): string {
    const { field, inside = [], origin, fromField } = supplied;
    const isApart = (f: SuppliedField) => f.origin !== origin && f.inside?.[inside.length] === field;
    const name = `${all.some(isApart) ? "the rest of " : ""}${suppliedName(supplied)}`;
    return fromField && !sameWord(fromField.name, field.name) ? `${name} (their ${fromField.name})` : name;
}

/**
 * What a Command returns, once a Modeler said that it returns more than the ID. The values that nobody stores have their
 * types here, because no aggregate shows them.
 */
const Returned = ({ of, ...where }: Where & { of: Element }) => {
    const { model, isRed } = where;
    const origins = originsOf(model, of);
    if (!origins) return null;
    const { alsoReturns, returnsUnstored } = origins;
    if (alsoReturns.length + returnsUnstored.length === 0) return null;
    const names = returnedNames(origins);
    return (
        <>
            {names.length > 0 && <p>Returns {enumerated(names)}</p>}
            {returnsUnstored.length > 0 && (
                <>
                    <p>Returns, not stored</p>
                    <FieldList
                        {...where}
                        fields={shownFields(model, { fields: returnsUnstored }) ?? []}
                        gaps={gapsInUnstored(model, of).filter(isRed)}
                    />
                </>
            )}
        </>
    );
};

/** `saidIn`: the other Models that say an outermost field of an Actor, by its ID. */
const FieldList = ({
    fields,
    gaps,
    saidIn,
    ...where
}: Where & { fields: Field[]; gaps: Gap[]; saidIn?: Map<string, KnownElsewhere> }) => (
    <ul class="fields">
        {fields.map((field) => {
            const gap = gaps.find((g) => g.field === field.id);
            const other = saidIn?.get(field.id);
            const described = (
                <>
                    <span>
                        {field.name}
                        {field.optional && <small> optional</small>}
                    </span>
                    <span class={gap ? "gap" : "type"}>{typeInWords(field, gap)}</span>
                </>
            );
            return (
                <li>
                    {gap ? (
                        <Unfolds {...where} gap={gap}>
                            {described}
                        </Unfolds>
                    ) : (
                        described
                    )}
                    {field.refersTo && <Referred {...where} to={field.refersTo} isRed={gap !== undefined} />}
                    {other && (
                        <span class="refers">
                            ↗ <a href={otherModelUrl(where.base, other.model)}>{modelName(other.model, other.title)}</a>
                        </span>
                    )}
                    {field.fields && <FieldList {...where} fields={field.fields} gaps={gaps} />}
                </li>
            );
        })}
    </ul>
);

/** The aggregate or Entity that an ID refers to, with a link to its Component, or that it is gone. */
const Referred = ({ base, view, to, isRed }: Pick<Where, "base" | "view"> & { to: IdReference; isRed: boolean }) => {
    const { model, target } = to;
    if (!target) {
        const place = model === undefined ? placeOfId(to) : <a href={otherModelUrl(base, model)}>{placeOfId(to)}</a>;
        return <span class={isRed ? "refers gap" : "refers"}>No longer in {place}</span>;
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
                    <a href={`${otherModelUrl(base, model)}?${openQuery(open)}`}>{name}</a>, from “{placeOfId(to)}”
                </>
            )}
        </span>
    );
};

/** How the Read Model is found, and its Projections. */
const ReadModel = ({ of, ...where }: Where & { of: Element }) => {
    const { model } = where;
    const lookup = shownLookup(model, of);
    const gaps = gapsInLookup(of.id, lookup);
    return (
        <>
            {(lookup || gaps.some(where.isRed)) && <h3>Lookup</h3>}
            {lookup?.onlyOne && <p>There is only one</p>}
            {lookup?.inputs && <p>Found by</p>}
            <Fields {...where} fields={lookup?.inputs} gaps={gaps} />
            <Supplied {...where} of={of} />
            {projectionsOf(model, of).map((projection) => (
                <ProjectionSteps {...where} of={of} projection={projection} />
            ))}
        </>
    );
};

const ProjectionSteps = ({ of, projection, ...where }: Where & { of: Element; projection: Projection }) => {
    const { event, reads, origins, steps } = projection;
    const others = otherReads(reads, origins).map((r) => r.label);
    const missing = missingInputs(where.model, of)
        .filter((m) => m.carrier.id === event.id)
        .flatMap((m) =>
            gapsInMissing(m).map((gap, i) => ({ gap, name: m.inputs[i]!.name, readModel: m.readModel.label })),
        )
        .filter(({ gap }) => where.isRed(gap));
    return (
        <>
            <h3>{reactionName(event)}</h3>
            {origins.map((o) => (
                <p>{capitalized(originInWords(o, of))}</p>
            ))}
            {others.length > 0 && <p>Reads {others.join(", ")}</p>}
            {missing.map(({ gap, name, readModel }) => (
                <Unfolds {...where} gap={gap}>
                    <span class="gap">
                        {name} to find {readModel}: {gap.reason}
                    </span>
                </Unfolds>
            ))}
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

/** The Element each alias in a diagram opens: every copy of those that may have fields, and no other. */
export function openedBy(model: Model, aliases: Record<string, string[]>): Record<string, string> {
    const open = model.elements.filter((e) => mayHaveFields(e.kind));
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
    boxes = {},
    hash,
    oob = false,
    children,
}: {
    model: Model;
    aliases: Record<string, string[]>;
    /** The ID of the box behind each alias that gets a "+", because something can be said about it. */
    boxes?: Record<string, string>;
    hash: string | undefined;
    oob?: boolean;
    children?: Child;
}) => (
    <div
        id="openers"
        hidden
        data-hash={hash}
        data-elements={JSON.stringify(openedBy(model, aliases))}
        data-boxes={JSON.stringify(boxes)}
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
.fields + p { margin-top: 8px; }
.fields { margin: 0; padding: 0; list-style: none; }
.fields li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 12px; padding: 4px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
.fields .fields { flex-basis: 100%; padding-left: 16px; }
.fields .fields li:last-child { border-bottom: none; padding-bottom: 0; }
.fields .type { color: var(--muted); }
.fields details { flex-basis: 100%; }
.fields .sentences li { display: block; padding: 0; border: none; }
.fields summary { display: flex; justify-content: space-between; gap: 0 12px; }
#field-panel summary { cursor: pointer; }
#field-panel summary .gap { text-decoration: underline dotted; }
#field-panel details:not(.fields *) { margin: 0 0 8px; }
:is(#design-gaps, #also-say) { margin-top: 16px; }
:is(#design-gaps, #also-say) > summary { color: var(--muted); }
.fields .refers { flex-basis: 100%; font-size: .75rem; }
#field-panel-body a { color: var(--accent); }
#field-panel .gap { color: var(--danger); }
#diagram g.opens { cursor: pointer; }
@media (max-width: 900px) {
  #side-panel:has(> #field-panel:not([hidden])) { width: min(360px, 60%); }
}
`;
