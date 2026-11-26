"use client";

import { useState, type FormEvent } from "react";
import { toPersianDigits } from "@/lib/news/format";
import type { useDeepSeekRewrite } from "./use-deepseek-rewrite";

type DeepSeek = ReturnType<typeof useDeepSeekRewrite>;

function persianNumber(value: number): string {
  return toPersianDigits(value.toLocaleString("fa-IR"));
}

/**
 * The DeepSeek controls, always drawn on the admin desk.
 *
 * A panel that only appeared once the bridge was configured was indistinguishable from
 * a feature that did not exist. The card is the place the administrator finds the
 * connection, so it has to be there before the connection is.
 */
export function DeepSeekBar({
  deepseek,
  selectedKeys,
}: {
  deepseek: DeepSeek;
  selectedKeys: string[];
}) {
  const { status, bridge, job, error, busy, ready, running } = deepseek;
  const [showConnect, setShowConnect] = useState(false);
  const [bridgeUrl, setBridgeUrl] = useState("http://127.0.0.1:9223");
  const [bridgeToken, setBridgeToken] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const hasBridge = Boolean(bridge);
  const checking = status === null;
  const connected = status?.enabled === true;
  const bridgeOffline =
    hasBridge && !checking && !status?.running && Boolean(status?.error);

  const statusLabel = checking
    ? "در حال بررسی"
    : bridgeOffline
      ? "پل وصل نیست"
      : !connected
        ? "وصل نیست"
        : !status.running
          ? "مرورگر بسته است"
          : status.loggedIn
            ? "آماده"
            : "در انتظار ورود";

  const statusTone = checking
    ? "bg-slate-700 text-slate-200"
    : bridgeOffline || !connected
      ? "bg-rose-500/20 text-rose-200"
      : !status.running
        ? "bg-slate-700 text-slate-200"
        : status.loggedIn
          ? "bg-emerald-400 text-slate-950"
          : "bg-amber-400 text-slate-950";

  function openConnect() {
    setBridgeUrl(bridge?.url ?? "http://127.0.0.1:9223");
    setBridgeToken(bridge?.token ?? "");
    setConnectError(null);
    setShowConnect(true);
  }

  async function handleQuickConnect() {
    setConnecting(true);
    setConnectError(null);
    const ok = await deepseek.connectBridge("http://127.0.0.1:9223", "");
    if (!ok) {
      setConnecting(false);
      setConnectError(
        "آدرس پل باید یک آدرس loopback مثل http://127.0.0.1:9223 باشد.",
      );
      setShowConnect(true);
      return;
    }
    await deepseek.launch();
    setConnecting(false);
  }

  async function handleConnect(event: FormEvent) {
    event.preventDefault();
    setConnecting(true);
    setConnectError(null);
    const ok = await deepseek.connectBridge(bridgeUrl, bridgeToken);
    setConnecting(false);
    if (!ok) {
      setConnectError(
        "آدرس پل باید یک آدرس loopback مثل http://127.0.0.1:9223 باشد.",
      );
      return;
    }
    setShowConnect(false);
  }

  function handleDisconnect() {
    deepseek.disconnectBridge();
    setShowConnect(false);
  }

  return (
    <div
      className="space-y-3 rounded-2xl border border-violet-500/30 bg-violet-500/[0.06] p-3"
      data-testid="news-desk-deepseek"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-violet-200">
            بازنویسی با DeepSeek
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone}`}
            data-testid="news-desk-deepseek-status"
          >
            {statusLabel}
          </span>
          {job && job.status === "running" ? (
            <span className="text-[11px] text-violet-200">
              {persianNumber(job.done)} از {persianNumber(job.total)} ·{" "}
              {job.failed > 0
                ? `${persianNumber(job.failed)} ناموفق`
                : "بدون خطا"}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!checking && !hasBridge && !connected ? (
            <button
              type="button"
              onClick={() => void handleQuickConnect()}
              disabled={connecting}
              data-testid="news-desk-deepseek-connect"
              className="rounded-lg bg-violet-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {connecting ? "در حال اتصال…" : "اتصال به DeepSeek"}
            </button>
          ) : null}
          {bridgeOffline ? (
            <button
              type="button"
              onClick={() => void deepseek.refreshStatus()}
              disabled={busy}
              data-testid="news-desk-deepseek-retry"
              className="rounded-lg bg-violet-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              تلاش دوباره
            </button>
          ) : null}
          {connected && !bridgeOffline && (!status.running || !status.loggedIn) ? (
            <button
              type="button"
              onClick={() => void deepseek.launch()}
              disabled={busy}
              data-testid="news-desk-deepseek-launch"
              className="rounded-lg bg-violet-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {status.running ? "باز کردن DeepSeek" : "راه‌اندازی مرورگر دیباگ"}
            </button>
          ) : null}
          {hasBridge ? (
            <button
              type="button"
              onClick={openConnect}
              data-testid="news-desk-deepseek-settings"
              className="text-[11px] text-violet-300 underline-offset-2 hover:text-violet-200 hover:underline"
            >
              تغییر اتصال
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void deepseek.start(selectedKeys)}
            disabled={selectedKeys.length === 0 || !ready || busy || running}
            data-testid="news-desk-deepseek-rewrite"
            className="rounded-lg border border-violet-400/60 px-3 py-1.5 text-xs font-bold text-violet-100 transition hover:bg-violet-400/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            بازنویسی انتخاب‌شده‌ها
            {selectedKeys.length > 0
              ? ` (${persianNumber(selectedKeys.length)})`
              : ""}
          </button>
        </div>
      </div>

      {showConnect ? (
        <form
          onSubmit={(event) => void handleConnect(event)}
          className="space-y-2 rounded-xl border border-violet-400/30 bg-slate-950/40 p-3"
          data-testid="news-desk-deepseek-connect-form"
        >
          <p className="text-[11px] font-bold text-violet-200">
            اتصال به پل لپ‌تاپ
          </p>
          <label className="block text-[11px] text-slate-400">
            آدرس پل
            <input
              value={bridgeUrl}
              onChange={(event) => setBridgeUrl(event.target.value)}
              dir="ltr"
              autoComplete="off"
              data-testid="news-desk-deepseek-bridge-url"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-400"
            />
          </label>
          <label className="block text-[11px] text-slate-400">
            توکن پل (اختیاری)
            <input
              type="password"
              value={bridgeToken}
              onChange={(event) => setBridgeToken(event.target.value)}
              dir="ltr"
              autoComplete="off"
              placeholder="برای مرورگر همین دامنه لازم نیست"
              data-testid="news-desk-deepseek-bridge-token"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-400"
            />
          </label>
          <p className="text-[11px] leading-5 text-slate-500">
            دکمهٔ «اتصال به DeepSeek» خودش مرورگر دیباگ را باز می‌کند. توکن را
            فقط وقتی وارد کن که پل با توکن سفارشی یا از دامنهٔ دیگری اجرا شده
            است.
          </p>
          {connectError ? (
            <p className="text-[11px] leading-5 text-rose-300" role="alert">
              {connectError}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={connecting}
              data-testid="news-desk-deepseek-connect-submit"
              className="rounded-lg bg-violet-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {connecting ? "در حال اتصال…" : "اتصال"}
            </button>
            <button
              type="button"
              onClick={() => setShowConnect(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 transition hover:border-slate-500"
            >
              انصراف
            </button>
            {hasBridge ? (
              <button
                type="button"
                onClick={handleDisconnect}
                data-testid="news-desk-deepseek-disconnect"
                className="text-[11px] text-rose-300 underline-offset-2 hover:text-rose-200 hover:underline"
              >
                قطع اتصال
              </button>
            ) : null}
          </div>
        </form>
      ) : null}

      {checking ? (
        <p className="text-[11px] leading-5 text-slate-400">
          وضعیت پل لپ‌تاپ در حال بررسی است…
        </p>
      ) : !hasBridge && !connected ? (
        <p className="text-[11px] leading-5 text-slate-400">
          روی «اتصال به DeepSeek» بزن؛ اگر پل روی مک‌بوک اجراست، مرورگر دیباگ
          باز می‌شود و می‌توانی وارد حساب DeepSeek شوی. اگر پل اجرا نیست، یک‌بار{" "}
          <code className="text-slate-300">npm run deepseek:bridge</code> را در
          ترمینال اجرا کن.
        </p>
      ) : bridgeOffline ? (
        <p className="text-[11px] leading-5 text-rose-200">
          {status?.error ??
            "پل لپ‌تاپ در دسترس نیست. اجرای پل و اجازهٔ Local Network Access در کروم را بررسی کن."}
        </p>
      ) : !status?.running ? (
        <p className="text-[11px] leading-5 text-slate-400">
          مرورگر دیباگ بسته است. با دکمهٔ بالا بازش کن و در تب DeepSeek وارد
          شو؛ وضعیت خودکار بررسی می‌شود.
        </p>
      ) : !status.loggedIn ? (
        <p className="text-[11px] leading-5 text-amber-300">
          در پنجرهٔ کرومِ بازشده وارد chat.deepseek.com شو؛ وضعیت خودکار بررسی
          می‌شود.
        </p>
      ) : selectedKeys.length === 0 ? (
        <p className="text-[11px] leading-5 text-slate-400">
          خبر(ها) را از لیست تیک بزن، سپس «بازنویسی انتخاب‌شده‌ها» را بزن.
        </p>
      ) : null}

      {job ? (
        <div className="space-y-2" data-testid="news-desk-deepseek-job">
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-all ${
                job.status === "error"
                  ? "bg-red-400"
                  : job.status === "done"
                    ? "bg-emerald-400"
                    : "bg-violet-400"
              }`}
              style={{
                width: `${job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0}%`,
              }}
            />
          </div>
          <p
            className={`text-[11px] leading-5 ${
              job.status === "error"
                ? "text-red-300"
                : job.status === "done"
                  ? "text-emerald-300"
                  : "text-slate-300"
            }`}
          >
            {job.status === "running"
              ? `${job.step}${job.currentTitle ? ` — ${job.currentTitle}` : ""}`
              : job.status === "done"
                ? `تمام شد — ${persianNumber(job.done - job.failed)} موفق، ${persianNumber(job.failed)} ناموفق`
                : (job.error ?? "کار متوقف شد.")}
          </p>
          {job.results.some((result) => !result.ok) ? (
            <ul className="space-y-1 text-[11px] leading-5 text-red-300">
              {job.results
                .filter((result) => !result.ok)
                .slice(0, 4)
                .map((result) => (
                  <li key={result.key}>
                    {result.title}: {result.error ?? "خطا"}
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="text-[11px] leading-5 text-red-300" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
