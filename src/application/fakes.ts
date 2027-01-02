// In-memory fakes of every port, for the application services' tests. A transaction works on a
// copy of the data, which replaces the data only when the work returns `Ok`.

import { type AsyncResult, Err, None, Ok, type Option, type Result, Some } from "ts-results-es";
import type { Agent } from "../domain/agents";
import type { BoundedContext } from "../domain/bounded-contexts";
import type { UnfinishedStatement } from "../domain/failed-and-stuck";
import { admitted, type Invitation } from "../domain/invitations";
import { mayMailCode } from "../domain/login";
import type { Module } from "../domain/modules";
import {
    type AgentRepository,
    type ApiKeyRepository,
    type BoundedContextRef,
    type Drawing,
    type DrawingRepository,
    type InvitationRepository,
    type ModelRef,
    type ModelRepository,
    NOT_FOUND,
    type ReadOnlyLinkRepository,
    type RoomOverviewRepository,
    type RoomRepository,
    type StoredModel,
    type VisitRepository,
    type WallRef,
} from "../domain/repositories";
import { type Hanging, NO_API_KEY, type Room, WALL_NAME_TAKEN, type Wall } from "../domain/room";
import type { RoomOverview } from "../domain/room-overview";
import type { State } from "../domain/state";
import { type Diagram, VIEWS } from "../domain/views";
import { wayBack } from "../domain/visits";
import type {
    ChangeProposer,
    DiagramRenderer,
    EventBus,
    LoggedInModeler,
    Logins,
    Mailer,
    PdfNotWritten,
    PdfWriter,
    Proposal,
    ProposeError,
    ProposeInput,
    RenderError,
    Transactions,
} from "./ports";

interface Data {
    rooms: Map<string, Room>;
    /** What only the Admin sees of a Room: its number and when it was created. */
    created: Map<string, Pick<RoomOverview, "number" | "createdAt">>;
    walls: Map<string, Wall>;
    boundedContexts: Map<string, BoundedContext>;
    models: Map<string, StoredModel & Hanging>;
    drawings: Map<string, Drawing>;
    /** Each Room's API Key, kept apart from the Room, as in Postgres. */
    apiKeys: Map<string, StoredApiKey>;
    /** The visits of each Login, by the Room's ID, the last one at the end. */
    visits: Map<string, Map<string, { entry: string; name: string; hasEntered: boolean; readOnlySecret?: string }>>;
    /** The secret of each Room's invite link, kept apart from the Room, as in Postgres. */
    inviteSecrets: Map<string, string>;
    /** The secret of the read-only link of each Room that has one. */
    readOnlySecrets: Map<string, string>;
    /** Who is invited to each Room, by its ID, without their names. */
    invitations: Map<string, Omit<Invitation, "name">[]>;
    nextInvitation: number;
    /** The agents by their ID, in the order they were added. */
    agents: Map<string, Agent>;
    /** The Room `state.json` was moved into, if it was: null once that is erased. */
    stateFileMovedTo: { room: string | null } | null;
    /** The number the next Room gets on the admin pages. An erased Room's number is never given again. */
    nextRoomNumber: number;
}

/** A Room's API Key and when it was last used. */
export interface StoredApiKey {
    key: string;
    lastUsedAt: Date;
}

export type FiredEvent = { name: Exclude<keyof EventBus, "forgetRoom">; ref: ModelRef };

const key = (ref: ModelRef) => `${ref.room}/${ref.model}`;
const drawingKey = (ref: ModelRef, diagram: Diagram) => `${key(ref)}/${diagram}`;
const copy = (data: Data): Data => ({
    rooms: new Map(data.rooms),
    created: new Map(data.created),
    walls: new Map(data.walls),
    boundedContexts: new Map(data.boundedContexts),
    models: new Map(data.models),
    drawings: new Map(data.drawings),
    apiKeys: new Map(data.apiKeys),
    visits: new Map([...data.visits].map(([login, visits]) => [login, new Map(visits)])),
    inviteSecrets: new Map(data.inviteSecrets),
    readOnlySecrets: new Map(data.readOnlySecrets),
    invitations: new Map(data.invitations),
    nextInvitation: data.nextInvitation,
    agents: new Map(data.agents),
    stateFileMovedTo: data.stateFileMovedTo,
    nextRoomNumber: data.nextRoomNumber,
});

/** The Models hanging on the Wall, in the order they were made. */
const hangingOn = (d: Data, ref: WallRef) =>
    [...d.models.values()]
        .filter((m) => m.room === ref.room && m.wall === ref.wall && m.takenOffAt === null)
        .sort((a, b) => a.model - b.model);

