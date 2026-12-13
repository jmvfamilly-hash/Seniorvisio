/**
 * Configuration du projet Firebase, à remplir après création du projet
 * (voir README > Configuration Firebase). Ces valeurs ne sont pas secrètes :
 * ce sont des identifiants client publics par conception chez Firebase ; la
 * protection des données se fait via les règles de sécurité Firestore, pas
 * via la confidentialité de ces champs.
 */
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyDdEvxbetU0V6p6QXKPPA6JWS6ZW4WCcEM",
  authDomain: "seniorvisio.firebaseapp.com",
  projectId: "seniorvisio",
  storageBucket: "seniorvisio.firebasestorage.app",
  messagingSenderId: "319467825373",
  appId: "1:319467825373:web:16fb3faba0d9c8dde7d334",
};

/**
 * Identifiant client OAuth pour l'import depuis Google Photos (voir
 * google-photos.js). À remplir une fois, après création dans la Google
 * Cloud Console d'un client OAuth « application Web » avec, comme origine
 * JavaScript autorisée, l'adresse de ce site (ex. https://seniorvisio-test.web.app
 * en validation, puis l'adresse de production). Comme FIREBASE_CONFIG
 * ci-dessus, ce n'est pas une valeur secrète : c'est un identifiant client
 * public par conception chez Google ; tant qu'il est vide, le bouton
 * d'import reste affiché mais explique qu'il n'est pas encore réglé.
 */
const GOOGLE_PHOTOS_CLIENT_ID = "319467825373-hrrq4ogsb5l21h189s5565hgks35s5nk.apps.googleusercontent.com";
