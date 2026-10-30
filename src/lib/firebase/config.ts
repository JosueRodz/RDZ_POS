import { initializeApp, type FirebaseApp } from "firebase/app";

let app: FirebaseApp | null = null;

function readConfig() {
  const env = import.meta.env;
  return {
    apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
    projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
    appId: env.VITE_FIREBASE_APP_ID as string | undefined,
  };
}

export function firebaseConfigured(): boolean {
  return Boolean(readConfig().apiKey && readConfig().projectId);
}

export function getFirebaseApp(): FirebaseApp | null {
  const config = readConfig();
  if (!config.apiKey || !config.projectId) return null;
  if (!app) app = initializeApp(config);
  return app;
}
