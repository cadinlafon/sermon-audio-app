import { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  signInWithEmailAndPassword,
  signInWithPopup,
  onAuthStateChanged,
  signOut
} from "firebase/auth";

import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  collection,
  getDocs,
} from "firebase/firestore";

import { auth, db, googleProvider } from "../firebase";
import { logEvent } from "../utils/logEvent";
import { usePages } from "../context/PagesContext";
import { isVisibleInNav, sortForNavigation } from "../lib/pageManager";
import ThemeToggle from "./ThemeToggle";
import ProfileSidebar from "./ProfileSidebar";
import LoginExtras from "./LoginExtras";
import { useAuth } from "../context/AuthContext";
import { setStaySignedIn } from "../utils/staySignedIn";
import { useMyReports } from "../utils/problemReports";
import accountIcon from "./account-icon.jpg";
import googleLogo from "../assets/auth/google-logo.png";
import { CHURCH_NAME } from "../church";

const TYPE_LABEL = { sundayschool: "Sunday School", homily: "Homily", sermon: "Sermon" };

function GlobalSearch({ onClose }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [allAudio, setAllAudio] = useState([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    getDocs(collection(db, "audio")).then((snap) => {
      setAllAudio(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setLoaded(true);
    }).catch((error) => {
      console.error("Unable to load search index", error);
      setLoaded(true);
    });
  }, []);

  const q = query.trim().toLowerCase();
  const results = q
    ? allAudio
        .filter((a) => (a.title || "").toLowerCase().includes(q) || (a.speaker || "").toLowerCase().includes(q))
        .slice(0, 20)
    : [];

  const goTo = (id) => {
    navigate(`/listen/${id}`);
    onClose();
  };

  return (
    <div style={searchOverlay} onClick={onClose}>
      <div style={searchPanel} onClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          type="text"
          placeholder="Search sermons, homilies, Sunday School…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && query.trim()) { navigate(`/search?q=${encodeURIComponent(query.trim())}`); onClose(); } }}
          style={searchInput}
        />

        {q && (
          <div style={searchResults}>
            {!loaded ? (
              <p style={searchHint}>Loading…</p>
            ) : results.length === 0 ? (
              <p style={searchHint}>No matches.</p>
            ) : (
              results.map((r) => (
                <button key={r.id} style={searchResultRow} onClick={() => goTo(r.id)}>
                  <span style={searchResultTag}>{TYPE_LABEL[r.type] || "Sermon"}</span>
                  <span style={searchResultTitle}>{r.title}</span>
                  <span style={searchResultMeta}>{r.speaker}</span>
                </button>
              ))
            )}
          </div>
        )}

        {q && (
          <button style={searchCloseBtn} onClick={() => { navigate(`/search?q=${encodeURIComponent(query.trim())}`); onClose(); }}>
            See all results (Scripture, resources, Doctrine, notes) →
          </button>
        )}
        <button style={searchCloseBtn} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

export default function TopBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const profileRef = useRef(null);
  const { pages } = usePages();

  const [user, setUser] = useState(null);
  // Live, so a newly accepted admin sees the Admin button without reloading.
  const { isAdmin } = useAuth();

  // Every registered page whose navSlot is "account" — the Page Manager
  // registry (src/pageRegistry.js) is the single source of truth for
  // this list, so a page added there shows up here automatically instead
  // of needing a matching hardcoded button (see pageRegistry.js's
  // navSlot doc comment).
  const accountPages = sortForNavigation((pages || []).filter((p) => p.navSlot === "account" && isVisibleInNav(p)));

  const [showProfile, setShowProfile] = useState(false);
  // Replies from an admin that this person hasn't read yet (dot on the profile icon + in the sidebar).
  const { unread: unreadReplies } = useMyReports(user);
  const [showSearch, setShowSearch] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [stay, setStay] = useState(true);

  // The admin tutorial opens this panel to point at the Admin button.
  useEffect(() => {
    const onTour = (e) => setShowProfile(e.detail === "profile");
    window.addEventListener("pf:tour", onTour);
    return () => window.removeEventListener("pf:tour", onTour);
  }, []);

  //////////////////////////////////////////////////
  // AUTH
  //////////////////////////////////////////////////
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });

    return () => unsubscribe();
  }, []);

  //////////////////////////////////////////////////
  // GOOGLE LOGIN
  //////////////////////////////////////////////////
  const signInWithGoogle = async () => {
    try {
      setStaySignedIn(stay);
      const result = await signInWithPopup(auth, googleProvider);
      const gUser = result.user;

      const userRef = doc(db, "users", gUser.uid);
      const userDoc = await getDoc(userRef);

      if (!userDoc.exists()) {
        await setDoc(userRef, {
          uid: gUser.uid,
          fullName: gUser.displayName,
          email: gUser.email,
          role: "user",
          emailVerified: true,
          createdAt: serverTimestamp()
        });
      }

      logEvent("google_login", { uid: gUser.uid });
      setShowProfile(false);
    } catch {
      setError("Google sign in failed");
    }
  };

  //////////////////////////////////////////////////
  // EMAIL LOGIN
  //////////////////////////////////////////////////
  const handleLogin = async () => {
    try {
      setError("");

      setStaySignedIn(stay);
      const result = await signInWithEmailAndPassword(auth, email, password);

      logEvent("user_login", { uid: result.user.uid });

      setShowProfile(false);
      setEmail("");
      setPassword("");
    } catch {
      setError("Invalid email or password");
    }
  };

  //////////////////////////////////////////////////
  // LOGOUT
  //////////////////////////////////////////////////
  const handleLogout = async () => {
    await signOut(auth);
    logEvent("logout", { uid: user.uid });
    setShowProfile(false);
  };

  //////////////////////////////////////////////////
  // CLOSE DROPDOWN
  //////////////////////////////////////////////////
  // Closes on: a tap/click anywhere outside the box (pointerdown + touchstart,
  // because iOS doesn't send mouse events for taps on plain page areas),
  // Escape, and any page change. Buttons inside close it through go() below.
  useEffect(() => {
    if (!showProfile || user) return undefined;

    function handleOutside(event) {
      if (profileRef.current && !profileRef.current.contains(event.target)) {
        setShowProfile(false);
      }
    }
    function handleKey(event) {
      if (event.key === "Escape") setShowProfile(false);
    }

    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("touchstart", handleOutside, { passive: true });
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [showProfile, user]);

  useEffect(() => {
    setShowProfile(false);
  }, [location.pathname]);

  // A button in the dropdown that goes to a page: go there and close the box.
  const go = (route) => {
    setShowProfile(false);
    navigate(route);
  };

  //////////////////////////////////////////////////
  // UI
  //////////////////////////////////////////////////
  return (
    <div style={topBar}>
      <div style={title}>{CHURCH_NAME}</div>

      <div style={rightGroup}>
        <button style={searchIconBtn} onClick={() => setShowSearch(true)} aria-label="Search" title="Search">
          🔍
        </button>

        <ThemeToggle />

        <div ref={profileRef} style={rightSide}>
        <div
          style={{ cursor: "pointer", position: "relative" }}
          onClick={() => setShowProfile(!showProfile)}
        >
          {user ? (
  <div style={profileCircle}>
    {user.email?.charAt(0).toUpperCase()}
  </div>
) : (
  <img
    src={accountIcon}
    alt="Account"
    style={guestImage}
  />
)}
          {user && unreadReplies > 0 && (
            <span style={avatarDot} role="status" aria-label={`${unreadReplies} new ${unreadReplies === 1 ? "reply" : "replies"} to your reports`} />
          )}
        </div>

        {/* NOT LOGGED IN */}
        {showProfile && !user && (
          <div style={dropdown}>
            <p style={dropdownHeading}>Welcome back</p>

            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={inputStyle}
            />

            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={inputStyle}
            />

            <LoginExtras email={email} stay={stay} onStayChange={setStay} />

            <button style={loginButton} onClick={handleLogin}>
              LOG IN
            </button>

            <div style={orDivider}>
              <span style={orLine} />
              <span>or</span>
              <span style={orLine} />
            </div>

            <button style={googleButton} onClick={signInWithGoogle}>
              <img src={googleLogo} style={googleLogoStyle} alt="" />
              Continue with Google
            </button>

            <p
              style={signupText}
              onClick={() => go("/signup")}
            >
              Don't have an account? <span style={signupLink}>Sign up</span>
            </p>

            {error && <p style={errorText}>{error}</p>}
          </div>
        )}

        {/* LOGGED IN — a full sidebar (see ProfileSidebar.jsx) */}
        {showProfile && user && (
          <ProfileSidebar
            user={user}
            isAdmin={isAdmin}
            pages={accountPages}
            unreadReplies={unreadReplies}
            onClose={() => setShowProfile(false)}
            onGo={go}
            onLogout={handleLogout}
          />
        )}
        </div>
      </div>

      {showSearch && <GlobalSearch onClose={() => setShowSearch(false)} />}
    </div>
  );
}

