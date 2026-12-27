# The "process Model" job holds the Model while it writes

[ADR 0006](0006-stateless-server-all-state-in-postgres.md) said that no row lock is held: a write that comes second reads and decides again, up to 3 times. When several Statements were dictated while Claude's answer was being saved, the job used up its 3 attempts and stopped. The answer was lost, and the next job asked Claude for the same Statement again, which the Room pays for twice.

Now each change of the "process Model" job first locks the Model's row, then reads, decides and saves. Nobody else can write the Model in between, so there is no conflict and nothing to retry. The lock lasts for one short transaction. The Claude call is still never inside a transaction.

Everything else stays with the version check. A Statement dictated at that moment waits for the job's transaction, gets the conflict, and is decided again. That costs nothing.

## Rules

- The Room's row comes first, then the Model's row. Saving Claude's answer takes the Room's turn and then holds the Model. Setting an API Key writes the Room and then the Models. A transaction that locks both in the other order could wait for this one while this one waits for it.
- The lock is a statement of its own, before the Model is read. Otherwise the Statements could be read as they were before the wait.
- The lock is `FOR NO KEY UPDATE`, as for the Room's turn, so storing a drawing doesn't wait for it.
- After the lock the job still looks at what it finds. If the Model is gone, it stops. If the Statement is no longer being processed, Claude's answer is dropped.

## Considered Options

- **More attempts, or a pause between them.** Rejected: a loss becomes rarer, but stays possible.
- **Retry without a limit when an answer is saved.** Rejected: nothing says when it ends, and each round does the work of applying the changes again.
- **Hold the Model for every change, and drop the version check.** Rejected: a Modeler's own change loses nothing when it is decided again, and the check also protects writes that forget the lock.
- **Keep Claude's answer in the database first, and apply it later.** Rejected: that is a new state for a Statement, and saving it could conflict just the same.
