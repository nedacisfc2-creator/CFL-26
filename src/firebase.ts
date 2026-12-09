import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const ADMIN_BOOTSTRAP_EMAIL = 'ciamisfutsalleague@gmail.com';
export const DEFAULT_FIRESTORE_DATABASE_ID =
  'ai-studio-futsalproyouthan-b9a4db78-4b16-4453-b203-07b64d5448f3';

const app = initializeApp(firebaseConfig);
const configuredDatabaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  DEFAULT_FIRESTORE_DATABASE_ID;
export const db = getFirestore(app, configuredDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

export interface DriveAuthProfile {
  email: string;
  displayName: string;
  accountType: 'admin' | 'linked';
}

// Strict in-memory token cache (never stored in localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveProfile: DriveAuthProfile | null = null;
const driveListeners = new Set<() => void>();

function notifyDriveListeners(): void {
  for (const listener of driveListeners) {
    listener();
  }
}

export function subscribeDriveAuthChange(listener: () => void): () => void {
  driveListeners.add(listener);
  return () => {
    driveListeners.delete(listener);
  };
}

export function getInMemoryDriveToken(): string | null {
  return cachedDriveAccessToken;
}

export function getInMemoryDriveProfile(): DriveAuthProfile | null {
  return cachedDriveProfile;
}

export function clearInMemoryDriveSession(): void {
  cachedDriveAccessToken = null;
  cachedDriveProfile = null;
  notifyDriveListeners();
}

export function setInMemoryDriveSession(token: string, profile: DriveAuthProfile): void {
  cachedDriveAccessToken = token;
  cachedDriveProfile = profile;
  notifyDriveListeners();
}

// Clear cached Drive token whenever the primary Firebase Auth user signs out
auth.onAuthStateChanged((user) => {
  if (!user && cachedDriveProfile?.accountType === 'admin') {
    clearInMemoryDriveSession();
  }
});

function buildDriveGoogleProvider(forceSelectAccount = true): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  if (forceSelectAccount) {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  return provider;
}

export async function signInWithGooglePopup(): Promise<User> {
  const provider = buildDriveGoogleProvider(true);
  const cred = await signInWithPopup(auth, provider);
  const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
  const email = cred.user.email?.trim() || '';
  if (oauthCred?.accessToken && email) {
    const isAdminEmail = email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL;
    setInMemoryDriveSession(oauthCred.accessToken, {
      email,
      displayName: cred.user.displayName || email,
      accountType: isAdminEmail ? 'admin' : 'linked',
    });
  }
  return cred.user;
}

export async function signInForDriveAccess(options?: {
  linkAlternativeAccount?: boolean;
}): Promise<{ token: string; profile: DriveAuthProfile }> {
  const linkAlt = Boolean(options?.linkAlternativeAccount);
  const provider = buildDriveGoogleProvider(true);

  // If primary admin is already signed in for Firestore and wants to link a different Google Drive account,
  // use a dedicated secondary in-memory auth instance so primary Firestore admin session stays intact.
  if (linkAlt && auth.currentUser) {
    const { getApps, initializeApp: initSecondaryApp } = await import('firebase/app');
    const {
      getAuth: getSecondaryAuth,
      inMemoryPersistence,
      setPersistence,
      signInWithPopup: secondaryPopup,
      signOut: secondarySignOut,
    } = await import('firebase/auth');

    const secondaryApp =
      getApps().find((a) => a.name === 'cfl-drive-linker') ||
      initSecondaryApp(firebaseConfig, 'cfl-drive-linker');
    const secondaryAuth = getSecondaryAuth(secondaryApp);
    await setPersistence(secondaryAuth, inMemoryPersistence);

    const cred = await secondaryPopup(secondaryAuth, provider);
    const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
    if (!oauthCred?.accessToken) {
      throw new Error('Token akses Google Drive tidak diperoleh. Pastikan izin Google Drive disetujui.');
    }
    const email = cred.user.email?.trim() || 'Akun Google Tertaut';
    const profile: DriveAuthProfile = {
      email,
      displayName: cred.user.displayName || email,
      accountType: email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL ? 'admin' : 'linked',
    };
    setInMemoryDriveSession(oauthCred.accessToken, profile);
    // Secondary auth is only needed for the OAuth credential popup
    void secondarySignOut(secondaryAuth).catch(() => {});
    return { token: oauthCred.accessToken, profile };
  }

  const cred = await signInWithPopup(auth, provider);
  const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
  if (!oauthCred?.accessToken) {
    throw new Error('Token akses Google Drive tidak diperoleh. Pastikan izin Google Drive disetujui.');
  }
  const email = cred.user.email?.trim() || 'Akun Google';
  const isAdminEmail = email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL;
  const profile: DriveAuthProfile = {
    email,
    displayName: cred.user.displayName || email,
    accountType: !linkAlt && isAdminEmail ? 'admin' : isAdminEmail ? 'admin' : 'linked',
  };
  setInMemoryDriveSession(oauthCred.accessToken, profile);
  return { token: oauthCred.accessToken, profile };
}

export async function signOutFirebase(): Promise<void> {
  clearInMemoryDriveSession();
  await signOut(auth);
}