/** Whether another Wall of the Room has the name, ignoring case, as the unique index in Postgres checks. */
const nameTaken = (d: Data, ref: WallRef, name: string) => {
    const lower = name.toLowerCase();
    return [...d.walls.entries()].some(
        ([k, w]) => k.startsWith(`${ref.room}/`) && w.number !== ref.wall && w.name.toLowerCase() === lower,
    );
};

/** The Bounded Context that the Model belongs to. */
const boundedContextOf = (d: Data, m: StoredModel): BoundedContext =>
    d.boundedContexts.get(`${m.room}/${m.boundedContext}`)!;

function changeContext(d: Data, ref: BoundedContextRef, change: (b: BoundedContext) => BoundedContext): void {
    const at = `${ref.room}/${ref.boundedContext}`;
    d.boundedContexts.set(at, change(d.boundedContexts.get(at)!));
}

/** An empty list is left out, as in Postgres. */
const changeModules = (d: Data, ref: BoundedContextRef, change: (modules: Module[]) => Module[]) =>
    changeContext(d, ref, ({ modules: before = [], ...b }) => {
        const modules = change(before);
        return { ...b, ...(modules.length > 0 && { modules }) };
    });

/** What a lookup found, as a repository answers it. */
const found = <T>(value: T | undefined): AsyncResult<Option<T>, never> =>
    Ok(value === undefined ? None : Some(value)).toAsyncResult();

/**
 * `now`: the time a Room is created, for which Postgres has its own clock. `modelers`: the logins, by their ID, such
 * as those of `fakeLogins`; without them, every Login exists and has no name.
 */
