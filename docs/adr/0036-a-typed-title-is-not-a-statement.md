# A typed Title is not a Statement, and Undo and the queue keep it

Until now only a Statement could change a Model. A Modeler can now type the Model's Title on its page. That is no Statement: it isn't in the list, and it doesn't wait for Claude. But Undo puts back the whole Model from before a Statement, and a Model that changes while Claude is thinking makes Dictastorm ask again. Both would lose the typed Title, or pay Claude twice for it. We decided that the Model records whether its Title was typed (`titleTyped`), and that a typed Title is kept:

- **Undo** keeps a typed Title, also when it is pressed several times. If a Statement replaced a typed Title, Undo of that Statement brings it back. A Title that isn't typed goes back with Undo as before.
- **A Title typed or cleared while a Statement is being processed** doesn't make Claude's answer invalid. The answer is applied to the Model with its present Title. If the answer sets a Title too, one typed meanwhile wins, because it is newer. Any other change to the Model still queues the Statement again.
- **Claude** sees the mark, and is told to change a typed Title only when a Statement asks for it.

Clearing the Title removes the mark, so Claude may name the Model again. So does a Statement that sets the Title.

Decided in #54.

## Consequences

- Undo doesn't take back a typed Title. A Modeler types the old one again.
- The Models that Statements keep for Undo are never changed afterwards. The Script collects earlier names from them, so it must not find a Title there that didn't exist yet.
- A typed Title that was replaced before any Statement recorded it is in no Script.
- The mark says that a Title was typed, not when. If a typed Title is changed and then typed again with the same words, all while one Statement is being processed, it counts as the old one, and a Title which that Statement sets replaces it.
- If a typed Title wins over the one in Claude's answer, the summary of that Statement may still name the other one.
- Models stored before have no mark. Their Title counts as not typed, and nothing is converted.
- `applyChanges` is no longer the only way to change a Model. `typeTitle`, next to it in `model.ts`, is the second one, and both keep a Title by the same rule.

## Considered Options

- **Undo takes back the typed Title too.** Rejected: a Modeler who wants to undo a Statement would lose something that has nothing to do with it, without being told.
- **A typed Title becomes a Statement.** Rejected: it would wait in the queue behind others, and the Script and Claude would get a sentence that nobody said.
- **Write the typed Title into the earlier Models.** Then Undo would need no rule. Rejected: these Models would say something that was never so.
- **Ask Claude again when the Title changed.** Rejected: the Room pays for the answer, and it still fits.
