"use client"

import { useEffect } from "react"

/**
 * The phone's last word on zoom.
 *
 * The viewport tag asks for no zoom, and every browser but Safari obeys it; Safari
 * keeps pinch available for accessibility no matter what the tag says. These listeners
 * take the gestures that remain: iOS reports a pinch as `gesturestart`, and Android's
 * two-finger pinch is the one touchmove that carries more than one touch. Sliding a
 * single finger still scrolls, because a one-touch move is never cancelled here.
 */
export function ZoomLock() {
  useEffect(() => {
    const stop = (event: Event) => event.preventDefault()
    const stopPinch = (event: TouchEvent) => {
      if (event.touches.length > 1) event.preventDefault()
    }
    const options: AddEventListenerOptions = { passive: false }
    document.addEventListener("gesturestart", stop, options)
    document.addEventListener("gesturechange", stop, options)
    document.addEventListener("gestureend", stop, options)
    document.addEventListener("touchmove", stopPinch, options)
    return () => {
      document.removeEventListener("gesturestart", stop, options)
      document.removeEventListener("gesturechange", stop, options)
      document.removeEventListener("gestureend", stop, options)
      document.removeEventListener("touchmove", stopPinch, options)
    }
  }, [])
  return null
}