//////////////////////////////////////////////////
// STYLES
//////////////////////////////////////////////////

const topBar = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  padding: "14px 24px",
  borderBottom: "1px solid var(--color-eddfc8)",
  background: "var(--color-fffdf9)",
  position: "sticky",
  top: 0,
  zIndex: 1000,
  fontFamily: "sans-serif"
};
const guestImage = {
  width: "36px",
  height: "36px",
  borderRadius: "50%",
  objectFit: "cover",
  display: "block",
  cursor: "pointer"
};
const title = {
  fontWeight: "normal",
  fontSize: "17px",
  fontFamily: "'Georgia', serif",
  color: "var(--color-3d2200)",
  letterSpacing: "0.01em"
};

const rightSide = {
  position: "relative"
};

const profileCircle = {
  width: "36px",
  height: "36px",
  borderRadius: "50%",
  background: "linear-gradient(135deg, var(--color-c97c2e) 0%, var(--color-a85e18) 100%)",
  color: "var(--color-fff8ee)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontFamily: "sans-serif",
  fontSize: "14px",
  fontWeight: "600",
  boxShadow: "0 3px 10px rgba(160,80,20,0.32)",
  transition: "transform 0.15s ease"
};

const avatarDot = {
  position: "absolute",
  top: "-2px",
  right: "-2px",
  width: "12px",
  height: "12px",
  borderRadius: "50%",
  background: "var(--color-dc2626)",
  border: "2px solid var(--color-fffdf9)",
  pointerEvents: "none",
};

