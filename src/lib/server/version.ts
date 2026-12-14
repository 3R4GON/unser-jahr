/** Version dieses Builds – kommt aus package.json (gleiche Nummer wie die HA-Integration) */
export const APP = {
	version: __APP_VERSION__,
	/** kurzer Git-Commit, leer wenn unbekannt */
	commit: __APP_COMMIT__,
	built: __APP_BUILT__,
	/** GitHub-Repo für „Was ist neu?“, leer wenn unbekannt */
	repo: __APP_REPO__
} as const;
