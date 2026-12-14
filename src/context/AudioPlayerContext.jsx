import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import { trackListenTime, trackPlay, recordListen, noteSession } from "../utils/listenTracker";
import { saveListenProgress } from "../utils/listenProgress";
import { getLocalBlobUrl } from "../utils/offlineDownloads";
import { loadPlayerSettings, savePlayerSettings, applyAdminDefaults, ADMIN_DEFAULTABLE, loadQueue, saveQueue, loadHistory, saveHistory, slimTrack } from "../utils/playerSettings";
import { useShutdown } from "./ShutdownContext";
import { resolveAudioConfig } from "../data/audioPageDefaults";
import { supabase } from "../supabase";
import useCastSync from "../hooks/useCastSync";
import { setAppBusy } from "../utils/appUpdate";
import { CHURCH_NAME } from "../church";

const AudioPlayerContext = createContext();

const TYPE_LABELS = { sermon: "Sermon", homily: "Homily", sundayschool: "Sunday School" };
const SUMMARIZABLE_TYPES = new Set(["sermon", "homily", "sundayschool"]);

export function AudioPlayerProvider({ children }) {
  const audioRef = useRef(null);
  const currentRef = useRef(null);
  const userRef = useRef(null);
  const lastTimeRef = useRef(null);
  const pendingSecondsRef = useRef(0);
  const sessionRef = useRef({ seconds: 0, lastAt: 0 });
  const playedCurrentRef = useRef(null);
  const pendingResumeRef = useRef(null);
  const pendingAutoplayRef = useRef(true);
  const autoResumeAttemptedRef = useRef(false);
  const autoSummarizedRef = useRef(new Set());

  const [current, setCurrent] = useState(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [isPlaying, setIsPlaying] = useState(false);
  const [playError, setPlayError] = useState("");
  // True while a track is being prepared or the audio element is buffering.
  const [isLoading, setIsLoading] = useState(false);

  // Automatic Audio Outro (Audio Page Manager → Outro). When a recording ends
  // on its own, the SAME audio element is pointed at the outro file (reusing the
  // element the listener already started is what lets mobile browsers allow the
  // hand-off without a new tap). Phases:
  //   null      – normal playback
  //   "playing" – the outro is playing (UI shows the outro title)
  //   "done"    – the outro finished (or couldn't play); the element still holds
  //               the outro, but the player shows the finished recording
  const [outroPhase, setOutroPhase] = useState(null);
  const [outroSrc, setOutroSrc] = useState("");
  const [outroBlocked, setOutroBlocked] = useState(false); // browser refused to auto-start it
  const [loadNonce, setLoadNonce] = useState(0);
  const outroPhaseRef = useRef(null);
  const outroDurationRef = useRef(0); // the finished recording's length, shown again after the outro
  const outroWatchRef = useRef(null);
  const lastSeekAtRef = useRef(0);
  const setPhase = (phase) => { outroPhaseRef.current = phase; setOutroPhase(phase); };
  const clearOutroTimers = () => { clearTimeout(outroWatchRef.current); outroWatchRef.current = null; };

  // Player preferences (skip intervals, speed, volume, repeat, shuffle...) —
  // remembered per device, see utils/playerSettings.js.
  // The visitor's own choices (rawSettings) with the admin's playback defaults
  // (Audio Page Manager → Playback) filled in under anything they haven't changed.
  const { audioPages } = useShutdown() || {};
  const adminConfig = useMemo(() => resolveAudioConfig(audioPages), [audioPages]);
  const adminPlayback = adminConfig.playback;
  const adminQuality = adminConfig.advanced.quality;
  const [rawSettings, setSettings] = useState(loadPlayerSettings);
  const settings = useMemo(() => applyAdminDefaults(rawSettings, adminPlayback), [rawSettings, adminPlayback]);
  const settingsRef = useRef(settings);
  const playbackRef = useRef(adminPlayback);
  playbackRef.current = adminPlayback;
  const qualityRef = useRef(adminQuality);
  qualityRef.current = adminQuality;
  const cast = useCastSync({
    audioRef,
    current,
    audioUrl,
    getRemoteUrl: async (sermon) => requestDownloadUrl(sermon, auth.currentUser ? await auth.currentUser.getIdToken() : null),
  });
  const updateSettings = useCallback((patch) => {
    setSettings((prev) => {
      const changes = typeof patch === "function" ? patch(prev) : patch;
      const next = { ...prev, ...changes };
      // Changing speed or a skip interval makes it the visitor's own choice.
      next.touched = { ...prev.touched, ...Object.fromEntries(ADMIN_DEFAULTABLE.filter((k) => k in changes).map((k) => [k, true])) };
      savePlayerSettings(next);
      return next;
    });
  }, []);

  // Recently played, most recent first (persisted).
  const [history, setHistory] = useState(loadHistory);
  const historyRef = useRef(history);
  // Tracks already played out of the queue this session — what "repeat
  // queue" loops back through when the queue runs dry.
  const queuePastRef = useRef([]);
  // What to retry if playback failed before/while loading.
  const lastRequestRef = useRef(null);

  // Shared progress so any consumer (mini player, desktop mini player,
  // the full player page) can show a scrubber without each attaching
  // its own timeupdate/loadedmetadata listeners.
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);

  // While a track is loaded (playing or paused) the app must not refresh
  // itself for an update — the loaded track isn't restored after a reload.
  // (Utils/appUpdate falls back to the "New version available" bar instead.)
  useEffect(() => {
    setAppBusy("audio", !!current);
    return () => setAppBusy("audio", false);
  }, [current]);

  // "Play Next" queue — a plain array of sermon objects. Newest
  // "Play Next" goes to the front, ahead of whatever was queued
  // before it (same convention as Spotify/Apple Music).
  const [queue, setQueue] = useState(loadQueue);
  const queueRef = useRef(queue);

  // Sleep timer: null (off), "duration" (counting down to a pause),
  // or "endOfTrack" (pause when the current track ends instead of
  // advancing the queue).
  const [sleepTimerMode, setSleepTimerMode] = useState(null);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState(null);
  const [sleepTimerRemaining, setSleepTimerRemaining] = useState(0);

  useEffect(() => {
    currentRef.current = current;
  }, [current]);

  useEffect(() => { settingsRef.current = settings; }, [settings]);

  // "Remember the listener's last speed" switched OFF: every new track starts
  // at the default speed again.
  useEffect(() => {
    if (adminPlayback.rememberSpeed) return;
    setSettings((prev) => (prev.touched.speed ? { ...prev, touched: { ...prev.touched, speed: false } } : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, adminPlayback.rememberSpeed]);

  // Background playback switched OFF: audio stops when the app is sent to the
  // background (tab hidden, phone locked / app switched).
  useEffect(() => {
    if (adminPlayback.backgroundPlayback) return undefined;
    const onHide = () => {
      if (document.visibilityState === "hidden") audioRef.current?.pause();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [adminPlayback.backgroundPlayback]);
  useEffect(() => { historyRef.current = history; saveHistory(history); }, [history]);
  // The queue survives reloads.
  useEffect(() => { queueRef.current = queue; saveQueue(queue); }, [queue]);

  // Apply speed / volume / mute to the audio element. defaultPlaybackRate is
  // what a freshly loaded track starts at, so the chosen speed sticks.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // While casting, this element keeps time silently at 1× and the TV plays.
    const rate = cast.casting || outroPhase === "playing" ? 1 : settings.speed; // the outro always plays at normal speed
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
    audio.volume = settings.volume;
    audio.muted = settings.muted || cast.casting;
  }, [settings.speed, settings.volume, settings.muted, audioUrl, cast.casting, outroPhase]);

  // Loading indicator + playback errors from the element itself.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    const busy = () => setIsLoading(true);
    const ready = () => setIsLoading(false);
    const failed = () => {
      setIsLoading(false);
      if (outroPhaseRef.current) return; // an outro that can't load is handled quietly elsewhere
      if (!audio.getAttribute("src")) return;
      setPlayError(navigator.onLine ? "This audio couldn't be loaded." : "You're offline and this audio isn't available. Tap to retry once you're back online.");
    };
    audio.addEventListener("loadstart", busy);
    audio.addEventListener("waiting", busy);
    audio.addEventListener("canplay", ready);
    audio.addEventListener("playing", ready);
    audio.addEventListener("error", failed);
    return () => {
      audio.removeEventListener("loadstart", busy);
      audio.removeEventListener("waiting", busy);
      audio.removeEventListener("canplay", ready);
      audio.removeEventListener("playing", ready);
      audio.removeEventListener("error", failed);
    };
  }, []);

  // Picks back up a signed-in listener's last in-progress track on app
  // open — loaded and seeked to the right spot, but not auto-played
  // (browsers block audio.play() without a real tap anyway, and even
  // where they wouldn't, starting sermon audio the instant the app
  // opens with no warning would be a bad surprise). One tap on the
  // mini player's Play button — a real user gesture — continues it.
  // Only ever attempted once per page load, and never if the listener
  // already started something else before this resolves.
  useEffect(() => onAuthStateChanged(auth, (user) => {
    userRef.current = user;
    if (!user || autoResumeAttemptedRef.current) return;
    autoResumeAttemptedRef.current = true;
    if (!playbackRef.current.rememberPosition) return;

    (async () => {
      try {
        const userSnap = await getDoc(doc(db, "users", user.uid));
        const lastPlayed = userSnap.exists() ? userSnap.data().lastPlayed : null;
        if (!lastPlayed?.audioId || currentRef.current) return;

        const audioSnap = await getDoc(doc(db, "audio", lastPlayed.audioId));
        if (!audioSnap.exists() || currentRef.current) return;

        const sermon = { id: audioSnap.id, ...audioSnap.data() };
        playSermon(sermon, { resumeAt: lastPlayed.position, autoplay: false });
      } catch (error) {
        console.warn("Couldn't restore last-played audio", error);
      }
    })();
  }), []);

  const flushListenTime = useCallback(() => {
    const seconds = Math.floor(pendingSecondsRef.current);
    const sermon = currentRef.current;
    const user = userRef.current;

    if (!seconds || !sermon || !user) return;

    pendingSecondsRef.current -= seconds;
    void trackListenTime({
      userId: user.uid,
      sermonId: sermon.id,
      title: sermon.title,
      speaker: sermon.speaker,
      seconds,
      type: sermon.type,
      isDoctrine: sermon.collection === "doctrineWeeks",
    });

    // A session is continuous listening with no gap over 10 minutes.
    const now = Date.now();
    if (now - sessionRef.current.lastAt > 10 * 60 * 1000) sessionRef.current.seconds = 0;
    sessionRef.current.seconds += seconds;
    sessionRef.current.lastAt = now;
    void noteSession(user.uid, sessionRef.current.seconds);
  }, []);

  // Powers the "Completed" / "Resume" / "Not Started" state shown on
  // audio cards. `completed` forces status to "completed" regardless
  // of the reported duration — used on the "ended" event, since a
  // slightly-off duration shouldn't stop a fully-played track from
  // reading as complete.
  const saveProgressNow = useCallback((completed = false) => {
    const audio = audioRef.current;
    const sermon = currentRef.current;
    const user = userRef.current;
    if (!audio || !sermon || !user) return;
    if (outroPhaseRef.current) return; // the element holds the outro, not the recording
    if (!playbackRef.current.rememberPosition) return; // admin turned "remember playback position" off
    const duration = audio.duration || 0;
    const position = completed ? duration : audio.currentTime;
    void saveListenProgress(user.uid, sermon.id, { position, duration });
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;

    const onPlay = () => {
      lastTimeRef.current = audio.currentTime;
      setIsPlaying(true);

      const sermon = currentRef.current;
      const user = userRef.current;
      if (sermon && playedCurrentRef.current !== sermon.id) {
        playedCurrentRef.current = sermon.id;
        // Guest-inclusive — the only thing that records a guest listen
        // at all. Feeds the admin Audio Stats page.
        void recordListen({ sermonId: sermon.id, userId: user?.uid || null });
        if (user) {
          void trackPlay({
            userId: user.uid,
            sermonId: sermon.id,
            title: sermon.title,
            speaker: sermon.speaker,
          });
        }
      }
    };

    const onTimeUpdate = () => {
      const previousTime = lastTimeRef.current;
      const elapsed = audio.currentTime - previousTime;
      lastTimeRef.current = audio.currentTime;
      if (outroPhaseRef.current) return; // outro time isn't listening time for the recording

      // Ignore seeks and discontinuities; only actual adjacent playback counts.
      if (Number.isFinite(elapsed) && elapsed > 0 && elapsed <= 5) {
        pendingSecondsRef.current += elapsed;
        if (pendingSecondsRef.current >= 30) {
          flushListenTime();
          saveProgressNow();
        }
      }
    };

    const onStop = (event) => {
      flushListenTime();
      saveProgressNow(event?.type === "ended");
      lastTimeRef.current = null;
      setIsPlaying(false);
    };

    audio.addEventListener("play", onPlay);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("pause", onStop);
    audio.addEventListener("ended", onStop);

    return () => {
      flushListenTime();
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("pause", onStop);
      audio.removeEventListener("ended", onStop);
    };
  }, [flushListenTime, saveProgressNow]);

  // Shared progress/duration — separate from the tracking listeners
  // above so this stays simple regardless of how that logic evolves.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;

    // After the outro, the bar keeps showing the finished recording (full).
    const onTime = () => { if (outroPhaseRef.current !== "done") setCurrentTime(audio.currentTime); };
    const onMeta = () => { if (outroPhaseRef.current !== "done") setDuration(audio.duration || 0); };

    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onMeta);
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onMeta);
    };
  }, []);

  useEffect(() => {
    const flushOnHidden = () => {
      if (document.visibilityState === "hidden") {
        flushListenTime();
        saveProgressNow();
      }
    };
    const flushOnPageHide = () => {
      flushListenTime();
      saveProgressNow();
    };
    document.addEventListener("visibilitychange", flushOnHidden);
    window.addEventListener("pagehide", flushOnPageHide);
    return () => {
      document.removeEventListener("visibilitychange", flushOnHidden);
      window.removeEventListener("pagehide", flushOnPageHide);
    };
  }, [flushListenTime, saveProgressNow]);

  useEffect(() => {
    if (!current || !audioUrl || !audioRef.current) return;
    const audio = audioRef.current;
    playedCurrentRef.current = null;
    lastTimeRef.current = null;
    audio.load();

    const resumeAt = pendingResumeRef.current;
    pendingResumeRef.current = null;
    if (resumeAt) {
      const onLoaded = () => {
        audio.currentTime = resumeAt;
        audio.removeEventListener("loadedmetadata", onLoaded);
      };
      audio.addEventListener("loadedmetadata", onLoaded);
    }

    const shouldAutoplay = pendingAutoplayRef.current;
    pendingAutoplayRef.current = true; // reset to the default for next time
    if (cast.isCastingRef.current) cast.castLoad(resumeAt || 0, shouldAutoplay);
    if (shouldAutoplay) audio.play().catch(() => setIsPlaying(false));
  }, [current, audioUrl, loadNonce]);

  // Fires a silent, non-blocking AI summary generation the first time a
  // never-summarized track is played, instead of waiting for someone to
  // press "Summarize with AI" — the edge function itself dedupes
  // (returns the cached summary, or a no-op if one's already being
  // generated), so this doesn't multiply Groq usage even if several
  // listeners start the same untranscribed track around the same time.
  // Failures are swallowed on purpose: this is a background nice-to-have,
  // never something that should interrupt or error out playback.
  const triggerAutoSummary = (sermon, resolvedUrl) => {
    if (!sermon?.id || !SUMMARIZABLE_TYPES.has(sermon.type)) return;
    if (sermon.aiSummary) return;
    if (autoSummarizedRef.current.has(sermon.id)) return;
    const user = auth.currentUser;
    if (!user) return; // summarize-audio requires a signed-in caller

    autoSummarizedRef.current.add(sermon.id);
    (async () => {
      try {
        const token = await user.getIdToken();
        // A smaller, speech-optimized copy (made at upload time) keeps
        // long recordings under Groq's 25MB cap — resolve its own
        // signed URL rather than reusing the full-quality playback one.
        // Falls back to the already-resolved playback URL for audio
        // uploaded before that copy existed.
        const audioUrl = sermon.transcribeStorageKey
          ? await requestDownloadUrl({ audioStorageKey: sermon.transcribeStorageKey }, token)
          : resolvedUrl;
        await supabase.functions.invoke("summarize-audio", {
          headers: { Authorization: `Bearer ${token}` },
          body: { audioId: sermon.id, audioUrl, audioType: sermon.type, title: sermon.title || "Untitled audio" },
        });
      } catch (error) {
        console.warn("Background AI summary generation failed", error);
      }
    })();
  };

  const requestDownloadUrl = async (sermon, token) => {
    // Passing the storage key directly (when we already have it) skips
    // a redundant server-side Firestore lookup — the id/collection path
    // stays as a fallback for callers that only have an id.
    // "Data saver" quality (Audio Page Manager → Advanced) streams the small
    // voice-quality copy made at upload time, when the recording has one.
    const streamKey = qualityRef.current === "saver" && sermon.transcribeStorageKey ? sermon.transcribeStorageKey : sermon.audioStorageKey;
    const body = streamKey
      ? { storageKey: streamKey }
      : { audioId: sermon.id, collection: sermon.collection || "audio" };

    const { data, error } = await supabase.functions.invoke("audio-download-url", {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body,
    });
    if (error || !data?.url) {
      const body = await error?.context?.json().catch(() => null);
      const err = new Error(body?.error || error?.message || "Audio is unavailable.");
      err.status = error?.context?.status;
      throw err;
    }
    return data.url;
  };

  // Listening doesn't require an account — logged-in users still send
  // their token (so listen tracking + any future access rules work),
  // but a missing/anonymous user is not blocked from playing.
  // `options.resumeAt` (seconds) seeks there once metadata loads —
  // used by the "Resume" button on a card that was left partway
  // through. `options.autoplay` (default true) set to false loads and
  // seeks without calling .play() — used by the app-open auto-resume
  // effect above, which shouldn't start sound without a real tap.
  const playSermon = async (sermon, options = {}) => {
    flushListenTime();
    const user = auth.currentUser;
    lastRequestRef.current = { sermon, options: { ...options, fromHistory: false } };
    setPlayError("");
    setIsLoading(true);
    try {
      let url;

      if (!navigator.onLine) {
        // Offline: only a downloaded-for-offline copy can play at all —
        // there's nothing to fall back to fetch a signed URL from.
        url = user ? await getLocalBlobUrl(user.uid, sermon.id) : null;
        if (!url) {
          setPlayError("You're offline and this hasn't been downloaded for offline listening. Tap to retry once you're back online.");
          setIsLoading(false);
          return;
        }
      } else {
        try {
          url = await requestDownloadUrl(sermon, user ? await user.getIdToken() : null);
        } catch (err) {
          // A stale cached ID token is a common, silent cause of "audio
          // won't play" — retry once with a forced-fresh token before
          // surfacing an error to the user.
          if (err.status === 401 && user) {
            url = await requestDownloadUrl(sermon, await user.getIdToken(true));
          } else {
            throw err;
          }
        }
      }

      pendingResumeRef.current = options.resumeAt || null;
      pendingAutoplayRef.current = options.autoplay !== false;
      // A new recording never inherits the previous one's outro state.
      clearOutroTimers();
      setOutroBlocked(false);
      setPhase(null);
      setLoadNonce((n) => n + 1);
      setAudioUrl(url);
      setCurrent(sermon);
      if (!options.fromHistory) {
        setHistory((h) => [slimTrack(sermon), ...h.filter((x) => x.id !== sermon.id)].slice(0, 30));
      }
      if (navigator.onLine) triggerAutoSummary(sermon, url);
    } catch (error) {
      console.error("Unable to prepare private audio", error);
      setIsLoading(false);
      setPlayError(navigator.onLine ? error.message || "Audio is unavailable." : "You're offline. Tap to retry once you're back online.");
    }
  };

  // Re-attempts whatever last failed (or reloads the current track at its
  // current position).
  const retryPlayback = () => {
    const req = lastRequestRef.current;
    if (!req) return;
    const resumeAt = currentRef.current?.id === req.sermon.id ? audioRef.current?.currentTime || req.options.resumeAt : req.options.resumeAt;
    playSermon(req.sermon, { ...req.options, resumeAt, autoplay: true });
  };

  const togglePlay = () => {
    if (!audioRef.current) return;

    if (audioRef.current.paused) {
      audioRef.current.play().catch(() => setIsPlaying(false));
    } else {
      audioRef.current.pause();
    }
  };

  const seekTo = (seconds) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, Math.min(seconds, audioRef.current.duration || seconds));
  };

  //////////////////////////////////////////////////
  // PLAY NEXT QUEUE
  //////////////////////////////////////////////////

  const playSermonRef = useRef(null);
  playSermonRef.current = playSermon;
  const sleepModeRef = useRef(null);
  sleepModeRef.current = sleepTimerMode;

  const playNext = (sermon) => {
    setQueue((q) => [slimTrack(sermon), ...q.filter((s) => s.id !== sermon.id)]);
  };

  const removeFromQueue = (index) => {
    setQueue((q) => q.filter((_, i) => i !== index));
  };

  const clearQueue = () => {
    queuePastRef.current = [];
    setQueue([]);
  };

  // Drag-and-drop / arrow reordering in the queue sheet.
  const moveQueueItem = (from, to) => {
    setQueue((q) => {
      if (from === to || from < 0 || to < 0 || from >= q.length || to >= q.length) return q;
      const next = [...q];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const shuffleQueueNow = () => {
    setQueue((q) => {
      const next = [...q];
      for (let i = next.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [next[i], next[j]] = [next[j], next[i]];
      }
      return next;
    });
  };

  // "Play all" / "Add all to queue" / "Add remaining" from any list.
  const playAll = (list) => {
    const items = (list || []).filter((t) => t && t.id);
    if (items.length === 0) return;
    queuePastRef.current = [];
    setQueue(items.slice(1).map(slimTrack));
    playSermon(items[0]);
  };

  const addAllToQueue = (list) => {
    setQueue((q) => {
      const have = new Set(q.map((s) => s.id));
      if (currentRef.current) have.add(currentRef.current.id);
      return [...q, ...(list || []).filter((t) => t && t.id && !have.has(t.id)).map(slimTrack)];
    });
  };

  // Everything after the playing track in the list you're looking at (or the
  // whole list if the current track isn't in it).
  const addRemainingToQueue = (list) => {
    const items = list || [];
    const cur = currentRef.current;
    const i = cur ? items.findIndex((t) => t.id === cur.id) : -1;
    addAllToQueue(i >= 0 ? items.slice(i + 1) : items);
  };

  // Advance to the next track. `auto` = the track ended on its own, which is
  // when "repeat queue" loops back around; a manual Next never loops.
  const advance = (auto = false) => {
    const q = queueRef.current;
    const cur = currentRef.current;
    const audio = audioRef.current;

    if (q.length === 0) {
      if (auto && settingsRef.current.repeat === "queue" && cur) {
        const all = [...queuePastRef.current, cur];
        queuePastRef.current = [];
        if (all.length > 1) {
          setQueue(all.slice(1).map(slimTrack));
          playSermonRef.current(all[0]);
        } else if (outroPhaseRef.current) {
          playSermonRef.current(cur); // the element holds the outro — reload the recording
        } else if (audio) {
          audio.currentTime = 0;
          audio.play().catch(() => {});
        }
      }
      return;
    }

    const index = settingsRef.current.shuffle ? Math.floor(Math.random() * q.length) : 0;
    const next = q[index];
    if (cur) queuePastRef.current.push(cur);
    setQueue(q.filter((_, i) => i !== index));
    playSermonRef.current(next);
  };

  // Previous: restart the track if you're a few seconds in, otherwise go back
  // to what played before (the current track returns to the front of the queue).
  const playPrevious = () => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const prev = historyRef.current[1];
    if (!prev) {
      if (audio) audio.currentTime = 0;
      return;
    }
    const cur = currentRef.current;
    if (cur) setQueue((q) => [slimTrack(cur), ...q.filter((s) => s.id !== cur.id)]);
    setHistory((h) => h.slice(1));
    playSermonRef.current(prev, { fromHistory: true });
  };

  // When a track ends: first the optional outro, then — once it has finished (or
  // couldn't play) — the normal "what happens next": the sleep timer's
  // end-of-track stop, repeat-track looping, then auto-advance through the queue.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;

    // What happens once a recording (and its outro, if any) is completely over.
    const finishRecording = () => {
      if (sleepModeRef.current === "endOfTrack") {
        setSleepTimerMode(null);
        return;
      }
      if (settingsRef.current.repeat === "track") {
        // The element may be holding the outro by now — reload the recording instead.
        if (outroPhaseRef.current) { if (currentRef.current) playSermonRef.current(currentRef.current); return; }
        audio.currentTime = 0;
        audio.play().catch(() => {});
        return;
      }
      // Admin turned "auto-play next" off: stop when a recording ends.
      if (!playbackRef.current.autoPlayNext) return;
      advance(true);
    };

    // The outro is over (played out, or failed to load): show the finished
    // recording again, then carry on as normal.
    const endOutro = () => {
      clearOutroTimers();
      if (outroPhaseRef.current !== "playing") return;
      setOutroBlocked(false);
      setDuration(outroDurationRef.current);
      setCurrentTime(outroDurationRef.current);
      setPhase("done");
      finishRecording();
    };

    const shouldPlayOutro = () => {
      const cfg = playbackRef.current;
      const cur = currentRef.current;
      if (!cfg.outroEnabled || !cfg.outroAudioUrl || !cur) return false;
      if (outroPhaseRef.current) return false; // never twice, never after the outro itself
      if (!SUMMARIZABLE_TYPES.has(cur.type) || cur.collection === "doctrineWeeks") return false;
      // Dragging the scrubber to the very end is a seek, not listening all the way through.
      if (Date.now() - lastSeekAtRef.current < 1500) return false;
      if (sleepModeRef.current === "endOfTrack" || settingsRef.current.repeat === "track") return false;
      if (!navigator.onLine || cast.isCastingRef.current) return false;
      return true;
    };

    const onEnded = () => {
      if (outroPhaseRef.current === "playing") { endOutro(); return; }
      if (outroPhaseRef.current === "done") return; // a stray event after the outro finished
      if (shouldPlayOutro()) {
        outroDurationRef.current = audio.duration || 0;
        setOutroBlocked(false);
        setOutroSrc(playbackRef.current.outroAudioUrl);
        setDuration(0);
        setCurrentTime(0);
        setPhase("playing");
        // If it hasn't started after a while (dead link, stalled network), give up quietly.
        clearOutroTimers();
        outroWatchRef.current = setTimeout(() => {
          if (outroPhaseRef.current === "playing" && audio.paused === false && audio.readyState >= 3) return;
          if (outroPhaseRef.current === "playing" && audio.readyState < 3) endOutro();
        }, 12000);
        return;
      }
      finishRecording();
    };

    // A failed outro is invisible to the listener: it just counts as finished.
    const onOutroError = () => { if (outroPhaseRef.current === "playing") endOutro(); };
    const onPlaying = () => { if (outroPhaseRef.current === "playing") { clearOutroTimers(); setOutroBlocked(false); } };
    const onSeeking = () => { lastSeekAtRef.current = Date.now(); };
    // Pressing Play after the outro finished starts the recording over, exactly
    // as pressing Play on a finished recording always did — whichever control
    // asked the element to play.
    const onPlayAfterOutro = () => {
      if (outroPhaseRef.current !== "done") return;
      audio.pause();
      if (currentRef.current) playSermonRef.current(currentRef.current);
    };

    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onOutroError);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("seeking", onSeeking);
    audio.addEventListener("play", onPlayAfterOutro);
    return () => {
      clearOutroTimers();
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onOutroError);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("seeking", onSeeking);
      audio.removeEventListener("play", onPlayAfterOutro);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Start the outro file once the element has been pointed at it.
  useEffect(() => {
    if (outroPhase !== "playing") return;
    const audio = audioRef.current;
    if (!audio) return;
    audio.load();
    audio.play().catch((err) => {
      if (err?.name === "AbortError") return; // superseded by another load
      if (err?.name === "NotAllowedError") {
        // The browser won't start sound without a tap. Leave the outro loaded and
        // paused: the Play button (and lock-screen play) now plays it.
        clearOutroTimers();
        setOutroBlocked(true);
        setIsPlaying(false);
      } else if (outroPhaseRef.current === "playing") {
        audio.dispatchEvent(new Event("error")); // unsupported / unreachable file → finish quietly
      }
    });
  }, [outroPhase]);

  //////////////////////////////////////////////////
  // SLEEP TIMER
  //////////////////////////////////////////////////

  // `value` is a number of minutes, the string "endOfTrack", or null to cancel.
  const setSleepTimer = (value) => {
    if (value == null) {
      setSleepTimerMode(null);
      setSleepTimerEndsAt(null);
      setSleepTimerRemaining(0);
      return;
    }
    if (value === "endOfTrack") {
      setSleepTimerMode("endOfTrack");
      setSleepTimerEndsAt(null);
      setSleepTimerRemaining(0);
      return;
    }
    setSleepTimerMode("duration");
    setSleepTimerEndsAt(Date.now() + value * 60000);
    setSleepTimerRemaining(value * 60);
  };

  useEffect(() => {
    if (sleepTimerMode !== "duration" || !sleepTimerEndsAt) return undefined;

    const tick = () => {
      const remainingMs = sleepTimerEndsAt - Date.now();
      if (remainingMs <= 0) {
        audioRef.current?.pause();
        setSleepTimerMode(null);
        setSleepTimerEndsAt(null);
        setSleepTimerRemaining(0);
        return;
      }
      setSleepTimerRemaining(Math.ceil(remainingMs / 1000));
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [sleepTimerMode, sleepTimerEndsAt]);

  //////////////////////////////////////////////////
  // OUTPUT DEVICE (Bluetooth / internal speaker, etc.)
  //////////////////////////////////////////////////
  // Not supported on iOS Safari at all — iOS routes audio output at
  // the OS level (Control Center / AirPlay), not through the page.
  const outputDeviceSupported =
    typeof navigator !== "undefined" &&
    !!navigator.mediaDevices?.selectAudioOutput &&
    typeof HTMLMediaElement !== "undefined" &&
    "setSinkId" in HTMLMediaElement.prototype;

  const chooseOutputDevice = async () => {
    if (!outputDeviceSupported) throw new Error("Not supported in this browser.");
    const device = await navigator.mediaDevices.selectAudioOutput();
    if (audioRef.current?.setSinkId) {
      await audioRef.current.setSinkId(device.deviceId);
    }
    return device;
  };

  //////////////////////////////////////////////////
  // BLUETOOTH / WIRED DEVICE RECONNECT
  // Browsers pause audio when the output device disappears (car turned
  // off). A pause that lands right after a device change is treated as
  // "paused by the device", and the next device change resumes it —
  // unless the listener pressed play/pause themselves in between.
  //////////////////////////////////////////////////
  useEffect(() => {
    const audio = audioRef.current;
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : null;
    if (!audio || !md?.addEventListener) return undefined;

    let lastChange = 0;
    let wasPlaying = false;
    let deviceStopped = false;
    let userTouched = false;

    const onDeviceChange = async () => {
      const now = Date.now();
      lastChange = now;
      if (!settingsRef.current.autoResumeOnReconnect) return;
      if (deviceStopped && !userTouched && audio.paused && audio.getAttribute("src") && now - deviceStopped < 30 * 60 * 1000) {
        try {
          const devices = await md.enumerateDevices();
          if (!devices.some((d) => d.kind === "audiooutput")) return;
          await audio.play();
          deviceStopped = false;
        } catch {
          // Autoplay policy can refuse without a recent gesture; the
          // lock-screen / car play button still works.
        }
      }
    };
    const onPlaying = () => { wasPlaying = true; deviceStopped = false; userTouched = false; };
    const onPause = () => {
      if (audio.ended) { wasPlaying = false; return; }
      if (wasPlaying && Date.now() - lastChange < 2000) deviceStopped = Date.now();
      wasPlaying = false;
    };
    const markUser = () => { userTouched = true; };

    md.addEventListener("devicechange", onDeviceChange);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    window.addEventListener("pointerdown", markUser, true);
    return () => {
      md.removeEventListener("devicechange", onDeviceChange);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      window.removeEventListener("pointerdown", markUser, true);
    };
  }, []);

  //////////////////////////////////////////////////
  // MEDIA SESSION — lock-screen / OS media controls
  //////////////////////////////////////////////////
  // What the player shows: while the outro plays, a "thank you" track instead of
  // the recording. (Everything internal keeps using the real `current`.)
  const shownCurrent = useMemo(
    () => (current && outroPhase === "playing" ? { ...current, title: adminPlayback.outroTitle, speaker: CHURCH_NAME, isOutro: true } : current),
    [current, outroPhase, adminPlayback.outroTitle]
  );

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = shownCurrent
      ? new MediaMetadata({
          title: shownCurrent.title || "Sermon",
          artist: shownCurrent.speaker || CHURCH_NAME,
          // Car displays show the album line under the artist — use the
          // category and date so it's useful at a glance.
          album: shownCurrent.isOutro ? CHURCH_NAME : [TYPE_LABELS[shownCurrent.type] || CHURCH_NAME, shownCurrent.date].filter(Boolean).join(" · "),
          artwork: [
            { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          ],
        })
      : null;
  }, [shownCurrent]);

  // Lets the lock screen / car show and scrub the real progress bar.
  useEffect(() => {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
    if (!duration || !Number.isFinite(duration)) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: settings.speed || 1,
        position: Math.min(Math.max(0, Math.floor(currentTime)), duration),
      });
    } catch {
      // Some browsers throw on out-of-range values while a track is loading.
    }
  }, [Math.floor(currentTime / 5), duration, settings.speed, isPlaying]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
  }, [isPlaying]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return undefined;
    const audio = audioRef.current;

    navigator.mediaSession.setActionHandler("play", () => audio?.play().catch(() => {}));
    navigator.mediaSession.setActionHandler("pause", () => audio?.pause());
    navigator.mediaSession.setActionHandler("seekbackward", (d) => {
      if (audio) audio.currentTime = Math.max(0, audio.currentTime - (d?.seekOffset || settings.skipBack));
    });
    navigator.mediaSession.setActionHandler("seekforward", (d) => {
      if (audio) audio.currentTime = Math.min(audio.duration || Infinity, audio.currentTime + (d?.seekOffset || settings.skipForward));
    });
    const trySet = (action, handler) => { try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* action unsupported */ } };
    trySet("seekto", (d) => {
      if (!audio || d?.seekTime == null) return;
      audio.currentTime = Math.max(0, Math.min(d.seekTime, audio.duration || d.seekTime));
    });
    trySet("stop", () => audio?.pause());
    navigator.mediaSession.setActionHandler("previoustrack", () => playPrevious());
    navigator.mediaSession.setActionHandler("nexttrack", queue.length > 0 || settings.repeat === "queue" ? () => advance(false) : null);

    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("seekbackward", null);
      navigator.mediaSession.setActionHandler("seekforward", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
      trySet("seekto", null);
      trySet("stop", null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, settings.skipBack, settings.skipForward, settings.repeat]);

  return (
    <AudioPlayerContext.Provider
      value={{
        current: shownCurrent,
        outro: { active: outroPhase === "playing", blocked: outroBlocked },
        playSermon,
        togglePlay,
        isPlaying,
        audioRef,
        playError,
        duration,
        currentTime,
        seekTo,
        queue,
        playNext,
        removeFromQueue,
        clearQueue,
        moveQueueItem,
        shuffleQueueNow,
        playAll,
        addAllToQueue,
        addRemainingToQueue,
        advance,
        playPrevious,
        history,
        retryPlayback,
        isLoading,
        settings,
        updateSettings,
        playbackConfig: adminPlayback,
        sleepTimerMode,
        sleepTimerRemaining,
        setSleepTimer,
        outputDeviceSupported,
        chooseOutputDevice,
        cast,
      }}
    >
      <audio ref={audioRef} src={(outroPhase ? outroSrc : audioUrl) || undefined} preload="metadata" />
      {children}
    </AudioPlayerContext.Provider>
  );
}

export const useAudioPlayer = () => useContext(AudioPlayerContext);
