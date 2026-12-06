// The Responsibility-based View: each Component once, with the Commands it handles on the left and
// the Domain Events resulting from them on the right (SPEC §6.8). The generator draws it.

import type { Element, Model } from "./model";

export interface CommandRow {
    command: Element;
    /** The Domain Events that result from the Command, in Model order. */
    events: Element[];
}

export interface ComponentGroup {
    component: Element;
    /** The Commands the Component handles, in Model order. */
    commands: CommandRow[];
}

/** Every Component of the Model, in Model order, with its Commands and their Domain Events. */
export function componentGroups(model: Model): ComponentGroup[] {
    return model.elements
        .filter((e) => e.kind === "component")
        .map((component) => ({
            component,
            commands: model.elements
                .filter((c) => c.kind === "command" && c.handledBy === component.id)
                .map((command) => ({
                    command,
                    events: model.elements.filter((e) => e.kind === "domain_event" && e.resultsFrom === command.id),
                })),
        }));
}
