# Row locks keep a closed or erased Room from changing

The Admin can close, reopen and erase a Room, and erase a Model that is taken off. The version check of [ADR 0006](0006-stateless-server-all-state-in-postgres.md) protects one Model against two writes. It says nothing about the Room. A request could find the Room open, the Admin could close it, and the request could then still save its change. Storing a drawing doesn't check the Model's version at all.

So a transaction that depends on the Room being open, or on a Model being there, locks that row until it ends. The locks last for one short transaction. The calls to Claude and PlantUML are still never inside a transaction, and a page that only reads locks nothing. Decided in #113.

## The locks

On the Room's row:

- **`enter`** (`FOR KEY SHARE`): the Room stays open until the transaction ends. Any number of transactions may be in the Room at once. Dictating a Statement does this.
- **`takeTurn`** (`FOR NO KEY UPDATE`): one transaction at a time, for a change to the Room itself or to what other Models refer to. It doesn't wait for `enter`, nor `enter` for it. So a Statement can be dictated while Claude's answer is being saved.
- **`hold`** (`FOR UPDATE`): waits for both of the others, and both wait for it. Only closing, reopening and erasing a Room do this.

On the Model's row:

- **`hold`** (`FOR NO KEY UPDATE`), from [ADR 0019](0019-the-process-model-job-holds-the-model-while-it-writes.md): nobody else can write the Model. Erasing a Model, taking it off and hanging it back now do this too. So a Model that was hung back a moment ago is not erased.
- **`keepFromErasing`** (`FOR KEY SHARE`): nobody can erase the Model, but others can write it. Storing drawings does this.

## Rules

- The Room's row comes first, then the API Key's or the Model's, then the drawings. Two transactions that lock in different orders could wait for each other. Deleting unused API Keys therefore locks the Rooms first.
- A transaction enters the Room or takes a turn, never both. Between the two, another one that wants to hold the Room could wait for it while it waits for that one.
- After the lock, the transaction looks again. The Room may be closed or gone by then, and the Model hung back or gone.
- `open-room.ts` is the only way in for a change by a Modeler or a job. It locks the Room and refuses a closed one.

## Consequences

- Closing a Room waits for the changes that are being saved at that moment, and is done once they are. A change that comes later finds the Room closed.
- The version check stays for all other writes to a Model.
- A new change that forgets `enter` works, but may slip into a Room that is being closed. No type prevents that.

## Considered Options

- **Only look whether the Room is closed, without a lock.** Rejected: a change could be saved after the Room was closed, and a Statement would then be processed or an API Key kept in a closed Room.
- **A version on the Room, checked by each write.** Rejected: it protects only if every write in the Room also raises it. Then Statements dictated in different Models would conflict with each other.
- **One lock for everything, so that each change takes a turn.** Rejected: a Modeler who dictates would wait for every other change in the Room.
- **`hold` on the Model instead of `keepFromErasing`.** Rejected: storing drawings would wait for a Statement that is being saved, and the other way round, although neither disturbs the other.
- **No lock when drawings are stored, only the foreign key.** Rejected: a drawing of an erased Model would be refused with an error instead of a "not found". And the transaction that stores drawings and the one that erases the Model could wait for each other.
