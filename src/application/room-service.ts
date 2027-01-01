// The application service for Rooms: create and rename a Room, read it and its Walls, read what
// hangs on a Wall and what was taken off it, add and rename a Wall, set a Wall's order, New, take
// a Model off its Wall and hang it back, record which Rooms a Modeler visited, say who may enter a Room (in `invitations.ts`) or only read it (in `read-only-link.ts`), add, rename and remove a Bounded Context or a Module of one and choose the Bounded Context of a Model, set and remove the Room's API Key, delete API Keys unused
// for 30 days, and move `state.json` into First Room Ever (ADR 0004, ADR 0007).

import { type AsyncResult, Err, None, Ok, type Option, type Result, Some } from "ts-results-es";
import {
    type BoundedContext,
    type BoundedContextInRoom,
    type BoundedContextNameError,
    type BoundedContextWithModels,
    boundedContextName,
    boundedContextRename,
    forNewModel,
    mayRemove,
    NO_BOUNDED_CONTEXT,
    type NoBoundedContext,
    type NotRemovable,
    withTheirModels,
} from "../domain/bounded-contexts";
import type { RoomRestricted } from "../domain/invitations";
import {
    type Module,
    type ModuleNameError,
    moduleName,
    moduleRename,
    NO_MODULE,
    type NoModule,
} from "../domain/modules";
import { type RoomModel, resolveReferences } from "../domain/references";
import {
    type BoundedContextRef,
    type DrawingOnWall,
    type ModelRef,
    type ModelRepository,
    type ModelTakenOff,
    type ModuleRef,
    NOT_FOUND,
    type RoomRepository,
    type StoredDrawingOnWall,
    type StoredModel,
    type StoredModelOnWall,
    type VersionConflict,
    type WallInRoom,
    type WallRef,
} from "../domain/repositories";
import {
    type ApiKeyError,
    apiKeyHint,
    apiKeyUnusedSince,
    FIRST_ROOM_EVER,
    FIRST_WALL,
    type Hanging,
    hangBack,
    inWallOrder,
    newRoom,
    newWall,
    pastedApiKey,
    type Room,
    type RoomNameError,
    roomName,
    takeOff,
    type Wall,
    type WallNameError,
    type WallOrder,
    wallName,
    wallRename,
} from "../domain/room";
import { emptyState, hasWork, recordTimes, retryKeyFailure } from "../domain/state";
import { type StateFile, stateFromFile } from "../domain/state-file";
import { undecidedIn } from "../domain/undecided";
import { VIEWS, type View } from "../domain/views";
import type { VisitedRoom } from "../domain/visits";
import { drawnAgain } from "./drawn-again";
import { admit, admitInTurn, invitations } from "./invitations";
import { enter, enterInTurn, type NotOpen, openRoom } from "./open-room";
import type { ChangeProposer, EventBus, ProposeError, Transactions } from "./ports";
import { randomId } from "./random-id";
import { readOnlyLink } from "./read-only-link";

/** How many Components, Gaps and Hot Spots a Model has. */
export interface ModelCounts {
    components: number;
    gaps: number;
    hotSpots: number;
}

/** A Model as it hangs on its Wall, with each View's drawing, if it has one yet. */
export interface ModelOnWall extends StoredModelOnWall {
    drawings: Record<View, Option<DrawingOnWall>>;
    /** Only if they were asked for. */
    counts?: ModelCounts;
}

/** The Room `state.json` was moved into, and whether this call moved it. One moved earlier may be erased by now: null. */
export type FirstRoom = { room: string; moved: true } | { room: string | null; moved: false };

/** How often setting the API Key is done again after another write to a Model came first. */
const ATTEMPTS = 3;

export interface RoomServiceDeps {
    transactions: Transactions;
    /** A fresh Room ID: 22 base64url characters from 128 random bits. */
    newRoomId: () => string;
    /** A fresh secret for an invite link, of the same form. */
    newInviteSecret?: () => string;
    /** A fresh secret for a read-only link, of the same form. */
    newReadOnlySecret?: () => string;
    /** The time a Model is taken off its Wall, an API Key is pasted, a Statement is retried, a Room is visited, or a Modeler is invited. */
    now?: () => Date;
    /** Checks a pasted API Key before it is kept. */
    changeProposer: Pick<ChangeProposer, "checkApiKey">;
}

export type RoomService = ReturnType<typeof roomService>;

