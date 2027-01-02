// The repository ports (ADR 0007). Repositories assume a transaction is open: they never open
// one and never publish.

import type { AsyncResult, Option } from "ts-results-es";
import type { AgentQuestion, QuestionInRoom } from "./agent-questions";
import type { Agent } from "./agents";
import type { BoundedContext, BoundedContextInRoom } from "./bounded-contexts";
import type { UnfinishedStatement } from "./failed-and-stuck";
import type { Invitation } from "./invitations";
import type { Module } from "./modules";
import type { RoomModel } from "./references";
import type { Hanging, Room, Wall, WallNameTaken, WallOrder } from "./room";
import type { ModelOverview, RoomOverview } from "./room-overview";
import type { State, Statement } from "./state";
import type { Diagram, View } from "./views";
import type { VisitedRoom } from "./visits";

/** Where a Model is: its Room and its number in that Room. */
export interface ModelRef {
    room: string;
    model: number;
}

/** A Model of a Room, and whether it is taken off its Wall. */
export interface ModelInRoom extends RoomModel {
    takenOff: boolean;
}

/** What a Script has of a Statement, and the Model as it was before it. */
export type StatementInScript = Pick<Statement, "text" | "modeler" | "status" | "summary" | "modelBefore">;

/** A Model of a Room with its Statements and its Agent Questions, in their order. */
export interface ModelWithStatements extends ModelInRoom {
    statements: StatementInScript[];
    agentQuestions: AgentQuestion[];
}

/** A Model of a Room as a list to choose from has it, without the Model itself. */
export interface ModelWithCounts {
    number: number;
    title: string | null;
    /** The number of the Wall it hangs on, or hung on before it was taken off. */
    wall: number;
    takenOff: boolean;
    /** How many of its Statements are processed. */
    processed: number;
    /** How many are not: they are queued, being processed or failed. */
    unprocessed: number;
}

/** Where a Wall is: its Room and its number in that Room. */
export interface WallRef {
    room: string;
    wall: number;
}

/** Where a Bounded Context is: its Room and its number in that Room. */
export interface BoundedContextRef {
    room: string;
    boundedContext: number;
}

/** Where a Module is: its Bounded Context and its number in the Room. */
export interface ModuleRef extends BoundedContextRef {
    module: number;
}

/** Where a new Model goes in its Room: the numbers of its Wall and of its Bounded Context. */
export interface PlaceInRoom {
    wall: number;
    boundedContext: number;
}

/** A Model with its Statements, the Wall it hangs on, its Bounded Context, and the version every write checks. */
export interface StoredModel extends ModelRef, PlaceInRoom {
    state: State;
    version: number;
}

export type VersionConflict = { kind: "versionConflict" };

/** A Room, Wall or Model that does not exist. */
export type NotFound = { kind: "notFound" };

/** The one `NotFound`, for turning a `None` into an `Err` with `toResult`. */
export const NOT_FOUND: NotFound = { kind: "notFound" };

/**
 * A Model as its Wall reads it: its number, its Bounded Context, its version, the Model, and how many
 * Statements it has, failed ones left out.
 */
export interface StoredModelOnWall extends RoomModel {
    version: number;
    statementCount: number;
}

/** A Model taken off its Wall, as the Wall lists it: its number, its Title, and when. */
export interface ModelTakenOff {
    number: number;
    title: string | null;
    takenOffAt: Date;
}