const guestCircle = {
  width: "36px",
  height: "36px",
  borderRadius: "50%",
  background: "var(--color-fdf1e2)",
  border: "1px solid var(--color-eddfc8)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center"
};

const guestIcon = {
  width: "17px",
  opacity: 0.75,
  filter: "sepia(1) saturate(2) hue-rotate(10deg) brightness(0.6)"
};

const dropdown = {
  position: "absolute",
  right: 0,
  top: "50px",
  background: "var(--color-fffdf9)",
  border: "1px solid var(--color-eddfc8)",
  padding: "20px",
  display: "flex",
  flexDirection: "column",
  gap: "10px",
  width: "260px",
  borderRadius: "14px",
  boxShadow: "0 12px 32px rgba(160,80,20,0.16)",
  maxHeight: "80vh",
  overflowY: "auto",
};

const dropdownHeading = {
  margin: "0 0 4px",
  fontFamily: "'Georgia', serif",
  fontSize: "16px",
  color: "var(--color-3d2200)"
};

const inputStyle = {
  border: "1px solid var(--color-eddfc8)",
  borderRadius: "8px",
  padding: "10px 12px",
  fontSize: "13px",
  fontFamily: "sans-serif",
  background: "var(--color-fffdf9)",
  color: "var(--color-3d2200)",
  outline: "none"
};

