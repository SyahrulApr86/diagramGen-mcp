# SKILLS

Dokumen ini adalah index skill lokal untuk workspace `diagramGen-mcp`.

## Available

- `diagram-rendering`
  - Fokus: render diagram melalui MCP server `diagramgen-mcp`.
  - Tools utama: `render_mermaid`, `render_plantuml`, `render_diagram`, `copy_diagram`.
  - Output default: folder `generated-diagrams/`.

## Quick Usage

1. Build server:
   - `npm run build`
2. Jalankan server MCP:
   - `node dist/index.js`
3. Contoh input generic:
   - engine: `mermaid` atau `plantuml`
   - source: syntax diagram
   - format: `svg|png|pdf|txt` (tergantung engine)

## Notes

- Mermaid membutuhkan runtime Chromium yang kompatibel.
- PlantUML akan pakai command lokal `plantuml` jika tersedia, lalu fallback ke server.
