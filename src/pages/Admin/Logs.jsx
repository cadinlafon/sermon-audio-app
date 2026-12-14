import { useEffect, useMemo, useRef, useState } from "react";
import { collection, onSnapshot, getDocs, query, where } from "../../lib/firestore";
import { db } from "../../firebase";
import AdminActionsLog from "./AdminActionsLog";
import { getLogDateRange, parseLocalDate } from "../../utils/logRange";

// Event type → badge color
const EVENT_COLORS = {
  session_start: {
    bg: "var(--color-dcfce7)",
    color: "var(--color-166534)",
  },

  session_end: {
    bg: "var(--color-f1f5f9)",
    color: "var(--color-475569)",
  },

  app_opened: {
    bg: "var(--color-e8f0fe)",
    color: "var(--color-2a5ab5)",
  },

  pwa_installed: {
    bg: "var(--color-fef3c7)",
    color: "var(--color-92400e)",
  },

  pwa_installed_ios: {
    bg: "var(--color-fef3c7)",
    color: "var(--color-92400e)",
  },

  route_change: {
    bg: "var(--color-f3e8ff)",
    color: "var(--color-6d28d9)",
  },

  audio_play: {
    bg: "var(--color-f6e4b0)",
    color: "var(--color-7a5a10)",
  },

  notice_view: {
    bg: "var(--color-e8f0e4)",
    color: "var(--color-49653c)",
  },

  notice_click: {
    bg: "var(--color-fde8d8)",
    color: "var(--color-a3551f)",
  },
};

const eventStyle = (event) =>
  EVENT_COLORS[event] || {
    bg: "var(--color-f0e4d0)",
    color: "var(--color-5c3a1e)",
  };

const defaultFilters = {
  date: "today",
  days: 7,
  customDate: "",

  userType: "all",
  userId: "all",

  event: "all",
  source: "all",

  page: "all",

  search: "",

  excludeGuests: false,
  excludeUsers: false,
  excludeUserId: "none",
  excludeEvent: "none",
  excludeSource: "none",
};

// A session with no logged "session_end" (common — mobile/PWA rarely fire
// beforeunload) is still shown as "Active" as long as its last event is
// within this window; past that it's just treated as abandoned.
const SESSION_ACTIVE_WINDOW_MS = 10 * 60 * 1000;

// Shown before "All time" is applied — that choice reads every
// document in the logs collection, and Firestore bills per document
// read. Cancel is focused by default, Escape / clicking outside cancel.
function AllTimeWarning({ onCancel, onContinue }) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const onCancelRef = useRef(onCancel);

  useEffect(() => {
    onCancelRef.current = onCancel;
  });

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    cancelRef.current?.focus();

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancelRef.current();
        return;
      }

      if (e.key !== "Tab" || !dialogRef.current) return;

      const focusable = dialogRef.current.querySelectorAll("button");
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
    };
  }, []);

  return (
    <div
      style={warnOverlay}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="all-time-warning-title"
        aria-describedby="all-time-warning-body"
        style={warnDialog}
      >
        <h2 id="all-time-warning-title" style={warnTitle}>
          ⚠️ WARNING!
        </h2>

        <div id="all-time-warning-body">
          <p style={warnText}>
            Loading <strong>All time</strong> logs may bring in a very large amount of data.
          </p>
          <p style={warnText}>
            Firestore <strong>READ</strong> charges on your account may spike. Heed this warning — cancel, or continue
            if you're sure.
          </p>
        </div>

        <div style={warnActions}>
          <button ref={cancelRef} type="button" style={warnCancel} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" style={warnContinue} onClick={onContinue}>
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}

const warnOverlay = {
  position: "fixed",
  inset: 0,
  background: "rgba(40,18,0,0.55)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "20px",
  zIndex: 5000,
};

const warnDialog = {
  width: "100%",
  maxWidth: "420px",
  boxSizing: "border-box",
  background: "var(--color-fffdf9)",
  border: "1px solid var(--color-f3c8ba)",
  borderRadius: "16px",
  padding: "24px",
  boxShadow: "0 16px 48px rgba(40,18,0,0.35)",
  fontFamily: "sans-serif",
};

const warnTitle = {
  margin: "0 0 12px",
  fontSize: "20px",
  letterSpacing: "0.04em",
  color: "var(--color-a33622)",
};

const warnText = {
  margin: "0 0 10px",
  fontSize: "14px",
  lineHeight: 1.6,
  color: "var(--color-5c3a1e)",
};

const warnActions = {
  display: "flex",
  gap: "10px",
  marginTop: "18px",
};

const warnCancel = {
  flex: 1,
  padding: "11px 14px",
  borderRadius: "10px",
  border: "1px solid var(--color-eddfc8)",
  background: "var(--color-fdf8f3)",
  color: "var(--color-7a4f10)",
  fontSize: "14px",
  fontFamily: "sans-serif",
  cursor: "pointer",
};

const warnContinue = {
  flex: 1,
  padding: "11px 14px",
  borderRadius: "10px",
  border: "none",
  background: "var(--color-a33622)",
  color: "var(--color-fff8ee)",
  fontSize: "14px",
  fontWeight: "600",
  fontFamily: "sans-serif",
  cursor: "pointer",
};

