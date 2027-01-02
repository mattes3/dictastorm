# Agent Questions are not Statements, and Undo and the queue keep their Hot Spots

An Agent ([ADR 0038](0038-agents-are-connected-through-oauth-with-an-address-of-their-own.md)) that builds from a Blueprint may find a place where a Model doesn't say enough. It can now ask an Agent Question, which adds a Hot Spot to the Model. Nobody dictated it, and there is nothing for Claude to work out, so it is no Statement. But like the typed Title ([ADR 0036](0036-a-typed-title-is-not-a-statement.md)), it changes the Model outside the queue. Undo puts back the whole Model from before a Statement, and a Model that changes while Claude is thinking makes Dictastorm ask again. We decided that the State keeps the Agent Questions apart from the Statements, each with its place among them, and that it knows their Hot Spots by ID:

- **Undo** takes back the last Statement, whatever was asked since. The Hot Spots of Agent Questions stay, unless the Element that one is attached to goes. If the Statement resolved or reworded such a Hot Spot, Undo brings it back as it was.
- **A Hot Spot that a Modeler removed with the button** never comes back. The question remembers that (`removed`), because the Models that earlier Statements keep for Undo may still have the Hot Spot.
- **A question asked, or a Hot Spot removed with the button, while a Statement is being processed** doesn't make Claude's answer invalid. The answer is applied to the Model as it is now, but with these Hot Spots as Claude saw them. Then those asked meanwhile are added, and those removed meanwhile are taken out. So an answer can resolve a Hot Spot that was removed meanwhile, or add one with the ID of one that was asked meanwhile. Any other change to the Model still queues the Statement again.
- **The question itself is never erased** while its Model exists. It keeps its text, and the agent's ID and name, also when its Hot Spot is reworded or gone, or the agent is removed.

A question is open while its Hot Spot is in a Model that isn't taken off. An agent can't ask another one while 5 are open in its Room. Every change that could open or close a question takes the Room's turn, and asking also holds the Model, so the limit holds for questions asked at the same moment too.

Decided in #171.

## Consequences

- `applyChanges` has a second exception besides `typeTitle`. Adding a Hot Spot needs none of its checks, and running them could refuse a question, or change something else, because of what other Models say now.
- Whether a question is open is computed from the Models, never stored. Undo, or hanging back a Model, may lead to more than 5 open ones. All stay, and the agent can't ask until fewer than 5 are open.
- If Undo removes the Element that a question is attached to, its Hot Spot goes too, and dictating the Element again doesn't bring it back. The question stays in the list.
- Claude sees the Hot Spot in the Model like any other, but not the question among the earlier Statements. So a Statement can resolve it without any new instructions.
- The ID of such a Hot Spot is never one that the Model has or had, so Undo can't confuse it with another Element. If a Statement adds a Hot Spot with the ID of one that is gone or was asked meanwhile, it gets another ID.
- Models stored before have no questions, and nothing is converted.
- The questions have a table of their own, without a foreign key to the agent, so removing an agent leaves them as they are.

## Considered Options

- **An Agent Question becomes a Statement.** Rejected: it would wait in the queue behind others, a failed Statement would stop it, Undo would take it back instead of what the Modeler said last, and Claude would get a sentence that nobody dictated.
- **Undo takes back the questions asked since too.** Rejected: a Modeler who wants to undo a Statement would lose a question that has nothing to do with it.
- **Mark the Hot Spot in the Model as an agent's**, as `titleTyped` marks a Title. Then the State would need no list of IDs. Rejected: the mark goes when the Hot Spot goes, but the list must still show the question, and Undo must still know that the button removed it.
- **Write the Hot Spots into the earlier Models.** Then Undo would need no rule. Rejected, as in ADR 0036: these Models would say something that was never so.
- **Store whether a question is open.** Rejected: taking a Model off, hanging it back, Undo and every Statement would have to keep that up to date.
