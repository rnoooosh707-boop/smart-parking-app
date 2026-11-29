import { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  query,
  where,
  onSnapshot,
  doc,
  serverTimestamp,
  runTransaction,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  buildRecommendation,
  formatClassStart,
  formatTimeUntil,
} from './recommendation';
import './App.css';

const spots = [
  'A-01',
  'A-02',
  'A-03',
  'A-04',
  'A-05',
  'A-06',
  'B-01',
  'B-02',
  'B-03',
  'B-04',
];

function App() {
  const [user, setUser] = useState(null);
  const [page, setPage] = useState('home');
  const [loading, setLoading] = useState(true);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('Student');
  const [plate, setPlate] = useState('');

  const [selectedSpot, setSelectedSpot] = useState('');
  const [reservations, setReservations] = useState([]);
  const [classes, setClasses] = useState([]);
  const [allParkingSpaces, setAllParkingSpaces] = useState([]);

  const [subject, setSubject] = useState('');
  const [classTime, setClassTime] = useState('');

  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [contrast, setContrast] = useState(false);
  const [simpleMode, setSimpleMode] = useState(false);
  const [errorCount, setErrorCount] = useState(0);

  // Current time, used to determine the next upcoming class
  const [now, setNow] = useState(() => new Date());

  // Authentication
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setLoading(false);
    });

    return unsubscribe;
  }, []);

  // Save user interaction logs
  async function logEvent(event, details = '') {
    if (!user) return;

    try {
      await addDoc(collection(db, 'interactionLogs'), {
        userId: user.uid,
        event,
        details,
        page,
        timestamp: serverTimestamp(),
      });
    } catch (err) {
      console.error('Could not save interaction log:', err);
    }
  }

  // Handle errors and activate adaptive accessibility
  function handleError(text) {
    setError(text);

    const nextCount = errorCount + 1;
    setErrorCount(nextCount);

    logEvent('Input error', text);

    if (nextCount >= 3 && !simpleMode) {
      setSimpleMode(true);
      setContrast(true);

      logEvent(
        'Adaptive accessibility activated',
        'High contrast and simplified interface activated after repeated errors'
      );
    }
  }

  // Listen to the current user's reservations
  useEffect(() => {
    if (!user) {
      setReservations([]);
      return;
    }

    const q = query(
      collection(db, 'reservations'),
      where('userId', '==', user.uid)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items = snapshot.docs.map((item) => ({
          id: item.id,
          ...item.data(),
        }));

        setReservations(items);

        // Automatically cancel expired reservations
        items.forEach(async (item) => {
          if (
            item.status === 'Reserved' &&
            item.expiresAt &&
            Date.now() > item.expiresAt
          ) {
            try {
              let cancelled = false;

              await runTransaction(db, async (transaction) => {
                const reservationRef = doc(db, 'reservations', item.id);
                const spaceRef = doc(db, 'parkingSpaces', item.spot);

                const reservationSnap = await transaction.get(reservationRef);
                const spaceSnap = await transaction.get(spaceRef);

                if (!reservationSnap.exists()) return;

                const current = reservationSnap.data();

                if (
                  current.status !== 'Reserved' ||
                  !current.expiresAt ||
                  Date.now() <= current.expiresAt
                ) {
                  return;
                }

                transaction.update(reservationRef, {
                  status: 'Automatically Cancelled',
                });

                if (
                  spaceSnap.exists() &&
                  spaceSnap.data().reservationId === item.id
                ) {
                  transaction.delete(spaceRef);
                }

                cancelled = true;
              });

              if (cancelled) {
                await logEvent(
                  'Automatic cancellation',
                  `Reservation ${item.spot} expired without check-in`
                );
              }
            } catch (err) {
              console.error('Automatic cancellation failed:', err);
            }
          }
        });
      },
      (err) => {
        console.error(err);
        setError('Could not load your reservations.');
      }
    );

    return unsubscribe;
  }, [user]);

  // Listen to shared parking spaces
  useEffect(() => {
    if (!user) {
      setAllParkingSpaces([]);
      return;
    }

    const unsubscribe = onSnapshot(
      collection(db, 'parkingSpaces'),
      (snapshot) => {
        setAllParkingSpaces(
          snapshot.docs.map((item) => ({
            id: item.id,
            ...item.data(),
          }))
        );
      },
      (err) => {
        console.error(err);
        setError('Could not load parking availability.');
      }
    );

    return unsubscribe;
  }, [user]);

  // Listen to the current user's classes
  useEffect(() => {
    if (!user) {
      setClasses([]);
      return;
    }

    const q = query(collection(db, 'classes'), where('userId', '==', user.uid));

    return onSnapshot(
      q,
      (snapshot) => {
        setClasses(
          snapshot.docs.map((item) => ({
            id: item.id,
            ...item.data(),
          }))
        );
      },
      (err) => {
        console.error(err);
        setError('Could not load your class schedule.');
      }
    );
  }, [user]);

  // Keep the schedule-based recommendation current while it is on screen
  useEffect(() => {
    if (page !== 'suggestion') return;

    const timer = setInterval(() => setNow(new Date()), 30000);

    return () => clearInterval(timer);
  }, [page]);

  // Detect hesitation on a page
  useEffect(() => {
    if (!user) return;
    if (page === 'home' || page === 'login' || page === 'register') return;

    const currentPage = page;

    const timer = setTimeout(() => {
      logEvent(
        'Hesitation detected',
        `User stayed more than 15 seconds on ${currentPage}`
      );
    }, 15000);

    return () => clearTimeout(timer);
  }, [page, user]);

  // Login and registration
  async function handleAuth(e) {
    e.preventDefault();
    setError('');
    setMessage('');

    try {
      if (page === 'register') {
        const result = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );

        await addDoc(collection(db, 'profiles'), {
          userId: result.user.uid,
          name: name.trim(),
          email: email.trim(),
          role,
          vip: false,
          createdAt: serverTimestamp(),
        });

        setMessage('Your account was created successfully.');
        setPage('home');
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);

        setPage('home');
        setMessage('Welcome back!');
      }
    } catch (err) {
      let friendlyMessage = err.message;

      if (err.code === 'auth/invalid-credential') {
        friendlyMessage = 'Incorrect email or password. Please try again.';
      } else if (err.code === 'auth/email-already-in-use') {
        friendlyMessage = 'This email is already registered.';
      } else if (err.code === 'auth/weak-password') {
        friendlyMessage = 'Password must be at least 6 characters.';
      } else if (err.code === 'auth/invalid-email') {
        friendlyMessage = 'Please enter a valid email address.';
      } else if (err.code === 'auth/too-many-requests') {
        friendlyMessage = 'Too many attempts. Please try again later.';
      }

      handleError(friendlyMessage);
    }
  }

  // Create reservation and lock the parking space
  async function createReservation() {
    setError('');
    setMessage('');

    if (!selectedSpot) {
      handleError('Please select a parking space.');
      return;
    }

    if (!plate.trim()) {
      handleError('Please enter your vehicle plate number.');
      return;
    }

    try {
      const existing = reservations.find(
        (r) => r.status === 'Reserved' || r.status === 'Arrived'
      );

      if (existing) {
        handleError('You already have an active reservation.');
        return;
      }

      const reservationRef = doc(collection(db, 'reservations'));
      const spaceRef = doc(db, 'parkingSpaces', selectedSpot);
      const expiryTime = Date.now() + 30 * 60 * 1000;

      await runTransaction(db, async (transaction) => {
        const spaceSnapshot = await transaction.get(spaceRef);

        if (spaceSnapshot.exists()) {
          throw new Error(
            'This parking space is already reserved. Please choose another space.'
          );
        }

        transaction.set(reservationRef, {
          userId: user.uid,
          email: user.email,
          spot: selectedSpot,
          plate: plate.trim().toUpperCase(),
          status: 'Reserved',
          createdAt: serverTimestamp(),
          expiresAt: expiryTime,
        });

        transaction.set(spaceRef, {
          spot: selectedSpot,
          status: 'Reserved',
          reservationId: reservationRef.id,
          expiresAt: expiryTime,
          updatedAt: serverTimestamp(),
        });
      });

      await logEvent('Reservation created', `Parking space ${selectedSpot}`);

      setMessage(`Your parking space ${selectedSpot} has been reserved.`);
      setPage('confirmed');
    } catch (err) {
      handleError(err.message);
    }
  }

  // Confirm arrival
  async function arrive(item) {
    if (!item) return;

    try {
      await runTransaction(db, async (transaction) => {
        const reservationRef = doc(db, 'reservations', item.id);
        const spaceRef = doc(db, 'parkingSpaces', item.spot);

        const reservationSnapshot = await transaction.get(reservationRef);
        const spaceSnapshot = await transaction.get(spaceRef);

        if (!reservationSnapshot.exists()) {
          throw new Error('Reservation not found.');
        }

        if (reservationSnapshot.data().status !== 'Reserved') {
          throw new Error('This reservation is no longer active.');
        }

        transaction.update(reservationRef, {
          status: 'Arrived',
          arrivedAt: serverTimestamp(),
        });

        if (
          spaceSnapshot.exists() &&
          spaceSnapshot.data().reservationId === item.id
        ) {
          transaction.update(spaceRef, {
            status: 'Arrived',
            updatedAt: serverTimestamp(),
          });
        }
      });

      await logEvent('Arrival confirmed', item.spot);

      setMessage('Arrival confirmed. Your virtual lock is now unlocked.');
      setPage('unlocked');
    } catch (err) {
      handleError(err.message);
    }
  }

  // Cancel reservation and release parking space
  async function cancelReservation(item) {
    try {
      await runTransaction(db, async (transaction) => {
        const reservationRef = doc(db, 'reservations', item.id);
        const spaceRef = doc(db, 'parkingSpaces', item.spot);

        const reservationSnapshot = await transaction.get(reservationRef);
        const spaceSnapshot = await transaction.get(spaceRef);

        if (!reservationSnapshot.exists()) {
          throw new Error('Reservation not found.');
        }

        if (reservationSnapshot.data().status !== 'Reserved') {
          throw new Error('This reservation cannot be cancelled now.');
        }

        transaction.update(reservationRef, {
          status: 'Cancelled',
        });

        if (
          spaceSnapshot.exists() &&
          spaceSnapshot.data().reservationId === item.id
        ) {
          transaction.delete(spaceRef);
        }
      });

      await logEvent('Reservation cancelled', item.spot);

      setMessage('Your reservation has been cancelled.');
      setPage('reservations');
    } catch (err) {
      handleError(err.message);
    }
  }

  // Add class to schedule
  async function addClass() {
    if (!subject.trim() || !classTime) {
      handleError('Please enter the class name and time.');
      return;
    }

    try {
      await addDoc(collection(db, 'classes'), {
        userId: user.uid,
        subject: subject.trim(),
        classTime,
        createdAt: serverTimestamp(),
      });

      await logEvent('Class added', subject.trim());

      setSubject('');
      setClassTime('');
      setPage('schedule');
      setMessage('Class added successfully.');
    } catch (err) {
      handleError('Could not save your class. Please try again.');
    }
  }

  // VIP demo activation
  async function activateVIP() {
    try {
      await addDoc(collection(db, 'vipSubscriptions'), {
        userId: user.uid,
        email: user.email,
        price: 300,
        status: 'Demo Active',
        createdAt: serverTimestamp(),
      });

      await logEvent('VIP demo activated', '300 SAR subscription simulation');

      setMessage('VIP demo subscription activated successfully.');
      setPage('vipSuccess');
    } catch (err) {
      handleError('Could not activate the VIP demo.');
    }
  }

  // Logout
  async function logout() {
    try {
      await logEvent('User logged out', 'Logout successful');
      await signOut(auth);

      setPage('login');
      setReservations([]);
      setAllParkingSpaces([]);
      setClasses([]);
      setError('');
      setMessage('');
    } catch (err) {
      setError('Could not log out. Please try again.');
    }
  }

  // Shared parking availability
  const occupied = allParkingSpaces
    .filter(
      (space) => space.status === 'Reserved' || space.status === 'Arrived'
    )
    .map((space) => space.spot);

  const activeReservation = reservations.find(
    (r) => r.status === 'Reserved' || r.status === 'Arrived'
  );

  // Schedule-based recommendation (updates with classes, availability and time)
  const recommendation = buildRecommendation({
    spots,
    occupied,
    classes,
    now,
  });

  // Navigation and interaction logging
  function go(next) {
    setError('');
    setMessage('');

    if (next !== page) {
      logEvent('Page navigation', `From ${page} to ${next}`);
    }

    if (next === 'suggestion') {
      setNow(new Date());
    }

    setPage(next);
  }

  if (loading) {
    return <div className="loading">Loading Smart Parking...</div>;
  }

  // Authentication screens
  if (!user) {
    return (
      <main className={contrast ? 'app high-contrast' : 'app'}>
        <div className="auth-card">
          <div className="brand-mark">P</div>
          <h1>Smart Parking</h1>
          <p className="muted">Umm Al-Qura University</p>

          <h2>{page === 'register' ? 'Create Account' : 'Welcome Back'}</h2>

          {simpleMode && (
            <div className="adaptive-banner" role="status">
              Simplified mode is active to make tasks easier.
              <button
                type="button"
                onClick={() => {
                  setSimpleMode(false);
                  setContrast(false);
                  setErrorCount(0);
                  setError('');
                }}
              >
                Turn off
              </button>
            </div>
          )}

          <form onSubmit={handleAuth}>
            {page === 'register' && (
              <>
                <label htmlFor="fullName">Full Name</label>
                <input
                  id="fullName"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />

                <label htmlFor="universityRole">University Role</label>
                <select
                  id="universityRole"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                >
                  <option>Student</option>
                  <option>Faculty Member</option>
                </select>
              </>
            )}

            <label htmlFor="email">Email Address</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />

            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength="6"
              autoComplete={
                page === 'register' ? 'new-password' : 'current-password'
              }
            />

            <button className="primary full" type="submit">
              {page === 'register' ? 'Create Account' : 'Login'}
            </button>
          </form>

          {error && (
            <p className="error" role="alert" aria-live="assertive">
              {error}
            </p>
          )}

          {message && (
            <p className="success-text" role="status">
              {message}
            </p>
          )}

          <p className="switch">
            {page === 'register' ? 'Already have an account?' : 'New user?'}

            <button
              className="text-button"
              type="button"
              onClick={() => go(page === 'register' ? 'login' : 'register')}
            >
              {page === 'register' ? 'Login' : 'Register'}
            </button>
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className={contrast ? 'app high-contrast' : 'app'}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark small">P</div>
          <div>
            <strong>Smart Parking</strong>
            <small>Umm Al-Qura University</small>
          </div>
        </div>

        <button className="outline small-btn" onClick={logout}>
          Logout
        </button>
      </header>

      <div className="page-wrap">
        <section className="welcome">
          <div>
            <p className="eyebrow">CAMPUS PARKING</p>
            <h1>Hello, {user.email?.split('@')[0]}</h1>
            <p className="muted">Find and reserve your parking space easily.</p>
          </div>
          <div className="welcome-icon">P</div>
        </section>

        {error && (
          <div className="alert error" role="alert" aria-live="assertive">
            {error}
          </div>
        )}

        {message && (
          <div className="alert success" role="status" aria-live="polite">
            {message}
          </div>
        )}

        {simpleMode && (
          <div className="adaptive-banner" role="status">
            Simplified mode is active to make tasks easier.
            <button
              onClick={() => {
                setSimpleMode(false);
                setContrast(false);
                setErrorCount(0);
                setError('');
              }}
            >
              Turn off
            </button>
          </div>
        )}

        {page === 'home' && (
          <>
            <section className="stats">
              <div className="stat">
                <strong>{spots.length - occupied.length}</strong>
                <span>Available Spaces</span>
              </div>

              <div className="stat">
                <strong>
                  {reservations.filter((r) => r.status === 'Reserved').length}
                </strong>
                <span>My Active Bookings</span>
              </div>
            </section>

            <section className="card">
              <p className="eyebrow">QUICK ACTION</p>
              <h2>Find your parking space</h2>
              <p className="muted">
                Check available spaces and reserve before arriving.
              </p>
              <button className="primary full" onClick={() => go('available')}>
                View Available Parking
              </button>
            </section>

            <div className="grid-actions">
              <button
                className="action-card"
                onClick={() => go('reservations')}
              >
                <span>▣</span>
                <strong>My Reservations</strong>
                <small>View and manage bookings</small>
              </button>

              <button className="action-card" onClick={() => go('schedule')}>
                <span>▦</span>
                <strong>My Schedule</strong>
                <small>Plan your campus day</small>
              </button>

              <button className="action-card" onClick={() => go('vip')}>
                <span>✦</span>
                <strong>VIP Parking</strong>
                <small>Explore VIP access</small>
              </button>

              <button className="action-card" onClick={() => go('suggestion')}>
                <span>✧</span>
                <strong>Smart Suggestion</strong>
                <small>Get a parking suggestion</small>
              </button>
            </div>
          </>
        )}

        {page === 'available' && (
          <section className="card">
            <button className="back" onClick={() => go('home')}>
              ← Back
            </button>

            <p className="eyebrow">PARKING AVAILABILITY</p>
            <h2>Available Parking Spaces</h2>
            <p className="muted">Choose an available space to continue.</p>

            <div className="spot-grid">
              {spots.map((spot) => {
                const unavailable = occupied.includes(spot);

                return (
                  <button
                    key={spot}
                    disabled={unavailable}
                    className={`spot ${unavailable ? 'occupied' : ''}`}
                    onClick={() => {
                      setSelectedSpot(spot);
                      go('details');
                    }}
                  >
                    <span>{unavailable ? '●' : 'P'}</span>
                    {spot}
                    <small>{unavailable ? 'Occupied' : 'Available'}</small>
                  </button>
                );
              })}
            </div>

            <div className="legend">
              <span>● Available</span>
              <span>● Occupied</span>
            </div>
          </section>
        )}

        {page === 'details' && (
          <section className="card form-card">
            <button className="back" onClick={() => go('available')}>
              ← Back
            </button>

            <p className="eyebrow">RESERVATION DETAILS</p>
            <h2>Confirm your parking details</h2>

            <div className="detail-box">
              <span>Selected Space</span>
              <strong>{selectedSpot}</strong>
            </div>

            <label htmlFor="plate">Vehicle License Plate</label>
            <input
              id="plate"
              value={plate}
              onChange={(e) => setPlate(e.target.value)}
              placeholder="e.g. ABC 1234"
            />

            <p className="hint">
              Enter the plate number linked to your reservation.
            </p>

            <button className="primary full" onClick={() => go('review')}>
              Continue
            </button>
          </section>
        )}

        {page === 'review' && (
          <section className="card">
            <button className="back" onClick={() => go('details')}>
              ← Back
            </button>

            <p className="eyebrow">REVIEW & CONFIRM</p>
            <h2>Review your reservation</h2>

            <div className="detail-box">
              <span>Parking Space</span>
              <strong>{selectedSpot}</strong>
            </div>

            <div className="detail-box">
              <span>License Plate</span>
              <strong>{plate.toUpperCase()}</strong>
            </div>

            <div className="notice">
              Please arrive and check in within 30 minutes, or your reservation
              will be automatically cancelled when the app next checks its
              status.
            </div>

            <button className="primary full" onClick={createReservation}>
              Confirm Reservation
            </button>
          </section>
        )}

        {page === 'confirmed' && (
          <section className="card center-card">
            <div className="success-icon">✓</div>
            <p className="eyebrow">BOOKING CONFIRMED</p>
            <h2>Your space is reserved!</h2>
            <h1 className="booking-number">{selectedSpot}</h1>
            <p className="muted">
              Your reservation has been saved to your account.
            </p>

            <button className="primary full" onClick={() => go('reservations')}>
              View My Reservation
            </button>

            <button className="outline full" onClick={() => go('home')}>
              Back to Home
            </button>
          </section>
        )}

        {page === 'reservations' && (
          <section className="card">
            <button className="back" onClick={() => go('home')}>
              ← Back
            </button>

            <p className="eyebrow">MY BOOKINGS</p>
            <h2>My Reservations</h2>

            {reservations.length === 0 && (
              <p className="muted">You have no reservations yet.</p>
            )}

            {reservations.map((item) => (
              <div className="reservation" key={item.id}>
                <div className="reservation-head">
                  <strong>{item.spot}</strong>
                  <span
                    className={`status ${
                      item.status === 'Arrived' ? 'green' : ''
                    }`}
                  >
                    {item.status}
                  </span>
                </div>

                <p>Plate: {item.plate}</p>

                {item.status === 'Reserved' && (
                  <div className="button-row">
                    <button
                      className="primary"
                      onClick={() => {
                        setSelectedSpot(item.spot);
                        go('active');
                      }}
                    >
                      View Details
                    </button>

                    <button
                      className="outline"
                      onClick={() => cancelReservation(item)}
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {item.status === 'Arrived' && (
                  <p className="success-text">
                    Arrival confirmed. Virtual lock unlocked.
                  </p>
                )}
              </div>
            ))}
          </section>
        )}

        {page === 'active' && (
          <section className="card">
            <button className="back" onClick={() => go('reservations')}>
              ← Back
            </button>

            <p className="eyebrow">ACTIVE RESERVATION</p>
            <h2>{activeReservation?.spot || selectedSpot}</h2>

            <p className="muted">
              When you reach the reserved space, confirm your arrival.
            </p>

            {activeReservation && (
              <div className="detail-box">
                <span>Vehicle Plate</span>
                <strong>{activeReservation.plate}</strong>
              </div>
            )}

            <button
              className="primary full"
              disabled={
                !activeReservation || activeReservation.status !== 'Reserved'
              }
              onClick={() => arrive(activeReservation)}
            >
              I Have Arrived
            </button>

            <p className="hint">
              This demo simulates unlocking; it does not control a physical
              parking lock.
            </p>
          </section>
        )}

        {page === 'unlocked' && (
          <section className="card center-card">
            <div className="success-icon">✓</div>
            <h2>Arrival Confirmed</h2>
            <p>Your virtual parking lock is unlocked.</p>
            <p className="muted">
              This is a software simulation, not a physical gate connection.
            </p>

            <button className="primary full" onClick={() => go('home')}>
              Done
            </button>
          </section>
        )}

        {page === 'schedule' && (
          <section className="card">
            <button className="back" onClick={() => go('home')}>
              ← Back
            </button>

            <p className="eyebrow">OPTIONAL PLANNING</p>
            <h2>My Class Schedule</h2>

            <button className="primary" onClick={() => go('addClass')}>
              + Add Class
            </button>

            {classes.length === 0 && (
              <p className="muted">
                No classes added yet. You can add your schedule to help plan
                your day.
              </p>
            )}

            {classes.map((item) => (
              <div className="reservation" key={item.id}>
                <strong>{item.subject}</strong>
                <p>{item.classTime}</p>
              </div>
            ))}
          </section>
        )}

        {page === 'addClass' && (
          <section className="card form-card">
            <button className="back" onClick={() => go('schedule')}>
              ← Back
            </button>

            <h2>Add a Class</h2>

            <label htmlFor="subject">Class Name</label>
            <input
              id="subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. HCI 2011"
            />

            <label htmlFor="classTime">Class Date and Time</label>
            <input
              id="classTime"
              type="datetime-local"
              value={classTime}
              onChange={(e) => setClassTime(e.target.value)}
            />

            <button className="primary full" onClick={addClass}>
              Save Class
            </button>
          </section>
        )}

        {page === 'vip' && (
          <section className="card vip-card">
            <button className="back" onClick={() => go('home')}>
              ← Back
            </button>

            <p className="eyebrow">EXCLUSIVE PARKING</p>
            <h2>VIP Parking</h2>
            <p>
              Explore the VIP parking subscription for eligible university
              users.
            </p>

            <div className="price">
              300 <small>SAR</small>
            </div>

            <ul>
              <li>VIP parking access (demo)</li>
              <li>Easy reservation management</li>
              <li>Dedicated VIP option in the application</li>
            </ul>

            <button
              className="primary full"
              onClick={() => go('vipSubscription')}
            >
              Continue
            </button>

            <p className="hint">
              Subscription activation is a demonstration. No payment is
              collected.
            </p>
          </section>
        )}

        {page === 'vipSubscription' && (
          <section className="card">
            <button className="back" onClick={() => go('vip')}>
              ← Back
            </button>

            <h2>VIP Subscription</h2>

            <div className="detail-box">
              <span>Subscription Price</span>
              <strong>300 SAR</strong>
            </div>

            <div className="notice">
              This prototype simulates activation only. It does not process
              payments.
            </div>

            <button className="primary full" onClick={activateVIP}>
              Activate Demo Subscription
            </button>
          </section>
        )}

        {page === 'vipSuccess' && (
          <section className="card center-card">
            <div className="success-icon">✓</div>
            <h2>VIP Activated</h2>
            <p>Your demo VIP subscription is active.</p>

            <button className="primary full" onClick={() => go('home')}>
              Back to Home
            </button>
          </section>
        )}

        {page === 'suggestion' && (
          <section className="card">
            <button className="back" onClick={() => go('home')}>
              ← Back
            </button>

            <p className="eyebrow">SMART SUGGESTION</p>
            <h2>Recommended Parking</h2>

            <p className="muted">
              {recommendation.mode === 'schedule'
                ? 'Based on your class schedule and live parking availability.'
                : 'Based on the spaces currently available in this prototype.'}
            </p>

            {recommendation.nextClass && (
              <>
                <div className="detail-box class-context">
                  <span>Next Class</span>
                  <strong>{recommendation.nextClass.subject}</strong>
                </div>

                <div className="detail-box class-context">
                  <span>Starts</span>
                  <strong>
                    {formatClassStart(recommendation.nextClass.start)} ·{' '}
                    {formatTimeUntil(recommendation.nextClass.start, now)}
                  </strong>
                </div>
              </>
            )}

            <div className="suggestion-box" aria-live="polite">
              <span>✧</span>
              <div>
                <strong>{recommendation.spot || 'No spaces'}</strong>
                <p>
                  {recommendation.spot
                    ? recommendation.reason
                    : 'All spaces are currently reserved. This updates automatically when a space becomes available.'}
                </p>
              </div>
            </div>

            {recommendation.fallbackMessage && (
              <div className="notice" role="status">
                {recommendation.fallbackMessage}
              </div>
            )}

            {recommendation.spot && recommendation.timingTip && (
              <p className="hint">{recommendation.timingTip}</p>
            )}

            {activeReservation && (
              <p className="hint">
                You already have an active reservation at{' '}
                {activeReservation.spot}.
              </p>
            )}

            <button
              className="primary full"
              disabled={!recommendation.spot}
              onClick={() => {
                const suggested = recommendation.spot;

                if (suggested) {
                  if (recommendation.mode === 'schedule') {
                    logEvent(
                      'Schedule-based recommendation used',
                      `${suggested} for ${recommendation.nextClass.subject}`
                    );
                  }

                  setSelectedSpot(suggested);
                  go('details');
                }
              }}
            >
              Reserve Suggested Space
            </button>

            {recommendation.mode === 'fallback' && classes.length === 0 && (
              <button className="outline full" onClick={() => go('addClass')}>
                Add My Class Schedule
              </button>
            )}
          </section>
        )}
      </div>

      <nav className="bottom-nav" aria-label="Main navigation">
        <button
          className={page === 'home' ? 'selected' : ''}
          onClick={() => go('home')}
          aria-label="Home"
        >
          ⌂<small>Home</small>
        </button>

        <button
          className={page === 'reservations' ? 'selected' : ''}
          onClick={() => go('reservations')}
          aria-label="Bookings"
        >
          ▣<small>Bookings</small>
        </button>

        <button
          className={page === 'schedule' ? 'selected' : ''}
          onClick={() => go('schedule')}
          aria-label="Schedule"
        >
          ▦<small>Schedule</small>
        </button>
      </nav>

      <button
        className="accessibility-toggle"
        onClick={() => {
          const nextContrast = !contrast;
          setContrast(nextContrast);

          logEvent(
            'Contrast preference changed',
            nextContrast ? 'High contrast enabled' : 'High contrast disabled'
          );
        }}
        aria-label="Toggle high contrast"
        aria-pressed={contrast}
        title="Toggle high contrast"
      >
        ◐
      </button>
    </main>
  );
}

export default App;
