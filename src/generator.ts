// Turns the whole Model into a self-contained PlantUML document (SPEC §7, ADR 0001).
// The output depends only on the Model and the Statements, so the same input
// always gives the same text.

import type { Element, ElementKind, Model } from "./model";

/** PlantUML stereotype and sticky-note color per Element kind (GLOSSARY.md). */
export const KIND_COLORS: Record<ElementKind, readonly [stereotype: string, color: string]> = {
  domain_event: ["event", "#FFB66C"],
  command: ["command", "#A7C7E7"],
  actor: ["actor", "#FFF59D"],
  policy: ["policy", "#D7B8F3"],
  read_model: ["readmodel", "#B5E3A1"],
  system: ["system", "#FADADD"],
  hot_spot: ["hotspot", "#E0218A"],
};

const FONT_SIZE: Record<ElementKind, number> = {
  domain_event: 13,
  command: 13,
  actor: 10,
  policy: 13,
  read_model: 13,
  system: 16,
  hot_spot: 12,
};

const STYLE = [
  "skinparam shadowing false",
  "skinparam defaultFontName Helvetica",
  "skinparam ArrowColor #444444",
  "skinparam rectangle {",
  "  BorderColor #666666",
  "  FontColor #222222",
  "}",
  ...(Object.keys(KIND_COLORS) as ElementKind[]).flatMap((kind) => {
    const [stereotype, color] = KIND_COLORS[kind];
    return [
      `skinparam rectangle<<${stereotype}>> {`,
      `  BackgroundColor ${color}`,
      `  FontSize ${FONT_SIZE[kind]}`,
      ...(kind === "hot_spot" ? ["  FontColor #FFFFFF", "  BorderColor #A0105F"] : []),
      "}",
    ];
  }),
  "skinparam rectangle<<box>> {",
  "  BackgroundColor transparent",
  "  BorderColor #888888",
  "  BorderStyle dashed",
  "  FontSize 14",
  "  FontStyle bold",
  "}",
  "hide stereotype",
];

type Area = "triggers" | "process" | "outcomes";

interface Node {
  alias: string;
  element: Element;
  area: Area;
}

export function generatePuml(model: Model, statements: string[]): string {
  const elements = model.elements;
  const index = new Map(elements.map((e, i) => [e.id, i]));
  const alias = (e: Element) => `e${index.get(e.id)! + 1}`;
  const byId = new Map(elements.map((e) => [e.id, e]));

  const nodes: Node[] = [];
  /** System copy alias per Command ID. */
  const systemCopyFor = new Map<string, string>();
  /** The first drawn node per System ID, for attaching Hot Spots. */
  const firstSystemNode = new Map<string, string>();

  for (const e of elements) {
    if (e.kind === "system") continue;
    nodes.push({ alias: alias(e), element: e, area: areaOf(e) });
    if (e.kind === "command" && e.system && byId.has(e.system)) {
      const system = byId.get(e.system)!;
      const copy = `${alias(system)}_${alias(e)}`;
      systemCopyFor.set(e.id, copy);
      if (!firstSystemNode.has(system.id)) firstSystemNode.set(system.id, copy);
      // The copy for an Outcome Command goes in the Outcomes box; all others in the process area.
      nodes.push({ alias: copy, element: system, area: e.role === "outcome" ? "outcomes" : "process" });
    }
  }
  for (const e of elements) {
    if (e.kind === "system" && !firstSystemNode.has(e.id)) {
      firstSystemNode.set(e.id, alias(e));
      nodes.push({ alias: alias(e), element: e, area: "process" });
    }
  }

  const out: string[] = ["@startuml"];
  for (const s of statements) out.push(`' ${oneLine(s)}`);
  out.push("left to right direction");
  if (model.title) out.push(`title ${oneLine(model.title)}`);
  out.push(...STYLE, "");

  const inArea = (area: Area) => nodes.filter((n) => n.area === area);
  const triggers = inArea("triggers");
  if (triggers.length > 0) {
    out.push('rectangle "Triggers" <<box>> as box_triggers {');
    for (const n of triggers) out.push(`  ${nodeLine(n)}`);
    out.push("}");
  }
  for (const n of inArea("process")) out.push(nodeLine(n));
  const outcomes = inArea("outcomes");
  if (outcomes.length > 0) {
    out.push('rectangle "Outcomes" <<box>> as box_outcomes {');
    for (const n of outcomes) out.push(`  ${nodeLine(n)}`);
    out.push("}");
  }

  out.push("");
  for (const e of elements) {
    if (e.kind !== "command") continue;
    const copy = systemCopyFor.get(e.id);
    if (!copy) continue;
    out.push(`${alias(e)} --> ${copy}`);
    for (const ev of elements) {
      if (ev.kind === "domain_event" && ev.resultsFrom === e.id) out.push(`${copy} --> ${alias(ev)}`);
    }
  }
  for (const l of model.links) {
    const from = byId.get(l.from);
    const to = byId.get(l.to);
    if (from && to) out.push(`${alias(from)} --> ${alias(to)}`);
  }
  for (const e of elements) {
    if (e.kind !== "hot_spot" || !e.attachedTo) continue;
    const target = byId.get(e.attachedTo);
    if (!target) continue;
    const targetAlias = target.kind === "system" ? firstSystemNode.get(target.id)! : alias(target);
    out.push(`${alias(e)} .. ${targetAlias}`);
  }

  out.push("@enduml");
  return out.join("\n");
}

function areaOf(e: Element): Area {
  if (e.role === "trigger") return "triggers";
  if (e.role === "outcome") return "outcomes";
  return "process";
}

function nodeLine(n: Node): string {
  const [stereotype] = KIND_COLORS[n.element.kind];
  const text = label(n.element.label);
  // A System sticky is large: pad it with blank lines and spaces.
  const shown = n.element.kind === "system" ? `\\n   ${text}   \\n\\n` : text;
  return `rectangle "${shown}" <<${stereotype}>> as ${n.alias}`;
}

function label(text: string): string {
  return oneLine(text).replace(/"/g, "'");
}

function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/** File name for the download, from the Title (SPEC §6.7). */
export function pumlFileName(title: string | null): string {
  const slug = (title ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "event-storming"}.puml`;
}