export function roomService({
    transactions,
    newRoomId,
    newInviteSecret = randomId,
    newReadOnlySecret = randomId,
    now = () => new Date(),
    changeProposer,
}: RoomServiceDeps) {
    /**
     * Moves the Model on or off its Wall and gives the Wall. It fires no `modelChanged`: the Model
     * itself, its version and its drawings stay as they were. But a Component that it shares with other Models has its
     * Commands only while it hangs on a Wall, so those are drawn again. It takes the Room's turn, and then the Model is
     * held, so that it is either moved before the Admin asks to erase it, or not found after (#116).
     */
    function moveOnOrOffWall(ref: ModelRef, move: (hanging: Hanging) => Hanging): AsyncResult<WallRef, NotOpen> {
        return transactions.run((tx) =>
            enterInTurn(tx.rooms, ref.room)
                .map(() => tx.models.hold(ref))
                .andThen(() => tx.models.findHanging(ref))
                .andThen((found) => found.toResult(NOT_FOUND))
                .andThen((hanging) =>
                    drawnAgain(tx, ref.room, async () => {
                        await tx.models.saveHanging(ref, move(hanging));
                        return { room: ref.room, wall: hanging.wall };
                    }),
                ),
        );
    }

    /**
     * Keeps the checked API Key, if the Modeler may still enter the Room after the check, and retries, in every Model of the Room, the failed Statement a new
     * key may cure, firing statementRetried for each. When another write to one of the Models came
     * first, all of it is done again, up to 3 times.
     */
    function keepApiKey(
        id: string,
        login: Option<string>,
        key: string,
        attempt = 1,
    ): AsyncResult<Room, NotOpen | RoomRestricted | VersionConflict> {
        return transactions
            .run(({ rooms, invitations, apiKeys, models, eventBus }) =>
                admitInTurn({ rooms, invitations }, id, login)
                    .map(() => apiKeys.set(id, { key, hint: apiKeyHint(key) }, now()))
                    .andThen(() => openRoom(rooms, id))
                    .andThen((room) =>
                        models
                            .stoppedInRoom(id)
                            .andThen((stopped) => retryKeyFailures(models, eventBus, stopped))
                            .map(() => room),
                    ),
            )
            .orElse((error) =>
                error.kind === "versionConflict" && attempt < ATTEMPTS
                    ? keepApiKey(id, login, key, attempt + 1)
                    : Err(error),
            );
    }

    /** Retries each Model's failed Statement that a new API Key may cure, and fires statementRetried for it. */
    function retryKeyFailures(
        models: ModelRepository,
        eventBus: EventBus,
        stopped: StoredModel[],
    ): AsyncResult<void, VersionConflict> {
        return stopped.reduce(
            (done, stored) =>
                done.andThen(() => {
                    const next = recordTimes(stored.state, retryKeyFailure(stored.state), now());
                    if (next === stored.state) return Ok.EMPTY.toAsyncResult();
                    const ref = { room: stored.room, model: stored.model };
                    return models.save(ref, next, stored.version).map(() => eventBus.fireStatementRetried(ref));
                }),
            Ok.EMPTY.toAsyncResult() as AsyncResult<void, VersionConflict>,
        );
    }

    function read(id: string): AsyncResult<Room, NotOpen> {
        return transactions.read(({ rooms }) => openRoom(rooms, id));
    }

    return {
        ...invitations({ transactions, newInviteSecret, now }),
        ...readOnlyLink({ transactions, newReadOnlySecret, now }),

        /**
         * Creates a Room with its first Wall, "default", empty; the Room opens there. `startedBy` is the Login of the
         * Modeler, if they are logged in: they are invited.
         */
        create(rawName: string, startedBy?: string): AsyncResult<WallRef, RoomNameError> {
            return roomName(rawName)
                .toAsyncResult()
                .andThen((name) => {
                    const { room, walls, boundedContexts } = newRoom(newRoomId(), name);
                    return transactions.run(({ rooms, invitations }) =>
                        Ok.EMPTY.toAsyncResult()
                            .map(async () => {
                                await rooms.create(room, walls, boundedContexts);
                                await invitations.setSecret(room.id, newInviteSecret());
                            })
                            .andThen(() =>
                                startedBy === undefined ? Ok(false) : invitations.invite(room.id, startedBy, now()),
                            )
                            .map(() => ({ room: room.id, wall: walls[0].number })),
                    );
                });
        },

        /** Renames the Room. A name that is refused leaves the old one. */
        rename(id: string, rawName: string): AsyncResult<Room, NotOpen | RoomNameError> {
            return roomName(rawName)
                .toAsyncResult()
                .andThen((name) =>
                    transactions.run(({ rooms }) =>
                        enterInTurn(rooms, id).map(async (room) => {
                            await rooms.rename(id, name);
                            return { ...room, name };
                        }),
                    ),
                );
        },

        read,

        /**
         * Sets the Room's API Key, once Claude has taken it. A key that is refused leaves the old
         * one. Pasting the key is its first use. Any Modeler may set it (ADR 0004). In the same
         * transaction, every Model of the Room that a key failure stopped goes on by itself (#31). Claude's check
         * takes a while, so that transaction asks again whether the Modeler with this Login may enter (#151).
         */
        setApiKey(
            id: string,
            login: Option<string>,
            raw: string,
        ): AsyncResult<Room, NotOpen | RoomRestricted | ApiKeyError | ProposeError | VersionConflict> {
            return pastedApiKey(raw)
                .toAsyncResult()
                .andThen((key) => read(id).map(() => key))
                .andThen((key) => changeProposer.checkApiKey(key).map(() => key))
                .andThen((key) => keepApiKey(id, login, key));
        },

        /** Removes the Room's API Key. Any Modeler may remove it (ADR 0004). */
        removeApiKey(id: string): AsyncResult<Room, NotOpen> {
            return transactions.run(({ rooms, apiKeys }) =>
                enterInTurn(rooms, id)
                    .map(() => apiKeys.remove(id))
                    .andThen(() => openRoom(rooms, id)),
            );
        },

        /**
         * Deletes every API Key unused for 30 days at `now`, and records when, so that the Room
         * dialog can say so (#24). Gives the Rooms whose key it deleted.
         */
        deleteUnusedApiKeys(at: Date): AsyncResult<string[], never> {
            return transactions.run(({ apiKeys }) =>
                Ok(apiKeyUnusedSince(at))
                    .toAsyncResult()
                    .map((unusedSince) => apiKeys.deleteUnused(unusedSince, at)),
            );
        },

        /** The Wall and the Room it is in. */
        wall(ref: WallRef): AsyncResult<{ room: Room; wall: Wall }, NotOpen> {
            return transactions.read(({ rooms }) =>
                openRoom(rooms, ref.room).andThen((room) =>
                    rooms
                        .findWall(ref)
                        .andThen((wall) => wall.toResult(NOT_FOUND))
                        .map((wall) => ({ room, wall })),
                ),
            );
        },

        /**
         * Records that the Modeler with this Login entered the Room, under the name it has now (#150). A Room that
         * doesn't let them in records nothing.
         */
        visit(room: string, login: string): AsyncResult<void, NotOpen | RoomRestricted> {
            return transactions.run(({ rooms, visits, invitations }) =>
                enter(rooms, room)
                    .andThen((entered) => admit(invitations, entered, Some(login)))
                    .map((entered) => visits.record(entered, login, now())),
            );
        },

        /** The Rooms that the Modeler with this Login visited, the one visited last coming first. */
        visited(login: string): AsyncResult<VisitedRoom[], never> {
            return transactions.read(({ visits }) => visits.ofLogin(login));
        },

        /**
         * Takes the Room with this entry off the list of the Modeler with this Login, until they visit it again. It
         * doesn't enter the Room, so it also works for one that lets them in no more.
         */
        forgetVisit(entry: string, login: string): AsyncResult<void, never> {
            return transactions.run(({ visits }) => Ok.EMPTY.toAsyncResult().map(() => visits.forget(entry, login)));
        },

        /** The Room's Walls, in the order they stand, each with how many Models hang on it. */
        walls(room: string): AsyncResult<WallInRoom[], never> {
            return transactions.read(({ rooms }) => rooms.walls(room));
        },

        /** Adds a named Wall, last among the Room's Walls, under the Room's next Wall number. */
        addWall(room: string, rawName: string): AsyncResult<WallRef, NotOpen | WallNameError> {
            return transactions.run(({ rooms }) =>
                enterInTurn(rooms, room)
                    .andThen(() => rooms.walls(room))
                    .andThen((walls) => wallName(rawName, walls).map((name) => ({ name, walls })))
                    .map(async ({ name, walls }) => newWall(await rooms.takeWallNumber(room), name, walls))
                    .andThen(({ number, ...wall }) => {
                        const ref = { room, wall: number };
                        return rooms.createWall(ref, wall).map(() => ref);
                    }),
            );
        },

        /** Renames the Wall, "default" too. A name that is refused leaves the old one. */
        renameWall(ref: WallRef, rawName: string): AsyncResult<Wall, NotOpen | WallNameError> {
            return transactions.run(({ rooms }) =>
                enter(rooms, ref.room)
                    .andThen(() => rooms.findWall(ref))
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .andThen((wall) =>
                        rooms
                            .walls(ref.room)
                            .andThen((walls) => wallRename(wall, rawName, walls))
                            .map((name) => ({ ...wall, name })),
                    )
                    .andThen((renamed) => rooms.renameWall(ref, renamed.name).map(() => renamed)),
            );
        },

        /** Sets how the Models on the Wall are ordered, for everyone in the Room. */
        setWallOrder(ref: WallRef, order: WallOrder): AsyncResult<Wall, NotOpen> {
            return transactions.run(({ rooms }) =>
                enter(rooms, ref.room)
                    .andThen(() => rooms.findWall(ref))
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .map(async (wall) => {
                        await rooms.setWallOrder(ref, order);
                        return { ...wall, order };
                    }),
            );
        },

        /** The Room's Bounded Contexts, ordered by number, each with how many Models belong to it. */
        boundedContexts(room: string): AsyncResult<BoundedContextInRoom[], never> {
            return transactions.read(({ rooms }) => rooms.boundedContexts(room));
        },

        /** The Room with its Bounded Contexts, each with the Models that belong to it, for the page that shows them. */
        boundedContextsWithModels(
            id: string,
        ): AsyncResult<{ room: Room; boundedContexts: BoundedContextWithModels[] }, NotOpen> {
            return transactions.read(({ rooms, models }) =>
                openRoom(rooms, id).andThen((room) =>
                    rooms
                        .boundedContexts(id)
                        .andThen((inRoom) =>
                            models.inRoom(id).map((all) => ({ room, boundedContexts: withTheirModels(inRoom, all) })),
                        ),
                ),
            );
        },

        /** Adds a Bounded Context under the Room's next number for one. */
        addBoundedContext(
            room: string,
            rawName: string,
        ): AsyncResult<BoundedContextRef, NotOpen | BoundedContextNameError> {
            return transactions.run(({ rooms }) =>
                enterInTurn(rooms, room)
                    .andThen(() => rooms.boundedContexts(room))
                    .andThen((inRoom) => boundedContextName(rawName, inRoom))
                    .map(async (name) => {
                        const number = await rooms.takeBoundedContextNumber(room);
                        await rooms.createBoundedContext(room, { number, name });
                        return { room, boundedContext: number };
                    }),
            );
        },

        /**
         * Renames the Bounded Context, the "Default context" too. A name that is refused leaves the old one. The Models
         * of other Bounded Contexts that refer to one of its Models show the name, and a System may get or lose its name, so these are drawn again.
         */
        renameBoundedContext(
            ref: BoundedContextRef,
            rawName: string,
        ): AsyncResult<BoundedContext, NotOpen | NoBoundedContext | BoundedContextNameError> {
            return transactions.run((tx) =>
                boundedContextInTurn(tx.rooms, ref)
                    .andThen(({ found, inRoom }) => boundedContextRename(found, rawName, inRoom))
                    .andThen((name) =>
                        drawnAgain(tx, ref.room, () => tx.rooms.renameBoundedContext(ref, name)).map(() => ({
                            number: ref.boundedContext,
                            name,
                        })),
                    ),
            );
        },

        /** Removes the Bounded Context, if no Model belongs to it and the Room has another one. */
        removeBoundedContext(ref: BoundedContextRef): AsyncResult<void, NotOpen | NoBoundedContext | NotRemovable> {
            return transactions.run(({ rooms }) =>
                boundedContextInTurn(rooms, ref)
                    .andThen(({ found, inRoom }) => mayRemove(found, inRoom))
                    .map(() => rooms.removeBoundedContext(ref)),
            );
        },

        /** Adds a Module to the Bounded Context under the Room's next number for one. */
        addModule(
            ref: BoundedContextRef,
            rawName: string,
        ): AsyncResult<ModuleRef, NotOpen | NoBoundedContext | ModuleNameError> {
            return transactions.run(({ rooms }) =>
                boundedContextInTurn(rooms, ref)
                    .andThen(({ found }) => moduleName(rawName, found.modules ?? []))
                    .map(async (name) => {
                        const number = await rooms.takeModuleNumber(ref.room);
                        await rooms.createModule(ref, { number, name });
                        return { ...ref, module: number };
                    }),
            );
        },

        /**
         * Renames the Module. A name that is refused leaves the old one. The Models store only its number, and no
         * diagram shows it, so nothing is drawn again.
         */
        renameModule(
            ref: ModuleRef,
            rawName: string,
        ): AsyncResult<Module, NotOpen | NoBoundedContext | NoModule | ModuleNameError> {
            return transactions.run(({ rooms }) =>
                moduleInTurn(rooms, ref)
                    .andThen(({ found, inContext }) => moduleRename(found, rawName, inContext))
                    .map(async (name) => {
                        await rooms.renameModule(ref, name);
                        return { number: ref.module, name };
                    }),
            );
        },

        /** Removes the Module, which is always possible. What belonged to it shows none from then on. */
        removeModule(ref: ModuleRef): AsyncResult<void, NotOpen | NoBoundedContext | NoModule> {
            return transactions.run(({ rooms }) => moduleInTurn(rooms, ref).map(() => rooms.removeModule(ref)));
        },

        /**
         * Gives the Model a Bounded Context of its Room, by its number. It isn't part of the stored Model, so the
         * version stays, and Undo doesn't change it. Its own drawing, if it refers to other Models, and those of the
         * Models that refer to it may show another Bounded Context now, or no longer. So may a System with its name.
         */
        chooseBoundedContext(ref: ModelRef, boundedContext: number): AsyncResult<void, NotOpen | NoBoundedContext> {
            return transactions.run((tx) =>
                boundedContextInTurn(tx.rooms, { room: ref.room, boundedContext })
                    .andThen(() => tx.models.findHanging(ref))
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .andThen(() => drawnAgain(tx, ref.room, () => tx.models.setBoundedContext(ref, boundedContext))),
            );
        },

        /** Takes the Model off its Wall. Nothing is deleted, and its link keeps working (#18). */
        takeOff(ref: ModelRef): AsyncResult<WallRef, NotOpen> {
            return moveOnOrOffWall(ref, (hanging) => takeOff(hanging, now()));
        },

        /** Hangs a Model taken off back on its Wall, where it hung before. */
        hangBack(ref: ModelRef): AsyncResult<WallRef, NotOpen> {
            return moveOnOrOffWall(ref, hangBack);
        },

        /**
         * The Models hanging on the Wall, in the Wall's order, each with its drawings but not their
         * SVGs: the Wall's thumbnails fetch those on their own. The counts need all Models of the Room,
         * because a Model may refer to any of them. One query reads them, however many hang here.
         */
        modelsOnWall(
            ref: WallRef,
            order: WallOrder,
            { withCounts = false }: { withCounts?: boolean } = {},
        ): AsyncResult<ModelOnWall[], never> {
            return transactions.read(({ models, drawings }) =>
                models.onWall(ref).andThen((storedModels) =>
                    drawings.onWall(ref).andThen((storedDrawings) => {
                        const onWall = inWallOrder(storedModels, order).map(
                            (m): ModelOnWall => ({ ...m, drawings: drawingsOf(m, storedDrawings) }),
                        );
                        if (!withCounts) return Ok(onWall);
                        return models
                            .inRoom(ref.room)
                            .map((room) => onWall.map((m) => ({ ...m, counts: countsOf(m, room) })));
                    }),
                ),
            );
        },

        /** Every Model ever taken off the Wall and not hung back, newest first. */
        takenOff(ref: WallRef): AsyncResult<ModelTakenOff[], never> {
            return transactions.read(({ models }) => models.takenOff(ref));
        },

        /**
         * Moves the State from `state.json` into a new Room, "First Room Ever", as Model 1 on its
         * Wall 1, "default". The Room starts without an API Key. It fires `modelChanged`, so that the
         * Views are drawn, and `statementDictated` when a Statement waits. Once moved, it changes
         * nothing and gives the Room it was moved into, if that isn't erased.
         */
        importFirstRoom(file: StateFile): AsyncResult<FirstRoom, never> {
            return transactions.run(({ rooms, models, invitations, eventBus }) =>
                rooms.stateFileMovedTo().map(async (movedTo): Promise<FirstRoom> => {
                    if (movedTo.isSome()) return { room: movedTo.value.room, moved: false };
                    const state = stateFromFile(file);
                    const { room, walls, boundedContexts } = newRoom(newRoomId(), FIRST_ROOM_EVER);
                    await rooms.create(room, walls, boundedContexts);
                    await invitations.setSecret(room.id, newInviteSecret());
                    const ref = { room: room.id, model: await rooms.takeModelNumber(room.id) };
                    const boundedContext = forNewModel(boundedContexts).number;
                    await models.create(ref, { wall: FIRST_WALL, boundedContext }, state);
                    await rooms.markStateFileMoved(room.id);
                    await eventBus.fireModelChanged(ref);
                    if (hasWork(state)) await eventBus.fireStatementDictated(ref);
                    return { room: room.id, moved: true };
                }),
            );
        },

        /** New: hangs a new, empty Model on the Wall. It belongs to the Bounded Context with the lowest number. */
        newModel(wall: WallRef): AsyncResult<ModelRef, NotOpen> {
            return transactions.run((tx) => {
                const { rooms, models } = tx;
                return enterInTurn(rooms, wall.room)
                    .andThen(() => rooms.findWall(wall))
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .andThen(() => rooms.boundedContexts(wall.room))
                    .andThen((inRoom) => {
                        const { number, modelCount } = forNewModel(inRoom);
                        const create = async () => {
                            const ref = { room: wall.room, model: await rooms.takeModelNumber(wall.room) };
                            await models.create(ref, { wall: wall.wall, boundedContext: number }, emptyState());
                            return ref;
                        };
                        // With its first Model, a System of its name in another Model becomes this Bounded Context.
                        return modelCount > 0
                            ? Ok.EMPTY.toAsyncResult().map(create)
                            : drawnAgain(tx, wall.room, create);
                    });
            });
        },
    };
}