export function fakeDatabase(
    now: () => Date = () => new Date(),
    modelers?: ReadonlyMap<string, Pick<LoggedInModeler, "name">>,
) {
    let data: Data = {
        rooms: new Map(),
        created: new Map(),
        walls: new Map(),
        boundedContexts: new Map(),
        models: new Map(),
        drawings: new Map(),
        apiKeys: new Map(),
        visits: new Map(),
        inviteSecrets: new Map(),
        readOnlySecrets: new Map(),
        invitations: new Map(),
        nextInvitation: 1,
        agents: new Map(),
        stateFileMovedTo: null,
        nextRoomNumber: 1,
    };
    /** Events published by committed transactions, in order. */
    const fired: FiredEvent[] = [];
    /** Runs before each save, e.g. to let another write come first. */
    let beforeSave: ((ref: ModelRef) => void) | null = null;

    /** The Models the open transaction holds, and the writes that wait until it ends. */
    const held = new Set<string>();
    const waiting: (() => void)[] = [];
    const release = () => {
        held.clear();
        for (const write of waiting.splice(0)) write();
    };

    const modelsOf = (d: Data): ModelRepository => ({
        async hold(ref) {
            held.add(key(ref));
        },
        keepFromErasing: (ref) => (data.models.has(key(ref)) ? Ok.EMPTY : Err(NOT_FOUND)).toAsyncResult(),
        find: (ref) => found(d.models.get(key(ref))),
        onWall: (ref) =>
            Ok(
                hangingOn(d, ref).map((m) => ({
                    number: m.model,
                    boundedContext: boundedContextOf(d, m),
                    version: m.version,
                    model: m.state.model,
                    statementCount: m.state.statements.filter((s) => s.status !== "failed").length,
                })),
            ).toAsyncResult(),
        takenOff: (ref) =>
            Ok(
                [...d.models.values()]
                    .filter((m) => m.room === ref.room && m.wall === ref.wall && m.takenOffAt !== null)
                    .sort((a, b) => b.takenOffAt!.getTime() - a.takenOffAt!.getTime() || b.model - a.model)
                    .map((m) => ({ number: m.model, title: m.state.model.title, takenOffAt: m.takenOffAt! })),
            ).toAsyncResult(),
        stoppedInRoom: (room) =>
            Ok(
                [...d.models.values()]
                    .filter((m) => m.room === room && m.state.statements.some((s) => s.status === "failed"))
                    .sort((a, b) => a.model - b.model),
            ).toAsyncResult(),
        processingInRoom: (room) =>
            Ok(
                [...d.models.values()]
                    .filter((m) => m.room === room && m.state.statements.some((s) => s.status === "processing"))
                    .sort((a, b) => a.model - b.model),
            ).toAsyncResult(),
        inRoom: (room) =>
            Ok(
                [...d.models.values()]
                    .filter((m) => m.room === room)
                    .sort((a, b) => a.model - b.model)
                    .map((m) => ({
                        number: m.model,
                        boundedContext: boundedContextOf(d, m),
                        model: m.state.model,
                        takenOff: m.takenOffAt !== null,
                    })),
            ).toAsyncResult(),
        withStatements: (room, numbers) =>
            modelsOf(d)
                .inRoom(room)
                .map((models) =>
                    models.map((m) => ({
                        ...m,
                        statements: numbers.includes(m.number)
                            ? d.models.get(key({ room, model: m.number }))!.state.statements
                            : [],
                        agentQuestions: numbers.includes(m.number)
                            ? d.models.get(key({ room, model: m.number }))!.state.agentQuestions
                            : [],
                    })),
                ),
        withCounts: (room) =>
            Ok(
                [...d.models.values()]
                    .filter((m) => m.room === room)
                    .sort((a, b) => a.model - b.model)
                    .map((m) => {
                        const processed = m.state.statements.filter((s) => s.status === "done").length;
                        return {
                            number: m.model,
                            title: m.state.model.title,
                            wall: m.wall,
                            takenOff: m.takenOffAt !== null,
                            processed,
                            unprocessed: m.state.statements.length - processed,
                        };
                    }),
            ).toAsyncResult(),
        askedBy: (room, agent) =>
            Ok(
                [...d.models.values()]
                    .filter((m) => m.room === room)
                    .flatMap((m) =>
                        m.state.agentQuestions
                            .filter((q) => q.agent.id === agent)
                            .map(({ hotSpot, removed }) => ({ model: m.model, hotSpot, removed })),
                    ),
            ).toAsyncResult(),
        findHanging(ref) {
            const m = d.models.get(key(ref));
            return found(m && { wall: m.wall, position: m.position, takenOffAt: m.takenOffAt });
        },
        async saveHanging(ref, hanging) {
            const m = d.models.get(key(ref))!;
            d.models.set(key(ref), { ...m, ...hanging });
        },
        async setBoundedContext(ref, boundedContext) {
            d.models.set(key(ref), { ...d.models.get(key(ref))!, boundedContext });
        },
        async create(ref, place, state) {
            const onWall = [...d.models.values()].filter((m) => m.room === ref.room && m.wall === place.wall);
            const position = onWall.length + 1;
            const stored = { ...ref, ...place, state, version: 1, position, takenOffAt: null };
            d.models.set(key(ref), stored);
            return stored;
        },
        save(ref, state, seenVersion) {
            beforeSave?.(ref);
            // Another write may have committed meanwhile: check against the committed data too.
            const now = data.models.get(key(ref));
            const mine = d.models.get(key(ref));
            if (!now || !mine || now.version !== seenVersion || mine.version !== seenVersion) {
                return Err({ kind: "versionConflict" as const }).toAsyncResult();
            }
            const saved = { ...mine, state, version: seenVersion + 1 };
            d.models.set(key(ref), saved);
            return Ok(saved).toAsyncResult();
        },
        async erase(ref) {
            d.models.delete(key(ref));
            for (const drawing of [...d.drawings.keys()]) {
                if (drawing.startsWith(`${key(ref)}/`)) d.drawings.delete(drawing);
            }
        },
    });

    const roomsOf = (d: Data): RoomRepository => ({
        find: (id) => found(d.rooms.get(id)),
        idOf: (adminNumber) => found([...d.created].find(([, c]) => c.number === adminNumber)?.[0]),
        findWall: (ref) => found(d.walls.get(`${ref.room}/${ref.wall}`)),
        walls: (room) =>
            Ok(
                [...d.walls.entries()]
                    .filter(([k]) => k.startsWith(`${room}/`))
                    .map(([, w]) => ({ ...w, modelCount: hangingOn(d, { room, wall: w.number }).length }))
                    .sort((a, b) => a.position - b.position),
            ).toAsyncResult(),
        boundedContexts: (room) =>
            Ok(
                [...d.boundedContexts.entries()]
                    .filter(([k]) => k.startsWith(`${room}/`))
                    .map(([, b]) => {
                        const its = [...d.models.values()].filter(
                            (m) => m.room === room && m.boundedContext === b.number,
                        );
                        return { ...b, modelCount: its.length };
                    })
                    .sort((a, b) => a.number - b.number),
            ).toAsyncResult(),
        async create(room, walls, boundedContexts) {
            d.rooms.set(room.id, room);
            d.created.set(room.id, { number: d.nextRoomNumber++, createdAt: now() });
            for (const w of walls) d.walls.set(`${room.id}/${w.number}`, w);
            for (const b of boundedContexts) d.boundedContexts.set(`${room.id}/${b.number}`, b);
        },
        // One transaction at a time runs here, so there is nothing to wait for.
        async takeTurn() {},
        async hold() {},
        enter: (id) => found(d.rooms.get(id)),
        async setClosedAt(id, closedAt) {
            d.rooms.set(id, { ...d.rooms.get(id)!, closedAt });
        },
        async setRestricted(id, restricted) {
            d.rooms.set(id, { ...d.rooms.get(id)!, restricted });
        },
        closedBy: (by) =>
            Ok(
                [...d.rooms.values()]
                    .flatMap(({ id, closedAt }) => (closedAt && closedAt <= by ? [{ id, closedAt }] : []))
                    .sort((a, b) => a.closedAt.getTime() - b.closedAt.getTime())
                    .map(({ id }) => d.created.get(id)!.number),
            ).toAsyncResult(),
        async erase(id) {
            d.rooms.delete(id);
            d.created.delete(id);
            d.apiKeys.delete(id);
            d.inviteSecrets.delete(id);
            d.readOnlySecrets.delete(id);
            d.invitations.delete(id);
            for (const agent of d.agents.values()) if (agent.room === id) d.agents.delete(agent.id);
            for (const visits of d.visits.values()) visits.delete(id);
            for (const kept of [d.walls, d.boundedContexts, d.models, d.drawings] as Map<string, unknown>[]) {
                for (const k of [...kept.keys()]) if (k.startsWith(`${id}/`)) kept.delete(k);
            }
            if (d.stateFileMovedTo?.room === id) d.stateFileMovedTo = { room: null };
        },
        async takeModelNumber(id) {
            const room = d.rooms.get(id)!;
            d.rooms.set(id, { ...room, nextModel: room.nextModel + 1 });
            return room.nextModel;
        },
        async takeWallNumber(id) {
            const room = d.rooms.get(id)!;
            d.rooms.set(id, { ...room, nextWall: room.nextWall + 1 });
            return room.nextWall;
        },
        async rename(id, name) {
            const room = d.rooms.get(id)!;
            d.rooms.set(id, { ...room, name });
        },
        createWall(ref, wall) {
            if (nameTaken(d, ref, wall.name)) return Err(WALL_NAME_TAKEN).toAsyncResult();
            d.walls.set(`${ref.room}/${ref.wall}`, { ...wall, number: ref.wall });
            return Ok.EMPTY.toAsyncResult();
        },
        renameWall(ref, name) {
            if (nameTaken(d, ref, name)) return Err(WALL_NAME_TAKEN).toAsyncResult();
            const wall = d.walls.get(`${ref.room}/${ref.wall}`)!;
            d.walls.set(`${ref.room}/${ref.wall}`, { ...wall, name });
            return Ok.EMPTY.toAsyncResult();
        },
        async setWallOrder(ref, order) {
            const wall = d.walls.get(`${ref.room}/${ref.wall}`)!;
            d.walls.set(`${ref.room}/${ref.wall}`, { ...wall, order });
        },
        async takeBoundedContextNumber(id) {
            const room = d.rooms.get(id)!;
            d.rooms.set(id, { ...room, nextBoundedContext: room.nextBoundedContext + 1 });
            return room.nextBoundedContext;
        },
        async createBoundedContext(room, boundedContext) {
            d.boundedContexts.set(`${room}/${boundedContext.number}`, boundedContext);
        },
        async renameBoundedContext(ref, name) {
            changeContext(d, ref, (b) => ({ ...b, name }));
        },
        async removeBoundedContext(ref) {
            d.boundedContexts.delete(`${ref.room}/${ref.boundedContext}`);
        },
        async takeModuleNumber(id) {
            const room = d.rooms.get(id)!;
            d.rooms.set(id, { ...room, nextModule: room.nextModule + 1 });
            return room.nextModule;
        },
        async createModule(ref, module) {
            changeModules(d, ref, (modules) => [...modules, module]);
        },
        async renameModule(ref, name) {
            changeModules(d, ref, (modules) => modules.map((m) => (m.number === ref.module ? { ...m, name } : m)));
        },
        async removeModule(ref) {
            changeModules(d, ref, (modules) => modules.filter((m) => m.number !== ref.module));
        },
        // One transaction at a time runs here, so there is nothing to wait for.
        stateFileMovedTo: () => found(d.stateFileMovedTo ?? undefined),
        async markStateFileMoved(room) {
            d.stateFileMovedTo = { room };
        },
    });

    const overviewsOf = (d: Data): RoomOverviewRepository => {
        const modelsIn = (room: string) => [...d.models.values()].filter((m) => m.room === room);
        const all = () =>
            [...d.rooms.values()].map((room): RoomOverview => {
                const models = modelsIn(room.id);
                const statements = models.flatMap((m) => m.state.statements);
                const times = statements.flatMap((s) => (s.since ? [s.since.getTime()] : []));
                return {
                    ...d.created.get(room.id)!,
                    name: room.name,
                    closedAt: room.closedAt,
                    restricted: room.restricted,
                    wallCount: [...d.walls.keys()].filter((k) => k.startsWith(`${room.id}/`)).length,
                    lastActivity: times.length > 0 ? new Date(Math.max(...times)) : null,
                    modelCount: models.length,
                    statementCount: statements.length,
                    hasApiKey: room.apiKey.hint !== null,
                };
            });
        return {
            rooms: () => Ok(all()).toAsyncResult(),
            room: (number) => found(all().find((r) => r.number === number)),
            models: (number) => {
                const id = [...d.created].find(([, c]) => c.number === number)?.[0] ?? "";
                return Ok(
                    modelsIn(id)
                        .sort((a, b) => a.model - b.model)
                        .map((m) => ({
                            number: m.model,
                            title: m.state.model.title,
                            takenOff: m.takenOffAt !== null,
                        })),
                ).toAsyncResult();
            },
            unfinishedStatements: () =>
                Ok(
                    [...d.models.values()].flatMap((m) =>
                        m.state.statements.flatMap(({ status, failure, since }): UnfinishedStatement[] =>
                            status === "done"
                                ? []
                                : [
                                      {
                                          room: d.created.get(m.room)!.number,
                                          model: m.model,
                                          title: m.state.model.title,
                                          status,
                                          failure,
                                          since,
                                      },
                                  ],
                        ),
                    ),
                ).toAsyncResult(),
        };
    };

    const drawingsOf = (d: Data): DrawingRepository => ({
        find: (ref, diagram) => found(d.drawings.get(drawingKey(ref, diagram))),
        onWall: (ref) =>
            Ok(
                hangingOn(d, ref).flatMap((m) =>
                    VIEWS.flatMap((view) => {
                        const drawing = d.drawings.get(drawingKey(m, view));
                        if (!drawing) return [];
                        const { hash, error } = drawing;
                        return [{ model: m.model, view, drawing: { hash, error } }];
                    }),
                ),
            ).toAsyncResult(),
        async save(ref, diagram, version, drawn) {
            const stored = d.drawings.get(drawingKey(ref, diagram));
            if (stored && stored.version > version) return;
            d.drawings.set(
                drawingKey(ref, diagram),
                "error" in drawn
                    ? { version, hash: stored?.hash ?? null, svg: stored?.svg ?? null, error: drawn.error }
                    : { version, ...drawn, error: null },
            );
        },
        async keepOnly(ref, diagrams, version) {
            const kept = new Set(diagrams.map((diagram) => drawingKey(ref, diagram)));
            for (const [stored, drawing] of [...d.drawings]) {
                const gone = stored.startsWith(`${key(ref)}/`) && !kept.has(stored) && drawing.version <= version;
                if (gone) d.drawings.delete(stored);
            }
        },
    });

    const apiKeysOf = (d: Data): ApiKeyRepository => {
        const setRoom = (id: string, change: Partial<Room>) => {
            const room = d.rooms.get(id);
            if (room) d.rooms.set(id, { ...room, ...change });
        };
        return {
            find: (room) => found(d.apiKeys.get(room)?.key),
            async set(room, { key, hint }, at) {
                d.apiKeys.set(room, { key, lastUsedAt: at });
                setRoom(room, { apiKey: { ...NO_API_KEY, hint } });
            },
            async remove(room) {
                d.apiKeys.delete(room);
                setRoom(room, { apiKey: NO_API_KEY });
            },
            async markUsed(room, at) {
                const stored = d.apiKeys.get(room);
                if (stored) d.apiKeys.set(room, { ...stored, lastUsedAt: at });
            },
            async markRefused(room, key) {
                if (d.apiKeys.get(room)?.key === key)
                    setRoom(room, { apiKey: { ...d.rooms.get(room)!.apiKey, refused: true } });
            },
            async deleteUnused(unusedSince, at) {
                const unused = [...d.apiKeys.entries()]
                    .filter(([, stored]) => stored.lastUsedAt < unusedSince)
                    .map(([room]) => room);
                for (const room of unused) {
                    d.apiKeys.delete(room);
                    setRoom(room, { apiKey: { ...NO_API_KEY, deletedAt: at } });
                }
                return unused;
            },
        };
    };

    /** Keeps what was known of the Modeler's visits to the Room, and puts it last. */
    const recordVisit = (
        d: Data,
        { id, name }: Pick<Room, "id" | "name">,
        login: string,
        visit: { hasEntered: true } | { readOnlySecret: string },
    ) => {
        const visits = d.visits.get(login) ?? new Map();
        const before = visits.get(id) ?? { entry: crypto.randomUUID(), hasEntered: false };
        visits.delete(id);
        d.visits.set(login, visits.set(id, { ...before, name, ...visit }));
    };

    const visitsOf = (d: Data): VisitRepository => ({
        async record(room, login) {
            recordVisit(d, room, login, { hasEntered: true });
        },
        async recordReading(room, login, readOnlySecret) {
            recordVisit(d, room, login, { readOnlySecret });
        },
        async forget(entry, login) {
            const visits = d.visits.get(login);
            for (const [room, visit] of visits ?? []) if (visit.entry === entry) visits?.delete(room);
        },
        ofLogin: (login) =>
            Ok(
                [...(d.visits.get(login) ?? [])]
                    .map(([id, { entry, name, hasEntered, readOnlySecret }]) => {
                        const room = d.rooms.get(id)!;
                        const works = readOnlySecret !== undefined && d.readOnlySecrets.get(id) === readOnlySecret;
                        const visit = { room: id, hasEntered, readOnlySecret: works ? Some(readOnlySecret) : None };
                        const mayEnter = admitted(room, isInvited(d, id, login)).isOk();
                        return { entry, name, closed: room.closedAt !== null, wayBack: wayBack(visit, mayEnter) };
                    })
                    .reverse(),
            ).toAsyncResult(),
    });

    const isInvited = (d: Data, room: string, login: string) =>
        exists(login) && (d.invitations.get(room) ?? []).some((i) => i.login === login);
    const exists = (login: string) => !modelers || modelers.has(login);
    const nameOf = (login: string): Option<string> => modelers?.get(login)?.name ?? None;

    const invitationsOf = (d: Data): InvitationRepository => ({
        roomOf: (secret) => found([...d.inviteSecrets].find(([, s]) => s === secret)?.[0]),
        secretOf: (room) => found(d.inviteSecrets.get(room)),
        async setSecret(room, secret) {
            d.inviteSecrets.set(room, secret);
        },
        isInvited: (room, login) => Ok(isInvited(d, room, login)).toAsyncResult(),
        invite(room, login, at) {
            if (exists(login) && !isInvited(d, room, login)) {
                const before = d.invitations.get(room) ?? [];
                d.invitations.set(room, [...before, { number: d.nextInvitation++, login, at }]);
            }
            return Ok(exists(login)).toAsyncResult();
        },
        async remove(room, number) {
            d.invitations.set(
                room,
                (d.invitations.get(room) ?? []).filter((i) => i.number !== number),
            );
        },
        invited: (room) =>
            Ok(
                (d.invitations.get(room) ?? [])
                    .filter((i) => exists(i.login))
                    .map((i) => ({ ...i, name: nameOf(i.login) })),
            ).toAsyncResult(),
        visitorsNotInvited: (room) =>
            Ok(
                [...d.visits]
                    .filter(
                        ([login, visits]) =>
                            visits.get(room)?.hasEntered && exists(login) && !isInvited(d, room, login),
                    )
                    .map(([login]) => ({ login, name: nameOf(login) })),
            ).toAsyncResult(),
    });

    const readOnlyLinksOf = (d: Data): ReadOnlyLinkRepository => ({
        roomOf: (secret) => found([...d.readOnlySecrets].find(([, s]) => s === secret)?.[0]),
        secretOf: (room) => found(d.readOnlySecrets.get(room)),
        async setSecret(room, secret) {
            d.readOnlySecrets.set(room, secret);
        },
        async remove(room) {
            d.readOnlySecrets.delete(room);
        },
    });

    const agentsOf = (d: Data): AgentRepository => {
        // Without its Login, an agent is gone, as in Postgres.
        const existing = () => [...d.agents.values()].filter((a) => exists(a.login));
        const removeWhere = (isRemoved: (agent: Agent) => boolean) => {
            for (const agent of existing()) if (isRemoved(agent)) d.agents.delete(agent.id);
        };
        return {
            find: (id) => found(existing().find((a) => a.id === id)),
            inRoom: (room) => Ok(existing().filter((a) => a.room === room)).toAsyncResult(),
            add(agent) {
                if (exists(agent.login)) d.agents.set(agent.id, { ...agent, isConnected: false });
                return Ok(exists(agent.login)).toAsyncResult();
            },
            remove: async (room, id) => removeWhere((a) => a.room === room && a.id === id),
            removeOfLogin: async (room, login) => removeWhere((a) => a.room === room && a.login === login),
            removeOfNotInvited: async (room) => removeWhere((a) => a.room === room && !isInvited(d, room, a.login)),
        };
    };

    const transactions: Transactions = {
        run(work) {
            const draft = copy(data);
            const events: FiredEvent[] = [];
            const forgotten: string[] = [];
            const record =
                (name: FiredEvent["name"]) =>
                async (ref: ModelRef): Promise<void> => {
                    events.push({ name, ref });
                };
            const eventBus: EventBus = {
                fireStatementDictated: record("fireStatementDictated"),
                fireStatementRetried: record("fireStatementRetried"),
                fireStatementRemoved: record("fireStatementRemoved"),
                fireModelChanged: record("fireModelChanged"),
                fireOriginalChanged: record("fireOriginalChanged"),
                fireRoomReopened: record("fireRoomReopened"),
                async forgetRoom(room) {
                    forgotten.push(room);
                },
            };
            // Only an `Ok` commits: the draft replaces the data and the events are published.
            return work({
                models: modelsOf(draft),
                rooms: roomsOf(draft),
                drawings: drawingsOf(draft),
                apiKeys: apiKeysOf(draft),
                visits: visitsOf(draft),
                invitations: invitationsOf(draft),
                readOnlyLinks: readOnlyLinksOf(draft),
                agents: agentsOf(draft),
                eventBus,
            })
                .map((value) => {
                    data = draft;
                    fired.push(...events);
                    fired.splice(0, fired.length, ...fired.filter((e) => !forgotten.includes(e.ref.room)));
                    release();
                    return value;
                })
                .mapErr((error) => {
                    release();
                    return error;
                });
        },
        read: (work) =>
            work({
                models: modelsOf(data),
                rooms: roomsOf(data),
                drawings: drawingsOf(data),
                overviews: overviewsOf(data),
                visits: visitsOf(data),
                invitations: invitationsOf(data),
                readOnlyLinks: readOnlyLinksOf(data),
                agents: agentsOf(data),
            }),
    };

    return {
        transactions,
        fired,
        /** Connects the agent, as the adapter for the connections does behind the service's back. */
        connect(agent: string) {
            data.agents.set(agent, { ...data.agents.get(agent)!, isConnected: true });
        },
        /** Lets the next saves run `hook` first; `null` stops it. */
        beforeEachSave(hook: ((ref: ModelRef) => void) | null) {
            beforeSave = hook;
        },
        /**
         * Writes a State directly, as another process would, and raises the version. While a transaction
         * holds the Model, the write waits until that one ends.
         */
        writeBehindTheBack(ref: ModelRef, change: (state: State) => State) {
            const write = () => {
                const m = data.models.get(key(ref))!;
                data = copy(data);
                data.models.set(key(ref), { ...m, state: change(m.state), version: m.version + 1 });
            };
            if (held.has(key(ref))) waiting.push(write);
            else write();
        },
        model: (ref: ModelRef) => data.models.get(key(ref)),
        room: (id: string) => data.rooms.get(id),
        /** The Room's API Key as kept, which no page ever reads. */
        apiKey: (room: string) => data.apiKeys.get(room),
    };
}

