import * as client from 'openid-client';
import { config } from './config';

let cached: Promise<client.Configuration> | null = null;

export function oidcConfig() {
	if (!config.oidcEnabled) throw new Error('OIDC ist nicht konfiguriert.');
	if (!cached) {
		cached = client
			.discovery(
				new URL(config.oidc.issuer),
				config.oidc.clientId,
				config.oidc.clientSecret || undefined,
				undefined,
				config.oidc.allowHttp ? { execute: [client.allowInsecureRequests] } : undefined
			)
			.catch((e) => {
				cached = null; // nächster Versuch lädt neu
				throw e;
			});
	}
	return cached;
}

export { client };
