'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * A profile avatar: the account's uploaded picture when it has one, otherwise
 * the site mark on its shaded square.
 *
 * No ring and nothing turning. A gradient ring was tried and taken out again: it
 * drew the eye to the decoration rather than the name inside it, and on a page the
 * player is reading something off, a thing that moves on its own is a thing being
 * missed.
 */
export function ProfileAvatar({
  name,
  size = 64,
  version,
}: {
  name: string;
  size?: number;
  /** Upload counter that busts the served copy after a new picture lands. */
  version?: number;
}) {
  // The upload route hands the picture back when the account has one and 404s
  // when it does not; the miss just falls back to the site mark. The name keys
  // the retry, so switching whose face is displayed resets it.
  const avatarSrc =
    name.trim().length > 0
      ? `/api/profile/avatar?username=${encodeURIComponent(name.trim())}${
          version !== undefined ? `&v=${version}` : ""
        }`
      : null;
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setFailed(false);
  }, [avatarSrc]);
  // The picture is server-rendered, so its request starts before hydration and a
  // 404 can land before `onError` exists — the miss would then never be noticed
  // and the broken image would sit there instead of the site mark. Reading the
  // already-settled element covers that gap; the listeners cover the rest.
  useEffect(() => {
    const img = imgRef.current;
    if (!img) {
      return;
    }
    const check = () => {
      if (img.complete && img.naturalWidth === 0) {
        setFailed(true);
      }
    };
    check();
    img.addEventListener('load', check);
    img.addEventListener('error', check);
    return () => {
      img.removeEventListener('load', check);
      img.removeEventListener('error', check);
    };
  }, [avatarSrc]);
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center overflow-hidden rounded-[4px] bg-[#3A3A3A]"
      style={{ width: size, height: size }}
    >
      {avatarSrc && !failed ? (
        <img
          ref={imgRef}
          src={avatarSrc}
          alt=""
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <img
          src="/icons/logo/logo.webp"
          alt=""
          className="object-contain"
          style={{ width: Math.round(size * 0.72) }}
        />
      )}
    </span>
  );
}
