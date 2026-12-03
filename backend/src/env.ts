import 'dotenv/config';
import { createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must contain at least 32 characters'),
  BOOTSTRAP_TOKEN: z.string().min(24, 'BOOTSTRAP_TOKEN must contain at least 24 characters'),
  PORT: z.coerce.number().int().positive().default(8000),
  HOST: z.string().default('0.0.0.0'),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
  TRUSTED_PROXIES: z.string().default(''),
  TOKEN_MINUTES: z.coerce.number().int().positive().max(120).default(30),
  GOOGLE_AUTH_ENABLED: z.enum(['true', 'false']).default('false'),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  GOOGLE_REDIRECT_URI: z.string().url().default('http://localhost:3000/api/session/google/callback'),
  FABRIC_ENABLED: z.enum(['true', 'false']).default('false'),
  FABRIC_PEER_ENDPOINT: z.string().default('localhost:7051'),
  FABRIC_PEER_HOST_OVERRIDE: z.string().default('peer0.org1.example.com'),
  FABRIC_TLS_CERT_PATH: z.string().default(''),
  FABRIC_MSP_ID: z.string().default('Org1MSP'),
  FABRIC_CERT_PATH: z.string().default(''),
  FABRIC_PRIVATE_KEY_PATH: z.string().default(''),
  FABRIC_ORG1_CERT_PATH: z.string().default(''),
  FABRIC_ORG1_PRIVATE_KEY_PATH: z.string().default(''),
  FABRIC_ORG2_CERT_PATH: z.string().default(''),
  FABRIC_ORG2_PRIVATE_KEY_PATH: z.string().default(''),
  FABRIC_REGULATOR_CERT_PATH: z.string().default(''),
  FABRIC_REGULATOR_PRIVATE_KEY_PATH: z.string().default(''),
  FABRIC_CHANNEL_NAME: z.string().default('sangamchannel'),
  FABRIC_CHAINCODE_NAME: z.string().default('medicine'),
});

export const env = schema.parse(process.env);

if (env.FABRIC_ENABLED === 'true') {
  const identityPaths = [
    ['default', env.FABRIC_CERT_PATH, env.FABRIC_PRIVATE_KEY_PATH],
    [
      'Org1',
      env.FABRIC_ORG1_CERT_PATH || env.FABRIC_CERT_PATH,
      env.FABRIC_ORG1_PRIVATE_KEY_PATH || env.FABRIC_PRIVATE_KEY_PATH,
    ],
    [
      'Org2',
      env.FABRIC_ORG2_CERT_PATH || env.FABRIC_CERT_PATH,
      env.FABRIC_ORG2_PRIVATE_KEY_PATH || env.FABRIC_PRIVATE_KEY_PATH,
    ],
    [
      'REGULATOR',
      env.FABRIC_REGULATOR_CERT_PATH || env.FABRIC_CERT_PATH,
      env.FABRIC_REGULATOR_PRIVATE_KEY_PATH || env.FABRIC_PRIVATE_KEY_PATH,
    ],
  ] as const;

  if (!env.FABRIC_PEER_ENDPOINT.trim() || !env.FABRIC_PEER_HOST_OVERRIDE.trim()) {
    throw new Error('Fabric peer endpoint and TLS host override are required when Fabric is enabled');
  }
  if (!env.FABRIC_CHANNEL_NAME.trim() || !env.FABRIC_CHAINCODE_NAME.trim() || !env.FABRIC_MSP_ID.trim()) {
    throw new Error('Fabric channel, chaincode, and default MSP ID are required when Fabric is enabled');
  }

  const readCertificate = (path: string, setting: string) => {
    if (!path) throw new Error(`${setting} is required when Fabric is enabled`);
    try {
      accessSync(path, constants.R_OK);
      return new X509Certificate(readFileSync(path));
    } catch {
      throw new Error(`${setting} must refer to a readable PEM certificate`);
    }
  };

  readCertificate(env.FABRIC_TLS_CERT_PATH, 'FABRIC_TLS_CERT_PATH');
  for (const [identityName, certificatePath, privateKeyPath] of identityPaths) {
    if (!certificatePath || !privateKeyPath) {
      throw new Error(`Fabric certificate and private key paths are required for identity ${identityName}`);
    }
    try {
      accessSync(certificatePath, constants.R_OK);
      accessSync(privateKeyPath, constants.R_OK);
      const keyMode = statSync(privateKeyPath).mode;
      if ((keyMode & 0o077) !== 0) {
        throw new Error('private key permissions are too broad');
      }
      const certificate = new X509Certificate(readFileSync(certificatePath));
      const privateKey = createPrivateKey(readFileSync(privateKeyPath));
      const certificateKey = certificate.publicKey.export({ format: 'der', type: 'spki' });
      const privateKeyPublic = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
      if (!certificateKey.equals(privateKeyPublic)) {
        throw new Error('certificate and private key do not match');
      }
    } catch (cause) {
      throw new Error(`Fabric identity ${identityName} has an unreadable, invalid, mismatched, or insecure credential`, { cause });
    }
  }
}
