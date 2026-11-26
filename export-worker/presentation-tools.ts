import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";

import { PdfJobError } from "./contract";

const execute = promisify(execFile);

async function terminateTool(child: ChildProcess): Promise<void> {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") {
      await execute("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 2_000 });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    child.kill("SIGKILL");
  }
}

export function runPresentationTool(
  executable: string, args: readonly string[], directory: string, signal: AbortSignal, maxBytes: number,
): Promise<Buffer> {
  signal.throwIfAborted();
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: directory,
      env: {
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        LANG: "C",
        LC_ALL: "C",
        TMP: directory,
        TEMP: directory,
        TMPDIR: directory,
        XDG_CACHE_HOME: directory,
      },
      windowsHide: true,
      detached: process.platform !== "win32",
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    let total = 0;
    let failure: unknown;
    let cleanup: Promise<void> | undefined;
    const stop = (error: unknown): void => {
      if (cleanup) return;
      failure = error;
      cleanup = terminateTool(child);
    };
    const abort = (): void => stop(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      if (failure) return;
      total += chunk.length;
      if (total > maxBytes) {
        stop(new PdfJobError(413, "SLIDE_IMAGE_TOO_LARGE", "Слишком сложный слайд. Уменьшите размер изображений в презентации."));
      } else {
        chunks.push(chunk);
      }
    });
    child.once("error", () => {
      if (!failure) failure = new PdfJobError(503, "PRESENTATION_CONVERTER_UNAVAILABLE", "Импорт презентаций временно недоступен.");
    });
    child.once("close", (code) => {
      signal.removeEventListener("abort", abort);
      void Promise.resolve(cleanup).then(() => {
        if (failure) reject(failure);
        else if (code !== 0) reject(new PdfJobError(400, "INVALID_PRESENTATION", "Не удалось открыть презентацию. Проверьте файл и загрузите его снова."));
        else resolve(Buffer.concat(chunks, total));
      }, reject);
    });
  });
}
