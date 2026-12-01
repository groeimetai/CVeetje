import { initializeApp, getApps, cert, applicationDefault, App, ServiceAccount } from 'firebase-admin/app';
import { getAuth, Auth } from 'firebase-admin/auth';
import { getFirestore, Firestore } from 'firebase-admin/firestore';
import { getStorage, Storage } from 'firebase-admin/storage';

let adminApp: App;
let adminAuth: Auth;
let adminDb: Firestore;
let adminStorage: Storage;

/**
 * Service-account-key uit env — alleen als fallback voor lokaal/E2E.
 *
 * Op Cloud Run (K_SERVICE gezet) wordt een achtergebleven key bewust genegeerd:
 * daar authenticeert de Admin SDK als de runtime service account (ADC). De
 * JSON-keys worden ingetrokken; een dode key zou elke Admin-call laten falen.
 */
function serviceAccountFromEnv(): ServiceAccount | null {
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY;
  if (!clientEmail || !privateKey) return null;
  if (process.env.K_SERVICE) {
    console.warn(
      '[firebase-admin] FIREBASE_ADMIN_PRIVATE_KEY staat op Cloud Run maar wordt genegeerd; ADC (runtime service account) wordt gebruikt. Haal de env/secret van de service af.'
    );
    return null;
  }
  return {
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    clientEmail,
    privateKey: privateKey.replace(/\\n/g, '\n'),
  };
}

function getAdminApp(): App {
  if (getApps().length === 0) {
    const serviceAccount = serviceAccountFromEnv();
    // Tijdens `next build` (o.a. de Docker-build in Cloud Build) is er geen key en
    // geen metadata-server: ADC zou dan blijven hangen tot de 60s-timeout van de
    // static export (sitemap.xml). Net als vóór ADC direct falen, zodat callers
    // (sitemap, generateStaticParams) hun catch/fallback gebruiken.
    if (
      !serviceAccount &&
      !process.env.K_SERVICE &&
      !process.env.GOOGLE_APPLICATION_CREDENTIALS &&
      process.env.NEXT_PHASE === 'phase-production-build'
    ) {
      throw new Error('[firebase-admin] geen credentials tijdens next build');
    }
    adminApp = initializeApp({
      // Productie: Application Default Credentials (Cloud Run runtime SA).
      // getSignedUrl() tekent dan via de IAM signBlob-API: de runtime SA heeft
      // roles/iam.serviceAccountTokenCreator op zichzelf nodig.
      credential: serviceAccount ? cert(serviceAccount) : applicationDefault(),
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    });
  } else {
    adminApp = getApps()[0];
  }
  return adminApp;
}

export function getAdminAuth(): Auth {
  if (!adminAuth) {
    adminAuth = getAuth(getAdminApp());
  }
  return adminAuth;
}

export function getAdminDb(): Firestore {
  if (!adminDb) {
    adminDb = getFirestore(getAdminApp());
    // Bug-fix: `initializeFirestore(app, { ignoreUndefinedProperties })` van
    // firebase-admin geeft deze optie NIET door aan @google-cloud/firestore —
    // de instelling stond dus nooit aan en writes met optionele `undefined`-
    // velden faalden (dispute-regeneratie, admin-audit-log, ...). settings()
    // werkt wel, maar mag maar één keer en vóór het eerste gebruik. De
    // Firestore-instance is gedeeld per app; een tweede module-instantie die
    // hier komt krijgt een throw → die instance is dan al geconfigureerd.
    try {
      adminDb.settings({ ignoreUndefinedProperties: true });
    } catch {
      /* al geconfigureerd door een eerdere module-instantie */
    }
  }
  return adminDb;
}

export function getAdminStorage(): Storage {
  if (!adminStorage) {
    adminStorage = getStorage(getAdminApp());
  }
  return adminStorage;
}
