#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  copyFileToTarget,
  renderMermaid,
  renderPlantUml,
  type DiagramFormat,
  type MermaidTheme,
  type PlantUmlRenderMode,
} from "./renderers.js";

const imageFormatSchema = z.enum(["svg", "png", "pdf"]);
const plantUmlFormatSchema = z.enum(["svg", "png", "txt"]);
const mermaidThemeSchema = z.enum(["default", "dark", "forest", "neutral", "base"]);
const plantUmlModeSchema = z.enum(["auto", "local", "server"]);

const commonOutputFields = {
  outputPath: z
    .string()
    .min(1)
    .optional()
    .describe("Optional output file path. Relative paths resolve under DIAGRAMGEN_OUTPUT_DIR or ./generated-diagrams."),
  copyTo: z
    .string()
    .min(1)
    .optional()
    .describe("Optional destination file or directory to copy the rendered image into."),
  includeImage: z
    .boolean()
    .default(false)
    .describe("When true, include a base64 image content part if the output is not too large."),
};

function resultContent(result: Awaited<ReturnType<typeof renderMermaid>> | Awaited<ReturnType<typeof renderPlantUml>>) {
  const text = JSON.stringify(
    {
      engine: result.engine,
      format: result.format,
      outputPath: result.outputPath,
      copiedPath: result.copiedPath,
      mimeType: result.mimeType,
      bytes: result.bytes,
    },
    null,
    2,
  );

  if (!result.imageBase64) {
    return [{ type: "text" as const, text }];
  }

  return [
    { type: "text" as const, text },
    {
      type: "image" as const,
      data: result.imageBase64,
      mimeType: result.mimeType,
    },
  ];
}

const server = new McpServer({
  name: "diagramgen-mcp",
  version: "0.1.0",
});

server.registerTool(
  "render_mermaid",
  {
    title: "Render Mermaid Diagram",
    description: "Render Mermaid syntax to SVG, PNG, or PDF and save it to a file.",
    inputSchema: {
      source: z.string().min(1).describe("Mermaid diagram syntax."),
      format: imageFormatSchema.default("svg").describe("Output format."),
      theme: mermaidThemeSchema.default("default").describe("Mermaid theme."),
      backgroundColor: z.string().min(1).optional().describe("Background color passed to mermaid-cli."),
      width: z.number().int().positive().max(10000).optional().describe("Viewport width for mermaid-cli."),
      height: z.number().int().positive().max(10000).optional().describe("Viewport height for mermaid-cli."),
      ...commonOutputFields,
    },
  },
  async (input) => {
    const result = await renderMermaid({
      source: input.source,
      format: input.format as DiagramFormat,
      theme: input.theme as MermaidTheme,
      backgroundColor: input.backgroundColor,
      width: input.width,
      height: input.height,
      outputPath: input.outputPath,
      copyTo: input.copyTo,
      includeImage: input.includeImage,
    });

    return { content: resultContent(result) };
  },
);

server.registerTool(
  "render_plantuml",
  {
    title: "Render PlantUML Diagram",
    description: "Render PlantUML syntax to SVG, PNG, or TXT and save it to a file.",
    inputSchema: {
      source: z.string().min(1).describe("PlantUML diagram syntax. @startuml/@enduml is added if missing."),
      format: plantUmlFormatSchema.default("svg").describe("Output format."),
      mode: plantUmlModeSchema.default("auto").describe("auto uses local plantuml if available, otherwise PlantUML server."),
      serverUrl: z
        .string()
        .url()
        .optional()
        .describe("Optional PlantUML server base URL. Defaults to PLANTUML_SERVER_URL or https://www.plantuml.com/plantuml."),
      ...commonOutputFields,
    },
  },
  async (input) => {
    const result = await renderPlantUml({
      source: input.source,
      format: input.format as "svg" | "png" | "txt",
      mode: input.mode as PlantUmlRenderMode,
      serverUrl: input.serverUrl,
      outputPath: input.outputPath,
      copyTo: input.copyTo,
      includeImage: input.includeImage,
    });

    return { content: resultContent(result) };
  },
);

server.registerTool(
  "render_diagram",
  {
    title: "Render Diagram",
    description: "Render either Mermaid or PlantUML syntax to an image file.",
    inputSchema: {
      engine: z.enum(["mermaid", "plantuml"]).describe("Diagram engine to use."),
      source: z.string().min(1).describe("Diagram syntax."),
      format: z.enum(["svg", "png", "pdf", "txt"]).default("svg").describe("Output format."),
      outputPath: commonOutputFields.outputPath,
      copyTo: commonOutputFields.copyTo,
      includeImage: commonOutputFields.includeImage,
    },
  },
  async (input) => {
    if (input.engine === "mermaid") {
      if (input.format === "txt") {
        throw new Error("Mermaid supports svg, png, and pdf only.");
      }

      const result = await renderMermaid({
        source: input.source,
        format: input.format as DiagramFormat,
        outputPath: input.outputPath,
        copyTo: input.copyTo,
        includeImage: input.includeImage,
      });

      return { content: resultContent(result) };
    }

    if (input.format === "pdf") {
      throw new Error("PlantUML supports svg, png, and txt only.");
    }

    const result = await renderPlantUml({
      source: input.source,
      format: input.format as "svg" | "png" | "txt",
      outputPath: input.outputPath,
      copyTo: input.copyTo,
      includeImage: input.includeImage,
    });

    return { content: resultContent(result) };
  },
);

server.registerTool(
  "copy_diagram",
  {
    title: "Copy Diagram File",
    description: "Copy a rendered diagram file to a requested destination path or directory.",
    inputSchema: {
      sourcePath: z.string().min(1).describe("Existing rendered diagram path."),
      destination: z.string().min(1).describe("Destination file path or directory."),
    },
  },
  async (input) => {
    const copiedPath = await copyFileToTarget(input.sourcePath, input.destination);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ sourcePath: input.sourcePath, copiedPath }, null, 2),
        },
      ],
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