const loginButton = {
  background: "linear-gradient(135deg, var(--color-c97c2e) 0%, var(--color-a85e18) 100%)",
  color: "var(--color-fff8ee)",
  border: "none",
  padding: "11px",
  cursor: "pointer",
  borderRadius: "8px",
  fontSize: "13px",
  fontWeight: "600",
  letterSpacing: "0.04em",
  fontFamily: "sans-serif",
  boxShadow: "0 4px 14px rgba(160,80,20,0.28)"
};

const googleButton = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "10px",
  border: "1px solid var(--color-eddfc8)",
  background: "var(--color-fffdf9)",
  padding: "10px",
  cursor: "pointer",
  borderRadius: "8px",
  fontSize: "13px",
  fontFamily: "sans-serif",
  color: "var(--color-7a4f10)"
};

const googleLogoStyle = {
  width: "18px"
};

const signupText = {
  fontSize: "12px",
  textAlign: "center",
  cursor: "pointer",
  fontFamily: "sans-serif",
  color: "var(--color-b08050)",
  margin: "2px 0 0"
};

const signupLink = {
  color: "var(--color-c97c2e)",
  fontWeight: "600"
};

const orDivider = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  textAlign: "center",
  fontSize: "11px",
  color: "var(--color-b08050)",
  fontFamily: "sans-serif"
};

const orLine = {
  flex: 1,
  height: "1px",
  background: "var(--color-eddfc8)"
};








const errorText = {
  color: "var(--color-b3432c)",
  fontSize: "12px",
  fontFamily: "sans-serif",
  margin: "2px 0 0"
};

const rightGroup = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
};

const searchIconBtn = {
  width: "36px",
  height: "36px",
  borderRadius: "50%",
  border: "1px solid var(--color-eddfc8)",
  background: "var(--color-fdf8f3)",
  color: "var(--color-7a4f10)",
  fontSize: "15px",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const searchOverlay = {
  position: "fixed",
  inset: 0,
  background: "rgba(40,18,0,0.45)",
  zIndex: 3000,
  display: "flex",
  justifyContent: "center",
  paddingTop: "80px",
};

const searchPanel = {
  background: "var(--color-fffdf9)",
  border: "1px solid var(--color-eddfc8)",
  borderRadius: "18px",
  padding: "20px",
  width: "92%",
  maxWidth: "480px",
  maxHeight: "70vh",
  display: "flex",
  flexDirection: "column",
  gap: "14px",
  boxShadow: "0 16px 48px rgba(40,18,0,0.3)",
};

const searchInput = {
  padding: "12px 16px",
  borderRadius: "12px",
  border: "1px solid var(--color-eddfc8)",
  background: "var(--color-fdf8f3)",
  fontSize: "15px",
  fontFamily: "sans-serif",
  color: "var(--color-3d2200)",
  outline: "none",
};

const searchResults = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  overflowY: "auto",
};

const searchHint = {
  textAlign: "center",
  color: "var(--color-b08050)",
  fontStyle: "italic",
  fontFamily: "sans-serif",
  fontSize: "13px",
  padding: "16px 0",
  margin: 0,
};

const searchResultRow = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  padding: "10px 12px",
  borderRadius: "10px",
  border: "1px solid var(--color-f0e4d0)",
  background: "var(--color-fdf8f3)",
  cursor: "pointer",
  textAlign: "left",
};

const searchResultTag = {
  fontSize: "10px",
  padding: "2px 8px",
  borderRadius: "999px",
  background: "var(--color-f6e4b0)",
  color: "var(--color-7a5a10)",
  fontFamily: "sans-serif",
  flexShrink: 0,
};

const searchResultTitle = {
  fontSize: "13px",
  color: "var(--color-3d2200)",
  fontFamily: "sans-serif",
  fontWeight: "600",
  flex: 1,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const searchResultMeta = {
  fontSize: "11px",
  color: "var(--color-9b7040)",
  fontFamily: "sans-serif",
  flexShrink: 0,
};

const searchCloseBtn = {
  padding: "10px",
  borderRadius: "10px",
  border: "1px solid var(--color-eddfc8)",
  background: "transparent",
  color: "var(--color-9b7040)",
  fontFamily: "sans-serif",
  fontSize: "13px",
  cursor: "pointer",
};