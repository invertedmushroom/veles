export interface ChatAttachment {
  readonly kind: "image" | "pdf" | "text";
  readonly name: string;
  readonly data: string;
}

export const MAX_CHAT_FILES = 3;
export const MAX_CHAT_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_DOCUMENT_CHARS = 24_000;

function encodedSize(data: string): number {
  const encoded = data.slice(data.indexOf(",") + 1);
  const bytes = encoded.length * 0.75 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
  if (bytes > MAX_CHAT_FILE_BYTES) throw new Error("Each attachment must be 2 MiB or smaller.");
  if (!encoded.length || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error("Invalid attachment encoding.");
  return bytes;
}

function attachmentSize(file: ChatAttachment): number {
  if (typeof file?.data !== "string" || typeof file.name !== "string" || !file.name.trim() ||
      file.name.length > 255 || /[\x00-\x1f]/.test(file.name)) throw new Error("Invalid chat attachment.");
  if (file.kind === "text") {
    if (file.data.length > MAX_DOCUMENT_CHARS) throw new Error("Text attachments can contain up to 24,000 characters.");
    return new TextEncoder().encode(file.data).length;
  }
  if (file.kind === "image" && /^data:image\/(?:png|jpeg|webp|gif);base64,/.test(file.data)) return encodedSize(file.data);
  if (file.kind === "pdf" && file.data.startsWith("data:application/pdf;base64,")) return encodedSize(file.data);
  throw new Error("Unsupported chat attachment.");
}

export function validateChatAttachments(value: unknown): readonly ChatAttachment[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_CHAT_FILES) throw new Error("Attach up to three files per message.");
  const size = value.reduce((sum, file) => sum + attachmentSize(file), 0);
  if (size > 4 * 1024 * 1024) throw new Error("Attachments together must fit within 4 MiB.");
  return value;
}

export function archivedAttachments(value: unknown): readonly ChatAttachment[] {
  try { return validateChatAttachments(value); } catch { return []; }
}
