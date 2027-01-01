// A Component that several Models of its Bounded Context describe (ADR 0027): its state from the original, and its
// Commands, with their Domain Events and Read Models, from every Model that counts. `resolveReferences` computes it from the
// Models of the Room, and the page, the Gaps and the Blueprint all take it from the Component. It is never stored.
//
// It is one Model, put together from these. So everything that computes the inside of a Component works on it as on any
// other. What is from the Model of the original has its own IDs there, and what is from another one has the number of
// that Model in front, as in the Blueprint (`idFrom`). So the IDs never clash, and the order is always the same.

import { type DddLayer, type OriginalAggregate, withoutAggregate } from "./ddd";
import { type IdReference, idFrom, idThere, isFromOtherModel, modelFrom } from "./fields";
import type { Element, Link, Model } from "./model";
import { inSameContext, type Original, originalOf, type RoomModel } from "./references";
import { sameWord } from "./words";

/** Where the Component is in one of the Models that describe it. */
export interface ComponentPlace {
    /** The number of the Model. */
    model: number;
    title: string | null;
    /** The ID of the Component there. */
    element: string;
}

export interface WholeComponent {
    /** The Models put together. Of all the Components in it, only this one is whole. */
    model: Model;
    /** First the original, then every other Model with Commands for it, in the order of their numbers. */
    places: [ComponentPlace, ...ComponentPlace[]];
    /** The Component in the Model that shows it, which may have no Command for it. */
    shownIn: Omit<ComponentPlace, "title">;
}

/** A Component as the original's Model and all others together describe it, and the Model to look it up in. */
export interface Described {
    model: Model;
    component: Element;
}

/** The whole Component with the Model it is in; the one that this Model has, if no other one adds to it. */
export function wholeOf(model: Model, component: Element): Described {
    const { whole } = component;
    const original = whole?.model.elements.find((e) => e.id === whole.places[0].element);
    return whole && original ? { model: whole.model, component: original } : { model, component };
}

/** The Model that something in the whole Component is from, if that is another one than the Model that shows it. */
export function otherPlace({ places, shownIn }: WholeComponent, id: string): ComponentPlace | undefined {
    const number = modelFrom(id) ?? places[0].model;
    return number === shownIn.model ? undefined : places.find((p) => p.model === number);
}

const startsWith = (id: string, component: string) => id === component || id.startsWith(`${component}/`);

/** The ID that something of the Model which shows the whole Component has in it. */
export function idInWhole({ places: [original], shownIn }: WholeComponent, id: string): string {
    if (shownIn.model === original.model) return id;
    if (isFromOtherModel(id)) return modelFrom(id) === original.model ? idThere(id) : id;
    if (startsWith(id, shownIn.element)) return original.element + id.slice(shownIn.element.length);
    return idFrom(shownIn.model, id);
}

/** The other way round: the ID that something in the whole Component has in the Model that shows it. */
export function idWhereShown({ places: [original], shownIn }: WholeComponent, id: string): string {
    if (shownIn.model === original.model) return id;
    if (isFromOtherModel(id)) return modelFrom(id) === shownIn.model ? idThere(id) : id;
    if (startsWith(id, original.element)) return shownIn.element + id.slice(original.element.length);
    return idFrom(original.model, id);
}

const isCommandOf = (component: string) => (e: Element) => e.kind === "command" && e.handledBy === component;

/** How many Commands the inside of the Component shows that this Model doesn't, not even as an Element of another Model. */
export function commandsElsewhere(model: Model, { whole }: Element): number {
    if (!whole) return 0;
    const [original] = whole.places;
    const isShown = (id: string) =>
        model.elements.some(
            ({ kind, original: its }) =>
                kind === "command" &&
                its !== undefined &&
                its.model === (modelFrom(id) ?? original.model) &&
                its.element === idThere(id),
        );
    return whole.model.elements
        .filter(isCommandOf(original.element))
        .filter(({ id }) => otherPlace(whole, id) && !isShown(id)).length;
}

/**
 * The Model with the whole Component at each of its Components that several Models describe, and with the other places of
 * each Command that is described more than once there. A Model counts while it hangs on a Wall; that of the original and
 * `own`, which shows it, always do. `resolved` gives a Model as its own page shows it, without whole Components.
 */
