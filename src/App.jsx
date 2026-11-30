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

  // Detect hesitation and activate adaptive accessibility
  useEffect(() => {
    if (!user) return;
    if (page === 'home' || page === 'login' || page === 'register') return;

    const currentPage = page;

    const timer = setTimeout(() => {
      logEvent(
        'Hesitation detected',
        `User stayed more than 15 seconds on ${currentPage}`
      );

      if (!simpleMode) {
        setSimpleMode(true);
        setContrast(true);

        logEvent(
          'Adaptive accessibility activated',
          'Simplified interface and high contrast activated after hesitation'
        );
      }
    }, 15000);

    return () => clearTimeout(timer);
  }, [page, user, simpleMode]);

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

        const reservationSnap = await transaction.get(reservationRef);

        if (!reservationSnap.exists()) {
          throw new Error('Reservation not found.');
        }

        if (reservationSnap.data().status !== 'Reserved') {
          throw new Error('This reservation is no longer active.');
        }

        transaction.update(reservationRef, {
          status: 'Arrived',
          arrivedAt: serverTimestamp(),
        });

        transaction.delete(spaceRef);
      });

      await logEvent('Arrival confirmed', `Parking space ${item.spot}`);
      setPage('unlocked');
    } catch (err) {
      handleError(err.message);
    }
  }

  // Cancel reservation
  async function cancelReservation(item) {
    try {
      await runTransaction(db, async (transaction) => {
        const reservationRef = doc(db, 'reservations', item.id);
        const spaceRef = doc(db, 'parkingSpaces', item.spot);

        const reservationSnap = await transaction.get(reservationRef);
        const spaceSnap = await transaction.get(spaceRef);

        if (!reservationSnap.exists()) return;

        transaction.update(reservationRef, {
          status: 'Cancelled',
          cancelledAt: serverTimestamp(),
        });

        if (
          spaceSnap.exists() &&
          spaceSnap.data().reservationId === item.id
        ) {
          transaction.delete(spaceRef);
        }
      });

      await logEvent('Reservation cancelled', `Parking space ${item.spot}`);
      setMessage('Your reservation has been cancelled.');
    } catch (err) {
      handleError(err.message);
    }
  }

  // Add a class to the schedule
  async function addClass() {
    if (!subject.trim() || !classTime) {
      handleError('Please complete all class details.');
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
      setMessage('Class added successfully.');
      setPage('schedule');
    } catch (err) {
      handleError('Could not save your class. Please try again.');
    }
  }

  // Activate VIP demo subscription
  async function activateVIP() {
    try {
      await addDoc(collection(db, 'vipSubscriptions'), {
        userId: user.uid,
        status: 'Active',
        createdAt: serverTimestamp(),
      });

      await logEvent('VIP subscription activated', 'Demo subscription');
      setMessage('Your VIP demo subscription is active.');
      setPage('vipSuccess');
    } catch (err) {
      handleError('Could not activate VIP. Please try again.');
    }
  }

  // Sign out
  async function handleLogout() {
    try {
      await signOut(auth);
      setPage('home');
      setMessage('');
      setError('');
    } catch (err) {
      handleError('Could not sign out. Please try again.');
    }
  }

  // Navigate between application pages
  function go(nextPage) {
    setError('');
    setMessage('');
    setPage(nextPage);
    logEvent('Page navigation', `Opened ${nextPage}`);
  }

  const occupied = allParkingSpaces.map((space) => space.spot);
  const availableSpots = spots.filter((spot) => !occupied.includes(spot));

  const activeReservation = reservations.find(
    (item) => item.status === 'Reserved'
  );

  if (loading) {
    return (
      <main className="app">
        <div className="loading">Loading...</div>
      </main>
    );
  }

  // Authentication screens
  if (!user) {
    return (
      <main className={`${contrast ? 'app high-contrast' : 'app'} ${simpleMode ? 'simple-mode' : ''}`}>
        <div className="auth-card">
          <div className="brand-mark">P</div>
          <h1>Smart Parking</h1>
          <p className="muted">
            Find and reserve your university parking space.
          </p>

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

          <form onSubmit={handleAuth}>
            {page === 'register' && (
              <>
                <label htmlFor="name">Full Name</label>
                <input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  required
                />

                <label htmlFor="role">Account Type</label>
                <select
                  id="role"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                >
                  <option value="Student">Student</option>
                  <option value="Faculty Member">Faculty Member</option>
                </select>
              </>
            )}

            <label htmlFor="email">University Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />

            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={
                page === 'register' ? 'new-password' : 'current-password'
              }
              required
            />

            <button className="primary full" type="submit">
              {page === 'register' ? 'Create Account' : 'Login'}
            </button>
          </form>

          <button
            className="text-button"
            onClick={() => {
              setError('');
              setMessage('');
              setPage(page === 'register' ? 'login' : 'register');
            }}
          >
            {page === 'register'
              ? 'Already have an account? Login'
              : 'Create a new account'}
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className={`${contrast ? 'app high-contrast' : 'app'} ${simpleMode ? 'simple-mode' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark small">P</div>
          <span>Smart Parking</span>
        </div>

        <button className="text-button" onClick={handleLogout}>
          Logout
        </button>
      </header>

      <div className="content">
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
          <div className="notice" role="status" aria-live="polite">
            Simplified Mode is active. Important actions are easier to see.
          </div>
        )}

        {page === 'home' && (
          <section className="card dashboard">
            <p className="eyebrow">WELCOME</p>
            <h1>Smart Parking</h1>
            <p className="muted">
              Find an available parking space and reserve it before arriving.
            </p>

            <div className="stats">
              <div className="stat">
                <strong>{availableSpots.length}</strong>
                <span>Available Spaces</span>
              </div>
              <div className="stat">
                <strong>{reservations.filter((r) => r.status === 'Reserved').length}</strong>
                <span>My Active Bookings</span>
              </div>
            </div>

            <div className="action-grid">
              <button className="action-card" onClick={() => go('parking')}>
                <span className="action-icon">▦</span>
                <strong>Find Parking</strong>
                <small>View available spaces</small>
              </button>

              <button className="action-card" onClick={() => go('reservations')}>
                <span className="action-icon">▣</span>
                <strong>My Reservations</strong>
                <small>Manage your bookings</small>
              </button>

              <button className="action-card" onClick={() => go('schedule')}>
                <span className="action-icon">▤</span>
                <strong>Class Schedule</strong>
                <small>Plan your day</small>
              </button>

              <button className="action-card" onClick={() => go('suggestion')}>
                <span className="action-icon">✧</span>
                <strong>Smart Suggestion</strong>
                <small>Get a parking suggestion</small>
              </button>

              <button className="action-card" onClick={() => go('vip')}>
                <span className="action-icon">★</span>
                <strong>VIP Parking</strong>
                <small>Explore VIP access</small>
              </button>
            </div>
          </section>
        )}

        {page === 'parking' && (
          <section className="card">
            <button className="back" onClick={() => go('home')}>
              ← Back
            </button>

            <p className="eyebrow">PARKING AVAILABILITY</p>
            <h2>Available Spaces</h2>
            <p className="muted">
              Select an available space to continue with your reservation.
            </p>

            <div className="spots-grid">
              {spots.map((spot) => {
                const isOccupied = occupied.includes(spot);

                return (
                  <button
                    key={spot}
                    className={`spot ${
                      isOccupied ? 'occupied' : 'available'
                    } ${selectedSpot === spot ? 'selected' : ''}`}
                    disabled={isOccupied}
                    onClick={() => {
                      setSelectedSpot(spot);
                      go('details');
                    }}
                    aria-label={`${spot}, ${
                      isOccupied ? 'Reserved' : 'Available'
                    }`}
                  >
                    <strong>{spot}</strong>
                    <small>{isOccupied ? 'Reserved' : 'Available'}</small>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {page === 'details' && (
          <section className="card form-card">
            <button className="back" onClick={() => go('parking')}>
              ← Back
            </button>

            <p className="eyebrow">RESERVATION DETAILS</p>
            <h2>Confirm Your Space</h2>

            <div className="detail-box">
              <span>Selected Parking Space</span>
              <strong>{selectedSpot}</strong>
            </div>

            <label htmlFor="plate">Vehicle Plate Number</label>
            <input
              id="plate"
              value={plate}
              onChange={(e) => setPlate(e.target.value)}
              placeholder="Enter vehicle plate"
              required
            />

            <button className="primary full" onClick={createReservation}>
              Confirm Reservation
            </button>
          </section>
        )}

        {page === 'confirmed' && (
          <section className="card center-card">
            <div className="success-icon">✓</div>
            <p className="eyebrow">BOOKING CONFIRMED</p>
            <h2>Reservation Successful</h2>
            <p>Your parking space has been reserved.</p>

            <div className="detail-box">
              <span>Parking Space</span>
              <strong>{selectedSpot}</strong>
            </div>

            <p className="hint">
              Please arrive within 30 minutes. Your reservation may be
              automatically cancelled if you do not confirm your arrival.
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
              Based on the spaces currently available in this prototype.
            </p>

            <div className="suggestion-box">
              <span>✧</span>
              <div>
                <strong>
                  {spots.find((s) => !occupied.includes(s)) || 'No spaces'}
                </strong>
                <p>Suggested available space</p>
              </div>
            </div>

            <button
              className="primary full"
              disabled={!spots.some((s) => !occupied.includes(s))}
              onClick={() => {
                const suggested = spots.find((s) => !occupied.includes(s));

                if (suggested) {
                  setSelectedSpot(suggested);
                  go('details');
                }
              }}
            >
              Reserve Suggested Space
            </button>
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