export interface ModelRepository {
    find(ref: ModelRef): AsyncResult<Option<StoredModel>, never>;
    /**
     * Waits until no other transaction that writes the Model is open, and lets none write it until this one
     * ends: what is read after this can be saved without a conflict. A transaction that also takes a turn
     * in the Room does that first, so that two never wait for each other (ADR 0019).
     */
    hold(ref: ModelRef): Promise<void>;
    /**
     * Lets nobody erase the Model until this transaction ends, but lets others write it. NotFound if it is
     * erased already. A transaction that stores drawings of the Model does this first (#116).
     */
    keepFromErasing(ref: ModelRef): AsyncResult<void, NotFound>;
    /** The Models hanging on the Wall, in the order they were made. */
    onWall(ref: WallRef): AsyncResult<StoredModelOnWall[], never>;
    /** The Models taken off the Wall, newest first. */
    takenOff(ref: WallRef): AsyncResult<ModelTakenOff[], never>;
    /** Every Model of the Room, on a Wall or taken off, in the order of their numbers: what a Model can refer to, or be exported with. */
    inRoom(room: string): AsyncResult<ModelInRoom[], never>;
    /**
     * The same, and those with one of these numbers come with their Statements and Agent Questions; the others have none here. All of it is
     * read at one moment, so each Model is the one after its last processed Statement.
     */
    withStatements(room: string, numbers: readonly number[]): AsyncResult<ModelWithStatements[], never>;
    /** Every Model of the Room, on a Wall or taken off, in the order of their numbers, with how many Statements it has. */
    withCounts(room: string): AsyncResult<ModelWithCounts[], never>;
    /** What the agent with this ID has asked about the Models of the Room, on a Wall or taken off. */
    askedBy(room: string, agent: string): AsyncResult<QuestionInRoom[], never>;
    /** Where the Model hangs, or hung before it was taken off. */
    findHanging(ref: ModelRef): AsyncResult<Option<Hanging>, never>;
    /** The Room's Models, on a Wall or taken off, whose queue a failed Statement stops. */
    stoppedInRoom(room: string): AsyncResult<StoredModel[], never>;
    /** The Room's Models, on a Wall or taken off, of which a Statement is being processed. */
    processingInRoom(room: string): AsyncResult<StoredModel[], never>;
    /** Writes where the Model hangs. Its version stays: the Model itself is as it was. */
    saveHanging(ref: ModelRef, hanging: Hanging): Promise<void>;
    /** Gives the Model another Bounded Context of its Room. Its version stays: the Model itself is as it was. */
    setBoundedContext(ref: ModelRef, boundedContext: number): Promise<void>;
    /** Hangs a new Model last on its Wall, at version 1. */
    create(ref: ModelRef, place: PlaceInRoom, state: State): Promise<StoredModel>;
    /**
     * Writes the State if the Model is still at `seenVersion`, and raises the version.
     * Another write that came first is a conflict.
     */
    save(ref: ModelRef, state: State, seenVersion: number): AsyncResult<StoredModel, VersionConflict>;
    /** Erases the Model for good, with its Statements, Agent Questions and drawings. Its number is not handed out again. */
    erase(ref: ModelRef): Promise<void>;
}

/** A Wall as its Room lists it: with how many Models hang on it. */
export interface WallInRoom extends Wall {
    modelCount: number;
}

export interface RoomRepository {
    find(id: string): AsyncResult<Option<Room>, never>;
    /** The ID of the Room that the admin pages know by this number. No admin page shows it (ADR 0020). */
    idOf(adminNumber: number): AsyncResult<Option<string>, never>;
    findWall(ref: WallRef): AsyncResult<Option<Wall>, never>;
    /** The Room's Walls, in the order they stand. */
    walls(room: string): AsyncResult<WallInRoom[], never>;
    /** The Room's Bounded Contexts, ordered by number, each with its Modules. */
    boundedContexts(room: string): AsyncResult<BoundedContextInRoom[], never>;
    create(room: Room, walls: Wall[], boundedContexts: BoundedContext[]): Promise<void>;
    rename(room: string, name: string): Promise<void>;
    /**
     * The Room, which nobody can close, reopen or erase until this transaction ends. Any number of
     * transactions may be in the Room at once, also while another has its turn. One that changes the Room
     * itself takes a turn instead: doing both could wait for one that holds the Room.
     */
    enter(id: string): AsyncResult<Option<Room>, never>;
    /**
     * Waits until no other transaction that took a turn in the Room is open. Models of a Room refer to each
     * other, so changes to them are decided one after the other, each knowing the one before. Like `enter`,
     * it keeps the Room from being closed, reopened or erased.
     */
    takeTurn(room: string): Promise<void>;
    /**
     * Waits until no other transaction that entered the Room or took a turn is open, and lets none in until
     * this one ends: for closing, reopening and erasing it.
     */
    hold(room: string): Promise<void>;
    /** Closes the Room at `closedAt`, or reopens it with null. */
    setClosedAt(room: string, closedAt: Date | null): Promise<void>;
    /** Restricts the Room to invited Modelers, or lifts that. It needs a turn in the Room. */
    setRestricted(room: string, restricted: boolean): Promise<void>;
    /** The numbers, on the admin pages, of the Rooms closed at `by` or earlier, the one closed first coming first. */
    closedBy(by: Date): AsyncResult<number[], never>;
    /** Erases the Room for good, with everything in it: its Walls, Bounded Contexts, Models, Statements, drawings and API Key. */
    erase(room: string): Promise<void>;
    /** Hands out the Room's next Model number. */
    takeModelNumber(room: string): Promise<number>;
    /** Hands out the Room's next Wall number. */
    takeWallNumber(room: string): Promise<number>;
    /**
     * Adds the Wall under the number `ref` names. Its name may have been taken meanwhile, by
     * another Modeler adding the same name at the same moment.
     */
    createWall(ref: WallRef, wall: Omit<Wall, "number">): AsyncResult<void, WallNameTaken>;
    /**
     * Renames the Wall. Its new name may have been taken meanwhile, by another Modeler giving
     * another Wall the same name at the same moment.
     */
    renameWall(ref: WallRef, name: string): AsyncResult<void, WallNameTaken>;
    setWallOrder(ref: WallRef, order: WallOrder): Promise<void>;
    /** Hands out the Room's next number for a Bounded Context. */
    takeBoundedContextNumber(room: string): Promise<number>;
    /**
     * Adds, renames or removes a Bounded Context. Each needs a turn in the Room (`takeTurn`), so what was
     * checked before still holds: no other Modeler takes the name or gives it a Model meanwhile.
     */
    createBoundedContext(room: string, boundedContext: BoundedContext): Promise<void>;
    renameBoundedContext(ref: BoundedContextRef, name: string): Promise<void>;
    /** Its Modules go with it. */
    removeBoundedContext(ref: BoundedContextRef): Promise<void>;
    /** Hands out the Room's next number for a Module. */
    takeModuleNumber(room: string): Promise<number>;
    /** Adds, renames or removes a Module. Each needs a turn in the Room, as for a Bounded Context. */
    createModule(ref: BoundedContextRef, module: Module): Promise<void>;
    renameModule(ref: ModuleRef, name: string): Promise<void>;
    removeModule(ref: ModuleRef): Promise<void>;
    /**
     * Whether `state.json` was moved, and into which Room: null once that Room is erased. Until its
     * transaction ends, another transaction that asks waits, so that only one moves it.
     */
    stateFileMovedTo(): AsyncResult<Option<{ room: string | null }>, never>;
    /** Marks `state.json` as moved into the Room, so that it is never moved again, also after that Room is erased. */
    markStateFileMoved(room: string): Promise<void>;
}

