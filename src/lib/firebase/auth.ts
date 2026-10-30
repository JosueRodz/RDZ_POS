import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { getFirebaseApp } from "./config";

export function getAuthInstance() {
  const app = getFirebaseApp();
  return app ? getAuth(app) : null;
}

export async function signInTerminal(email: string, password: string): Promise<User> {
  const auth = getAuthInstance();
  if (!auth) throw new Error("Firebase is not configured on this terminal");
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function signOutTerminal(): Promise<void> {
  const auth = getAuthInstance();
  if (auth) await signOut(auth);
}

export function watchTerminalAuth(cb: (user: User | null) => void): () => void {
  const auth = getAuthInstance();
  if (!auth) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(auth, cb);
}
