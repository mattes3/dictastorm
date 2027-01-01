// The page of a Room's Bounded Contexts (#157, ADR 0033): each with its Models and its Modules, side by side, and
// with the Components and Policies of each Module (#158). Modelers add, rename and remove Bounded Contexts and Modules
// here. What belongs to a Module is only shown: that is dictated. Pure, like wall.tsx: the web adapter does the I/O. Its
// script, bounded-contexts.client.js, opens and closes the fields.

import { None, type Option, type Result, Some } from "ts-results-es";
import {
    BOUNDED_CONTEXT_NAME_MAX,
    type BoundedContextWithModels,
    type ElementInContext,
    type ModuleWithElements,
    mayRemove,
    type NameProblem,
    type NotRemovable,
} from "../../domain/bounded-contexts";
import { modelName } from "../../domain/references";
import type { Room } from "../../domain/room";
import { kindName } from "../../domain/words";
import { openQuery, stepInside } from "./diagram-link";
import type { Tracked } from "./plausible";
import {
    boundedContextNameUrl,
    boundedContextRemoveUrl,
    boundedContextsUrl,
    modelUrl,
    moduleNameUrl,
    moduleRemoveUrl,
    modulesUrl,
    roomUrl,
} from "./urls";
import { Shell } from "./wall";

const BOUNDED_CONTEXT_NAME_REFUSED: Record<NameProblem, string> = {
    empty: "Give the Bounded Context a name.",
    tooLong: `The name of a Bounded Context has at most ${BOUNDED_CONTEXT_NAME_MAX} characters.`,
    taken: "This Room has a Bounded Context of that name already.",
};

const MODULE_NAME_REFUSED: Record<NameProblem, string> = {
    empty: "Give the Module a name.",
    tooLong: `The name of a Module has at most ${BOUNDED_CONTEXT_NAME_MAX} characters.`,
    taken: "This Bounded Context has a Module of that name already.",
};

const NOT_REMOVABLE: Record<NotRemovable["reason"], string> = {
    hasModels: "It has Models, so it can't be removed.",
    last: "It is the last Bounded Context of this Room, so it can't be removed.",
};

export const BOUNDED_CONTEXT_GONE = "Someone removed this Bounded Context at the same moment.";
const MODULE_GONE = "Someone removed this Module at the same moment.";

/** What a change is about: a Bounded Context or a Module, or the button that adds one. */
export type Place =
    | { what: "newBoundedContext" }
    | { what: "boundedContext"; boundedContext: number }
    | { what: "newModule"; boundedContext: number }
    | { what: "module"; boundedContext: number; module: number };

/**
 * What a change gave. The focus goes to `at`, or to the message there if the change was refused. If `at` is gone by now,
 * the page says so at its top instead.
 */
export interface Answer {
    at: Place;
    /** A name that was refused: what was typed, and why. */
    refused?: { name: string; reason: NameProblem };
    /** Why the Bounded Context was not removed. */
    notRemoved?: NotRemovable["reason"];
}

interface Props {
    room: Room;
    /** The Room's Bounded Contexts, ordered by number. */
    boundedContexts: BoundedContextWithModels[];
    answer?: Answer;
}

/** The full page. */
export const BoundedContextsPage = ({ plausibleScriptUrl, ...props }: Props & Tracked) => (
    <Shell
        title={`Bounded Contexts – ${props.room.name} – Dictastorm`}
        script="bounded-contexts.js"
        style={BOUNDED_CONTEXTS_STYLE}
        plausibleScriptUrl={plausibleScriptUrl}
    >
        <BoundedContexts {...props} />
    </Shell>
);

/** Says that what the change was about is gone, if it is. */
function goneText(at: Place, boundedContexts: BoundedContextWithModels[]): Option<string> {
    if (at.what === "newBoundedContext") return None;
    const context = boundedContexts.find((b) => b.number === at.boundedContext);
    if (!context) return Some(BOUNDED_CONTEXT_GONE);
    return at.what === "module" && !context.modules.some((m) => m.number === at.module) ? Some(MODULE_GONE) : None;
}

/** Each form answers with all of this again. While one is sent, no other one is: its answer would replace both. */
const SWAPS_ALL = {
    "hx-target": "#bounded-contexts",
    "hx-swap": "outerHTML",
    "hx-sync": "closest #bounded-contexts:drop",
};