/**
 * A ChangeProposer that answers from a script, one answer per call, and remembers the calls. It
 * takes every API Key, until told to answer its checks otherwise.
 */
export function fakeChangeProposer(answers: Result<Proposal, ProposeError>[]) {
    const calls: { apiKey: string; input: ProposeInput }[] = [];
    /** The API Keys checked, in order. */
    const checked: string[] = [];
    let check: Result<void, ProposeError> = Ok.EMPTY;
    const proposer: ChangeProposer = {
        propose(apiKey, input) {
            calls.push({ apiKey, input });
            const next = answers.shift();
            if (!next) throw new Error("the fake ChangeProposer has no answer left");
            return next.toAsyncResult();
        },
        checkApiKey(apiKey) {
            checked.push(apiKey);
            return check.toAsyncResult();
        },
    };
    return {
        proposer,
        calls,
        checked,
        /** Answers every later check of an API Key with `answer`. */
        answerChecks(answer: Result<void, ProposeError>) {
            check = answer;
        },
    };
}

/** A DiagramRenderer that draws everything, unless told to fail. */
export function fakeDiagramRenderer(fail: RenderError | null = null): DiagramRenderer {
    return {
        render: (puml) => (fail ? Err(fail) : Ok(`<svg>${puml.length}</svg>`)).toAsyncResult(),
    };
}

