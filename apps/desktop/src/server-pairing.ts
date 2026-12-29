import {
  ConnectMachineRedeemError,
  connectCredentialSchema,
  deriveConnectBaseUrl,
  describeMachineRedeemError,
  redeemMachineCredential,
  type ConnectCredential,
} from "@bb/connect-client";
import {
  pairDevice,
  type DeviceCredentialStore,
  type DeviceFetch,
} from "./device-access.js";
import {
  createOriginCredentialStore,
  type CredentialEncryption,
  type OriginCredentialFs,
  type OriginCredentialStore,
} from "./origin-credential-store.js";

const PAIRED_CONNECT_CREDENTIALS_FILE_NAME = "paired-connect-credentials.bin";

export type PairedConnectCredentialStore =
  OriginCredentialStore<ConnectCredential>;

export type PairServerResult = { ok: true } | { ok: false; message: string };

export function createPairedConnectCredentialStore(args: {
  encryption: CredentialEncryption;
  fs?: OriginCredentialFs;
  userDataPath: string;
}): PairedConnectCredentialStore {
  return createOriginCredentialStore({
    ...args,
    credentialSchema: connectCredentialSchema,
    fileName: PAIRED_CONNECT_CREDENTIALS_FILE_NAME,
  });
}

export async function pairServer(args: {
  code: string;
  connectBaseUrl: string;
  connectStore: PairedConnectCredentialStore;
  deviceStore: DeviceCredentialStore;
  fetchImpl: DeviceFetch;
  label: string;
  serverUrl: string;
}): Promise<PairServerResult> {
  if (deriveConnectBaseUrl(args.serverUrl) !== args.connectBaseUrl) {
    const paired = await pairDevice({
      code: args.code,
      fetchImpl: args.fetchImpl,
      label: args.label,
      origin: args.serverUrl,
      store: args.deviceStore,
    });
    return paired.ok ? { ok: true } : { ok: false, message: paired.message };
  }
  if (!args.connectStore.canPersist()) {
    return {
      ok: false,
      message:
        "This computer's keychain is unavailable, so bb can't keep a sign-in for this server.",
    };
  }
  let credential: ConnectCredential;
  try {
    credential = await redeemMachineCredential(
      {
        apexUrl: args.connectBaseUrl,
        code: args.code,
        deviceName: args.label,
        kind: "desktop",
      },
      (input, init) =>
        args.fetchImpl(
          input instanceof Request ? input.url : input.toString(),
          init,
        ),
    );
  } catch (error) {
    if (error instanceof ConnectMachineRedeemError) {
      return { ok: false, message: describeMachineRedeemError(error) };
    }
    throw error;
  }
  await args.connectStore.write(args.serverUrl, credential);
  return { ok: true };
}
