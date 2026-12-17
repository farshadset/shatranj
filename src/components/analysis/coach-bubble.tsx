export function CoachBubble({
  line,
  visible,
}: {
  line: string
  visible: boolean
}) {
  if (!visible || !line.trim()) return null
  return (
    <div
      className="mb-3 flex w-full justify-start"
      data-testid="coach-bubble"
    >
      <p
        dir="rtl"
        data-testid="coach-line"
        className="max-w-[92%] rounded-[14px] rounded-tr-[4px] bg-white px-3.5 py-2.5 text-sm leading-6 text-[#1e1e1e] shadow-[0_6px_18px_-6px_rgba(0,0,0,0.55)]"
      >
        {line}
      </p>
    </div>
  )
}
