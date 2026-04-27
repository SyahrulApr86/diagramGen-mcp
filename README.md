# diagramgen-mcp

MCP server for rendering Mermaid and PlantUML syntax to local image files.

## Tools

- `render_mermaid`: render Mermaid to `svg`, `png`, or `pdf`.
- `render_plantuml`: render PlantUML to `svg`, `png`, or `txt`.
- `render_diagram`: generic wrapper for Mermaid or PlantUML.
- `copy_diagram`: copy an existing rendered image to another path or directory.

Each render tool returns JSON with `outputPath`, `copiedPath`, `mimeType`, and byte size. Set `includeImage: true` only when the MCP client should receive the image payload directly.

## Install

```bash
npm install
npm run build
```

## MCP config

```json
{
  "mcpServers": {
    "diagramgen": {
      "command": "node",
      "args": ["/home/rules/dev/diagramGen-mcp/dist/index.js"],
      "env": {
        "DIAGRAMGEN_OUTPUT_DIR": "/home/rules/dev/diagramGen-mcp/generated-diagrams"
      }
    }
  }
}
```

## Renderer notes

Mermaid uses `@mermaid-js/mermaid-cli`. If Chromium is not auto-installed, set `PUPPETEER_EXECUTABLE_PATH` or `MERMAID_CLI`.

PlantUML uses local `plantuml` when available. If not available, it falls back to a PlantUML server. Override with:

```bash
PLANTUML_SERVER_URL=https://www.plantuml.com/plantuml
PLANTUML_COMMAND=plantuml
```

If diagrams contain private data, install a local `plantuml` command or point `PLANTUML_SERVER_URL` to an internal PlantUML server. The public fallback sends PlantUML source to that server.

## Example tool input

```json
{
  "engine": "mermaid",
  "source": "flowchart TD\\nA[AI] --> B[render_diagram]\\nB --> C[diagram.svg]",
  "format": "svg",
  "copyTo": "/tmp/diagram.svg"
}
```
