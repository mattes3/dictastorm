// The application's outbound ports (ADR 0007).

import type { AsyncResult } from "ts-results-es";
import type { Failure } from "../domain/failure";
import type { Change, Model } from "../domain/model";
import type { Module } from "../domain/modules";
import type { OtherModel } from "../domain/references";
import type {
    ApiKeyRepository,
    DrawingRepository,
    ModelRef,
    ModelRepository,
    RoomOverviewRepository,
    RoomRepository,
} from "../domain/repositories";

/** The repositories and the EventBus, bound to one open transaction. */
export interface InTransaction {
    models: ModelRepository;
    rooms: RoomRepository;
    drawings: DrawingRepository;
    apiKeys: ApiKeyRepository;
    eventBus: EventBus;
}

/** Repositories for reading only, with no transaction. */
export interface ForReading {
    models: Pick<ModelRepository, "find" | "onWall" | "takenOff" | "inRoom">;
    rooms: Pick<RoomRepository, "find" | "findWall" | "walls" | "boundedContexts" | "idOf">;
    drawings: Pick<DrawingRepository, "find" | "onWall">;
    overviews: RoomOverviewRepository;
}

export interface Transactions {
    /** Runs `work` in one transaction. An `Err` rolls it back, its events included (ADR 0010). */
    run<T, E>(work: (tx: InTransaction) => AsyncResult<T, E>): AsyncResult<T, E>;
    /** Runs `work` on the repositories with no transaction. */
    read<T, E>(work: (repositories: ForReading) => AsyncResult<T, E>): AsyncResult<T, E>;
}

/** Fired inside the open transaction: an event of a transaction that rolls back is never delivered. */
export interface EventBus {
    fireStatementDictated(ref: ModelRef): Promise<void>;
    fireStatementRetried(ref: ModelRef): Promise<void>;
    fireStatementRemoved(ref: ModelRef): Promise<void>;
    fireModelChanged(ref: ModelRef): Promise<void>;
    /** Another Model that this one refers to changed. This one stays as it is, but may look different. */
    fireOriginalChanged(ref: ModelRef): Promise<void>;
    /** The Admin reopened the Model's Room: what waited or was not drawn while it was closed goes on. */
    fireRoomReopened(ref: ModelRef): Promise<void>;
    /** Forgets every event fired for the Room's Models, delivered or not: the Room is erased. */
    forgetRoom(room: string): Promise<void>;
}

/** What Claude proposes for one Statement. */
export interface Proposal {
    summary: string;
    /** Language of the dictation, as an ISO 639-1 code. */
    language: string;
    changes: Change[];
}

export interface ProposeInput {
    model: Model;
    /** The name of the Bounded Context that the Model belongs to. */
    boundedContext: string;
    /** The Modules of that Bounded Context: the only ones a Component or a Policy can be put into. */
    modules: Module[];
    /** The Room's other Models, with what this one can refer to there. */
    otherModels: OtherModel[];
    earlierStatements: string[];
    statement: string;
    /** The ID of the Component, Policy or System whose inside was open when it was dictated, or null for a View. */
    inside: string | null;
    /** The rejected attempt and why, for the one retry after a validation error. */
    rejected?: { changes: Change[]; error: string };
}

/**
 * Why a call to Claude failed, sorted by what the Modeler or the Room can do about it (#31): a
 * Failure, less `noApiKey` and `roomClosed`, which only the Room knows of. A refused key carries no hint: the
 * service names the key. Claude's own words go to the server log only.
 */
export type ProposeError =
    | Exclude<Failure, { kind: "noApiKey" | "apiKeyRefused" | "roomClosed" }>
    | { kind: "apiKeyRefused" };

export interface ChangeProposer {
    propose(apiKey: string, input: ProposeInput): AsyncResult<Proposal, ProposeError>;
    /** Checks that Claude takes the API Key, through a request that costs nothing. */
    checkApiKey(apiKey: string): AsyncResult<void, ProposeError>;
}

export type RenderError = { kind: "renderFailed"; message: string };

export interface DiagramRenderer {
    /** Draws `.puml` as SVG. */
    render(puml: string): AsyncResult<string, RenderError>;
}