/**
 * Which Rooms the Modelers with a Login visited (#150). `login` is the ID of the Login, and always comes after the
 * Room. A visit records where a
 * Modeler was and never gives access, so nothing that decides who may enter a Room asks here. The visits to a Room
 * are erased with it, and those of a Login with the Login.
 */
export interface VisitRepository {
    /**
     * Records that the Modeler entered the Room, which is called `name` now. There is one entry for each Room, so this
     * goes in place of an earlier visit. A Login that is gone has none.
     */
    record(room: Pick<Room, "id" | "name">, login: string, at: Date): Promise<void>;
    /**
     * Records that the Modeler read the Room by the read-only link with this secret (#160), in the same way. Whether
     * they ever entered it stays as it is.
     */
    recordReading(room: Pick<Room, "id" | "name">, login: string, secret: string, at: Date): Promise<void>;
    /** Takes this entry off the Modeler's list, and forgets how they visited the Room. Does nothing with one of somebody else. */
    forget(entry: string, login: string): Promise<void>;
    /** The Rooms that the Modeler visited, the one visited last coming first. */
    ofLogin(login: string): AsyncResult<VisitedRoom[], never>;
}

/**
 * Who is invited to a Room, and the secret of its invite link (#151). The secret is kept apart from the Room, as its
 * API Key is, so that reading a Room never reads it. Whoever changes anything here has a turn in the Room (`takeTurn`).
 * `login` is the ID of a Login, and always comes after the Room.
 * The invitations and the secret of a Room are erased with it, and the invitations of a Login with the Login.
 */
export interface InvitationRepository {
    /** The ID of the Room whose invite link has this secret now. */
    roomOf(secret: string): AsyncResult<Option<string>, never>;
    /** The secret of the Room's invite link. Every Room has one. */
    secretOf(room: string): AsyncResult<Option<string>, never>;
    /** Gives the Room an invite link with this secret, in place of the one it has. */
    setSecret(room: string, secret: string): Promise<void>;
    isInvited(room: string, login: string): AsyncResult<boolean, never>;
    /** Invites the Modeler. One who is invited already keeps the date. False if the Login is gone. */
    invite(room: string, login: string, at: Date): AsyncResult<boolean, never>;
    /** Takes back the invitation with this number. */
    remove(room: string, number: number): Promise<void>;
    /** Who is invited to the Room, the one invited first coming first. */
    invited(room: string): AsyncResult<Invitation[], never>;
    /** Who entered the Room and is not invited, by name. Whoever only read it is not among them. */
    visitorsNotInvited(room: string): AsyncResult<Pick<Invitation, "login" | "name">[], never>;
}

/**
 * The secret of a Room's read-only link (#159). A Room has none until a Modeler creates one. It is kept apart from the
 * Room and from its invite link, so neither works as the other. Whoever changes it has a turn in the Room (`takeTurn`).
 * It is erased with the Room.
 */
export interface ReadOnlyLinkRepository {
    /** The ID of the Room whose read-only link has this secret now. */
    roomOf(secret: string): AsyncResult<Option<string>, never>;
    secretOf(room: string): AsyncResult<Option<string>, never>;
    /** Gives the Room a read-only link with this secret, in place of the one it has. */
    setSecret(room: string, secret: string): Promise<void>;
    remove(room: string): Promise<void>;
}