export function withWholeComponents(
    model: Model,
    models: RoomModel[],
    own: number,
    resolved: (number: number) => Model,
): Model {
    const wholes = new Map(
        model.elements.flatMap((e): [string, WholeComponent][] => {
            const whole = e.kind === "component" && wholeComponent(e, models, own, resolved);
            return whole ? [[e.id, whole]] : [];
        }),
    );
    if (wholes.size === 0) return model;
    return {
        ...model,
        elements: model.elements.map((e) => {
            const whole = wholes.get(e.id);
            if (whole) return { ...e, whole };
            const handler = e.kind === "command" && e.handledBy ? wholes.get(e.handledBy) : undefined;
            const id = handler && idInWhole(handler, e.id);
            const alsoDescribedIn = handler?.model.elements.find((x) => x.id === id)?.alsoDescribedIn;
            return alsoDescribedIn ? { ...e, alsoDescribedIn } : e;
        }),
    };
}

function wholeComponent(
    component: Element,
    models: RoomModel[],
    own: number,
    resolved: (number: number) => Model,
): WholeComponent | undefined {
    const original = component.reference
        ? originalOf(component.reference, "component", models)
        : {
              model: models.find((m) => m.number === own),
              element: component,
          };
    if (!original?.model || !inSameContext(own, original.model.number, models)) return undefined;
    const {
        model: { number },
        element: { id },
    } = original;
    /** Its ID in another Model that refers to it. */
    const referring = ({ model }: RoomModel) =>
        model.elements.find((e) => {
            const its = e.kind === "component" && e.reference && originalOf(e.reference, "component", models);
            return its && its.model.number === number && its.element.id === id;
        })?.id;
    const others = models
        .filter((m) => m.number !== number && inSameContext(number, m.number, models))
        .filter((m) => m.number === own || !(m.takenOff || m.outsideThisExport))
        .toSorted((a, b) => a.number - b.number)
        .flatMap((m): ComponentPlace[] => {
            const element = referring(m);
            return element !== undefined && m.model.elements.some(isCommandOf(element))
                ? [{ model: m.number, title: m.model.title, element }]
                : [];
        });
    if (number === own && others.length === 0) return undefined;
    const places: WholeComponent["places"] = [
        { model: number, title: original.model.model.title, element: id },
        ...others,
    ];
    return {
        model: withCommandsTwice(together(places, models, resolved), places),
        places,
        shownIn: { model: own, element: component.id },
    };
}

/** The Models at these places as one, in this order. */
function together(places: ComponentPlace[], models: RoomModel[], resolved: (number: number) => Model): Model {
    const [first, ...others] = places.map((p) => p.model);
    const isIn = (number: number) => places.some((p) => p.model === number);
    /** The ID here of what has this ID in the Model with this number. */
    const idHere = (number: number, id: string) => (number === first ? id : idFrom(number, id));
    const parts = [first!, ...others].map((number) => {
        const its = resolved(number);
        // A Component of one of these Models stands here once, where its original is.
        const moved = new Map(
            its.elements.flatMap((e): [string, string][] => {
                const original = e.kind === "component" && e.reference && originalOf(e.reference, "component", models);
                return original && isIn(original.model.number)
                    ? [[e.id, idHere(original.model.number, original.element.id)]]
                    : [];
            }),
        );
        const turned = (id: string): string => {
            const from = modelFrom(id);
            if (from !== undefined) return idHere(from, idThere(id));
            const component = withoutAggregate(id);
            const there = moved.get(component);
            return there === undefined ? idHere(number, id) : there + id.slice(component.length);
        };
        const refersTo = ({ model = number, title, ...reference }: IdReference): IdReference =>
            isIn(model)
                ? {
                      element: model === number ? turned(reference.element) : idHere(model, reference.element),
                  }
                : { model, title, ...reference };
        const turn = <T>(value: T): T => withIds(value, turned, refersTo);
        return {
            title: its.title,
            elements: its.elements
                .filter((e) => !moved.has(e.id))
                .map(({ reference, original, boundedContext, ...e }): Element => {
                    const { lookup, aggregate, ...where } = original ?? {};
                    return {
                        ...turn(e),
                        ...(reference && { reference }),
                        ...(boundedContext && { boundedContext }),
                        ...(original && {
                            original: {
                                ...(where as typeof original),
                                ...(lookup && { lookup: turn(lookup) }),
                                ...(aggregate && { aggregate: turn(aggregate) }),
                            },
                        }),
                    };
                }),
            links: turn(its.links),
            ddd: turn(its.ddd ?? {}),
        };
    });
    const lists = parts.flatMap(({ ddd }) => Object.entries(ddd) as [string, unknown[]][]);
    const ddd = Object.fromEntries(
        [...new Set(lists.map(([name]) => name))].map((name) => [
            name,
            lists.flatMap(([other, list]) => (other === name ? (list ?? []) : [])),
        ]),
    );
    return {
        ...resolved(first!),
        elements: parts.flatMap((p) => p.elements),
        links: parts.flatMap((p) => p.links),
        ddd,
    };
}

