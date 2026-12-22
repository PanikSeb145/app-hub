export const DEFAULT_MANIFEST_URL =
  "https://raw.githubusercontent.com/PanikSeb145/app-hub/main/release/manifest.json";

export const MANIFEST_URL_KEY = "app-hub.manifest-url";
export const CHANNEL_KEY = "app-hub.channel";

// Öffentliche Client-ID für den GitHub-Gerätecode-Flow (OAuth Device Flow).
// Ohne eigene OAuth-App wird die öffentliche Client-ID der GitHub CLI genutzt;
// per VITE_GITHUB_CLIENT_ID lässt sich eine eigene OAuth-App (Scope "repo")
// eintragen. Das Client-Secret wird für den Device Flow nicht gebraucht.
export const GITHUB_OAUTH_CLIENT_ID =
  (import.meta.env.VITE_GITHUB_CLIENT_ID as string | undefined)?.trim() ||
  "178c6fc778ccc68e1d6a";
