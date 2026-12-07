// The application's outbound ports (ADR 0007).

import type { Result } from "ts-results-es";
import type { Change, Model } from "../domain/model";
import type { ModelRef, ModelRepository, RoomRepository } from "../domain/repositories";

/** The repositories and the EventBus, bound to one open transaction. */
export interface InTransaction {
    models: ModelRepository;
    rooms: RoomRepository;
    eventBus: EventBus;
}

/** Repositories for reading only, with no transaction. */
export interface ForReading {
    models: Pick<ModelRepository, "find">;
    rooms: Pick<RoomRepository, "find" | "findWall">;
}

export interface Transactions {
    /** Runs `work` in one transaction. An `Err` rolls it back, its events included (ADR 0010). */
    run<T, E>(work: (tx: InTransaction) => Promise<Result<T, E>>): Promise<Result<T, E>>;
    read<T>(work: (repositories: ForReading) => Promise<T>): Promise<T>;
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

export type ProposeErrorKind = "noApiKey" | "apiKeyRefused" | "outOfCredit" | "claudeBusy" | "statement";

export type ProposeError = { kind: ProposeErrorKind; message: string };

export interface ChangeProposer {
    propose(apiKey: string, input: ProposeInput): Promise<Result<Proposal, ProposeError>>;
}

export type RenderError = { kind: "renderFailed"; message: string };

export interface DiagramRenderer {
    /** Draws `.puml` as SVG. */
    render(puml: string): Promise<Result<string, RenderError>>;
}
