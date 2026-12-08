// The application's outbound ports (ADR 0007).

import type { AsyncResult } from "ts-results-es";
import type { FailureKind } from "../domain/failure";
import type { Change, Model } from "../domain/model";
import type {
    ApiKeyRepository,
    DrawingRepository,
    ModelRef,
    ModelRepository,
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
    models: Pick<ModelRepository, "find" | "onWall" | "takenOff">;
    rooms: Pick<RoomRepository, "find" | "findWall" | "walls">;
    drawings: Pick<DrawingRepository, "find" | "onWall">;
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
    earlierStatements: string[];
    statement: string;
    /** The rejected attempt and why, for the one retry after a validation error. */
    rejected?: { changes: unknown; error: string };
}

export type ProposeErrorKind = FailureKind;

/**
 * Why a call to Claude failed, sorted by what the Modeler or the Room can do about it (#31).
 * `message` is for the server log and holds Claude's own words; only for `statement` is it the
 * reason the Modeler reads. `tierSpendCap` says the organization reached its usage tier's monthly
 * spend cap, which lifts on the 1st of the month.
 */
export type ProposeError =
    | { kind: Exclude<ProposeErrorKind, "outOfCredit">; message: string }
    | { kind: "outOfCredit"; message: string; tierSpendCap: boolean };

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
