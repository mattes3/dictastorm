// The application's outbound ports (ADR 0007).

import type { AsyncResult, Option } from "ts-results-es";
import type { Failure } from "../domain/failure";
import type { CodeRefused, TooManyCodes } from "../domain/login";
import type { Change, Model } from "../domain/model";
import type { Module } from "../domain/modules";
import type { PdfContent } from "../domain/pdf";
import type { OtherModel } from "../domain/references";
import type {
    AgentRepository,
    ApiKeyRepository,
    DrawingRepository,
    InvitationRepository,
    ModelRef,
    ModelRepository,
    ReadOnlyLinkRepository,
    RoomOverviewRepository,
    RoomRepository,
    VisitRepository,
} from "../domain/repositories";

/** The repositories and the EventBus, bound to one open transaction. */
export interface InTransaction {
    models: ModelRepository;
    rooms: RoomRepository;
    drawings: DrawingRepository;
    apiKeys: ApiKeyRepository;
    visits: VisitRepository;
    invitations: InvitationRepository;
    readOnlyLinks: ReadOnlyLinkRepository;
    agents: AgentRepository;
    eventBus: EventBus;
}

/** Repositories for reading only, with no transaction. */
export interface ForReading {
    models: Pick<ModelRepository, "find" | "onWall" | "takenOff" | "inRoom" | "withStatements" | "withCounts">;
    rooms: Pick<RoomRepository, "find" | "findWall" | "walls" | "boundedContexts" | "idOf">;
    drawings: Pick<DrawingRepository, "find" | "onWall">;
    overviews: RoomOverviewRepository;
    visits: Pick<VisitRepository, "ofLogin">;
    invitations: Pick<InvitationRepository, "roomOf" | "secretOf" | "isInvited" | "invited" | "visitorsNotInvited">;
    readOnlyLinks: Pick<ReadOnlyLinkRepository, "roomOf" | "secretOf">;
    agents: Pick<AgentRepository, "find" | "inRoom">;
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

/** A diagram has something that the PDF can't show. `message` names it, for the Modeler. */
export type PdfNotWritten = { kind: "pdfNotWritten"; message: string };

export interface PdfWriter {
    /** Writes the Views, each on a page of its own size, and the Statements on A4 pages, as the bytes of one PDF. */
    write(content: PdfContent): AsyncResult<Uint8Array<ArrayBuffer>, PdfNotWritten>;
}

/** A Modeler who is logged in. */
export interface LoggedInModeler {
    /** Stays the same as long as the login exists. What belongs to a login refers to `logins (id)`. */
    id: string;
    /** The name kept with the login, or none until the Modeler gives one. */
    name: Option<string>;
    /** For the Modeler's own eyes only: no other Modeler and no log line gets it. */
    email: string;
}

/** A login code that was made, to be mailed. */
export interface IssuedCode {
    email: string;
    code: string;
    /** Under which it counts towards the limit. */
    number: string;
}

/** What the browser has to keep or forget about its login: the values of `Set-Cookie`. */
export type LoginCookies = string[];

/**
 * The logins, valid in every process. `cookies` is the `Cookie` header of a request, which says which login the
 * browser has. Only the web adapter looks into it, and the adapter behind this port.
 */
export interface Logins {
    /** Makes a code for this email address, in place of an earlier one, and counts it. */
    issueCode(email: string): AsyncResult<IssuedCode, TooManyCodes>;
    /**
     * Takes back a code that could not be mailed: it is no longer valid, and doesn't count. A newer code for the same
     * address stays valid.
     */
    withdrawCode(issued: IssuedCode): AsyncResult<void, never>;
    /** Uses up the code and logs the Modeler in. The first time, this creates the login. */
    logIn(email: string, code: string): AsyncResult<{ modeler: LoggedInModeler; cookies: LoginCookies }, CodeRefused>;
    /** Who is logged in, with cookies when the login was extended. */
    find(cookies: string): AsyncResult<{ modeler: Option<LoggedInModeler>; cookies: LoginCookies }, never>;
    rename(id: string, name: string): AsyncResult<void, never>;
    /** Ends this one login, in every process. */
    logOut(cookies: string): AsyncResult<LoginCookies, never>;
    /** Erases the email address, the name and all logins of the Modeler, and what belongs to them. */
    erase(modeler: LoggedInModeler): AsyncResult<void, never>;
}

/** The mail service did not take the mail. Why goes to the server log only. */
export type MailNotSent = { kind: "mailNotSent" };

export interface Mailer {
    mailLoginCode(to: string, code: string): AsyncResult<void, MailNotSent>;
}

/** The connections of the agents, valid in every process. An agent has at most one. */
export interface AgentConnections {
    /**
     * Whether `credentials` belong to the connection that this agent has now. They are what a request brings to prove
     * who it is. Only the web adapter and the adapter behind this port know their form.
     */
    isOf(agent: string, credentials: string): AsyncResult<boolean, never>;
}
