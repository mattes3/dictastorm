// The PDF of a Model: what is in it, and when there is none. Its diagrams are the stored drawings of the Views, and only
// if they are of the Model as it is now. Who writes the file is behind the port `PdfWriter`.

import { Err, Ok, type Option, Result } from "ts-results-es";
import { fileSlug } from "./file-name";
import { modelName } from "./references";
import { type Drawing, type ModelWithStatements, NOT_FOUND, type NotFound } from "./repositories";
import { type ListedEntry, listedIn } from "./state";
import { drawingSource, drawsNothing, VIEWS, type View } from "./views";

/** What stands in the PDF, in this order. */
export interface PdfContent {
    /** The Model's Title, or its number if it has none. */
    title: string;
    views: { view: View; svg: string }[];
    /** The processed Statements and the Agent Questions, in their order. */
    entries: ListedEntry[];
}

/** Why a View that belongs in the PDF has no drawing of the Model as it is now. */
export interface ViewNotDrawn {
    kind: "viewNotDrawn";
    view: View;
    reason: "beingDrawn" | "failed";
}

/** Whether the Model has a PDF. An empty one has none, because its Time-based View has nothing to draw. */
export const hasPdf = (model: ModelWithStatements["model"]): boolean => !drawsNothing(model, "time");

/** The PDF of the Model, with the drawings of its Views as they are stored, and the name of its file. */
export function pdfOf(
    {
        number,
        model,
        statements,
        agentQuestions,
    }: Pick<ModelWithStatements, "number" | "model" | "statements" | "agentQuestions">,
    drawings: Record<View, Option<Drawing>>,
): Result<{ name: string; content: PdfContent }, NotFound | ViewNotDrawn> {
    if (!hasPdf(model)) return Err(NOT_FOUND);
    const views = VIEWS.filter((view) => !drawsNothing(model, view)).map(
        (view): Result<PdfContent["views"][number], ViewNotDrawn> => {
            const drawing = drawings[view].unwrapOr(null);
            if (drawing?.svg && drawing.hash === drawingSource(model, view).hash) return Ok({ view, svg: drawing.svg });
            return Err({ kind: "viewNotDrawn", view, reason: drawing?.error ? "failed" : "beingDrawn" });
        },
    );
    return Result.all(views).map((views) => ({
        name: `${fileSlug(model.title)}.pdf`,
        content: {
            title: modelName(number, model.title),
            views,
            entries: listedIn({ model, statements, agentQuestions }),
        },
    }));
}