/** What the page shows, and each change brings again. */
export const BoundedContexts = ({ room, boundedContexts, answer }: Props) => {
    const gone = answer ? goneText(answer.at, boundedContexts) : None;
    const shownAnswer = gone.isNone() ? answer : undefined;
    return (
        <div id="bounded-contexts">
            <header>
                <h1>
                    <a href={roomUrl(room.id)}>{room.name}</a> › Bounded Contexts
                </h1>
                <Editable
                    id="new-bounded-context"
                    url={boundedContextsUrl(room.id)}
                    button="+ Bounded Context"
                    field="New Bounded Context's name"
                    submit="Add"
                    answer={shownAnswer?.at.what === "newBoundedContext" ? shownAnswer : undefined}
                    texts={BOUNDED_CONTEXT_NAME_REFUSED}
                />
            </header>
            <main>
                {gone.isSome() && <Refusal>{gone.value}</Refusal>}
                {/* Where the web adapter says that something broke. */}
                <p id="status-line" role="status"></p>
                <p class="note">
                    To put a Component or a Policy into a Module, dictate it in its Model, e.g. “Stock Item belongs to
                    the module Storage”.
                </p>
                <ul class="contexts">
                    {boundedContexts.map((b) => (
                        <Context
                            room={room.id}
                            boundedContext={b}
                            removable={mayRemove(b, boundedContexts)}
                            answer={
                                shownAnswer &&
                                shownAnswer.at.what !== "newBoundedContext" &&
                                shownAnswer.at.boundedContext === b.number
                                    ? shownAnswer
                                    : undefined
                            }
                        />
                    ))}
                </ul>
            </main>
        </div>
    );
};

/** Why a change was not made, unless a name was refused. It gets the focus, so that the keyboard goes on from there. */
const Refusal = ({ children }: { children: string }) => (
    <p class="error" role="alert" tabindex={-1} autofocus>
        {children}
    </p>
);

