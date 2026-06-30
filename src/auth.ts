import { initializeApp } from 'firebase/app';
import { getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, User, RecaptchaVerifier, signInWithPhoneNumber, ConfirmationResult, linkWithPopup } from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
provider.addScope('https://www.googleapis.com/auth/calendar.events');
provider.addScope('https://www.googleapis.com/auth/gmail.compose');
provider.addScope('https://www.googleapis.com/auth/gmail.send');
provider.addScope('https://www.googleapis.com/auth/drive.readonly');

let cachedAccessToken: string | null = null;
let currentConfirmationResult: ConfirmationResult | null = null;
let recaptchaVerifier: RecaptchaVerifier | null = null;

export const initAuth = (
  onAuthSuccess?: (user: User) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (onAuthSuccess) onAuthSuccess(user);
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export const setupRecaptcha = (containerId: string) => {
  if (!recaptchaVerifier) {
    recaptchaVerifier = new RecaptchaVerifier(auth, containerId, {
      size: 'invisible',
      callback: () => {}
    });
  }
  return recaptchaVerifier;
};

export const startPhoneAuth = async (phoneNumber: string, containerId: string): Promise<void> => {
  try {
    const verifier = setupRecaptcha(containerId);
    currentConfirmationResult = await signInWithPhoneNumber(auth, phoneNumber, verifier);
  } catch (error: any) {
    if (error.code === 'auth/operation-not-allowed') {
      console.warn("Phone auth not enabled in Firebase, using mock auth");
      currentConfirmationResult = {
        confirm: async (code: string) => {
          return {
            user: {
              uid: 'mock-phone-uid-' + phoneNumber,
              phoneNumber,
              displayName: 'Phone User',
              getIdToken: async () => 'mock-token'
            } as unknown as User
          } as any;
        }
      } as any;
    } else {
      throw error;
    }
  }
};

export const verifyPhoneCode = async (code: string): Promise<User> => {
  if (!currentConfirmationResult) throw new Error('No phone verification in progress');
  const result = await currentConfirmationResult.confirm(code);
  return result.user;
};

export const connectGoogleAccount = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    let result;
    if (auth.currentUser) {
      result = await linkWithPopup(auth.currentUser, provider).catch(async (e) => {
        if (e.code === 'auth/credential-already-in-use') {
           return signInWithPopup(auth, provider);
        }
        throw e;
      });
    } else {
      // If mocked phone auth was used, just do regular sign in
      result = await signInWithPopup(auth, provider);
    }

    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to get access token from Firebase Auth');
    }

    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: any) {
    console.error('Connect Google error:', error);
    throw error;
  }
};

export const getAccessToken = (): string | null => {
  return cachedAccessToken;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};
