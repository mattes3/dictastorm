# The PDF is made on the server, from the stored drawings

A Modeler can export a Model as a PDF with both Views and the processed Statements, to pass on to people who weren't in the Room. We decided where it is made, with what, and how a View fits on a page:

- The server makes it, from the SVGs that are stored as the drawings of the Views ([ADR 0009](0009-views-are-drawn-by-a-projection-of-model-changed.md)). PlantUML is not called. A drawing counts only if it is of the Model as it is now. Otherwise there is no file, and the dialog says why.
- `@cantoo/pdf-lib` with `@pdf-lib/fontkit` writes it, behind the port `PdfWriter`. Our own code reads the SVG and draws each element.
- Each View has a page as large as the View plus a margin. One pixel of the drawing is one point.

Decided in #27.

## Consequences

- The diagrams are vector graphics, and their text can be selected and searched.
- Our code knows only the SVG elements that PlantUML uses for the two Views. With any other, the export fails and names it, so that no part of a diagram goes missing unnoticed. A new version of PlantUML may bring one.
- The fonts are in the repo and in `dist/server.js`, which grows by about 2 MB. A macro puts them there when Bun bundles or loads the code, because Bun's loaders would leave them in files of their own. Liberation Sans has the widths of Helvetica, which the diagrams ask for. DejaVu Sans has what it lacks, such as ↗.
- The library fails to save only the characters that are used, so each PDF has the whole fonts. It is 0.5 to 1 MB large.
- Chinese, Japanese and Korean characters are empty boxes. Fonts for them would be many times larger than Dictastorm.
- A wide View needs large paper or poster printing. A PDF page can't be longer than 14,400 units, so beyond that the page gets a larger unit. Some PDF viewers ignore that and show the page smaller.

## Considered Options

- **The browser's print dialog with a stylesheet.** Rejected: each browser does it differently, Modelers would have to choose the right settings, and not every browser can give each page a size of its own.
- **A headless browser on the server.** Rejected: it would be one more container, or hundreds of megabytes in this one.
- **PlantUML's own PDF output.** Rejected: it needs more libraries on the PlantUML server, draws everything again, and gives no page for the Statements.
- **`pdfkit`.** Rejected: once bundled, it looks for a file on disk that isn't there, and `dist/server.js` has to work alone.
- **Scaling a View down to A4, or splitting it across pages.** Rejected: the labels of a long time line would be too small to read, and a split one has to be glued together. Whoever prints it can still choose either.