/**
 * A Bounded Context and all those of its Room, for a change that depends on them: until the transaction ends, no
 * other one adds, renames or removes one, or gives one a Model.
 */
function boundedContextInTurn(
    rooms: RoomRepository,
    ref: BoundedContextRef,
): AsyncResult<{ found: BoundedContextInRoom; inRoom: BoundedContextInRoom[] }, NotOpen | NoBoundedContext> {
    return enterInTurn(rooms, ref.room)
        .andThen(() => rooms.boundedContexts(ref.room))
        .andThen(
            (inRoom): Result<{ found: BoundedContextInRoom; inRoom: BoundedContextInRoom[] }, NoBoundedContext> => {
                const found = inRoom.find((b) => b.number === ref.boundedContext);
                return found ? Ok({ found, inRoom }) : Err(NO_BOUNDED_CONTEXT);
            },
        );
}

/** The Gaps and Hot Spots of what the Model shows, so those of its originals count too. */
function countsOf({ number, model }: RoomModel, room: RoomModel[]): ModelCounts {
    const { gaps, hotSpots } = undecidedIn(resolveReferences(model, room, number));
    return {
        components: model.elements.filter((e) => e.kind === "component").length,
        gaps: gaps.length,
        hotSpots: hotSpots.length,
    };
}

/** Each View's drawing of the Model, from the drawings on its Wall. */
function drawingsOf(m: StoredModelOnWall, onWall: StoredDrawingOnWall[]): Record<View, Option<DrawingOnWall>> {
    const drawingOfView = (view: View): Option<DrawingOnWall> => {
        const found = onWall.find((d) => d.model === m.number && d.view === view);
        return found ? Some(found.drawing) : None;
    };
    return Object.fromEntries(VIEWS.map((view) => [view, drawingOfView(view)])) as Record<View, Option<DrawingOnWall>>;
}

/** A Module and all those of its Bounded Context, in the same way. */
function moduleInTurn(
    rooms: RoomRepository,
    ref: ModuleRef,
): AsyncResult<{ found: Module; inContext: Module[] }, NotOpen | NoBoundedContext | NoModule> {
    return boundedContextInTurn(rooms, ref).andThen(
        ({ found: { modules = [] } }): Result<{ found: Module; inContext: Module[] }, NoModule> => {
            const found = modules.find((m) => m.number === ref.module);
            return found ? Ok({ found, inContext: modules }) : Err(NO_MODULE);
        },
    );
}