/**
 * What `together` turns the IDs in. What leads into other Models, or is computed there, is handled apart. The Models here
 * have no `suppliedElsewhere`, because the inside of a Component doesn't show what an Actor supplies.
 */
type Turned =
    | Omit<Element, "reference" | "original" | "boundedContext" | "whole" | "suppliedElsewhere">
    | NonNullable<Original["lookup"]>
    | OriginalAggregate
    | Link
    | DddLayer;

/** Stands for exactly this type in a union, so that a type with more properties isn't taken for it. */
type Exactly<T> = (value: T) => T;

/** The names of all properties of T, at any depth but in `refersTo`, that hold any text or a list of texts: an ID, or not. */
type TextProperty<T, Seen = never> = T extends readonly (infer Item)[]
    ? TextProperty<Item, Seen>
    : T extends object
      ? Exactly<T> extends Seen
          ? never
          : {
                [P in Exclude<keyof T, "refersTo">]-?: string extends NonNullable<T[P]>
                    ? P
                    : string[] extends NonNullable<T[P]>
                      ? P
                      : TextProperty<NonNullable<T[P]>, Seen | Exactly<T>>;
            }[Exclude<keyof T, "refersTo">]
      : never;

/** Whether the property holds the ID of something in the same Model. A new property that isn't listed here is a type error. */
const HOLDS_ID: Record<TextProperty<Turned>, boolean> = {
    id: true,
    actor: true,
    attachedTo: true,
    handledBy: true,
    resultsFrom: true,
    from: true,
    to: true,
    command: true,
    commands: true,
    belongsTo: true,
    creates: true,
    component: true,
    readModel: true,
    domainEvent: true,
    field: true,
    fromField: true,
    inside: true,
    holds: true,
    of: true,
    on: true,
    handsOver: true,
    service: true,
    name: false,
    label: false,
    title: false,
    text: false,
    rejection: false,
    when: false,
    identifies: false,
    allowedValues: false,
    moduleName: false,
};
const ID_PROPERTIES: ReadonlySet<string> = new Set(
    Object.entries(HOLDS_ID).flatMap(([name, isId]) => (isId ? [name] : [])),
);

/** The same with every ID turned, at any depth. */
function withIds<T>(value: T, turned: (id: string) => string, refersTo: (r: IdReference) => IdReference): T {
    if (Array.isArray(value)) return value.map((v) => withIds(v, turned, refersTo)) as T;
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(
        Object.entries(value).map(([name, v]) => {
            if (name === "refersTo") return [name, refersTo(v)];
            if (!ID_PROPERTIES.has(name)) return [name, withIds(v, turned, refersTo)];
            if (typeof v === "string") return [name, turned(v)];
            return [name, Array.isArray(v) ? v.map(turned) : v];
        }),
    ) as T;
}

/** Two Models may each have a Command of the same name for the Component: each of these says where the others are. */
function withCommandsTwice(model: Model, places: WholeComponent["places"]): Model {
    const commands = model.elements.filter(isCommandOf(places[0].element));
    const placeItIsFrom = (id: string) => places.find((p) => p.model === (modelFrom(id) ?? places[0].model))!;
    return {
        ...model,
        elements: model.elements.map((e) => {
            if (!commands.includes(e)) return e;
            const alsoDescribedIn = commands
                .filter((c) => placeItIsFrom(c.id) !== placeItIsFrom(e.id) && sameWord(c.label.trim(), e.label.trim()))
                .map((c) => placeItIsFrom(c.id))
                .map(({ model, title }) => ({ model, title }));
            return alsoDescribedIn.length > 0 ? { ...e, alsoDescribedIn } : e;
        }),
    };
}
