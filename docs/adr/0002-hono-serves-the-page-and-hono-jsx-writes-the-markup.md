# Hono serves the page, and Hono JSX writes its markup

The server uses Hono for its routes, and the page and its HTMX fragments are Hono JSX components rendered on the server. We chose this so that the markup reads as markup, every text is escaped by default instead of by a hand-written helper, and the routes read as one table. We accept one more dependency and a few JSX limits: JSX syntax doesn't allow `::` in an attribute name, so an attribute like `hx-on::before:request` is passed in as an object key with a spread, and raw HTML (the SVG from PlantUML, the styles) has to be marked with `raw()`.

The page stays server-rendered HTML driven by HTMX. Hono JSX runs on the server only; the browser gets no framework.

## Considered Options

- **Template strings with `Bun.serve` routes**, as before. This was rejected: escaping depended on calling a helper at every text, and the markup was hard to read and to change as the page grows (see #1).
- **React rendered on the server**. This was rejected: it is built for components that run in the browser too, which this page doesn't need, and it is much larger than Hono JSX.
