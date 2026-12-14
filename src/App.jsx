import { Routes, Route, Navigate, useLocation, useNavigationType } from "react-router-dom";
import { useEffect, useState, useRef } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "./firebase";
import { useAuth } from "./context/AuthContext";
import AdminInvite from "./pages/AdminInvite";
import Admins from "./pages/Admin/Admins";
import AdminTutorial from "./components/AdminTutorial";

import LoadingScreen from "./components/LoadingScreen";
import PopupNotification from "./components/PopupNotification";
import CreateAccountPopup from "./components/CreateAccountPopup";
import AdminTimeoutAlert from "./components/AdminTimeoutAlert";
import NetworkStatus from "./components/NetworkStatus";
import AccountDisabledBanner from "./components/AccountDisabledBanner";
import BackToTop from "./components/BackToTop";
import KeyboardShortcuts from "./components/KeyboardShortcuts";
import DownloadScheduler from "./components/DownloadScheduler";
import Downloads from "./pages/Downloads";
import Playlists from "./pages/Playlists";
import Notes from "./pages/Notes";
import Search from "./pages/Search";
import Transcript from "./pages/Transcript";
import Goals from "./pages/Goals";
import TV from "./pages/TV";
import YearInReview from "./pages/YearInReview";
import GoalWatcher from "./components/GoalWatcher";
import Bookmarks from "./pages/Bookmarks";
import PlaylistDetail from "./pages/PlaylistDetail";
import NotificationPopup from "./components/NotificationPopup";
import IosInstallPopup from "./components/IosInstallPopup";
import TopBar from "./components/topbar";
import BottomBar from "./components/bottombar";
import MiniPlayer from "./components/MiniPlayer";
import AppGuard from "./components/AppGuard";
import { getPageScroll, onPageScroll, scrollPageTo } from "./lib/viewport";
import { useKeyboardOpen } from "./hooks/useKeyboardOpen";
import PageGate from "./components/PageGate";

import RouteLogger from "./RouteLogger";
import { logEvent } from "./utils/logEvent";
import { captureTrafficSource } from "./utils/trafficSource";

// Public / user pages
import YourListens from "./pages/YourListens";
import Saved from "./pages/Saved";
import Stats from "./pages/Stats";
import Home from "./pages/Home";
import Sermons from "./pages/Sermons";
import SundaySchool from "./pages/SundaySchool";
import Feedback from "./pages/Feedback";
import Settings from "./pages/Settings/Settings";
import SignUp from "./pages/SignUp";
import Login from "./pages/Login";
import NotFound from "./pages/NotFound";
import AdminAccess from "./pages/AdminAccess";
import Player from "./pages/Player";
import PlayerSheet from "./components/PlayerSheet";
import SuggestFeature from "./pages/SuggestFeature";
import Contact from "./pages/Contact";
import ListenDeepLink from "./pages/ListenDeepLink";
import Account from "./pages/Settings/Account";
import AudioAppLanding from "./pages/AudioAppLanding";
import Doctrine from "./pages/Doctrine";
import Resources from "./pages/Resources";
import ResourceDetail from "./pages/ResourceDetail";
import WhatsNew from "./pages/WhatsNew";
import DevInfo from "./pages/DevInfo";

// Admin
import AudioPageManager from "./pages/Admin/AudioPageManager";
import AdminGate from "./pages/Admin/AdminGate";
import AdminLayout from "./pages/Admin/AdminLayout";
import ModuleGate from "./pages/Admin/ModuleGate";
import Dashboard from "./pages/Admin/Dashboard";
import UploadAudio from "./pages/Admin/UploadAudio";
import Users from "./pages/Admin/Users";
import Analytics from "./pages/Admin/Analytics";
import AudioStats from "./pages/Admin/AudioStats";
import AdminContentManager from "./pages/Admin/AdminContentManager";
import AdminSettings from "./pages/Admin/Settings";
import Logs from "./pages/Admin/Logs";
import AdminNotifications from "./pages/Admin/AdminNotifications";
import AdminSuggestions from "./pages/Admin/AdminSuggestions";
import AdminNotices from "./pages/Admin/AdminNotices";
import AdminPopups from "./pages/Admin/AdminPopups";
import DevInfoAdmin from "./pages/Admin/DevInfoAdmin";
import ProblemReports from "./pages/Admin/ProblemReports";
import MyReports from "./pages/MyReports";
import SendNotifactions from "./pages/Admin/SendNotifactions";
import Referrals from "./pages/Admin/Referrals";
import DoctrineAdmin from "./pages/Admin/DoctrineAdmin";
import PageManager from "./pages/Admin/PageManager";
import ResourceManager from "./pages/Admin/ResourceManager";
import Security from "./pages/Admin/Security";
import Agents from "./pages/Admin/Agents";
import AgentAuthorize from "./pages/AgentAuthorize";
import { FEATURES } from "./church";


