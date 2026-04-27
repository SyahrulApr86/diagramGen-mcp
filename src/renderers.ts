import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { spawn } from "node:child_process";

export type DiagramFormat = "svg" | "png" | "pdf";
export type MermaidTheme = "default" | "dark" | "forest" | "neutral" | "base";
export type PlantUmlRenderMode = "auto" | "local" | "server";

type RenderResult = {
  engine: "mermaid" | "plantuml";
  format: string;
  outputPath: string;
  copiedPath?: string;
  mimeType: string;
  bytes: number;
  imageBase64?: string;
};

type RenderMermaidOptions = {
  source: string;
  format?: DiagramFormat;
  theme?: MermaidTheme;
  backgroundColor?: string;
  width?: number;
  height?: number;
  outputPath?: string;
  copyTo?: string;
  includeImage?: boolean;
};

type RenderPlantUmlOptions = {
  source: string;
  format?: "svg" | "png" | "txt";
  mode?: PlantUmlRenderMode;
  serverUrl?: string;
  outputPath?: string;
  copyTo?: string;
  includeImage?: boolean;
};

const defaultOutputDir = path.resolve(process.env.DIAGRAMGEN_OUTPUT_DIR ?? "generated-diagrams");
const includeImageMaxBytes = Number.parseInt(process.env.DIAGRAMGEN_INCLUDE_IMAGE_MAX_BYTES ?? "2097152", 10);

export async function renderMermaid(options: RenderMermaidOptions): Promise<RenderResult> {
  const format = options.format ?? "svg";
  const outputPath = resolveOutputPath(options.outputPath, format, "mermaid", options.source);
  const inputDir = await fs.mkdtemp(path.join(os.tmpdir(), "diagramgen-mermaid-"));
  const inputPath = path.join(inputDir, "diagram.mmd");
  const puppeteerConfigPath = process.env.MERMAID_PUPPETEER_CONFIG ?? path.join(inputDir, "puppeteer.json");

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(inputPath, options.source, "utf8");
  if (!process.env.MERMAID_PUPPETEER_CONFIG) {
    await fs.writeFile(puppeteerConfigPath, JSON.stringify(defaultPuppeteerConfig(), null, 2), "utf8");
  }

  try {
    const cliPath = await resolveMermaidCli();
    const args = [
      cliPath,
      "-i",
      inputPath,
      "-o",
      outputPath,
      "-e",
      format,
      "-t",
      options.theme ?? "default",
      "-p",
      puppeteerConfigPath,
    ];

    if (options.backgroundColor) {
      args.push("-b", options.backgroundColor);
    }

    if (options.width) {
      args.push("-w", String(options.width));
    }

    if (options.height) {
      args.push("-H", String(options.height));
    }

    await run(process.execPath, args, { PUPPETEER_DISABLE_HEADLESS_WARNING: "true" });
  } finally {
    await fs.rm(inputDir, { recursive: true, force: true });
  }

  return finalizeResult("mermaid", format, outputPath, options.copyTo, options.includeImage);
}

function defaultPuppeteerConfig(): Record<string, unknown> {
  const config: Record<string, unknown> = {
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  };
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH ?? process.env.CHROME_BIN;
  if (executablePath) {
    config.executablePath = executablePath;
  }

  return config;
}

export async function renderPlantUml(options: RenderPlantUmlOptions): Promise<RenderResult> {
  const format = options.format ?? "svg";
  const source = ensurePlantUmlEnvelope(options.source);
  const outputPath = resolveOutputPath(options.outputPath, format, "plantuml", source);

  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const mode = options.mode ?? "auto";
  if (mode !== "server" && (await commandExists(process.env.PLANTUML_COMMAND ?? "plantuml"))) {
    await renderPlantUmlLocal(source, format, outputPath);
  } else {
    if (mode === "local") {
      throw new Error("PlantUML local renderer requested, but plantuml command was not found.");
    }

    await renderPlantUmlServer(source, format, outputPath, options.serverUrl);
  }

  return finalizeResult("plantuml", format, outputPath, options.copyTo, options.includeImage);
}

export async function copyFileToTarget(sourcePath: string, destination: string): Promise<string> {
  const resolvedSource = path.resolve(sourcePath);
  const stat = await fs.stat(resolvedSource);
  if (!stat.isFile()) {
    throw new Error(`Source is not a file: ${resolvedSource}`);
  }

  const resolvedDestination = await resolveCopyDestination(resolvedSource, destination);
  await fs.mkdir(path.dirname(resolvedDestination), { recursive: true });
  await fs.copyFile(resolvedSource, resolvedDestination);
  return resolvedDestination;
}

async function renderPlantUmlLocal(source: string, format: "svg" | "png" | "txt", outputPath: string): Promise<void> {
  const inputDir = await fs.mkdtemp(path.join(os.tmpdir(), "diagramgen-plantuml-"));
  const inputPath = path.join(inputDir, "diagram.puml");
  const outputDir = path.join(inputDir, "out");
  const plantUmlCommand = process.env.PLANTUML_COMMAND ?? "plantuml";

  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(inputPath, source, "utf8");

  try {
    await run(plantUmlCommand, [`-t${format}`, "-o", outputDir, inputPath]);
    const renderedPath = await findPlantUmlOutput(outputDir);
    await fs.copyFile(renderedPath, outputPath);
  } finally {
    await fs.rm(inputDir, { recursive: true, force: true });
  }
}

async function findPlantUmlOutput(outputDir: string): Promise<string> {
  const files = await fs.readdir(outputDir);
  const rendered = files.find((file) => file.startsWith("diagram."));
  if (!rendered) {
    throw new Error(`PlantUML did not create an output file in ${outputDir}`);
  }

  return path.join(outputDir, rendered);
}

