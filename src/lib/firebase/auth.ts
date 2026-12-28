import { getAuth, signInWithCustomToken, signOut, type User } from "firebase/auth";
import { getFirebaseApp } from "./config";

export function getAuthInstance() {
  const app = getFirebaseApp();
  return app ? getAuth(app) : null;
}

/**
 * Paired-terminal sign-in: the Easy2Bill exchange endpoint mints a short-lived
 * Firebase custom token bound to {companyId, locationId, terminalId}. This
 * replaces email/password sign-in entirely (pairing is the only auth path).
 */
export async function signInWithTerminalCustomToken(customToken: string): Promise<User> {
  const auth = getAuthInstance();
  if (!auth) throw new Error("Firebase is not configured on this terminal");
  const cred = await signInWithCustomToken(auth, customToken);
  return cred.user;
}

export async function signOutTerminal(): Promise<void> {
  const auth = getAuthInstance();
  if (auth) await signOut(auth);
}
