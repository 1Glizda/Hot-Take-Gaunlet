import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MAX_SELFIE_BYTES = 15360; // 15 KB strict cap

export class AvatarStore {
  constructor() {
    this.map = new Map(); // hash -> { bytes: Buffer, mime: string }
  }

  static detectMime(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
    // WebP: RIFF....WEBP
    if (
      buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
      return "image/webp";
    }
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return "image/jpeg";
    }
    return null;
  }

  put(buf) {
    if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_SELFIE_BYTES) {
      return { ok: false, error: `Avatar exceeds ${MAX_SELFIE_BYTES} byte limit` };
    }
    const mime = AvatarStore.detectMime(buf);
    if (!mime) {
      return { ok: false, error: "Unsupported avatar format (WebP or JPEG required)" };
    }
    const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16);
    this.map.set(hash, { bytes: buf, mime });
    return { ok: true, hash, mime, bytes: buf.length };
  }

  get(hash) {
    return this.map.get(hash) || null;
  }

  serialize() {
    const out = {};
    for (const [hash, entry] of this.map.entries()) {
      out[hash] = { mime: entry.mime, b64: entry.bytes.toString("base64") };
    }
    return out;
  }

  restore(obj) {
    if (!obj || typeof obj !== "object") return;
    for (const [hash, entry] of Object.entries(obj)) {
      if (entry?.b64 && entry?.mime) {
        this.map.set(hash, { mime: entry.mime, bytes: Buffer.from(entry.b64, "base64") });
      }
    }
  }
}

export class CheckpointStore {
  constructor(filePath) {
    this.filePath = filePath;
  }

  save(snapshot) {
    if (!this.filePath) return;
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot), "utf8");
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal on read-only paths
    }
  }

  load() {
    if (!this.filePath || !fs.existsSync(this.filePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(this.filePath, "utf8"));
    } catch {
      return null;
    }
  }
}
