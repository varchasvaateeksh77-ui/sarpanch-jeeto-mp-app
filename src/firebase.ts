import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const LIVE_WEB_AUTH_URL =
  'https://ais-pre-sj2p62ir3vqh6qrbvhzs6w-701800866090.asia-southeast1.run.app';

export function isAndroidStandaloneApkWebView(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.hostname === 'appassets.androidplatform.net' ||
    Boolean((window as unknown as { AndroidEciBridge?: unknown }).AndroidEciBridge)
  );
}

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

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  assignedPanchayatId: string;
  assignedPanchayatName: string;
  role: 'candidate' | 'worker';
}

export interface FirestoreCampaignSyncPayload {
  panchayatId: string;
  panchayatName: string;
  district: string;
  tehsil: string;
  isLockedToPanchayat: boolean;
  version: number;
  leaningMap: Record<string, string>;
  turnoutMap: Record<string, boolean>;
  contactMap: Record<string, string>;
  casteMap: Record<string, string>;
}

function clampStringMap(
  input: Record<string, string>,
  maxEntries: number
): Record<string, string> {
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(input)) {
    if (count >= maxEntries) break;
    if (k && typeof v === 'string' && v.trim()) {
      out[k.slice(0, 120)] = v.slice(0, 120);
      count += 1;
    }
  }
  return out;
}

function clampBoolMap(
  input: Record<string, boolean>,
  maxEntries: number
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(input)) {
    if (count >= maxEntries) break;
    if (k && typeof v === 'boolean') {
      out[k.slice(0, 120)] = v;
      count += 1;
    }
  }
  return out;
}

export async function fetchUserProfileFromFirestore(
  uid: string
): Promise<UserProfileRecord | null> {
  if (!uid) return null;
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid,
      displayName: String(data.displayName || 'सरपंच उम्मीदवार').slice(0, 50),
      email: String(data.email || '').slice(0, 160),
      assignedPanchayatId: String(
        data.assignedPanchayatId || 'bhopal/berasia/sooraj-pura'
      ).slice(0, 120),
      assignedPanchayatName: String(
        data.assignedPanchayatName || 'सूरज पुरा (बैरसिया AC #149)'
      ).slice(0, 120),
      role: data.role === 'worker' ? 'worker' : 'candidate',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }
}

