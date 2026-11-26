"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The desk's view of the laptop rewrite service.
 *
 * Two ways to reach the browser exist, and the difference is where the page is running:
 *
 *  - On the laptop's own server, `/api/admin/deepseek/*` is the whole path. The server
 *    can start Chrome because Chrome is on the same machine.
 *  - On the hosted site, it cannot. The page there talks to the loopback bridge that the
 *    administrator starts with `npm run deepseek:bridge`; that process owns Chrome and
 *    writes to the hosted database.
 *
 * The bridge is discovered through a URL fragment the bridge prints. The fragment is
 * stored in localStorage and removed from the address bar immediately; it never reaches
 * the server, which is the point — the bridge token is a local secret, not a site session.
 */

export interface DeepSeekStatus {
  enabled: boolean;
  running: boolean;
  loggedIn: boolean;
  error: string | null;
}

export interface RewriteJobArticleResult {
  key: string;
  title: string;
  ok: boolean;
  error?: string;
}

export interface RewriteJob {
  id: string;
  status: "running" | "done" | "error";
  total: number;
  done: number;
  failed: number;
  currentKey: string | null;
  currentTitle: string | null;
  step: string;
  results: RewriteJobArticleResult[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

interface BridgeConfig {
  url: string;
  token: string;
}

interface ErrorPayload {
  error?: { message?: string };
  job?: RewriteJob;
}

const BRIDGE_STORAGE_KEY = "chillichess.deepseek.bridge.v1";
const BRIDGE_HASH_KEY = "deepseek-bridge";
const TOKEN_HASH_KEY = "deepseek-token";
const BRIDGE_OFFLINE_MESSAGE =
  "پل لپ‌تاپ در دسترس نیست. در ترمینال لپ‌تاپ دستور npm run deepseek:bridge را اجرا کنید. اگر کروم اجازهٔ دسترسی به شبکهٔ محلی را پرسید، Allow را بزنید.";

function normaliseBridge(url: string, token: string): BridgeConfig | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) {
      return null;
    }
    return { url: parsed.origin, token: token.trim() };
  } catch {
    return null;
  }
}

