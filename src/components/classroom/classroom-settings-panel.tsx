'use client'

import { useState } from 'react'

import { BoardSkinPicker } from '@/components/chess/board-skin-picker'
import { PieceSkinPicker } from '@/components/chess/piece-skin-picker'
import { SoundToggle } from '@/components/sound/sound-toggle'
import { findBoardSkin } from '@/lib/chess/board-skins'
import { useBoardSkin } from '@/lib/chess/board-skin-preference'
import { usePieceSkin } from '@/lib/chess/piece-skin-preference'

/**
 * The classroom's cog panel, shaped like the bot game's settings panel.
 *
 * These are browser preferences, not room state: a student's board colours and sound
 * are theirs and must not change what the coach or the rest of the class sees.
 */
export function ClassroomSettingsPanel() {
  const { skinId: boardSkinId, setSkinId: setBoardSkinId } = useBoardSkin()
  const { skinId: pieceSkinId, setSkinId: setPieceSkinId } = usePieceSkin()
  const boardSkin = findBoardSkin(boardSkinId)
  const [openSection, setOpenSection] = useState<'board' | 'piece' | null>(null)
  const toggleSection = (section: 'board' | 'piece') =>
    setOpenSection((current) => (current === section ? null : section))

  return (
    <div
      className="max-h-[70vh] overflow-y-auto p-3"
      data-testid="classroom-settings-panel"
    >
      <p className="text-base font-semibold text-[#ffffff]">تنظیمات</p>

      <SoundToggle />

      <hr className="my-3 border-[#3f3b38]" />

      <BoardSkinPicker
        selectedSkinId={boardSkinId}
        onSelect={setBoardSkinId}
        open={openSection === 'board'}
        onToggle={() => toggleSection('board')}
      />
      <PieceSkinPicker
        selectedSkinId={pieceSkinId}
        onSelect={setPieceSkinId}
        light={boardSkin.light}
        dark={boardSkin.dark}
        open={openSection === 'piece'}
        onToggle={() => toggleSection('piece')}
      />
    </div>
  )
}