export default function Logs() {
  const [tab, setTab] = useState("activity");

  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logsError, setLogsError] = useState(false);
  const [userMap, setUserMap] = useState({});

  const [filters, setFilters] =
    useState(defaultFilters);

  // Asked before the one choice that reads the ENTIRE logs collection.
  const [confirmAllTime, setConfirmAllTime] = useState(false);

  // "Last X days" is a number input — wait for typing to settle so
  // "30" doesn't first load "3" days (each load is a billed read).
  const [loadDays, setLoadDays] = useState(defaultFilters.days);
  useEffect(() => {
    const timer = setTimeout(() => setLoadDays(filters.days), 500);
    return () => clearTimeout(timer);
  }, [filters.days]);

  const [sortBy, setSortBy] =
    useState("newest");

  const [showAdvanced, setShowAdvanced] =
    useState(false);

  const [expandedSessions, setExpandedSessions] =
    useState({});

  const toggleSession = (sessionId) => {
    setExpandedSessions((prev) => ({
      ...prev,
      [sessionId]: !prev[sessionId],
    }));
  };

  //////////////////////////////////////////////////
  // LOAD USERS
  //////////////////////////////////////////////////

  useEffect(() => {
    const fetchUsers = async () => {
      try {
        const snap = await getDocs(
          collection(db, "users")
        );

        const map = {};

        snap.docs.forEach((doc) => {
          const data = doc.data();

          map[doc.id] =
            data.name ||
            data.fullName ||
            data.email ||
            doc.id;
        });

        setUserMap(map);
      } catch (error) {
        console.error(
          "Could not load users:",
          error
        );
      }
    };

    fetchUsers();
  }, []);

  //////////////////////////////////////////////////
  // LOAD LOGS
  //////////////////////////////////////////////////

  // Reads only the selected date range from Firestore (see
  // utils/logRange.js) — every document returned is a billed read, and
  // this used to subscribe to the whole collection on every page open
  // and filter by date in the browser afterwards. "All time" is the one
  // choice that still reads everything, hence the confirmation.
  useEffect(() => {
    const { start, end, skip } = getLogDateRange({
      date: filters.date,
      days: loadDays,
      customDate: filters.customDate,
    });

    setLogsError(false);

    if (skip) {
      setLogs([]);
      setLogsLoading(false);
      return undefined;
    }

    const constraints = [];
    if (start) constraints.push(where("createdAt", ">=", start));
    if (end) constraints.push(where("createdAt", "<", end));

    const source =
      constraints.length > 0
        ? query(collection(db, "logs"), ...constraints)
        : collection(db, "logs");

    setLogsLoading(true);

    return onSnapshot(
      source,
      (snapshot) => {
        const data = snapshot.docs.map(
          (doc) => ({
            id: doc.id,
            ...doc.data(),
          })
        );

        setLogs(data);
        setLogsLoading(false);
      },
      (error) => {
        console.error("Could not load logs:", error);
        setLogsError(true);
        setLogsLoading(false);
      }
    );
  }, [filters.date, loadDays, filters.customDate]);

  //////////////////////////////////////////////////
  // HELPERS
  //////////////////////////////////////////////////

  const formatTime = (ts) => {
    if (!ts?.seconds) return "—";

    return new Date(
      ts.seconds * 1000
    ).toLocaleString();
  };

  const formatDate = (date) => {
    if (!date) return "—";

    return date.toLocaleString();
  };

  const getUserName = (log) => {
    if (log.fullName) {
      return log.fullName;
    }

    if (
      log.userId &&
      userMap[log.userId]
    ) {
      return userMap[log.userId];
    }

    if (log.email) {
      return log.email;
    }

    return "Guest";
  };

  const isGuest = (log) => {
    return !log.userId && !log.email;
  };

  const getDate = (log) => {
    if (!log.createdAt?.seconds) {
      return null;
    }

    return new Date(
      log.createdAt.seconds * 1000
    );
  };

  //////////////////////////////////////////////////
  // AVAILABLE FILTER OPTIONS
  //////////////////////////////////////////////////

  const eventOptions = useMemo(() => {
    return [
      ...new Set(
        logs
          .map((log) => log.event)
          .filter(Boolean)
      ),
    ].sort();
  }, [logs]);

  const sourceOptions = useMemo(() => {
    return [
      ...new Set(
        logs
          .map(
            (log) =>
              log.latestTrafficSource ||
              log.firstTrafficSource
          )
          .filter(Boolean)
      ),
    ].sort();
  }, [logs]);

  const pageOptions = useMemo(() => {
    return [
      ...new Set(
        logs
          .map((log) => log.page)
          .filter(Boolean)
      ),
    ].sort();
  }, [logs]);

  const userOptions = useMemo(() => {
    const ids = [
      ...new Set(
        logs
          .map((log) => log.userId)
          .filter(Boolean)
      ),
    ];

    return ids
      .map((id) => ({
        id,
        name:
          userMap[id] ||
          id,
      }))
      .sort((a, b) =>
        a.name.localeCompare(b.name)
      );
  }, [logs, userMap]);

  //////////////////////////////////////////////////
  // FILTERING
  //////////////////////////////////////////////////

  const filteredLogs = useMemo(() => {
    const now = new Date();

    const result = logs.filter((log) => {
      const date = getDate(log);

      //////////////////////////////////////////////////
      // DATE
      //////////////////////////////////////////////////

      if (filters.date !== "all") {
        if (!date) return false;

        if (filters.date === "today") {
          if (
            date.toDateString() !==
            now.toDateString()
          ) {
            return false;
          }
        }

        if (filters.date === "yesterday") {
          const yesterday = new Date();

          yesterday.setDate(
            yesterday.getDate() - 1
          );

          if (
            date.toDateString() !==
            yesterday.toDateString()
          ) {
            return false;
          }
        }

        if (filters.date === "lastX") {
          const past = new Date();

          past.setDate(
            past.getDate() -
              Number(filters.days || 7)
          );

          if (date < past) {
            return false;
          }
        }

        if (
          filters.date === "custom" &&
          filters.customDate
        ) {
          // Local date, not new Date("YYYY-MM-DD") (which is UTC
          // midnight — the day before, west of UTC).
          const selected =
            parseLocalDate(filters.customDate);

          if (
            selected &&
            date.toDateString() !==
              selected.toDateString()
          ) {
            return false;
          }
        }
      }

      //////////////////////////////////////////////////
      // USER TYPE
      //////////////////////////////////////////////////

      if (
        filters.userType ===
        "registered" &&
        isGuest(log)
      ) {
        return false;
      }

      if (
        filters.userType === "guest" &&
        !isGuest(log)
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // EXCLUDE GUESTS
      //////////////////////////////////////////////////

      if (
        filters.excludeGuests &&
        isGuest(log)
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // EXCLUDE REGISTERED USERS
      //////////////////////////////////////////////////

      if (
        filters.excludeUsers &&
        !isGuest(log)
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // USER
      //////////////////////////////////////////////////

      if (
        filters.userId !== "all" &&
        log.userId !== filters.userId
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // EXCLUDE SPECIFIC USER
      //////////////////////////////////////////////////

      if (
        filters.excludeUserId !==
          "none" &&
        log.userId ===
          filters.excludeUserId
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // EVENT
      //////////////////////////////////////////////////

      if (
        filters.event !== "all" &&
        log.event !== filters.event
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // EXCLUDE EVENT
      //////////////////////////////////////////////////

      if (
        filters.excludeEvent !==
          "none" &&
        log.event ===
          filters.excludeEvent
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // TRAFFIC SOURCE
      //////////////////////////////////////////////////

      const source =
        log.latestTrafficSource ||
        log.firstTrafficSource ||
        null;

      if (
        filters.source !== "all" &&
        source !== filters.source
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // EXCLUDE SOURCE
      //////////////////////////////////////////////////

      if (
        filters.excludeSource !==
          "none" &&
        source === filters.excludeSource
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // PAGE
      //////////////////////////////////////////////////

      if (
        filters.page !== "all" &&
        log.page !== filters.page
      ) {
        return false;
      }

      //////////////////////////////////////////////////
      // SEARCH
      //////////////////////////////////////////////////

      if (filters.search.trim()) {
        const search =
          filters.search
            .trim()
            .toLowerCase();

        const searchable = [
          log.event,
          log.userId,
          log.fullName,
          log.email,
          log.page,
          log.sessionId,
          log.visitorId,
          source,
          log.latestTrafficMedium,
          log.latestTrafficCampaign,
          log.firstTrafficSource,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        if (
          !searchable.includes(search)
        ) {
          return false;
        }
      }

      return true;
    });

    //////////////////////////////////////////////////
    // SORT
    //////////////////////////////////////////////////

    result.sort((a, b) => {
      const aDate =
        a.createdAt?.seconds || 0;

      const bDate =
        b.createdAt?.seconds || 0;

      const aUser =
        getUserName(a).toLowerCase();

      const bUser =
        getUserName(b).toLowerCase();

      switch (sortBy) {
        case "oldest":
          return aDate - bDate;

        case "userAsc":
          return aUser.localeCompare(
            bUser
          );

        case "userDesc":
          return bUser.localeCompare(
            aUser
          );

        case "eventAsc":
          return (
            (a.event || "").localeCompare(
              b.event || ""
            )
          );

        case "eventDesc":
          return (
            (b.event || "").localeCompare(
              a.event || ""
            )
          );

        case "newest":
        default:
          return bDate - aDate;
      }
    });

    return result;
  }, [
    logs,
    filters,
    sortBy,
    userMap,
  ]);

  //////////////////////////////////////////////////
  // SESSIONS
  //////////////////////////////////////////////////
  // Every logged event already carries a sessionId (see utils/logEvent.js),
  // so grouping into session blocks is exact rather than a time-gap guess.

  const sessions = useMemo(() => {
    const bySession = new Map();

    for (const log of filteredLogs) {
      const key = log.sessionId || `no-session-${log.id}`;
      const list = bySession.get(key);

      if (list) list.push(log);
      else bySession.set(key, [log]);
    }

    const now = Date.now();
    const result = [];

    for (const [sessionId, entries] of bySession) {
      const sorted = [...entries].sort((a, b) => {
        const aTime = a.createdAt?.seconds || 0;
        const bTime = b.createdAt?.seconds || 0;

        return aTime - bTime;
      });

      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      const endEvent = sorted.find(
        (log) => log.event === "session_end"
      );

      const startDate = getDate(first);
      const lastDate = getDate(last);
      const endDate = endEvent
        ? getDate(endEvent)
        : lastDate;

      const active =
        !endEvent &&
        lastDate &&
        now - lastDate.getTime() <
          SESSION_ACTIVE_WINDOW_MS;

      // A visitor can start a session as a guest and log in partway
      // through — prefer whichever entry actually identifies them.
      const identityLog =
        sorted.find((log) => log.userId) ||
        sorted.find((log) => log.email) ||
        sorted.find((log) => log.fullName) ||
        first;

      result.push({
        sessionId,
        entries: [...sorted].reverse(),
        firstEvent: first,
        startDate,
        endDate,
        active,
        pageCount: sorted.filter(
          (log) => log.event === "page_visit"
        ).length,
        eventCount: sorted.length,
        displayName: getUserName(identityLog),
        isGuestSession: !sorted.some(
          (log) => log.userId || log.email
        ),
        source:
          identityLog.latestTrafficSource ||
          identityLog.firstTrafficSource ||
          null,
      });
    }

    result.sort((a, b) => {
      const aStart = a.startDate?.getTime() || 0;
      const bStart = b.startDate?.getTime() || 0;

      switch (sortBy) {
        case "oldest":
          return aStart - bStart;

        case "userAsc":
          return a.displayName
            .toLowerCase()
            .localeCompare(b.displayName.toLowerCase());

        case "userDesc":
          return b.displayName
            .toLowerCase()
            .localeCompare(a.displayName.toLowerCase());

        case "eventAsc":
          return (a.firstEvent.event || "").localeCompare(
            b.firstEvent.event || ""
          );

        case "eventDesc":
          return (b.firstEvent.event || "").localeCompare(
            a.firstEvent.event || ""
          );

        case "newest":
        default:
          return bStart - aStart;
      }
    });

    return result;
  }, [filteredLogs, sortBy]);

  //////////////////////////////////////////////////
  // LOG ROW (shared between the flat and per-session views)
  //////////////////////////////////////////////////

  const renderLogRow = (log) => {
    const { bg, color } = eventStyle(log.event);

    const detail =
      log.page || log.mode || log.message || null;

    const source =
      log.latestTrafficSource || log.firstTrafficSource;

    return (
      <div key={log.id} style={row}>
        <div style={rowLeft}>
          <div style={eventLine}>
            <span
              style={{
                ...eventBadge,
                background: bg,
                color,
              }}
            >
              {log.event}
            </span>

            {source && (
              <span style={sourceBadge}>{source}</span>
            )}

            {isGuest(log) && (
              <span style={guestBadge}>Guest</span>
            )}
          </div>

          <div style={metaRow}>
            <span style={metaUser}>
              👤 {getUserName(log)}
            </span>

            <span style={metaDot}>·</span>

            <span style={metaTime}>
              {formatTime(log.createdAt)}
            </span>
          </div>
        </div>

        <div style={rowRight}>
          {detail && <div>{detail}</div>}

          {log.sessionId && (
            <div style={sessionText}>
              Session: {log.sessionId.slice(0, 12)}...
            </div>
          )}
        </div>
      </div>
    );
  };

  //////////////////////////////////////////////////
  // UPDATE FILTER
  //////////////////////////////////////////////////

  const updateFilter = (
    key,
    value
  ) => {
    setFilters((previous) => ({
      ...previous,
      [key]: value,
    }));
  };

  //////////////////////////////////////////////////
  // RESET
  //////////////////////////////////////////////////

  const resetFilters = () => {
    setFilters(defaultFilters);
    setSortBy("newest");
  };

  //////////////////////////////////////////////////
  // RENDER
  //////////////////////////////////////////////////

  return (
    <div style={page}>
      {/* HEADER */}

      <div style={pageHeader}>
        <div>
          <h1 style={pageTitle}>
            {tab === "activity" ? "Activity Logs" : "Admin Actions"}
          </h1>

          {tab === "activity" ? (
            <p style={pageSubtitle}>
              {logsError ? (
                <span style={{ color: "var(--color-a33622)" }}>
                  Couldn't load logs for this range. Check your connection and permissions, then try again.
                </span>
              ) : logsLoading ? (
                "Loading logs…"
              ) : filters.date === "custom" && !filters.customDate ? (
                "Pick a date to load its logs."
              ) : (
                <>
                  <strong>{sessions.length}</strong> session
                  {sessions.length === 1 ? "" : "s"} · showing{" "}
                  <strong>
                    {filteredLogs.length}
                  </strong>{" "}
                  of {logs.length} loaded events
                </>
              )}
            </p>
          ) : (
            <p style={pageSubtitle}>
              An audit trail of role, account, content, and settings changes made by administrators.
            </p>
          )}
        </div>

        {tab === "activity" && (
          <button
            onClick={() =>
              setShowAdvanced(
                !showAdvanced
              )
            }
            style={
              showAdvanced
                ? {
                    ...advancedButton,
                    ...advancedButtonActive,
                  }
                : advancedButton
            }
          >
            ⚙ Filters
          </button>
        )}
      </div>

      {/* TABS */}

      <div style={tabBar}>
        <button
          onClick={() => setTab("activity")}
          style={tab === "activity" ? { ...tabButton, ...tabButtonActive } : tabButton}
        >
          Activity Logs
        </button>
        <button
          onClick={() => setTab("adminActions")}
          style={tab === "adminActions" ? { ...tabButton, ...tabButtonActive } : tabButton}
        >
          Admin Actions
        </button>
      </div>

      {tab === "adminActions" ? (
        <AdminActionsLog />
      ) : (
        <>

      {/* SEARCH */}

      <div style={searchBox}>
        <span style={searchIcon}>
          🔎
        </span>

        <input
          value={filters.search}
          onChange={(e) =>
            updateFilter(
              "search",
              e.target.value
            )
          }
          placeholder="Search logs, users, email, event, page, session ID..."
          style={searchInput}
        />

        {filters.search && (
          <button
            onClick={() =>
              updateFilter(
                "search",
                ""
              )
            }
            style={clearSearch}
          >
            ×
          </button>
        )}
      </div>

      {confirmAllTime && (
        <AllTimeWarning
          onCancel={() => setConfirmAllTime(false)}
          onContinue={() => {
            setConfirmAllTime(false);
            updateFilter("date", "all");
          }}
        />
      )}

      {/* BASIC FILTERS */}

      <div style={filterBar}>
        <div style={filterGroup}>
          <FilterLabel>
            Date
          </FilterLabel>

          <select
            value={filters.date}
            onChange={(e) => {
              const value = e.target.value;

              // "All time" reads the entire logs collection — hold the
              // change until it's confirmed. (The select is controlled,
              // so it snaps back to the current choice meanwhile.)
              if (value === "all" && filters.date !== "all") {
                setConfirmAllTime(true);
                return;
              }

              updateFilter("date", value);
            }}
            style={select}
          >
            <option value="today">
              Today
            </option>

            <option value="yesterday">
              Yesterday
            </option>

            <option value="lastX">
              Last X days
            </option>

            <option value="custom">
              Specific date
            </option>

            <option value="all">
              All time
            </option>
          </select>

          {filters.date ===
            "lastX" && (
            <input
              type="number"
              min="1"
              value={filters.days}
              onChange={(e) =>
                updateFilter(
                  "days",
                  e.target.value
                )
              }
              style={smallInput}
              title="Number of days"
            />
          )}

          {filters.date ===
            "custom" && (
            <input
              type="date"
              value={
                filters.customDate
              }
              onChange={(e) =>
                updateFilter(
                  "customDate",
                  e.target.value
                )
              }
              style={select}
            />
          )}
        </div>

        <div style={filterGroup}>
          <FilterLabel>
            User
          </FilterLabel>

          <select
            value={filters.userId}
            onChange={(e) =>
              updateFilter(
                "userId",
                e.target.value
              )
            }
            style={select}
          >
            <option value="all">
              All users
            </option>

            <option value="guest">
              Guests
            </option>

            {userOptions.map(
              (user) => (
                <option
                  key={user.id}
                  value={user.id}
                >
                  {user.name}
                </option>
              )
            )}
          </select>
        </div>

        <div style={filterGroup}>
          <FilterLabel>
            Event
          </FilterLabel>

          <select
            value={filters.event}
            onChange={(e) =>
              updateFilter(
                "event",
                e.target.value
              )
            }
            style={select}
          >
            <option value="all">
              All events
            </option>

            {eventOptions.map(
              (event) => (
                <option
                  key={event}
                  value={event}
                >
                  {event}
                </option>
              )
            )}
          </select>
        </div>

        <div style={filterGroup}>
          <FilterLabel>
            Source
          </FilterLabel>

          <select
            value={filters.source}
            onChange={(e) =>
              updateFilter(
                "source",
                e.target.value
              )
            }
            style={select}
          >
            <option value="all">
              All sources
            </option>

            <option value="__direct__">
              Direct
            </option>

            {sourceOptions.map(
              (source) => (
                <option
                  key={source}
                  value={source}
                >
                  {source}
                </option>
              )
            )}
          </select>
        </div>

        <div style={filterGroup}>
          <FilterLabel>
            Page
          </FilterLabel>

          <select
            value={filters.page}
            onChange={(e) =>
              updateFilter(
                "page",
                e.target.value
              )
            }
            style={select}
          >
            <option value="all">
              All pages
            </option>

            {pageOptions.map(
              (page) => (
                <option
                  key={page}
                  value={page}
                >
                  {page}
                </option>
              )
            )}
          </select>
        </div>

        <div style={filterGroup}>
          <FilterLabel>
            Sort
          </FilterLabel>

          <select
            value={sortBy}
            onChange={(e) =>
              setSortBy(
                e.target.value
              )
            }
            style={select}
          >
            <option value="newest">
              Newest first
            </option>

            <option value="oldest">
              Oldest first
            </option>

            <option value="userAsc">
              User A–Z
            </option>

            <option value="userDesc">
              User Z–A
            </option>

            <option value="eventAsc">
              Event A–Z
            </option>

            <option value="eventDesc">
              Event Z–A
            </option>
          </select>
        </div>

        <button
          onClick={resetFilters}
          style={resetButton}
        >
          Reset
        </button>
      </div>

      {/* ADVANCED FILTERS */}

      {showAdvanced && (
        <div style={advancedPanel}>
          <div style={advancedHeader}>
            <div>
              <h2 style={advancedTitle}>
                Advanced Filters
              </h2>

              <p style={advancedSubtitle}>
                Combine these filters to
                narrow down exactly what
                you're looking for.
              </p>
            </div>
          </div>

          <div style={advancedGrid}>
            {/* USER TYPE */}

            <div style={advancedField}>
              <FilterLabel>
                User Type
              </FilterLabel>

              <select
                value={
                  filters.userType
                }
                onChange={(e) =>
                  updateFilter(
                    "userType",
                    e.target.value
                  )
                }
                style={select}
              >
                <option value="all">
                  Everyone
                </option>

                <option value="registered">
                  Registered users
                </option>

                <option value="guest">
                  Guests only
                </option>
              </select>
            </div>

            {/* EXCLUDE GUESTS */}

            <label style={checkboxLabel}>
              <input
                type="checkbox"
                checked={
                  filters.excludeGuests
                }
                onChange={(e) =>
                  updateFilter(
                    "excludeGuests",
                    e.target.checked
                  )
                }
              />

              <span>
                Exclude guests
              </span>
            </label>

            {/* EXCLUDE USERS */}

            <label style={checkboxLabel}>
              <input
                type="checkbox"
                checked={
                  filters.excludeUsers
                }
                onChange={(e) =>
                  updateFilter(
                    "excludeUsers",
                    e.target.checked
                  )
                }
              />

              <span>
                Exclude registered users
              </span>
            </label>

            {/* EXCLUDE SPECIFIC USER */}

            <div style={advancedField}>
              <FilterLabel>
                Exclude User
              </FilterLabel>

              <select
                value={
                  filters.excludeUserId
                }
                onChange={(e) =>
                  updateFilter(
                    "excludeUserId",
                    e.target.value
                  )
                }
                style={select}
              >
                <option value="none">
                  Don't exclude a user
                </option>

                {userOptions.map(
                  (user) => (
                    <option
                      key={user.id}
                      value={user.id}
                    >
                      {user.name}
                    </option>
                  )
                )}
              </select>
            </div>

            {/* EXCLUDE EVENT */}

            <div style={advancedField}>
              <FilterLabel>
                Exclude Event
              </FilterLabel>

              <select
                value={
                  filters.excludeEvent
                }
                onChange={(e) =>
                  updateFilter(
                    "excludeEvent",
                    e.target.value
                  )
                }
                style={select}
              >
                <option value="none">
                  Don't exclude an event
                </option>

                {eventOptions.map(
                  (event) => (
                    <option
                      key={event}
                      value={event}
                    >
                      {event}
                    </option>
                  )
                )}
              </select>
            </div>

            {/* EXCLUDE SOURCE */}

            <div style={advancedField}>
              <FilterLabel>
                Exclude Source
              </FilterLabel>

              <select
                value={
                  filters.excludeSource
                }
                onChange={(e) =>
                  updateFilter(
                    "excludeSource",
                    e.target.value
                  )
                }
                style={select}
              >
                <option value="none">
                  Don't exclude a source
                </option>

                {sourceOptions.map(
                  (source) => (
                    <option
                      key={source}
                      value={source}
                    >
                      {source}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* ACTIVE FILTER SUMMARY */}

      <div style={summaryBar}>
        <span>
          Showing{" "}
          <strong>
            {filteredLogs.length}
          </strong>{" "}
          events
        </span>

        {filters.userId !==
          "all" && (
          <FilterChip
            label={`User: ${
              filters.userId ===
              "guest"
                ? "Guests"
                : userMap[
                    filters.userId
                  ] ||
                  filters.userId
            }`}
            onRemove={() =>
              updateFilter(
                "userId",
                "all"
              )
            }
          />
        )}

        {filters.event !==
          "all" && (
          <FilterChip
            label={`Event: ${filters.event}`}
            onRemove={() =>
              updateFilter(
                "event",
                "all"
              )
            }
          />
        )}

        {filters.source !==
          "all" && (
          <FilterChip
            label={`Source: ${filters.source}`}
            onRemove={() =>
              updateFilter(
                "source",
                "all"
              )
            }
          />
        )}

        {filters.page !==
          "all" && (
          <FilterChip
            label={`Page: ${filters.page}`}
            onRemove={() =>
              updateFilter(
                "page",
                "all"
              )
            }
          />
        )}

        {filters.excludeGuests && (
          <FilterChip
            label="Excluding guests"
            onRemove={() =>
              updateFilter(
                "excludeGuests",
                false
              )
            }
          />
        )}

        {filters.excludeUsers && (
          <FilterChip
            label="Excluding users"
            onRemove={() =>
              updateFilter(
                "excludeUsers",
                false
              )
            }
          />
        )}
      </div>

      {/* SESSION LIST */}

      <div style={list}>
        {sessions.map((session) => {
          const isOpen =
            !!expandedSessions[session.sessionId];

          return (
            <div
              key={session.sessionId}
              style={sessionCard}
            >
              <button
                onClick={() =>
                  toggleSession(session.sessionId)
                }
                style={sessionHeaderButton}
              >
                <div style={sessionHeaderLeft}>
                  <span style={sessionChevron(isOpen)}>
                    ▾
                  </span>

                  <div>
                    <div style={sessionUserLine}>
                      <span style={sessionUserName}>
                        {session.displayName}
                      </span>

                      {session.isGuestSession && (
                        <span style={guestBadge}>
                          Guest
                        </span>
                      )}

                      {session.source && (
                        <span style={sourceBadge}>
                          {session.source}
                        </span>
                      )}
                    </div>

                    <div style={sessionMetaLine}>
                      {formatDate(session.startDate)}
                      {" → "}
                      {session.active ? (
                        <span style={activeText}>
                          Active
                        </span>
                      ) : (
                        formatDate(session.endDate)
                      )}
                    </div>
                  </div>
                </div>

                <div style={sessionHeaderRight}>
                  {session.active && (
                    <span style={activeBadge}>
                      Active
                    </span>
                  )}

                  <span style={countBadge}>
                    {session.pageCount} page
                    {session.pageCount === 1 ? "" : "s"}
                  </span>

                  <span style={countBadgeMuted}>
                    {session.eventCount} event
                    {session.eventCount === 1 ? "" : "s"}
                  </span>
                </div>
              </button>

              {isOpen && (
                <div style={sessionBody}>
                  {session.entries.map(renderLogRow)}
                </div>
              )}
            </div>
          );
        })}

        {sessions.length === 0 && (
          <div
            style={
              emptyState
            }
          >
            <span
              style={
                emptyIcon
              }
            >
              🔍
            </span>

            <p
              style={
                emptyText
              }
            >
              No logs match
              your current
              filters.
            </p>

            <button
              onClick={
                resetFilters
              }
              style={
                resetButton
              }
            >
              Clear Filters
            </button>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}

function FilterLabel({
  children,
}) {
  return (
    <label style={filterLabel}>
      {children}
    </label>
  );
}

function FilterChip({
  label,
  onRemove,
}) {
  return (
    <div style={filterChip}>
      <span>{label}</span>

      <button
        onClick={onRemove}
        style={chipButton}
      >
        ×
      </button>
    </div>
  );
}

/* ───────────────────────────── */
/* STYLES */
/* ───────────────────────────── */

const page = {
  maxWidth: "1100px",
};

const pageHeader = {
  display: "flex",
  justifyContent:
    "space-between",
  alignItems: "center",
  gap: "20px",
  marginBottom: "20px",
  flexWrap: "wrap",
};

const pageTitle = {
  fontSize: "26px",
  fontWeight: "normal",
  color: "var(--color-3d2200)",
  margin: "0 0 4px",
  fontFamily:
    "'Georgia', serif",
};

const pageSubtitle = {
  fontSize: "14px",
  color: "var(--color-9b7040)",
  fontFamily:
    "sans-serif",
  margin: 0,
};

const tabBar = {
  display: "flex",
  gap: "8px",
  marginBottom: "16px",
};

const tabButton = {
  padding: "8px 16px",
  borderRadius: "999px",
  border: "1px solid var(--color-eddfc8)",
  background: "var(--color-fffdf9)",
  color: "var(--color-7a4f10)",
  fontSize: "13px",
  fontFamily: "sans-serif",
  cursor: "pointer",
};

const tabButtonActive = {
  background: "linear-gradient(135deg, var(--color-c97c2e), var(--color-a85e18))",
  color: "var(--color-fff8ee)",
  borderColor: "transparent",
};

const searchBox = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  background: "var(--color-fffdf9)",
  border:
    "1px solid var(--color-eddfc8)",
  borderRadius: "12px",
  padding: "10px 14px",
  marginBottom: "12px",
};

const searchIcon = {
  fontSize: "15px",
};

const searchInput = {
  flex: 1,
  border: "none",
  outline: "none",
  background:
    "transparent",
  color: "var(--color-3d2200)",
  fontFamily:
    "sans-serif",
  fontSize: "14px",
};

const clearSearch = {
  border: "none",
  background:
    "transparent",
  color: "var(--color-9b7040)",
  fontSize: "20px",
  cursor: "pointer",
};

const filterBar = {
  display: "flex",
  gap: "12px",
  alignItems:
    "flex-end",
  marginBottom: "12px",
  flexWrap: "wrap",
  background: "var(--color-fffdf9)",
  border:
    "1px solid var(--color-eddfc8)",
  borderRadius: "14px",
  padding: "14px 16px",
};

const filterGroup = {
  display: "flex",
  flexDirection:
    "column",
  gap: "5px",
};

const filterLabel = {
  fontSize: "11px",
  color: "var(--color-9b7040)",
  fontFamily:
    "sans-serif",
  textTransform:
    "uppercase",
  letterSpacing:
    "0.04em",
};

const select = {
  padding: "8px 10px",
  borderRadius: "8px",
  border:
    "1px solid var(--color-eddfc8)",
  background: "var(--color-fdf8f3)",
  fontSize: "13px",
  fontFamily:
    "sans-serif",
  color: "var(--color-3d2200)",
  outline: "none",
  minWidth: "130px",
};

const smallInput = {
  ...select,
  minWidth: "70px",
  width: "70px",
};

const advancedButton = {
  padding: "9px 15px",
  borderRadius: "9px",
  border:
    "1px solid var(--color-eddfc8)",
  background: "var(--color-fffdf9)",
  color: "var(--color-7a4f10)",
  cursor: "pointer",
  fontFamily:
    "sans-serif",
};

const advancedButtonActive = {
  background:
    "linear-gradient(135deg, var(--color-c97c2e), var(--color-a85e18))",
  color: "var(--color-fff8ee)",
  borderColor:
    "transparent",
};

const advancedPanel = {
  background: "var(--color-fffdf9)",
  border:
    "1px solid var(--color-eddfc8)",
  borderRadius: "14px",
  padding: "18px",
  marginBottom: "12px",
};

const advancedHeader = {
  marginBottom: "15px",
};

const advancedTitle = {
  margin: 0,
  color: "var(--color-3d2200)",
  fontFamily:
    "'Georgia', serif",
  fontSize: "19px",
};

const advancedSubtitle = {
  margin: "4px 0 0",
  color: "var(--color-9b7040)",
  fontSize: "12px",
  fontFamily:
    "sans-serif",
};

const advancedGrid = {
  display: "grid",
  gridTemplateColumns:
    "repeat(auto-fit, minmax(200px, 1fr))",
  gap: "15px",
  alignItems: "end",
};

const advancedField = {
  display: "flex",
  flexDirection:
    "column",
  gap: "5px",
};

const checkboxLabel = {
  display: "flex",
  alignItems:
    "center",
  gap: "8px",
  minHeight: "36px",
  fontSize: "13px",
  color: "var(--color-5c3a1e)",
  fontFamily:
    "sans-serif",
  cursor: "pointer",
};

const resetButton = {
  padding: "8px 13px",
  borderRadius: "8px",
  border:
    "1px solid var(--color-eddfc8)",
  background: "var(--color-f8eee3)",
  color: "var(--color-7a4f10)",
  cursor: "pointer",
  fontFamily:
    "sans-serif",
};

const summaryBar = {
  display: "flex",
  alignItems:
    "center",
  gap: "7px",
  flexWrap: "wrap",
  marginBottom: "12px",
  fontSize: "12px",
  color: "var(--color-9b7040)",
  fontFamily:
    "sans-serif",
};

const filterChip = {
  display: "flex",
  alignItems:
    "center",
  gap: "5px",
  background: "var(--color-f4e7d4)",
  color: "var(--color-7a4f10)",
  borderRadius:
    "999px",
  padding: "4px 8px 4px 10px",
};

const chipButton = {
  border: "none",
  background:
    "transparent",
  color: "var(--color-7a4f10)",
  cursor: "pointer",
  fontSize: "15px",
  padding: 0,
  lineHeight: 1,
};

const list = {
  display: "flex",
  flexDirection:
    "column",
  gap: "8px",
};

const row = {
  display: "flex",
  justifyContent:
    "space-between",
  alignItems:
    "center",
  background: "var(--color-fffdf9)",
  border:
    "1px solid var(--color-eddfc8)",
  borderRadius: "12px",
  padding: "12px 16px",
  gap: "12px",
  flexWrap: "wrap",
};

const rowLeft = {
  display: "flex",
  flexDirection:
    "column",
  gap: "6px",
};

const rowRight = {
  fontSize: "12px",
  fontFamily:
    "sans-serif",
  color: "var(--color-9b7040)",
  textAlign: "right",
  maxWidth: "280px",
  wordBreak:
    "break-word",
};

const eventLine = {
  display: "flex",
  alignItems:
    "center",
  gap: "6px",
  flexWrap: "wrap",
};

const eventBadge = {
  display: "inline-block",
  fontSize: "11px",
  padding:
    "3px 10px",
  borderRadius:
    "999px",
  fontFamily:
    "sans-serif",
  letterSpacing:
    "0.03em",
  fontWeight: "500",
};

const sourceBadge = {
  display: "inline-block",
  fontSize: "10px",
  padding:
    "3px 8px",
  borderRadius:
    "999px",
  background: "var(--color-e8f0e4)",
  color: "var(--color-49653c)",
  fontFamily:
    "sans-serif",
};

const guestBadge = {
  display: "inline-block",
  fontSize: "10px",
  padding:
    "3px 8px",
  borderRadius:
    "999px",
  background: "var(--color-f1e7dc)",
  color: "var(--color-87684b)",
  fontFamily:
    "sans-serif",
};

const metaRow = {
  display: "flex",
  alignItems:
    "center",
  gap: "6px",
};

const metaUser = {
  fontSize: "12px",
  fontFamily:
    "sans-serif",
  color: "var(--color-5c3a1e)",
};

const metaDot = {
  fontSize: "12px",
  color: "var(--color-c8a87a)",
};

const metaTime = {
  fontSize: "12px",
  fontFamily:
    "sans-serif",
  color: "var(--color-9b7040)",
};

const sessionText = {
  marginTop: "4px",
  fontSize: "10px",
  fontFamily:
    "monospace",
  color: "var(--color-b9966a)",
};

const emptyState = {
  textAlign: "center",
  padding: "50px 20px",
};

const emptyIcon = {
  fontSize: "36px",
  display: "block",
  marginBottom: "10px",
};

const emptyText = {
  color: "var(--color-b08050)",
  fontFamily:
    "sans-serif",
  fontStyle:
    "italic",
  margin: 0,
};

const sessionCard = {
  background: "var(--color-fffdf9)",
  border: "1px solid var(--color-eddfc8)",
  borderRadius: "14px",
  overflow: "hidden",
};

const sessionHeaderButton = {
  width: "100%",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: "12px",
  padding: "14px 16px",
  background: "transparent",
  border: "none",
  cursor: "pointer",
  textAlign: "left",
  flexWrap: "wrap",
  fontFamily: "sans-serif",
};

const sessionHeaderLeft = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  minWidth: 0,
};

const sessionChevron = (open) => ({
  display: "inline-block",
  fontSize: "12px",
  color: "var(--color-a85e18)",
  transition: "transform 0.15s",
  transform: open ? "rotate(0deg)" : "rotate(-90deg)",
});

const sessionUserLine = {
  display: "flex",
  alignItems: "center",
  gap: "6px",
  flexWrap: "wrap",
};

const sessionUserName = {
  fontSize: "14px",
  fontWeight: "600",
  color: "var(--color-3d2200)",
  fontFamily: "sans-serif",
};

const sessionMetaLine = {
  fontSize: "12px",
  color: "var(--color-9b7040)",
  fontFamily: "sans-serif",
  marginTop: "3px",
};

const activeText = {
  color: "var(--color-2f7d4f)",
  fontWeight: "600",
};

const sessionHeaderRight = {
  display: "flex",
  alignItems: "center",
  gap: "6px",
  flexWrap: "wrap",
};

const activeBadge = {
  display: "inline-block",
  fontSize: "10px",
  padding: "3px 9px",
  borderRadius: "999px",
  background: "var(--color-dcfce7)",
  color: "var(--color-166534)",
  fontFamily: "sans-serif",
  fontWeight: "600",
};

const countBadge = {
  display: "inline-block",
  fontSize: "10px",
  padding: "3px 9px",
  borderRadius: "999px",
  background: "var(--color-f4e7d4)",
  color: "var(--color-7a4f10)",
  fontFamily: "sans-serif",
};

const countBadgeMuted = {
  display: "inline-block",
  fontSize: "10px",
  padding: "3px 9px",
  borderRadius: "999px",
  background: "var(--color-f0e9df)",
  color: "var(--color-8a7860)",
  fontFamily: "sans-serif",
};

const sessionBody = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
  padding: "10px 12px 12px",
  borderTop: "1px solid var(--color-f0e4d0)",
};