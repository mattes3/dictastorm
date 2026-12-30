// What `RoomService` and `AdminService` share when a change to a Room, and to no Model itself, shows in its diagrams.

import { type AsyncResult, Ok } from "ts-results-es";
import { modelsShownDifferently } from "../domain/references";
import type { InTransaction } from "./ports";

/**
 * Makes a change to the Bounded Contexts or the Models of the Room, or to where they hang, while it has the Room's turn,
 * and has every Model drawn again that is still there and shows something else afterwards. Their versions stay, because
 * the Models themselves are the same.
 */
export function drawnAgain<T>(
    { models, eventBus }: Pick<InTransaction, "models" | "eventBus">,
    room: string,
    make: () => Promise<T>,
): AsyncResult<T, never> {
    return models.inRoom(room).andThen((before) =>
        Ok.EMPTY.toAsyncResult()
            .map(make)
            .andThen((made) =>
                models.inRoom(room).map(async (after) => {
                    for (const model of modelsShownDifferently(before, after)) {
                        await eventBus.fireOriginalChanged({ room, model });
                    }
                    return made;
                }),
            ),
    );
}
