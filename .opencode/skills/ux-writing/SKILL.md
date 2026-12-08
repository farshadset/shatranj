---
name: ux-writing
description: Use when writing or reviewing user-facing copy for waiting, loading, queue, error and empty states in this project (Persian UI text in src/components). Covers what to say, what to promise, and the psychology behind it.
---

# UX writing for waits

Copy on a waiting screen has one job: keep the reader oriented and in
control while the machine works. The principles below are the established
ones (Maister's *The Psychology of Waiting Lines*, Nielsen Norman Group's
research on response times) applied to this project's Persian UI.

## What the psychology says

- **Uncertain waits feel longer than known ones.** Say what is happening and
  a realistic upper bound. A vague "please wait" is worse than a range.
- **Unexplained waits feel longer than explained ones.** One clause of why
  ("first time for this game", "server is busy") removes most of the anxiety.
- **Unoccupied time feels longer than occupied time.** The replay, the move
  counter and the progress bar are not decoration; they are the wait being
  filled.
- **Waits with no control feel longer.** Offer exit or a way to speed up
  (cancel, «سریع‌تر»). Even an unused control shortens the perceived wait.
- **Unfair waits feel longer.** If a queue exists, say so and say why.
  Hiding a queue makes the wait feel arbitrary.
- **Anxiety dominates.** The reader's real question is "did it break?".
  Answer it in the copy before they ask: say the process is running.
- **Never lie about time.** An optimistic estimate that misses destroys
  trust twice (once for the wait, once for the lie). Prefer a range you
  beat.

## The recipe

1. **What** is happening, in the reader's words, present tense:
   «در حال تحلیل بازی.»
2. **How long**, as a range plus the reason for the long end:
   «معمولاً کمتر از یک دقیقه؛ اولین بار برای هر بازی ممکن است چند دقیقه
   طول بکشد.»
3. **Why**, one clause, only if it explains the wait:
   «چون هر پوزیشن یک بار محاسبه و ذخیره می‌شود.»
4. **What can I do**: the controls, named by their effect:
   «اگر عجله داری، سریع‌تر را بزن» / «می‌توانی لغو کنی».
5. **Reassurance** only if true: «دفعهٔ بعد همین تحلیل فوری باز می‌شود.»

## Do

- Short sentences, one idea each.
- Address the reader directly, no blame, no jargon («موتور» is fine here;
  «خطای 503» is not).
- Keep the tense honest: «در حال تحلیل» while it runs, «آماده شد» after.
- Put the action next to the sentence that motivates it.
- Persian: use a normal half-space (‌) and the site's own tone (warm, plain, a
  little informal: «می‌توانی», not «می‌بایست»).

## Don't

- Don't stack disclaimers («ممکن است بسته به شرایط مختلف ...»).
- Don't promise a number you can't keep («۱۵ ثانیه» on a shared server).
- Don't use exclamation marks for a wait, and don't apologise twice.
- Don't remove progress in favour of a spinner: a counter beats a circle.
- Don't hide the queue; a crowded server is normal and sayable.

## Example from this project

Before:

> در حال تحلیل بازی با موتور… اولین بار برای هر بازی ممکن است چند دقیقه
> طول بکشد.

After:

> در حال تحلیل بازی. اولین بار برای هر بازی ممکن است چند دقیقه طول بکشد؛
> اگر عجله داری، «سریع‌تر» را بزن.

Why it is better: it names the action (analyzing), keeps the honest upper
bound, and turns the wait into a choice by naming the speed control that is
on the same screen.

## Checklist for a waiting state

- [ ] What is running?
- [ ] How long, as a range, with the reason for the long end?
- [ ] Is there progress to show (counter, bar, replay)?
- [ ] Can the reader cancel or speed up, and is that named?
- [ ] Is there a queue, and is it said?
- [ ] After it finishes, does the copy switch tense instead of vanishing?
