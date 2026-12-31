// The example sentences on the Model page: what is undecided about a Gap and what to say about it, and what else can be
// said (#76). Pure, like page.tsx. A sentence is a button that the page script puts into the field; it never submits it.
// The box above the diagram shows whatever fragment of sentences the script fetches for it.

import { type Gap, gapId } from "../../domain/gaps";
import type { Model } from "../../domain/model";
import type { Offered, OfferedSentence } from "../../domain/offered-sentences";
import { modelName } from "../../domain/references";
import { explainGap, type Sentence, sentenceLanguage, sentenceText } from "../../domain/sentences";
import { otherModelUrl } from "./urls";

/** Each sentence with the parts to replace in light boxes. The page script reads the sentence and its first box from here. */
export const Sentences = ({ sentences, language }: { sentences: Sentence[]; language: string }) => (
    <ul class="sentences">
        {sentences.map((sentence) => (
            <li>
                <SentenceButton sentence={sentence} language={language} />
            </li>
        ))}
    </ul>
);

const SentenceButton = ({ sentence, language }: { sentence: Sentence; language: string }) => (
    <button type="button" data-sentence={sentenceText(sentence)} lang={language}>
        {sentence.map((part) => (typeof part === "string" ? part : <mark>{part.replace}</mark>))}
    </button>
);

/** Sentences for what is optional, each below what it adds, e.g. "Invariant". */
export const OfferedSentences = ({ sentences, language }: { sentences: OfferedSentence[]; language: string }) => (
    <ul class="sentences">
        {sentences.map(({ what, sentence }) => (
            <li>
                <small>{what}</small>
                <SentenceButton sentence={sentence} language={language} />
            </li>
        ))}
    </ul>
);

/** What else can be said about the open diagram or one box in it, for the box above the diagram. */
export const WhatCanBeSaid = ({ offered, language }: { offered: Offered; language: string }) => (
    <>
        <p>{offered.about ? `About ${offered.about}, you can say, for example:` : "You can say, for example:"}</p>
        <OfferedSentences sentences={offered.sentences} language={language} />
    </>
);

/** The drawing still shows something that a Statement has just removed. */
export const NothingToSay = () => <p>This is no longer in the Model.</p>;

type GapProps = { base: string; model: Model; gap: Gap };

/** What closes the Gap: its sentences, or the Model where they have to be said. */
export const ExplainedGap = ({ base, model, gap }: GapProps) => {
    const { sentences, elsewhere } = explainGap(model, gap);
    if (!elsewhere) return <Sentences sentences={sentences} language={sentenceLanguage(model)} />;
    return (
        <p class="elsewhere">
            Dictate it in{" "}
            <a href={otherModelUrl(base, elsewhere.model)}>{modelName(elsewhere.model, elsewhere.title)}</a>, where{" "}
            {elsewhere.isActor ? "it was said" : "the original is"}.
        </p>
    );
};

/** The same below what is undecided, where no red text says it. */
export const Explained = (props: GapProps) => (
    <div class="explained" data-gap={gapId(props.gap)}>
        <p>{explainGap(props.model, props.gap).what}</p>
        <ExplainedGap {...props} />
    </div>
);

/** The drawing still shows a Gap that a Statement has just closed. */
export const GapClosed = () => <p>This is decided by now.</p>;

/**
 * The box that opens where a Modeler clicked, empty until the page script fetches what it shows. A red text in the
 * drawing is a link to the ID of its Gap, which the script looks up under `gapsUrl`.
 */
export const SentencesBox = ({ gapsUrl }: { gapsUrl: string }) => (
    <div id="sentences-box" popover="auto" role="dialog" aria-label="Example sentences" data-gaps={gapsUrl}></div>
);

/** What stood in the field before a sentence took its place, until the Modeler puts it back or dictates. */
export const ReplacedText = () => (
    <p id="replaced-text" hidden>
        Your text was replaced: <q></q>
        <button type="button" data-put-back>
            Put it back
        </button>
    </p>
);

export const SENTENCES_STYLE = `
#sentences-box { width: min(400px, 90vw); max-height: 60vh; overflow: auto; margin: 0; inset: auto; padding: 10px 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--text); font-size: .875rem; box-shadow: 0 4px 16px rgb(0 0 0 / .1); }
#sentences-box p { margin: 0 0 6px; overflow-wrap: anywhere; }
#sentences-box a { color: var(--accent); }
.sentences { display: flex; flex-direction: column; gap: 4px; margin: 4px 0 8px; padding: 0; list-style: none; }
.sentences small { font-size: .75rem; color: var(--muted); }
.sentences button { width: 100%; padding: 6px 8px; border-color: var(--line); line-height: 1.6; text-align: left; overflow-wrap: anywhere; }
.sentences button:hover { border-color: var(--accent); }
.sentences mark { padding: 1px 4px; border: 1px solid color-mix(in srgb, var(--accent) 50%, transparent); border-radius: 4px; background: color-mix(in srgb, var(--accent) 12%, transparent); color: inherit; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.explained { margin-top: 8px; }
#diagram a.plus { cursor: pointer; }
#diagram a.plus circle { fill: var(--surface); stroke: var(--accent); }
#diagram a.plus text { fill: var(--accent); font: 600 15px system-ui, sans-serif; text-anchor: middle; }
#diagram a.plus:is(:hover, :focus-visible) circle { fill: var(--accent); }
#diagram a.plus:is(:hover, :focus-visible) text { fill: var(--surface); }
#diagram a[href^="#gap-"] text { cursor: pointer; text-decoration: underline dotted; }
#replaced-text { margin: 6px 0 0; font-size: .875rem; color: var(--muted); overflow-wrap: anywhere; }
#replaced-text q { color: var(--text); }
`;
