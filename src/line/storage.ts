import { FileStorage } from "@evex-dev/linejs/storage";
import { chmodPrivate, ensurePrivateFileParent } from "../secure-fs.js";

export class SecureFileStorage extends FileStorage {
  private readonly filePath: string;

  constructor(path: string) {
    ensurePrivateFileParent(path);
    super(path);
    this.filePath = path;
    chmodPrivate(path);
  }

  override async set(key: string, value: unknown): Promise<void> {
    await super.set(key as never, value as never);
    chmodPrivate(this.filePath);
  }

  override async delete(key: string): Promise<void> {
    await super.delete(key as never);
    chmodPrivate(this.filePath);
  }

  override async clear(): Promise<void> {
    await super.clear();
    chmodPrivate(this.filePath);
  }
}