function readStoredBridge(): BridgeConfig | null {
  try {
    const raw = window.localStorage.getItem(BRIDGE_STORAGE_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as { url?: unknown; token?: unknown };
    if (typeof stored.url !== "string") return null;
    return normaliseBridge(
      stored.url,
      typeof stored.token === "string" ? stored.token : "",
    );
  } catch {
    return null;
  }
}

function readHashBridge(): BridgeConfig | null {
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const url = params.get(BRIDGE_HASH_KEY)?.trim() ?? "";
  const token = params.get(TOKEN_HASH_KEY)?.trim() ?? "";
  return normaliseBridge(url, token);
}

function storeBridge(config: BridgeConfig): void {
  try {
    window.localStorage.setItem(BRIDGE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // A browser that refuses localStorage can still use the bridge for this page load.
  }
}

function clearBridgeHash(): void {
  if (!window.location.hash) return;
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
}

function bridgeHeaders(config: BridgeConfig, headers?: HeadersInit): Headers {
  const merged = new Headers(headers);
  if (config.token) merged.set("X-DeepSeek-Token", config.token);
  return merged;
}

async function readPayload<T>(response: Response): Promise<T | null> {
  return (await response.json().catch(() => null)) as T | null;
}

export function useDeepSeekRewrite(onFinished: () => void) {
  const [status, setStatus] = useState<DeepSeekStatus | null>(null);
  const [bridge, setBridge] = useState<BridgeConfig | null>(null);
  const [job, setJob] = useState<RewriteJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onFinishedRef = useRef(onFinished);
  const notifiedJob = useRef<string | null>(null);
  const bridgeRef = useRef<BridgeConfig | null>(null);

  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  const refreshStatus = useCallback(async () => {
    const bridge = bridgeRef.current;
    if (bridge) {
      try {
        const health = await fetch(`${bridge.url}/health`, {
          cache: "no-store",
          signal: AbortSignal.timeout(3000),
        });
        if (!health.ok) throw new Error("bridge health failed");
        const response = await fetch(`${bridge.url}/status`, {
          cache: "no-store",
          headers: bridgeHeaders(bridge),
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error("bridge status failed");
        setStatus((await response.json()) as DeepSeekStatus);
      } catch {
        setStatus({
          enabled: true,
          running: false,
          loggedIn: false,
          error: BRIDGE_OFFLINE_MESSAGE,
        });
      }
      return;
    }

    try {
      const response = await fetch("/api/admin/deepseek/status", {
        cache: "no-store",
      });
      if (!response.ok) {
        setStatus({
          enabled: false,
          running: false,
          loggedIn: false,
          error: null,
        });
        return;
      }
      const payload = (await response.json()) as DeepSeekStatus;
      setStatus(payload);
    } catch {
      setStatus({
        enabled: false,
        running: false,
        loggedIn: false,
        error: null,
      });
    }
  }, []);

  const connectBridge = useCallback(
    async (url: string, token: string): Promise<boolean> => {
      const config = normaliseBridge(url.trim(), token.trim());
      if (!config) return false;
      bridgeRef.current = config;
      setBridge(config);
      storeBridge(config);
      setError(null);
      await refreshStatus();
      return true;
    },
    [refreshStatus],
  );

  const disconnectBridge = useCallback(() => {
    bridgeRef.current = null;
    setBridge(null);
    try {
      window.localStorage.removeItem(BRIDGE_STORAGE_KEY);
    } catch {
      // A browser that refuses localStorage simply forgets the bridge on reload.
    }
    setJob(null);
    setError(null);
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const fromHash = readHashBridge();
    const stored = fromHash ?? readStoredBridge();
    if (fromHash) {
      storeBridge(fromHash);
      clearBridgeHash();
    }
    bridgeRef.current = stored;
    setBridge(stored);
    void refreshStatus();
  }, [refreshStatus]);

  // The browser can be closed, the login can expire, or the user can finish signing in
  // in another window. Poll only while there is something to wait for; a ready browser
  // does not need a request every five seconds. A bridge that is down is also worth
  // retrying, because starting it should make the panel work without a reload.
  useEffect(() => {
    if (!status?.enabled) return;
    if (status.running && status.loggedIn) return;
    const timer = setInterval(() => void refreshStatus(), 5000);
    return () => clearInterval(timer);
  }, [status?.enabled, status?.running, status?.loggedIn, refreshStatus]);

  // A desk reloaded during a batch should find the running job, not pretend nothing is
  // happening and offer a second one.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const bridge = bridgeRef.current;
        const response = await fetch(
          bridge
            ? `${bridge.url}/rewrite/status`
            : "/api/admin/news/rewrite/status",
          {
            cache: "no-store",
            headers: bridge ? bridgeHeaders(bridge) : undefined,
          },
        );
        if (!response.ok) return;
        const payload = (await response.json()) as { job: RewriteJob | null };
        if (!cancelled && payload.job) setJob(payload.job);
      } catch {
        // The status endpoint is a convenience; starting a job still works without it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const launch = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const bridge = bridgeRef.current;
      const response = await fetch(
        bridge ? `${bridge.url}/launch` : "/api/admin/deepseek/launch",
        {
          method: "POST",
          cache: "no-store",
          headers: bridge ? bridgeHeaders(bridge) : undefined,
        },
      );
      const payload = await readPayload<ErrorPayload>(response);
      if (!response.ok) {
        throw new Error(payload?.error?.message ?? "مرورگر دیباگ باز نشد.");
      }
      await refreshStatus();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "مرورگر دیباگ باز نشد.",
      );
    } finally {
      setBusy(false);
    }
  }, [refreshStatus]);

  const start = useCallback(async (keys: string[]) => {
    if (keys.length === 0) return;
    setError(null);
    setBusy(true);
    try {
      const bridge = bridgeRef.current;
      const response = await fetch(
        bridge ? `${bridge.url}/rewrite` : "/api/admin/news/rewrite",
        {
          method: "POST",
          cache: "no-store",
          headers: bridge
            ? bridgeHeaders(bridge, { "Content-Type": "application/json" })
            : { "Content-Type": "application/json" },
          body: JSON.stringify({ keys }),
        },
      );
      const payload = await readPayload<ErrorPayload>(response);
      if (payload?.job) setJob(payload.job);
      if (!response.ok) {
        throw new Error(payload?.error?.message ?? "شروع بازنویسی ممکن نشد.");
      }
      notifiedJob.current = null;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "شروع بازنویسی ممکن نشد.",
      );
    } finally {
      setBusy(false);
    }
  }, []);

  const jobId = job?.id;
  const jobStatus = job?.status;

  useEffect(() => {
    if (!jobId || jobStatus !== "running") return;
    let cancelled = false;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const bridge = bridgeRef.current;
          const response = await fetch(
            bridge
              ? `${bridge.url}/rewrite/status?jobId=${encodeURIComponent(jobId)}`
              : `/api/admin/news/rewrite/status?jobId=${encodeURIComponent(jobId)}`,
            {
              cache: "no-store",
              headers: bridge ? bridgeHeaders(bridge) : undefined,
            },
          );
          if (!response.ok) return;
          const payload = (await response.json()) as {
            job: RewriteJob | null;
          };
          if (cancelled || !payload.job) return;
          setJob(payload.job);
          if (
            payload.job.status !== "running" &&
            notifiedJob.current !== payload.job.id
          ) {
            notifiedJob.current = payload.job.id;
            onFinishedRef.current();
          }
        } catch {
          // A dropped poll is not a dropped job; the next tick asks again.
        }
      })();
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [jobId, jobStatus]);

  const undo = useCallback(async (key: string) => {
    setError(null);
    setBusy(true);
    try {
      const bridge = bridgeRef.current;
      const response = await fetch(
        bridge ? `${bridge.url}/undo` : "/api/admin/news/rewrite/undo",
        {
          method: "POST",
          cache: "no-store",
          headers: bridge
            ? bridgeHeaders(bridge, { "Content-Type": "application/json" })
            : { "Content-Type": "application/json" },
          body: JSON.stringify({ key }),
        },
      );
      const payload = await readPayload<ErrorPayload>(response);
      if (!response.ok) {
        throw new Error(payload?.error?.message ?? "بازگردانی ممکن نشد.");
      }
      onFinishedRef.current();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "بازگردانی ممکن نشد.");
    } finally {
      setBusy(false);
    }
  }, []);

  const running = job?.status === "running";
  const ready =
    status?.enabled === true &&
    status.running === true &&
    status.loggedIn === true &&
    !running;

  return {
    status,
    bridge,
    job,
    error,
    busy,
    ready,
    running,
    refreshStatus,
    connectBridge,
    disconnectBridge,
    launch,
    start,
    undo,
  };
}