//////////////////////////////////////////////////
// AUTH GUARDS
//////////////////////////////////////////////////

/*
 * Pages that REQUIRE the user to be logged in.
 *
 * If someone tries to access one while logged out,
 * they are sent to /login.
 */
function RequireAuth({ user, children }) {
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return children;
}


/*
 * Pages that should ONLY be accessible while logged out.
 *
 * If someone is already logged in and tries to visit
 * /login or /signup, send them home instead.
 */
function RequireLoggedOut({ user, children }) {
  const location = useLocation();
  if (user) {
    // A sign-in that started from the AI-connector consent screen goes back to it.
    const next = new URLSearchParams(location.search).get("next");
    return <Navigate to={next && next.startsWith("/agent-authorize?") ? next : "/"} replace />;
  }

  return children;
}


//////////////////////////////////////////////////
// APP
//////////////////////////////////////////////////

function App() {
  const [user, setUser] = useState(null);
  // Live from AuthContext, so accepting an admin invitation takes effect at once.
  const { isAdmin, authLoading } = useAuth();
  const [loading, setLoading] = useState(true);

  const location = useLocation();
  const { open: keyboardOpen } = useKeyboardOpen();

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;

    const devTools = {
      showCreateAccount() {
        window.dispatchEvent(new Event("pf:dev-show-create-account"));
      },
      showInstallGuide(device = "iphone") {
        if (device !== "iphone" && device !== "android") {
          throw new Error('Use "iphone" or "android" for the install guide device.');
        }
        window.dispatchEvent(new CustomEvent("pf:dev-show-install-guide", {
          detail: { device, stage: "intro" },
        }));
      },
      showAddToHomeScreen() {
        window.dispatchEvent(new CustomEvent("pf:dev-show-install-guide", {
          detail: { device: "iphone", stage: "steps" },
        }));
      },
    };

    window.__dev = devTools;
    console.info("Development commands available: __dev.showCreateAccount(), __dev.showInstallGuide(), __dev.showAddToHomeScreen()");

    return () => {
      if (window.__dev === devTools) delete window.__dev;
    };
  }, []);

  // The player is a sheet over the page you were on, so while /player is
  // showing, the routes underneath keep rendering the last regular page.
  // (Opened directly, or from a redirecting page like /listen/:id, Home sits
  // underneath instead.)
  const onPlayer = location.pathname === "/player";
  const underPlayerRef = useRef(null);
  if (!onPlayer) {
    underPlayerRef.current = location.pathname.startsWith("/listen/") ? null : location;
  }
  const pageLocation = onPlayer
    ? (underPlayerRef.current || { pathname: "/", search: "", hash: "", state: null, key: "player-under" })
    : location;

  //////////////////////////////////////////////////
  // SCROLL ON PAGE CHANGE
  //
  // The document scrolls, and React Router doesn't reset it — so a new page
  // used to open already scrolled down by however far the old one was.
  // New pages open at the top; Back/Forward returns to where you were.
  // (Keyed on the page underneath, so opening/closing the player sheet,
  // which leaves that page in place, never moves it.)
  //////////////////////////////////////////////////
  const navigationType = useNavigationType();
  const scrollPositions = useRef(new Map());
  const pageKey = pageLocation.key;

  useEffect(() => {
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  }, []);

  useEffect(() => {
    const save = () => scrollPositions.current.set(pageKey, getPageScroll());
    return onPageScroll(save);
  }, [pageKey]);

  const firstPageRef = useRef(true);
  useEffect(() => {
    if (firstPageRef.current) { firstPageRef.current = false; return undefined; }
    const saved = navigationType === "POP" ? scrollPositions.current.get(pageKey) : undefined;
    const target = saved || 0;
    scrollPageTo(target);
    if (!target) return undefined;
    // Pages load their content after mounting, so a restored position may
    // not be reachable yet — try again as the page fills in.
    const retries = [120, 350, 800].map((ms) => setTimeout(() => {
      if (Math.abs(getPageScroll() - target) > 4) scrollPageTo(target);
    }, ms));
    return () => retries.forEach(clearTimeout);
  }, [pageKey]); // eslint-disable-line react-hooks/exhaustive-deps


  //////////////////////////////////////////////////
  // TRAFFIC SOURCE / UTM CAPTURE
  //////////////////////////////////////////////////

  useState(() => {
    captureTrafficSource();
  });


  //////////////////////////////////////////////////
  // SESSION START
  //////////////////////////////////////////////////

  useEffect(() => {
    const sessionId = crypto.randomUUID();

    localStorage.setItem("sessionId", sessionId);
    localStorage.setItem("sessionStart", Date.now());

    logEvent("session_start", { sessionId });
  }, []);


  //////////////////////////////////////////////////
  // SESSION END
  //////////////////////////////////////////////////

  useEffect(() => {
    const handleClose = () => {
      const sessionId = localStorage.getItem("sessionId");
      const start = localStorage.getItem("sessionStart");

      if (!sessionId || !start) return;

      const duration = Math.floor(
        (Date.now() - Number(start)) / 1000
      );

      logEvent("session_end", {
        sessionId,
        duration,
      });
    };

    window.addEventListener("beforeunload", handleClose);

    return () => {
      window.removeEventListener("beforeunload", handleClose);
    };
  }, []);


  //////////////////////////////////////////////////
  // APP OPEN TRACKING
  //////////////////////////////////////////////////

  useEffect(() => {
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;

    const device = navigator.userAgent;

    logEvent("app_opened", {
      device,
      mode: isStandalone ? "pwa" : "web",
    });

    if (window.navigator.standalone === true) {
      const alreadyLogged =
        localStorage.getItem("ios_pwa_logged");

      if (!alreadyLogged) {
        logEvent("pwa_installed_ios", {
          device,
        });

        localStorage.setItem(
          "ios_pwa_logged",
          "true"
        );
      }
    }
  }, []);


  //////////////////////////////////////////////////
  // INSTALL EVENTS
  //////////////////////////////////////////////////

  useEffect(() => {
    function handleInstallPrompt() {
      logEvent("pwa_install_prompt_available", {
        device: navigator.userAgent,
      });
    }

    function handleInstalled() {
      const alreadyLogged =
        localStorage.getItem("pwa_installed_logged");

      if (!alreadyLogged) {
        logEvent("pwa_installed", {
          device: navigator.userAgent,
        });

        localStorage.setItem(
          "pwa_installed_logged",
          "true"
        );
      }
    }

    window.addEventListener(
      "beforeinstallprompt",
      handleInstallPrompt
    );

    window.addEventListener(
      "appinstalled",
      handleInstalled
    );

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleInstallPrompt
      );

      window.removeEventListener(
        "appinstalled",
        handleInstalled
      );
    };
  }, []);


  //////////////////////////////////////////////////
  // AUTH
  //////////////////////////////////////////////////

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (currentUser) => {
        setUser(currentUser);

        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);


  //////////////////////////////////////////////////
  // LOADING
  //////////////////////////////////////////////////

  if (loading || authLoading) {
    return <LoadingScreen />;
  }


  //////////////////////////////////////////////////
  // UI
  //////////////////////////////////////////////////

  return (
    <AppGuard user={isAdmin ? { role: "admin" } : null}>

      <a className="pf-skip-link" href="#main-content">Skip to content</a>

      <NetworkStatus />

      <KeyboardShortcuts />

      <DownloadScheduler />

      <GoalWatcher />

      <AccountDisabledBanner />

      <AdminTutorial />

      <PopupNotification />

      <CreateAccountPopup />

      <AdminTimeoutAlert />

      <RouteLogger />

      {/* top banners from Admin → Popups render here, above the top bar */}
      <div id="pf-banner-top" />

      <TopBar />

      <NotificationPopup />

      <IosInstallPopup />


      <div id="main-content" tabIndex={-1} className="pf-page-fade" key={pageLocation.pathname.split("/")[1] || "home"} style={{ paddingBottom: "80px", outline: "none" }}>

        <Routes location={pageLocation}>

          {/* ==========================================
              PUBLIC PAGES
              ========================================== */}

          <Route
            path="/"
            element={
              <PageGate id="home">
                <Home />
              </PageGate>
            }
          />

          <Route
            path="/sermons"
            element={
              <PageGate id="sermons">
                <Sermons />
              </PageGate>
            }
          />

          <Route
            path="/sundayschool"
            element={
              <PageGate id="sundayschool">
                <SundaySchool />
              </PageGate>
            }
          />

          <Route
            path="/doctrine"
            element={
              <PageGate id="doctrine">
                <Doctrine />
              </PageGate>
            }
          />

          <Route
            path="/feedback"
            element={
              <PageGate id="feedback">
                <Feedback />
              </PageGate>
            }
          />

          <Route
            path="/about"
            element={
              <PageGate id="about">
                <AudioAppLanding />
              </PageGate>
            }
          />

          <Route
            path="/audio-app"
            element={<AudioAppLanding />}
          />

          <Route
            path="/contact"
            element={
              <PageGate id="contact">
                <Contact />
              </PageGate>
            }
          />

          <Route
            path="/listen/:audioId"
            element={<ListenDeepLink />}
          />

          <Route
            path="/resources"
            element={
              <PageGate id="resources">
                <Resources />
              </PageGate>
            }
          />

          <Route
            path="/resources/:id"
            element={<ResourceDetail />}
          />

          <Route path="/tv" element={<TV />} />

          <Route
            path="/whats-new"
            element={
              <PageGate id="whats-new">
                <WhatsNew />
              </PageGate>
            }
          />

          {/* /player is rendered as <PlayerSheet> below, over the page underneath */}

          <Route
            path="/admin-access"
            element={<AdminAccess />}
          />


          {/* ==========================================
              AUTH PAGES
              ONLY LOGGED-OUT USERS CAN ACCESS THESE
              ========================================== */}

          <Route
            path="/login"
            element={
              <RequireLoggedOut user={user}>
                <Login />
              </RequireLoggedOut>
            }
          />

          {FEATURES.agentApi && <Route path="/agent-authorize" element={<AgentAuthorize />} />}

          {/* the link in an admin invitation email */}
          <Route path="/admin-invite" element={<AdminInvite />} />

          <Route
            path="/signup"
            element={
              <RequireLoggedOut user={user}>
                <SignUp />
              </RequireLoggedOut>
            }
          />


          {/* ==========================================
              LOGIN-REQUIRED PAGES
              ========================================== */}

          <Route
            path="/your-listens"
            element={
              <PageGate id="your-listens">
                <YourListens />
              </PageGate>
            }
          />

          <Route
            path="/saved"
            element={
              <PageGate id="saved">
                <Saved />
              </PageGate>
            }
          />

          <Route
            path="/playlists"
            element={
              <PageGate id="playlists">
                <Playlists />
              </PageGate>
            }
          />

          {/* Public: shared playlists open without signing in */}
          <Route path="/playlists/:id" element={<PlaylistDetail />} />

          {/* Public unified search */}
          <Route path="/my-reports" element={<MyReports />} />

          <Route path="/search" element={<Search />} />
          <Route path="/transcripts/:id" element={<Transcript />} />

          <Route path="/goals" element={<PageGate id="goals"><Goals /></PageGate>} />
          <Route path="/year-in-review" element={<PageGate id="year-in-review"><YearInReview /></PageGate>} />

          <Route path="/notes" element={<PageGate id="notes"><Notes /></PageGate>} />
          <Route path="/bookmarks" element={<PageGate id="bookmarks"><Bookmarks /></PageGate>} />

          <Route
            path="/downloads"
            element={
              <PageGate id="downloads">
                <Downloads />
              </PageGate>
            }
          />

          <Route
            path="/stats"
            element={
              <PageGate id="stats">
                <Stats />
              </PageGate>
            }
          />

          <Route
            path="/suggest"
            element={
              <PageGate id="suggest">
                <SuggestFeature />
              </PageGate>
            }
          />

          <Route
            path="/settings"
            element={
              <PageGate id="settings">
                <Settings />
              </PageGate>
            }
          />

          <Route
            path="/dev-info"
            element={
              <PageGate id="dev-info">
                <DevInfo />
              </PageGate>
            }
          />

          <Route
            path="/Account"
            element={
              <RequireAuth user={user}>
                <Account />
              </RequireAuth>
            }
          />


          {/* ==========================================
              ADMIN
              ========================================== */}

          <Route
            path="/admin/*"
            element={
              <AdminGate
                user={isAdmin ? user : null}
              />
            }
          >

            <Route element={<AdminLayout />}>

              <Route
                index
                element={
                  <Navigate
                    to="dashboard"
                    replace
                  />
                }
              />

              <Route
                path="dashboard"
                element={<ModuleGate moduleKey="dashboard"><Dashboard /></ModuleGate>}
              />

              <Route
                path="content"
                element={<ModuleGate moduleKey="content"><AdminContentManager /></ModuleGate>}
              />

              <Route
                path="upload"
                element={<ModuleGate moduleKey="upload"><UploadAudio /></ModuleGate>}
              />

              <Route
                path="users"
                element={<ModuleGate moduleKey="users"><Users /></ModuleGate>}
              />

              <Route
                path="admins"
                element={<ModuleGate moduleKey="admins"><Admins /></ModuleGate>}
              />

              <Route
                path="analytics"
                element={<ModuleGate moduleKey="analytics"><Analytics /></ModuleGate>}
              />

              <Route
                path="audio-stats"
                element={<ModuleGate moduleKey="audioStats"><AudioStats /></ModuleGate>}
              />

              <Route
                path="notifications"
                element={<ModuleGate moduleKey="notifications"><AdminNotifications /></ModuleGate>}
              />

              {FEATURES.pushNotifications && (
                <Route
                  path="send-notifications"
                  element={<ModuleGate moduleKey="sendNotifications"><SendNotifactions /></ModuleGate>}
                />
              )}

              <Route
                path="settings"
                element={<ModuleGate moduleKey="settings"><AdminSettings /></ModuleGate>}
              />

              <Route
                path="security"
                element={<ModuleGate moduleKey="security"><Security /></ModuleGate>}
              />

              {FEATURES.agentApi && (
                <Route
                  path="agents"
                  element={<ModuleGate moduleKey="agents"><Agents /></ModuleGate>}
                />
              )}

              <Route
                path="logs"
                element={<ModuleGate moduleKey="logs"><Logs /></ModuleGate>}
              />

              <Route
                path="suggestions"
                element={<ModuleGate moduleKey="suggestions"><AdminSuggestions /></ModuleGate>}
              />

              <Route
                path="notices"
                element={<ModuleGate moduleKey="notices"><AdminNotices /></ModuleGate>}
              />

              <Route
                path="popups"
                element={<ModuleGate moduleKey="popups"><AdminPopups /></ModuleGate>}
              />

              <Route
                path="reports"
                element={<ModuleGate moduleKey="reports"><ProblemReports /></ModuleGate>}
              />

              <Route
                path="dev-info"
                element={<ModuleGate moduleKey="devInfo"><DevInfoAdmin /></ModuleGate>}
              />

              <Route
                path="audio-pages"
                element={<ModuleGate moduleKey="audioPages"><AudioPageManager /></ModuleGate>}
              />
              <Route path="pagenotices" element={<Navigate to="/admin/audio-pages" replace />} />

              <Route
                path="referrals"
                element={<ModuleGate moduleKey="referrals"><Referrals /></ModuleGate>}
              />

              <Route
                path="doctrine"
                element={<ModuleGate moduleKey="doctrine"><DoctrineAdmin /></ModuleGate>}
              />

              <Route
                path="resources"
                element={<ModuleGate moduleKey="resources"><ResourceManager /></ModuleGate>}
              />

              <Route
                path="pagemanager"
                element={<ModuleGate moduleKey="pageManager"><PageManager /></ModuleGate>}
              />

            </Route>

          </Route>


          {/* ==========================================
              404
              ========================================== */}

          <Route
            path="*"
            element={<NotFound />}
          />

        </Routes>

      </div>


      {/* ==========================================
          BOTTOM BAR + MINI PLAYER
          Rendered together as one fixed stack so the player bar
          always sits flush on top of the nav, whatever height the
          nav ends up being (it varies with the iOS safe-area inset).
          ========================================== */}

      {/* The nav + mini player step aside while the keyboard is up, so the field and keyboard get the room. */}
      {!keyboardOpen && (
        <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 1000, display: "flex", flexDirection: "column" }}>
          {location.pathname !== "/tv" && <MiniPlayer />}
          <BottomBar />
        </div>
      )}

      {onPlayer && <PlayerSheet><Player /></PlayerSheet>}

      <BackToTop />

    </AppGuard>
  );
}

export default App;