export async function signInWithGoogleAndInitProfile(
  currentPanchayatId: string,
  currentPanchayatName: string
): Promise<{ user: User; profile: UserProfileRecord }> {
  if (isAndroidStandaloneApkWebView()) {
    throw new Error(
      'Google सुरक्षा नीति के कारण Android APK WebView में सीधे Google लॉगिन ब्लॉक होता है — क्लाउड सिंक के लिए Chrome ब्राउज़र में वेब ऐप खोलकर लॉगिन करें (ऑफ़लाइन APK बिना लॉगिन के पूरा काम करता है)।'
    );
  }

  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  // Matches firestore.rules strictly: displayName <= 50, email <= 160, panchayatId 3..120
  const safeDisplayName = (user.displayName || 'सरपंच उम्मीदवार')
    .trim()
    .slice(0, 50);
  const safeEmail = (user.email || 'user@example.com').trim().slice(0, 160);
  const safeGpId = (
    currentPanchayatId && currentPanchayatId.length >= 3
      ? currentPanchayatId
      : 'bhopal/berasia/sooraj-pura'
  ).slice(0, 120);
  const safeGpName = (
    currentPanchayatName || 'सूरज पुरा (बैरसिया AC #149)'
  ).slice(0, 120);

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      return {
        user,
        profile: {
          uid: user.uid,
          displayName: String(data.displayName || safeDisplayName).slice(0, 50),
          email: String(data.email || safeEmail).slice(0, 160),
          assignedPanchayatId: String(data.assignedPanchayatId || safeGpId),
          assignedPanchayatName: String(
            data.assignedPanchayatName || safeGpName
          ),
          role: data.role === 'worker' ? 'worker' : 'candidate',
        },
      };
    }

    await setDoc(userRef, {
      uid: user.uid,
      displayName: safeDisplayName,
      email: safeEmail,
      assignedPanchayatId: safeGpId,
      assignedPanchayatName: safeGpName,
      role: 'candidate',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      user,
      profile: {
        uid: user.uid,
        displayName: safeDisplayName,
        email: safeEmail,
        assignedPanchayatId: safeGpId,
        assignedPanchayatName: safeGpName,
        role: 'candidate',
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export async function loadClientCampaignFromFirestore(
  uid: string
): Promise<FirestoreCampaignSyncPayload | null> {
  if (!uid) return null;
  const campPath = `campaigns/${uid}`;
  const campRef = doc(db, 'campaigns', uid);
  try {
    const snap = await getDoc(campRef);
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      panchayatId: String(d.panchayatId || 'bhopal/berasia/sooraj-pura'),
      panchayatName: String(d.panchayatName || 'सूरज पुरा'),
      district: String(d.district || 'भोपाल'),
      tehsil: String(d.tehsil || 'बैरसिया जनपद (AC #149)'),
      isLockedToPanchayat: Boolean(d.isLockedToPanchayat),
      version: typeof d.version === 'number' && d.version >= 1 ? d.version : 1,
      leaningMap:
        d.leaningMap && typeof d.leaningMap === 'object'
          ? (d.leaningMap as Record<string, string>)
          : {},
      turnoutMap:
        d.turnoutMap && typeof d.turnoutMap === 'object'
          ? (d.turnoutMap as Record<string, boolean>)
          : {},
      contactMap:
        d.contactMap && typeof d.contactMap === 'object'
          ? (d.contactMap as Record<string, string>)
          : {},
      casteMap:
        d.casteMap && typeof d.casteMap === 'object'
          ? (d.casteMap as Record<string, string>)
          : {},
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, campPath);
  }
}

export async function saveClientCampaignToFirestore(
  uid: string,
  payload: FirestoreCampaignSyncPayload
): Promise<void> {
  if (!uid) return;
  const campPath = `campaigns/${uid}`;
  const campRef = doc(db, 'campaigns', uid);
  const safePayload = {
    panchayatId: (
      payload.panchayatId && payload.panchayatId.length >= 3
        ? payload.panchayatId
        : 'bhopal/berasia/sooraj-pura'
    ).slice(0, 120),
    panchayatName: (payload.panchayatName || 'सूरज पुरा').slice(0, 120),
    district: (payload.district || 'भोपाल').slice(0, 120),
    tehsil: (payload.tehsil || 'बैरसिया जनपद (AC #149)').slice(0, 120),
    isLockedToPanchayat: Boolean(payload.isLockedToPanchayat),
    version: Math.max(1, Math.min(10000000, Math.floor(payload.version || 1))),
    leaningMap: clampStringMap(payload.leaningMap, 10000),
    turnoutMap: clampBoolMap(payload.turnoutMap, 10000),
    contactMap: clampStringMap(payload.contactMap, 5000),
    casteMap: clampStringMap(payload.casteMap, 5000),
  };

  try {
    const snap = await getDoc(campRef);
    if (snap.exists()) {
      await updateDoc(campRef, {
        ...safePayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(campRef, {
        ownerId: uid,
        ...safePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, campPath);
  }
}

export async function lockUserToPanchayatInFirestore(
  uid: string,
  panchayatId: string,
  panchayatName: string
): Promise<void> {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    await updateDoc(userRef, {
      assignedPanchayatId: panchayatId.slice(0, 120),
      assignedPanchayatName: panchayatName.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }
}

export async function clearFirestoreTestRunsForCurrentUser(): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const campPath = `campaigns/${currentUser.uid}`;
  const campRef = doc(db, 'campaigns', currentUser.uid);
  try {
    const snap = await getDoc(campRef);
    if (snap.exists()) {
      await deleteDoc(campRef);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, campPath);
  }
}

export { onAuthStateChanged, signOut };
export type { User };
