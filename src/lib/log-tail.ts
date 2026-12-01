import fs from "node:fs";

export class LogTail {
  private offset = 0;
  private decoder = new TextDecoder();

  constructor(private path: string) {}

  read(): string {
    let fd: number;
    try {
      fd = fs.openSync(this.path, "r");
    } catch {
      return "";
    }
    try {
      const size = fs.fstatSync(fd).size;
      if (size <= this.offset) return "";
      const buf = Buffer.alloc(size - this.offset);
      fs.readSync(fd, buf, 0, buf.length, this.offset);
      this.offset = size;
      return this.decoder.decode(buf, { stream: true });
    } finally {
      fs.closeSync(fd);
    }
  }
}