async function renderPlantUmlServer(
  source: string,
  format: "svg" | "png" | "txt",
  outputPath: string,
  serverUrl?: string,
): Promise<void> {
  const baseUrl = normalizePlantUmlServerUrl(serverUrl ?? process.env.PLANTUML_SERVER_URL ?? "https://www.plantuml.com/plantuml");
  const encoded = encodePlantUml(source);
  const response = await fetch(`${baseUrl}/${format}/${encoded}`, {
    headers: { "User-Agent": "diagramgen-mcp/0.1.0" },
  });

  if (!response.ok) {
    throw new Error(`PlantUML server returned ${response.status} ${response.statusText}`);
  }

  const data = Buffer.from(await response.arrayBuffer());
  await fs.writeFile(outputPath, data);
}

async function finalizeResult(
  engine: "mermaid" | "plantuml",
  format: string,
  outputPath: string,
  copyTo?: string,
  includeImage?: boolean,
): Promise<RenderResult> {
  const stat = await fs.stat(outputPath);
  const copiedPath = copyTo ? await copyFileToTarget(outputPath, copyTo) : undefined;
  const result: RenderResult = {
    engine,
    format,
    outputPath,
    copiedPath,
    mimeType: mimeTypeFor(format),
    bytes: stat.size,
  };

  if (includeImage && stat.size <= includeImageMaxBytes && format !== "pdf" && format !== "txt") {
    result.imageBase64 = (await fs.readFile(outputPath)).toString("base64");
  }

  return result;
}

function resolveOutputPath(outputPath: string | undefined, format: string, engine: string, source: string): string {
  if (outputPath) {
    return ensureExtension(path.resolve(outputPath), format);
  }

  const hash = createHash("sha256").update(source).digest("hex").slice(0, 12);
  return path.join(defaultOutputDir, `${engine}-${hash}.${format}`);
}

async function resolveCopyDestination(sourcePath: string, destination: string): Promise<string> {
  const resolved = path.resolve(destination);

  try {
    const stat = await fs.stat(resolved);
    if (stat.isDirectory()) {
      return path.join(resolved, path.basename(sourcePath));
    }
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw error;
    }
  }

  if (destination.endsWith(path.sep) || destination.endsWith("/") || destination.endsWith("\\")) {
    return path.join(resolved, path.basename(sourcePath));
  }

  return ensureExtension(resolved, path.extname(sourcePath).slice(1));
}

function ensureExtension(filePath: string, extension: string): string {
  const normalizedExtension = `.${extension}`;
  if (path.extname(filePath).toLowerCase() === normalizedExtension.toLowerCase()) {
    return filePath;
  }

  return `${filePath}${normalizedExtension}`;
}

async function resolveMermaidCli(): Promise<string> {
  if (process.env.MERMAID_CLI) {
    return process.env.MERMAID_CLI;
  }

  const currentFile = fileURLToPath(import.meta.url);
  const localBin = path.resolve(path.dirname(currentFile), "..", "node_modules", "@mermaid-js", "mermaid-cli", "src", "cli.js");
  try {
    await fs.access(localBin, constants.R_OK);
    return localBin;
  } catch {
    return "mmdc";
  }
}

function ensurePlantUmlEnvelope(source: string): string {
  if (/^\s*@start\w+/im.test(source)) {
    return source;
  }

  return `@startuml\n${source.trim()}\n@enduml\n`;
}

function normalizePlantUmlServerUrl(serverUrl: string): string {
  return serverUrl.replace(/\/+$/, "");
}

function mimeTypeFor(format: string): string {
  switch (format) {
    case "svg":
      return "image/svg+xml";
    case "png":
      return "image/png";
    case "pdf":
      return "application/pdf";
    case "txt":
      return "text/plain";
    default:
      return "application/octet-stream";
  }
}

function encodePlantUml(source: string): string {
  return encodePlantUmlBytes(deflateRawSync(Buffer.from(source, "utf8")));
}

function encodePlantUmlBytes(data: Buffer): string {
  let result = "";
  for (let i = 0; i < data.length; i += 3) {
    const b1 = data[i] ?? 0;
    const b2 = data[i + 1] ?? 0;
    const b3 = data[i + 2] ?? 0;
    result += append3Bytes(b1, b2, b3);
  }

  return result;
}

function append3Bytes(b1: number, b2: number, b3: number): string {
  const c1 = b1 >> 2;
  const c2 = ((b1 & 0x3) << 4) | (b2 >> 4);
  const c3 = ((b2 & 0xf) << 2) | (b3 >> 6);
  const c4 = b3 & 0x3f;
  return encode6Bit(c1 & 0x3f) + encode6Bit(c2 & 0x3f) + encode6Bit(c3 & 0x3f) + encode6Bit(c4 & 0x3f);
}

function encode6Bit(value: number): string {
  if (value < 10) {
    return String.fromCharCode(48 + value);
  }
  if (value < 36) {
    return String.fromCharCode(65 + value - 10);
  }
  if (value < 62) {
    return String.fromCharCode(97 + value - 36);
  }
  return value === 62 ? "-" : "_";
}

async function commandExists(command: string): Promise<boolean> {
  const checkCommand = process.platform === "win32" ? "where" : "which";
  try {
    await run(checkCommand, [command]);
    return true;
  } catch {
    return false;
  }
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      const details = [stderr.trim(), stdout.trim()].filter(Boolean).join("\n");
      reject(new Error(`${command} exited with code ${code}${details ? `\n${details}` : ""}`));
    });
  });
}