/** One Bounded Context: its name, its Models, its Modules, and what is in none of them. `answer` is that of a change to it or to a Module of it. */
const Context = ({
    room,
    boundedContext: b,
    removable,
    answer,
}: {
    room: string;
    boundedContext: BoundedContextWithModels;
    removable: Result<void, NotRemovable>;
    answer?: Answer;
}) => {
    const ref = { room, boundedContext: b.number };
    const id = `bounded-context-${b.number}`;
    const { modules, inNoModule } = b;
    return (
        <li id={id}>
            <section aria-labelledby={`${id}-heading`}>
                <Editable
                    id={id}
                    url={boundedContextNameUrl(ref)}
                    name={b.name}
                    button="✎"
                    isIcon
                    label={`Rename Bounded Context ${b.name}`}
                    field={`Name of Bounded Context ${b.name}`}
                    submit="Rename"
                    answer={answer?.at.what === "boundedContext" && !answer.notRemoved ? answer : undefined}
                    texts={BOUNDED_CONTEXT_NAME_REFUSED}
                    remove={
                        removable.isOk() && (
                            <Remove url={boundedContextRemoveUrl(ref)} label={`Remove Bounded Context ${b.name}`} />
                        )
                    }
                >
                    <h2 id={`${id}-heading`}>{b.name}</h2>
                </Editable>
                {answer?.notRemoved ? (
                    <Refusal>{NOT_REMOVABLE[answer.notRemoved]}</Refusal>
                ) : (
                    removable.isErr() && <p class="note">{NOT_REMOVABLE[removable.error.reason]}</p>
                )}
                <h3>Models</h3>
                {b.models.length === 0 ? (
                    <p class="note">No Models yet</p>
                ) : (
                    <ul aria-label={`Models of ${b.name}`}>
                        {b.models.map((m) => (
                            <li>
                                <a href={modelUrl({ room, model: m.number })}>{modelName(m.number, m.title)}</a>
                                {m.takenOff && (
                                    <>
                                        {" "}
                                        <span class="note">taken off</span>
                                    </>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                <h3>Modules</h3>
                {modules.length > 0 && (
                    <ul aria-label={`Modules of ${b.name}`}>
                        {modules.map((m) => (
                            <ModuleOfContext
                                room={room}
                                boundedContext={b.number}
                                module={m}
                                answer={
                                    answer?.at.what === "module" && answer.at.module === m.number ? answer : undefined
                                }
                            />
                        ))}
                    </ul>
                )}
                <Editable
                    id={`new-module-${b.number}`}
                    url={modulesUrl(ref)}
                    button="+ Module"
                    label={`+ Module in ${b.name}`}
                    field={`New Module's name in ${b.name}`}
                    submit="Add"
                    answer={answer?.at.what === "newModule" ? answer : undefined}
                    texts={MODULE_NAME_REFUSED}
                />
                {inNoModule.length > 0 && (
                    <>
                        <h3>In no Module</h3>
                        <Elements room={room} elements={inNoModule} label={`In no Module of ${b.name}`} />
                    </>
                )}
            </section>
        </li>
    );
};

/** Components and Policies by name, each with a link to its inside. */
const Elements = ({ room, elements, label }: { room: string; elements: ElementInContext[]; label: string }) => (
    <ul aria-label={label}>
        {elements.map((e) => (
            <li>
                <a href={`${modelUrl({ room, model: e.model })}?${openQuery(stepInside("time", e))}`}>{e.name}</a>{" "}
                <span class="note">{kindName(e.kind)}</span>
            </li>
        ))}
    </ul>
);

/** One Module: its name, and what belongs to it. */
const ModuleOfContext = ({
    room,
    boundedContext,
    module: { number, name, elements },
    answer,
}: {
    room: string;
    boundedContext: number;
    module: ModuleWithElements;
    answer?: Answer;
}) => {
    const ref = { room, boundedContext, module: number };
    return (
        <li>
            <Editable
                id={`module-${number}`}
                url={moduleNameUrl(ref)}
                name={name}
                button="✎"
                isIcon
                label={`Rename Module ${name}`}
                field={`Name of Module ${name}`}
                submit="Rename"
                answer={answer}
                texts={MODULE_NAME_REFUSED}
                remove={<Remove url={moduleRemoveUrl(ref)} label={`Remove Module ${name}`} />}
            >
                <span class="name">{name}</span>
            </Editable>
            <div class="in-module">
                {elements.length === 0 ? (
                    <p class="note">Nothing yet</p>
                ) : (
                    <Elements room={room} elements={elements} label={`In Module ${name}`} />
                )}
            </div>
        </li>
    );
};

/** Drawn here, because not every browser has a font with a bin in it. */
const Bin = () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
        <path d="M2 4h12M6 4V2h4v2M3.5 4l.8 10h7.4l.8-10M6.5 6.5v5M9.5 6.5v5" />
    </svg>
);

const Remove = ({ url, label }: { url: string; label: string }) => (
    <form hx-post={url} {...SWAPS_ALL}>
        <button type="submit" class="icon" aria-label={label} title={label}>
            <Bin />
        </button>
    </form>
);

/**
 * A name, or only a button that adds something, and the field that the button opens in its place. The script closes the
 * field on Esc and puts `name` back. A refused name comes with its field open and the reason beside it. `answer` is that
 * of the last change, if it was about this.
 */
const Editable = ({
    id,
    url,
    name = "",
    button,
    isIcon = false,
    label,
    field,
    submit,
    answer,
    texts,
    remove,
    children,
}: {
    id: string;
    url: string;
    name?: string;
    button: string;
    /** Whether the button's text is a picture, such as ✎. Then `label` is its tooltip too. */
    isIcon?: boolean;
    /** What a screen reader says for the button, if its text isn't enough. */
    label?: string;
    /** What the field is for. */
    field: string;
    submit: string;
    answer?: Answer;
    texts: Record<NameProblem, string>;
    remove?: unknown;
    children?: unknown;
}) => {
    const refused = answer?.refused;
    return (
        <div class="editable">
            <div class="closed" hidden={refused !== undefined}>
                {children}
                <button
                    type="button"
                    class={isIcon ? "icon" : undefined}
                    data-open-field
                    aria-label={label}
                    title={isIcon ? label : undefined}
                    autofocus={answer !== undefined && !refused}
                >
                    {button}
                </button>
                {remove}
            </div>
            <form hx-post={url} {...SWAPS_ALL} hidden={!refused}>
                <input
                    name="name"
                    value={refused ? refused.name : name}
                    data-name={name}
                    required
                    maxlength={BOUNDED_CONTEXT_NAME_MAX}
                    autocomplete="off"
                    aria-label={field}
                    placeholder={name ? undefined : field}
                    autofocus={refused !== undefined}
                    aria-invalid={refused ? "true" : undefined}
                    aria-describedby={refused ? `${id}-refused` : undefined}
                />
                <button type="submit">{submit}</button>
                {refused && (
                    <p id={`${id}-refused`} class="error">
                        {texts[refused.reason]}
                    </p>
                )}
            </form>
        </div>
    );
};

const BOUNDED_CONTEXTS_STYLE = `
[hidden] { display: none !important; }
header { flex-wrap: wrap; padding-bottom: 12px; border-bottom: 1px solid #dcdcdc; }
header h1 { overflow-wrap: anywhere; }
header h1 a { color: inherit; }
header .editable { flex: 0 1 26rem; margin-left: auto; }
header .closed { justify-content: flex-end; }
header p { margin: 0; }
main { padding: 16px 24px 24px; }
main p { margin: 0; }
main ul { margin: 0; padding: 0; list-style: none; }
.contexts { display: grid; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); gap: 24px; margin-top: 8px; }
.contexts > li { padding: 12px 16px 16px; border: 1px solid #dcdcdc; border-radius: 6px; box-shadow: 0 2px 8px rgb(0 0 0 / .06); }
.contexts h2 { flex: 1; min-width: 0; margin: 0; font-size: 1.1rem; overflow-wrap: anywhere; }
.contexts h3 { margin: 16px 0 4px; font-size: .9rem; }
.contexts section li { padding: 2px 0; overflow-wrap: anywhere; }
.contexts .name { flex: 1; min-width: 0; }
.in-module { padding-left: 16px; }
.closed { display: flex; align-items: center; gap: 4px; min-height: 2rem; }
.contexts button { padding: 4px 10px; background: #fff; color: #5B8DB8; font-size: .875rem; }
.contexts button.icon { display: flex; align-items: center; min-height: 1.75rem; padding: 2px 6px; border-color: transparent; color: #444; }
.contexts button.icon:hover { border-color: #b0b0b0; }
.note { color: #6b6b6b; font-size: .875rem; }
`;
