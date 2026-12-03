# Claude returns the Model as structured data; the backend generates the PlantUML

Claude never writes PlantUML. For each Statement it returns structured data about the Model's Elements and the Links between them, and the backend turns that data into PlantUML the same way every time. We chose this so that colors and styling stay consistent, the PlantUML can never come out broken, and Undo can restore a snapshot of the data, accepting that Claude can only express what the generator supports.

## Considered Options

- **Claude edits the PlantUML source directly**, receiving the current source plus the new Statement and returning a complete new source. This was rejected: styling drifts from one Statement to the next, invalid PlantUML can break the diagram, and Elements are hard to identify reliably when correcting them.
