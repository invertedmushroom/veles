import { useRef, useState } from "react";
import { MAX_CHAT_FILE_BYTES, MAX_CHAT_FILES, validateChatAttachments, type ChatAttachment } from "../protocol/chat-attachments.ts";

const accept = "image/png,image/jpeg,image/webp,image/gif,application/pdf,text/*,.md,.csv,.json,.log";

async function resizeScreenshot(file: File): Promise<string> {
  if (file.size > 24 * 1024 * 1024 || file.type === "image/gif") throw new Error("Choose a smaller image. Screenshots can be up to 24 MiB and GIFs up to 2 MiB.");
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not resize the screenshot.");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.72);
  } finally { image.close(); }
}

async function readAttachment(file: File): Promise<ChatAttachment> {
  const image = /^image\/(png|jpeg|webp|gif)$/.test(file.type);
  if (image && file.size > MAX_CHAT_FILE_BYTES) return { kind: "image", name: file.name, data: await resizeScreenshot(file) };
  if (file.size > MAX_CHAT_FILE_BYTES) throw new Error(`${file.name} exceeds 2 MiB.`);
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (image || pdf) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
      reader.readAsDataURL(pdf ? file.slice(0, file.size, "application/pdf") : file);
    });
    return { kind: pdf ? "pdf" : "image", name: file.name, data };
  }
  if (!file.type.startsWith("text/") && !/\.(?:txt|md|csv|tsv|json|log|html|css|js|ts|xml|ya?ml)$/i.test(file.name)) {
    throw new Error("Choose a PNG, JPEG, WebP, GIF, PDF, or text document.");
  }
  return { kind: "text", name: file.name, data: new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()) };
}

interface ComposerProps {
  prompt: string;
  observer: boolean;
  busy: boolean;
  stopping: boolean;
  onChange: (value: string) => void;
  onStop: () => void;
  onSend: (attachments: readonly ChatAttachment[]) => Promise<boolean>;
}

export function ChatComposer({ prompt, observer, busy, stopping, onChange, onStop, onSend }: ComposerProps) {
  const picker = useRef<HTMLInputElement>(null);
  const locked = useRef(false);
  const [reading, setReading] = useState(false);
  const [files, setFiles] = useState<readonly ChatAttachment[]>([]);
  const [error, setError] = useState("");

  const attach = async (incoming: File[]) => {
    if (observer || busy || locked.current || !incoming.length) return;
    locked.current = true;
    setReading(true);
    setError("");
    try {
      if (files.length + incoming.length > MAX_CHAT_FILES) throw new Error("Attach up to three files per message.");
      const additions = await Promise.all(incoming.map(readAttachment));
      setFiles(validateChatAttachments([...files, ...additions]));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not read the file."); }
    finally { locked.current = false; setReading(false); }
  };
  const send = async () => {
    if (locked.current || busy || observer || (!files.length && !prompt.trim())) return;
    locked.current = true;
    setFiles([]);
    setError("");
    try { if (!await onSend(files)) setFiles(files); }
    finally { locked.current = false; }
  };
  return <div onDragOver={ev => { if (ev.dataTransfer.types.includes("Files")) ev.preventDefault(); }}
    onDrop={ev => { if (ev.dataTransfer.files.length) { ev.preventDefault(); void attach(Array.from(ev.dataTransfer.files)); } }}>
    {files.length > 0 && <div className="chat-attachments" aria-label="Message attachments">{files.map((file, i) =>
      <button type="button" className="wb-btn" key={i} disabled={reading || busy} aria-label={`Remove ${file.name}`}
        onClick={() => setFiles(current => current.filter((_, n) => n !== i))}>{file.name} ×</button>)}</div>}
    {error && <div role="alert" className="editor-error-bar">{error}</div>}
    <form className="prompt-bar" onSubmit={ev => { ev.preventDefault(); void send(); }}>
      <input hidden ref={picker} type="file" multiple accept={accept} aria-label="Chat attachments" onChange={ev => {
        const chosen = Array.from(ev.currentTarget.files ?? []); ev.currentTarget.value = ""; void attach(chosen);
      }} />
      <button type="button" className="wb-btn" aria-label="Attach files" title="Attach screenshots, PDFs, or text" disabled={observer || busy || reading}
        onClick={() => picker.current?.click()}>{reading ? "…" : "Attach"}</button>
      <input type="text" aria-label="Message Veles" value={prompt} disabled={observer} onChange={ev => onChange(ev.target.value)}
        onPaste={ev => { const pasted = Array.from(ev.clipboardData.files); if (pasted.length) { ev.preventDefault(); void attach(pasted); } }}
        placeholder={observer ? "Read-only observer tab (locked by leader)" : "Ask Veles…"} />
      {busy ? <button type="button" className="wb-btn stop-button" disabled={observer || stopping} onClick={onStop}>{stopping ? "Stopping…" : "Stop"}</button> :
        <button type="submit" className="wb-btn" disabled={observer || reading || (!prompt.trim() && !files.length)}>Run Prompt</button>}
    </form>
  </div>;
}
