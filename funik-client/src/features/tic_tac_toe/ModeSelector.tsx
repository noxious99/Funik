import React from 'react'
import ChoiceSelector from '@/common-components/ChoiceSelector'
import { GAME_MODE_INFO, type GameMode } from './types'

type ModeSelectorProps = {
    value: GameMode
    onChange: (mode: GameMode) => void
    disabled?: boolean
}

const ModeSelector: React.FC<ModeSelectorProps> = (props) => (
    <ChoiceSelector label='Game mode' options={GAME_MODE_INFO} {...props} />
)

export default ModeSelector