/** Writes what is in the PDF as JSON, so that a test can read it. */
export function fakePdfWriter(fail: PdfNotWritten | null = null): PdfWriter {
    return {
        write: (content) => (fail ? Err(fail) : Ok(new TextEncoder().encode(JSON.stringify(content)))).toAsyncResult(),
    };
}

/** The cookie that the fake logins give a browser. */
export const FAKE_LOGIN_COOKIE = "login";

/** Logins kept in memory, with a code per email address and one login cookie per login. */
export function fakeLogins() {
    const codes = new Map<string, string>();
    const issued: { email: string; number: string }[] = [];
    const modelers = new Map<string, LoggedInModeler>();
    /** The Modeler's ID, by the value of the cookie. */
    const loggedIn = new Map<string, string>();
    let count = 0;
    const valueIn = (cookies: string) =>
        cookies
            .split(/; */)
            .find((cookie) => cookie.startsWith(`${FAKE_LOGIN_COOKIE}=`))
            ?.slice(FAKE_LOGIN_COOKIE.length + 1) ?? "";
    const logins: Logins = {
        issueCode(email) {
            const toAddress = issued.filter((i) => i.email === email).length;
            return mayMailCode({ toAddress, inAll: issued.length })
                .map(() => {
                    const code = String(10_000_000 + ++count);
                    codes.set(email, code);
                    issued.push({ email, number: String(count) });
                    return { email, code, number: String(count) };
                })
                .toAsyncResult();
        },
        withdrawCode({ email, code, number }) {
            if (codes.get(email) === code) codes.delete(email);
            issued.splice(
                issued.findIndex((i) => i.number === number),
                1,
            );
            return Ok.EMPTY.toAsyncResult();
        },
        logIn(email, code) {
            if (codes.get(email) !== code) return Err({ kind: "codeRefused" as const }).toAsyncResult();
            codes.delete(email);
            const known = [...modelers.values()].find((m) => m.email === email);
            const modeler = known ?? { id: `modeler${++count}`, name: None, email };
            modelers.set(modeler.id, modeler);
            const value = `key${++count}`;
            loggedIn.set(value, modeler.id);
            return Ok({ modeler, cookies: [`${FAKE_LOGIN_COOKIE}=${value}; Path=/app; HttpOnly`] }).toAsyncResult();
        },
        find(cookies) {
            const modeler = modelers.get(loggedIn.get(valueIn(cookies)) ?? "");
            return Ok({ modeler: modeler ? Some(modeler) : None, cookies: [] }).toAsyncResult();
        },
        rename(id, name) {
            const modeler = modelers.get(id);
            if (modeler) modelers.set(id, { ...modeler, name: Some(name) });
            return Ok.EMPTY.toAsyncResult();
        },
        logOut(cookies) {
            loggedIn.delete(valueIn(cookies));
            return Ok([`${FAKE_LOGIN_COOKIE}=; Max-Age=0; Path=/app; HttpOnly`]).toAsyncResult();
        },
        erase({ id }) {
            modelers.delete(id);
            for (const [value, modeler] of loggedIn) if (modeler === id) loggedIn.delete(value);
            return Ok.EMPTY.toAsyncResult();
        },
    };
    return { logins, modelers };
}

/** A Mailer that keeps the mails, until told to break down. */
export function fakeMailer() {
    const mails: { to: string; code: string }[] = [];
    let isBroken = false;
    let last = "";
    const mailer: Mailer = {
        mailLoginCode(to, code) {
            last = code;
            if (isBroken) return Err({ kind: "mailNotSent" as const }).toAsyncResult();
            mails.push({ to, code });
            return Ok.EMPTY.toAsyncResult();
        },
    };
    return {
        mailer,
        mails,
        /** The code it was given last, mailed or not. */
        lastCode: () => last,
        breakDown() {
            isBroken = true;
        },
    };
}
