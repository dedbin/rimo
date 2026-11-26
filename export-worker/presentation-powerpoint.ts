import { addAbortSignal } from "node:stream";

import { fromBufferPromise } from "yauzl";

import { MAX_PRESENTATION_SLIDES } from "../lib/board/presentations";
import { PdfJobError } from "./contract";

const MAX_POWERPOINT_ENTRIES = 4_000;
const MAX_POWERPOINT_EXPANDED_BYTES = 128 * 1024 * 1024;
const MAX_POWERPOINT_XML_BYTES = 16 * 1024 * 1024;
const PRESENTATION_PART = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";

function invalidPowerPoint(): PdfJobError {
  return new PdfJobError(400, "INVALID_PRESENTATION", "Не удалось прочитать файл PowerPoint. Сохраните презентацию в PDF и загрузите снова.");
}

function decodeXml(bytes: Buffer): string {
  const littleEndian = bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0x3c && bytes[1] === 0;
  const bigEndian = bytes[0] === 0xfe && bytes[1] === 0xff || bytes[0] === 0 && bytes[1] === 0x3c;
  const text = new TextDecoder(littleEndian ? "utf-16le" : bigEndian ? "utf-16be" : "utf-8", { fatal: true }).decode(bytes);
  if (text.includes("\0") || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text)) throw invalidPowerPoint();
  return text;
}

export async function validatePowerPoint(bytes: Buffer, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  try {
    const zip = await fromBufferPromise(bytes, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true, autoClose: false });
    try {
      if (zip.entryCount > MAX_POWERPOINT_ENTRIES) throw invalidPowerPoint();
      const names = new Set<string>();
      let expanded = 0;
      let slides = 0;
      for await (const entry of zip.eachEntry()) {
        signal.throwIfAborted();
        const name = entry.fileName.toLowerCase();
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        const directory = name.endsWith("/");
        const xml = /\.(?:xml|rels)$/.test(name);
        expanded += entry.uncompressedSize;
        if (expanded > MAX_POWERPOINT_EXPANDED_BYTES || names.has(name) || entry.isEncrypted() || !entry.canDecodeFileData() ||
            (mode !== 0 && mode !== (directory ? 0o040000 : 0o100000)) ||
            /(?:^|\/)(?:activex|vbaproject[^/]*)(?:\/|$)/.test(name) ||
            xml && entry.uncompressedSize > MAX_POWERPOINT_XML_BYTES) throw invalidPowerPoint();
        names.add(name);
        if (directory) continue;
        if (/^ppt\/slides\/slide\d+\.xml$/.test(name) && ++slides > MAX_PRESENTATION_SLIDES) {
          throw new PdfJobError(413, "TOO_MANY_SLIDES", `Загрузите презентацию с ${MAX_PRESENTATION_SLIDES} слайдами или меньше.`);
        }

        // Consume entries before conversion so inflated sizes are checked as well as ZIP metadata.
        const chunks: Buffer[] = [];
        const stream = addAbortSignal(signal, await zip.openReadStreamPromise(entry));
        for await (const chunk of stream) if (xml) chunks.push(chunk as Buffer);
        if (!xml) continue;
        const contents = decodeXml(Buffer.concat(chunks));
        if (name === "[content_types].xml" && (!contents.includes(PRESENTATION_PART) || /macroenabled|vbaproject|activex/i.test(contents))) {
          throw invalidPowerPoint();
        }
        // Entity-encoded relationship values are also rejected so conversion receives only internal references.
        if (name.endsWith(".rels") && (/&#|\bTargetMode\s*=\s*["']\s*External/i.test(contents) ||
            /\bTarget\s*=\s*["']\s*(?:[a-z][a-z\d.+-]*:|[/\\]{2})/i.test(contents))) {
          throw new PdfJobError(400, "EXTERNAL_PRESENTATION_LINKS", "В PowerPoint есть внешние ссылки. Сохраните презентацию в PDF и загрузите снова.");
        }
      }
      if (!names.has("[content_types].xml") || !names.has("_rels/.rels") || !names.has("ppt/presentation.xml")) {
        throw invalidPowerPoint();
      }
    } finally { zip.close(); }
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof PdfJobError) throw error;
    throw invalidPowerPoint();
  }
}
