# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root: the domain language. Each entry's _Avoid_ list names words to replace.
- **`HOWTOUSE.md`**: what Modelers can see, press and dictate, as it is now.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in.
- **`docs/architecture/ARCHITECTURE.md`**: when deciding where code goes.
- **`docs/outdated/SPEC.md`**: the original spec, frozen. Read it to learn why existing behaviour is the way it is. Changes since then are described in GitHub issues, not in the spec. Never edit it.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Single-context repo:

```
/
├── GLOSSARY.md
├── HOWTOUSE.md
├── docs/
│   ├── adr/
│   │   ├── 0001-claude-returns-structured-model-backend-generates-plantuml.md
│   │   ├── 0002-hono-serves-the-page-and-hono-jsx-writes-the-markup.md
│   │   └── …
│   ├── architecture/ARCHITECTURE.md
│   ├── examples/          Blueprints of the pizza example
│   └── outdated/SPEC.md
└── src/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0001 (Claude returns a structured Model, the backend generates PlantUML), but worth reopening because…_