/**
 * The agents of the Rooms (#172). Whoever adds or removes one has a turn in the Room (`takeTurn`). An agent goes with its
 * Room, and with the Login of its Modeler.
 */
export interface AgentRepository {
    find(id: string): AsyncResult<Option<Agent>, never>;
    /** The Room's agents, the one added first coming first. */
    inRoom(room: string): AsyncResult<Agent[], never>;
    /** Adds an agent that isn't connected yet. False if the Login is gone. */
    add(agent: Omit<Agent, "isConnected">, at: Date): AsyncResult<boolean, never>;
    remove(room: string, id: string): Promise<void>;
    /** Removes the agents that the Modeler with this Login added to the Room. */
    removeOfLogin(room: string, login: string): Promise<void>;
    /** Removes the Room's agents whose Modelers are not invited to it. */
    removeOfNotInvited(room: string): Promise<void>;
}

/** What the Admin sees of the Rooms. It knows a Room by its number, and gives no ID (ADR 0020). */
export interface RoomOverviewRepository {
    /** Every Room, in no particular order. */
    rooms(): AsyncResult<RoomOverview[], never>;
    room(number: number): AsyncResult<Option<RoomOverview>, never>;
    /** The Models of the Room, on a Wall or taken off, in the order of their numbers. */
    models(number: number): AsyncResult<ModelOverview[], never>;
    /** The Statements of every Room that are not done, in no particular order. */
    unfinishedStatements(): AsyncResult<UnfinishedStatement[], never>;
}

/**
 * A Room's API Key (ADR 0004, ADR 0006). It is kept apart from the Room, so that reading a Room
 * never reads the key. Its hint is kept with the Room, and `RoomRepository.find` reads that.
 */
export interface ApiKeyRepository {
    /** The Room's API Key, if it has one. Only the worker that calls Claude reads it. */
    find(room: string): AsyncResult<Option<string>, never>;
    /**
     * Keeps the key and its hint, with `at` as its last use, in place of any key the Room had. The
     * Room forgets that an earlier key was deleted.
     */
    set(room: string, apiKey: { key: string; hint: string }, at: Date): Promise<void>;
    /** Forgets the Room's key and its hint. */
    remove(room: string): Promise<void>;
    /** Notes a request to Claude made with the Room's key at `at`. */
    markUsed(room: string, at: Date): Promise<void>;
    /**
     * Notes on the Room that Claude refused `key`, if it is still the Room's key: a Modeler may
     * have set another meanwhile. Setting or removing a key forgets it.
     */
    markRefused(room: string, key: string): Promise<void>;
    /**
     * Deletes every key last used before `unusedSince`, forgets its hint, and records `at` as when
     * it was deleted. Gives the Rooms whose key it deleted.
     */
    deleteUnused(unusedSince: Date, at: Date): Promise<string[]>;
}

/**
 * One diagram of a Model as it is at `version` (ADR 0009). `hash` is that of the `.puml` that `svg`
 * was drawn from, so the same hash means the same picture. Both are null when there was nothing to
 * draw. After a failed drawing, `error` says why, and `svg` and `hash` are those of the last good one.
 */
export interface Drawing {
    version: number;
    hash: string | null;
    svg: string | null;
    error: string | null;
}

/** A drawing as the Wall needs it: without its SVG, which the browser fetches by the hash. */
export interface DrawingOnWall {
    /** Null without an SVG. */
    hash: string | null;
    error: string | null;
}

/** A drawing as the Wall reads it: which Model and View it is of, without its SVG. */
export interface StoredDrawingOnWall {
    model: number;
    view: View;
    drawing: DrawingOnWall;
}

/**
 * What drawing one diagram gave: its SVG and the hash of its `.puml`, both null when it had nothing to
 * draw, or why it failed.
 */
export type Drawn = { svg: string; hash: string } | { svg: null; hash: null } | { error: string };

export interface DrawingRepository {
    find(ref: ModelRef, diagram: Diagram): AsyncResult<Option<Drawing>, never>;
    /** The drawings of the Views of the Models hanging on the Wall, each with its Model and View. */
    onWall(ref: WallRef): AsyncResult<StoredDrawingOnWall[], never>;
    /**
     * Stores what drawing the diagram of the Model at `version` gave, unless a drawing of a newer
     * version is stored already. A failure keeps the last good SVG and its hash.
     */
    save(ref: ModelRef, diagram: Diagram, version: number, drawn: Drawn): Promise<void>;
    /**
     * Deletes the drawings of all other diagrams than these, which are those the Model has at
     * `version`. A drawing of a newer version stays: its diagram came later.
     */
    keepOnly(ref: ModelRef, diagrams: Diagram[], version: number): Promise<void>;
}
