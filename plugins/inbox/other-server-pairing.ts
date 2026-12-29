import {
  ConnectMachineRedeemError,
  DEFAULT_CONNECT_BASE_URL,
  describeMachineRedeemError,
  redeemMachineCredential,
} from "@bb/connect-client";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  acceptsPairingCode,
  readOtherServerThreads,
  type OtherServer,
} from "./other-servers";

const CREDENTIALS_KEY = "otherServerCredentials";
const credentialsByOriginSchema = z.record(z.string(), z.string().min(1));

type KvStorage = BbPluginApi["storage"]["kv"];

async function readCredentials(
  kv: KvStorage,
): Promise<z.infer<typeof credentialsByOriginSchema>> {
  return credentialsByOriginSchema.parse(
    (await kv.get<unknown>(CREDENTIALS_KEY)) ?? {},
  );
}

export async function withSavedCredentials(
  kv: KvStorage,
  servers: readonly OtherServer[],
): Promise<OtherServer[]> {
  const credentials = await readCredentials(kv);
  return servers.map((server) => {
    if (server.error !== null) return server;
    const machineCredential = credentials[new URL(server.url).origin];
    return machineCredential === undefined
      ? server
      : { ...server, machineCredential };
  });
}

export async function pairOtherServer(
  kv: KvStorage,
  server: OtherServer,
  code: string,
): Promise<{ error: string | null }> {
  if (server.error !== null) return { error: server.error };
  if (!acceptsPairingCode(server)) {
    return { error: "Pairing codes only work for getbb.app servers" };
  }
  let machineCredential: string;
  try {
    const redeemed = await redeemMachineCredential({
      apexUrl: DEFAULT_CONNECT_BASE_URL,
      code: code.trim(),
      deviceName: "bb Inbox",
      kind: "desktop",
    });
    machineCredential = redeemed.credential;
  } catch (error) {
    if (error instanceof ConnectMachineRedeemError) {
      return { error: describeMachineRedeemError(error) };
    }
    throw error;
  }
  const { needsPairingCode } = await readOtherServerThreads(
    { ...server, machineCredential },
    false,
  );
  if (needsPairingCode) {
    return { error: `That code doesn't open ${server.name}` };
  }
  await kv.set(CREDENTIALS_KEY, {
    ...(await readCredentials(kv)),
    [new URL(server.url).origin]: machineCredential,
  });
  return { error: null };
}
