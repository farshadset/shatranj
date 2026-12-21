import { readFileSync } from 'node:fs'
import path from 'node:path'

import { AnalysisTestView, type AnalysisTestPayload } from './analysis-view'

export const dynamic = 'force-dynamic'

const PAYLOAD_PATH = path.join(
  process.cwd(),
  'data',
  'analysis-test',
  'chesscom-190320508082.json',
)

export default function TestAnalysisPage() {
  let payload: AnalysisTestPayload
  try {
    payload = JSON.parse(
      readFileSync(PAYLOAD_PATH, 'utf8'),
    ) as AnalysisTestPayload
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#302e2c] p-6 text-[#f0f0f0]">
        <div className="max-w-md rounded-[4px] bg-[#1E1E1E] p-5 text-sm leading-7">
          <p className="font-semibold">فایل تحلیل پیدا نشد یا خوانده نشد.</p>
          <p
            dir="ltr"
            className="mt-2 break-all font-mono text-xs text-[#b9b5ae]"
          >
            {PAYLOAD_PATH}
          </p>
          <p dir="ltr" className="mt-1 break-all font-mono text-xs text-[#f79f97]">
            {message}
          </p>
        </div>
      </main>
    )
  }

  return <AnalysisTestView payload={payload} />
}
