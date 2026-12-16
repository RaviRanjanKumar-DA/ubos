import { Readable } from 'stream';

/** A file reply: return one from a handler to stream bytes with their content type and download name. */
export class StreamableFile {
  private readonly stream: Readable;
  constructor(data: Buffer | Uint8Array | Readable, private readonly options: { type?: string; disposition?: string; length?: number } = {}) {
    if (data instanceof Readable) this.stream = data;
    else {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      this.stream = Readable.from([buf]);
      if (this.options.length === undefined) this.options = { ...this.options, length: buf.length };
    }
  }
  getStream() { return this.stream; }
  getHeaders() { return { type: this.options.type ?? 'application/octet-stream', disposition: this.options.disposition, length: this.options.length }; }
}
