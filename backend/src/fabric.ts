import { readFile } from 'node:fs/promises';
import { createPrivateKey } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { connect, signers, type Gateway, type GrpcClient } from '@hyperledger/fabric-gateway';
import { env } from './env.js';

const gateways = new Map<string, Gateway>();
const clients = new Map<string, GrpcClient>();

export function fabricEnabled() {
  return env.FABRIC_ENABLED === 'true';
}

async function getGateway(identityName = 'default') {
  if (!fabricEnabled()) throw new Error('Hyperledger Fabric is disabled');
  const existing = gateways.get(identityName);
  if (existing) return existing;

  const certificatePath = identityName === 'Org1'
    ? env.FABRIC_ORG1_CERT_PATH || env.FABRIC_CERT_PATH
    : identityName === 'Org2'
      ? env.FABRIC_ORG2_CERT_PATH || env.FABRIC_CERT_PATH
      : identityName === 'REGULATOR'
        ? env.FABRIC_REGULATOR_CERT_PATH || env.FABRIC_CERT_PATH
        : env.FABRIC_CERT_PATH;
  const privateKeyPath = identityName === 'Org1'
    ? env.FABRIC_ORG1_PRIVATE_KEY_PATH || env.FABRIC_PRIVATE_KEY_PATH
    : identityName === 'Org2'
      ? env.FABRIC_ORG2_PRIVATE_KEY_PATH || env.FABRIC_PRIVATE_KEY_PATH
      : identityName === 'REGULATOR'
        ? env.FABRIC_REGULATOR_PRIVATE_KEY_PATH || env.FABRIC_PRIVATE_KEY_PATH
        : env.FABRIC_PRIVATE_KEY_PATH;
  if (!env.FABRIC_TLS_CERT_PATH || !certificatePath || !privateKeyPath) {
    throw new Error('Fabric TLS certificate, identity certificate, and private key paths are required');
  }

  const tlsRootCert = await readFile(env.FABRIC_TLS_CERT_PATH);
  const credentials = await readFile(certificatePath);
  const privateKeyPem = await readFile(privateKeyPath);
  const privateKey = createPrivateKey(privateKeyPem);
  const grpcClient = new grpc.Client(
    env.FABRIC_PEER_ENDPOINT,
    grpc.credentials.createSsl(tlsRootCert),
    { 'grpc.ssl_target_name_override': env.FABRIC_PEER_HOST_OVERRIDE },
  );
  clients.set(identityName, grpcClient);
  const mspId = identityName === 'Org1'
    ? 'Org1MSP'
    : identityName === 'Org2'
      ? 'Org2MSP'
      : env.FABRIC_MSP_ID;
  const gateway = connect({
    client: grpcClient,
    identity: { mspId, credentials },
    signer: signers.newPrivateKeySigner(privateKey),
  });
  gateways.set(identityName, gateway);
  return gateway;
}

async function contract(identityName = 'default') {
  const connected = await getGateway(identityName);
  return connected
    .getNetwork(env.FABRIC_CHANNEL_NAME)
    .getContract(env.FABRIC_CHAINCODE_NAME);
}

function decode(result: Uint8Array) {
  return JSON.parse(Buffer.from(result).toString('utf8'));
}

export async function submitFabricTransaction(name: string, identityName = 'default', ...args: string[]) {
  const fabricContract = await contract(identityName);
  const submitted = await fabricContract.submitAsync(name, { arguments: args });
  const transactionId = submitted.getTransactionId();
  let status;
  try {
    status = await submitted.getStatus();
  } catch (cause) {
    throw Object.assign(
      new Error(`Commit status is unknown for Fabric transaction ${transactionId}`),
      { statusCode: 503, transactionId, fabricStatus: 'Pending', cause },
    );
  }
  if (!status.successful) {
    throw Object.assign(
      new Error(`Fabric transaction ${transactionId} failed with status ${status.code}`),
      { statusCode: 502, transactionId, fabricStatus: 'Failed', blockNumber: status.blockNumber.toString() },
    );
  }
  const result = decode(submitted.getResult());
  return {
    ...result,
    transactionId,
    fabricStatus: 'Committed',
    blockNumber: status.blockNumber.toString(),
  };
}

export async function evaluateFabricTransaction(name: string, identityName = 'default', ...args: string[]) {
  const fabricContract = await contract(identityName);
  return decode(await fabricContract.evaluateTransaction(name, ...args));
}

export async function closeFabricGateway() {
  for (const gateway of gateways.values()) gateway.close();
  gateways.clear();
  for (const client of clients.values()) client.close();
  clients.clear();
}
