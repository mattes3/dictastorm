# The page outlines changed Elements by matching PlantUML's aliases in the SVG

After a Statement, the page outlines the Elements it changed (#5). The `.puml` stays as it is. The generator reports, per View, the aliases it draws each Element with, every copy included. The page names the changed Elements' aliases on the diagram, and the page script finds their groups in PlantUML's SVG by `data-qualified-name`. Inside a box, PlantUML qualifies the name with the box's alias (`box_triggers.e1`), so only the last dot-separated part counts. The outline is CSS only.

We chose this so that the `.puml` stays byte-identical for the same Model: Download and Copy .puml give the modeler's diagram without a trace of the last Statement, the diagram key stays a hash of the Model's drawing, and the generator's tests stay as they are. We accept that the page depends on an attribute of PlantUML's SVG output, which a PlantUML upgrade could change; then the outline goes missing, and nothing else breaks.

## Considered Options

- **Colors or a stereotype for changed Elements in the `.puml`.** This was rejected: the `.puml` would depend on the last Statement as well as the Model, so the same Model would give different files, the download would carry a temporary highlight, and every outline change would need a new render on the PlantUML server.
- **An own id attribute on each Element in the SVG**, e.g. by having PlantUML emit a link or by rewriting the SVG on the server. This was rejected: PlantUML has no plain way to set an attribute on an Element's group, a link would change the `.puml` and make the Element clickable, and rewriting the SVG means parsing PlantUML's output on the server, which depends on its structure even more.
