// The application service for exporting a Model as a PDF. It only reads, and never has anything drawn: the diagrams are
// the stored drawings.

import { type AsyncResult, Option } from "ts-results-es";
import { type PdfContent, pdfOf, type ViewNotDrawn } from "../domain/pdf";
import { resolveReferences } from "../domain/references";
import { type ModelRef, NOT_FOUND } from "../domain/repositories";
import { type NotOpen, openRoom } from "./open-room";
import type { PdfNotWritten, PdfWriter, Transactions } from "./ports";

export type PdfService = ReturnType<typeof pdfService>;

/** A PDF as a Modeler gets it: its file name and its bytes. */
export interface PdfFile {
    name: string;
    bytes: Uint8Array<ArrayBuffer>;
}

export function pdfService({
    transactions,
    pdfWriter,
}: {
    transactions: Pick<Transactions, "read">;
    pdfWriter: PdfWriter;
}) {
    /** What stands in the PDF. The drawings are read after the Model, so a change meanwhile makes them not fit it. */
    const read = (ref: ModelRef): AsyncResult<{ name: string; content: PdfContent }, NotOpen | ViewNotDrawn> =>
        transactions.read(({ rooms, models, drawings }) =>
            openRoom(rooms, ref.room)
                .andThen(() => models.withStatements(ref.room, [ref.model]))
                .andThen((room) =>
                    Option.fromOptional(room.find((m) => m.number === ref.model))
                        .map((own) => ({ ...own, model: resolveReferences(own.model, room, own.number) }))
                        .toResult(NOT_FOUND),
                )
                .andThen((own) =>
                    drawings
                        .find(ref, "time")
                        .andThen((time) =>
                            drawings
                                .find(ref, "responsibility")
                                .andThen((responsibility) => pdfOf(own, { time, responsibility })),
                        ),
                ),
        );

    return {
        /** The Model as one PDF, whether it hangs on a Wall or is taken off. An empty one has none. */
        exportModel(ref: ModelRef): AsyncResult<PdfFile, NotOpen | ViewNotDrawn | PdfNotWritten> {
            return read(ref).andThen(({ name, content }) => pdfWriter.write(content).map((bytes) => ({ name, bytes })));
        },
    };
}
