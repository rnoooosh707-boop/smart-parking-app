import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';

const firebaseConfig = {
  apiKey: 'AIzaSyCJXraUFwPAPlVrVB_8tLQQ8md99f93EX8',
  authDomain: 'uqu-smart-parking.firebaseapp.com',
  projectId: 'uqu-smart-parking',
  storageBucket: 'uqu-smart-parking.firebasestorage.app',
  messagingSenderId: '1005732251162',
  appId: '1:1005732251162:web:658c299674f6de712db3a3',
};

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app);
export const auth = getAuth(app);
