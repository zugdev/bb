import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export interface CredentialEncryption {
  decryptString(encrypted: Buffer): string;
  encryptString(plainText: string): Buffer;
  isEncryptionAvailable(): boolean;
}

export interface OriginCredentialFs {
  readFile(path: string): Promise<Buffer>;
  rm(path: string, options: { force: true }): Promise<void>;
  writeFile(path: string, data: Buffer): Promise<void>;
}

export interface OriginCredentialStore<Credential> {
  canPersist(): boolean;
  read(origin: string): Promise<Credential | null>;
  write(origin: string, credential: Credential): Promise<void>;
  remove(origin: string): Promise<void>;
}

const defaultFs: OriginCredentialFs = {
  readFile,
  rm,
  writeFile: (path, data) => writeFile(path, data, { mode: 0o600 }),
};

export function createOriginCredentialStore<Credential>(args: {
  credentialSchema: z.ZodType<Credential>;
  encryption: CredentialEncryption;
  fileName: string;
  fs?: OriginCredentialFs;
  userDataPath: string;
}): OriginCredentialStore<Credential> {
  const fsImpl = args.fs ?? defaultFs;
  const filePath = join(args.userDataPath, args.fileName);
  const fileSchema = z
    .object({ origins: z.record(z.string(), args.credentialSchema) })
    .strict();
  type CredentialsFile = z.infer<typeof fileSchema>;
  let pending: Promise<unknown> = Promise.resolve();

  const readAll = async (): Promise<CredentialsFile> => {
    if (!args.encryption.isEncryptionAvailable()) return { origins: {} };
    let encrypted: Buffer;
    try {
      encrypted = await fsImpl.readFile(filePath);
    } catch {
      return { origins: {} };
    }
    try {
      const parsed = fileSchema.safeParse(
        JSON.parse(args.encryption.decryptString(encrypted)),
      );
      return parsed.success ? parsed.data : { origins: {} };
    } catch {
      return { origins: {} };
    }
  };

  const writeAll = async (file: CredentialsFile): Promise<void> => {
    if (Object.keys(file.origins).length === 0) {
      await fsImpl.rm(filePath, { force: true });
      return;
    }
    await fsImpl.writeFile(
      filePath,
      args.encryption.encryptString(JSON.stringify(file)),
    );
  };

  const serialized = <T>(task: () => Promise<T>): Promise<T> => {
    const next = pending.then(task, task);
    pending = next.catch(() => undefined);
    return next;
  };

  return {
    canPersist() {
      return args.encryption.isEncryptionAvailable();
    },
    read(origin) {
      return serialized(
        async () => (await readAll()).origins[new URL(origin).origin] ?? null,
      );
    },
    write(origin, credential) {
      return serialized(async () => {
        if (!args.encryption.isEncryptionAvailable()) return;
        const file = await readAll();
        await writeAll({
          origins: { ...file.origins, [new URL(origin).origin]: credential },
        });
      });
    },
    remove(origin) {
      return serialized(async () => {
        const file = await readAll();
        const origins = { ...file.origins };
        delete origins[new URL(origin).origin];
        await writeAll({ origins });
      });
    },
  };
}
