import React, { useCallback, useEffect, useRef, useState } from 'react'
import { socket } from '@/socket'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useSocketConnected } from '@/hooks/useSocketConnected'
import { GAME_KEYS } from '@/utils/const'
import InviteButton from '@/common-components/InviteButton'
import CasualNotice from '@/common-components/CasualNotice'
import AiTaunt from '@/common-components/AiTaunt'
import { IoExitOutline, IoReloadCircleOutline } from 'react-icons/io5'
import PaddleCourt from './PaddleCourt'
import { PADDLE_MODE_INFO, type PaddleFrame, type PaddleMode, type PaddleRoomInfo } from './types'

/** Paddle input is sent at most this often; the server smooths it anyway. */
const SEND_INTERVAL_MS = 33

const formatClock = (ms: number) => {
    const seconds = Math.ceil(ms / 1000)
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

type PaddleClashProps = {
    roomId: string
    initialMode: PaddleMode
    vsAi: boolean
    onLeave: () => void
}

const PaddleClash: React.FC<PaddleClashProps> = ({ roomId, initialMode, vsAi, onLeave }) => {
    const connected = useSocketConnected()
    const [info, setInfo] = useState<PaddleRoomInfo | null>(null)
    // Frames arrive ~30x a second: the canvas reads them from a ref, React only re-renders when the HUD changes.
    const frameRef = useRef<{ frame: PaddleFrame, receivedAt: number } | null>(null)
    const [hud, setHud] = useState<PaddleFrame | null>(null)
    const hudKey = useRef('')
    const [roomFull, setRoomFull] = useState(false)
    const [slider, setSlider] = useState(500)
    const lastSent = useRef(0)
    const pendingSend = useRef<number | null>(null)

    useEffect(() => {
        const onRoom = (next: PaddleRoomInfo) => setInfo(next)
        const onFrame = (frame: PaddleFrame) => {
            frameRef.current = { frame, receivedAt: performance.now() }
            const key = JSON.stringify([frame.phase, frame.scores, frame.goldenPoint, frame.winner, Math.ceil(frame.timeLeftMs / 1000), frame.serving])
            if (key !== hudKey.current) {
                hudKey.current = key
                setHud(frame)
            }
        }
        const onFull = () => setRoomFull(true)
        // Re-join after a reconnect, since the server drops us from the room on disconnect.
        const join = () => socket.emit('paddle_join', roomId, initialMode, vsAi ? 'ai' : undefined)

        socket.on('paddle_room', onRoom)
        socket.on('paddle_frame', onFrame)
        socket.on('paddle_room_full', onFull)
        socket.on('connect', join)
        join()

        return () => {
            socket.off('paddle_room', onRoom)
            socket.off('paddle_frame', onFrame)
            socket.off('paddle_room_full', onFull)
            socket.off('connect', join)
            socket.emit('paddle_leave', roomId)
            if (pendingSend.current) clearTimeout(pendingSend.current)
        }
    }, [roomId, initialMode, vsAi])

    /** Throttled: sends now if allowed, otherwise once the interval has passed (always sending the latest value). */
    const sendPaddle = useCallback((value: number) => {
        const send = () => {
            lastSent.current = Date.now()
            pendingSend.current = null
            socket.emit('paddle_move', roomId, value / 1000)
        }
        const wait = SEND_INTERVAL_MS - (Date.now() - lastSent.current)
        if (pendingSend.current) clearTimeout(pendingSend.current)
        if (wait <= 0) send()
        else pendingSend.current = window.setTimeout(send, wait)
    }, [roomId])

    const handleSlider = (event: React.ChangeEvent<HTMLInputElement>) => {
        const value = Number(event.target.value)
        setSlider(value)
        sendPaddle(value)
    }

    if (roomFull) {
        return (
            <div className='mx-auto flex max-w-sm flex-col items-center gap-4 rounded-2xl border bg-card/80 p-6 text-center'>
                <h2 className='text-lg font-bold'>Room is full</h2>
                <p className='text-sm text-muted-foreground'>
                    Room <span className='font-display font-bold text-foreground'>{roomId}</span> already has two players.
                </p>
                <Button onClick={onLeave}>Back to lobby</Button>
            </div>
        )
    }

    const players = info?.players ?? []
    const you = Math.max(0, players.findIndex((p) => p.id === socket.id))
    const me = players[you]
    const opponent = players[1 - you]
    const mode = info?.mode ?? initialMode
    const phase = hud?.phase ?? 'waiting'
    const scores = hud?.scores ?? [0, 0]

    let status: { text: string, tone: 'muted' | 'primary' | 'win' | 'lose' }
    if (!connected) status = { text: 'Connecting to server… (this can take a moment)', tone: 'muted' }
    else if (!info) status = { text: 'Joining room…', tone: 'muted' }
    else if (phase === 'waiting') status = { text: 'Waiting for a friend to join. Send them the invite!', tone: 'muted' }
    else if (phase === 'countdown') status = { text: 'Get ready…', tone: 'primary' }
    else if (phase === 'finished') {
        status = hud?.winner === you
            ? { text: `You win ${scores[you]}–${scores[1 - you]}! 🏆`, tone: 'win' }
            : { text: `${opponent?.username ?? 'Opponent'} wins ${scores[1 - you]}–${scores[you]}`, tone: 'lose' }
    } else if (hud?.goldenPoint) status = { text: 'Golden point! Next point wins.', tone: 'primary' }
    else if (hud?.serving) status = { text: 'Point! Next serve coming…', tone: 'muted' }
    else status = { text: 'Rally!', tone: 'primary' }

    return (
        <div className='mx-auto flex w-full max-w-md flex-col gap-3 sm:gap-4'>
            <div className='flex items-center justify-between gap-3'>
                <div className='min-w-0'>
                    <p className='flex items-center gap-2 text-[11px] tracking-wider text-muted-foreground uppercase'>
                        Room · {PADDLE_MODE_INFO[mode].label}
                        {players.length === 2 && (
                            <span
                                className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold', info?.ranked ? 'bg-warning/15 text-warning' : 'bg-muted/50')}
                                title={opponent?.isAi ? "Practice match against the AI. It doesn't count toward stats." : undefined}
                            >
                                {info?.ranked ? 'Ranked' : opponent?.isAi ? 'Practice' : 'Casual'}
                            </span>
                        )}
                    </p>
                    <p className='truncate font-display text-xl font-bold tracking-widest'>{roomId}</p>
                </div>
                {!opponent?.isAi && <InviteButton gameKey={GAME_KEYS.PADDLE_CLASH} gameTitle='Paddle Clash' roomId={roomId} />}
            </div>

            {/* Scoreboard: opponent on top, you on the bottom, matching the court. */}
            <div className='grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl border bg-card/70 px-3 py-2'>
                <div className='min-w-0'>
                    <p className='truncate text-xs text-muted-foreground'>{me?.username ? `You · ${me.username}` : 'You (guest)'}</p>
                    <p className='text-2xl leading-none font-bold text-player-o tabular-nums'>{scores[you]}</p>
                </div>
                <div className='text-center'>
                    <p className='text-[10px] tracking-wider text-muted-foreground uppercase'>{mode === 'time' ? 'Time' : 'To win'}</p>
                    <p className='text-base font-bold tabular-nums'>
                        {mode === 'time' ? (hud?.goldenPoint ? 'Golden' : formatClock(hud?.timeLeftMs ?? 120_000)) : info?.pointsToWin ?? 7}
                    </p>
                </div>
                <div className='min-w-0 text-right'>
                    <p className='truncate text-xs text-muted-foreground'>{players.length < 2 ? 'Waiting…' : opponent?.username ?? 'Guest'}</p>
                    <p className='text-2xl leading-none font-bold text-player-x tabular-nums'>{scores[1 - you]}</p>
                </div>
            </div>

            <p
                role='status'
                aria-live='polite'
                className={cn(
                    'rounded-full px-4 py-1.5 text-center text-sm font-semibold',
                    status.tone === 'muted' && 'bg-muted/40 text-muted-foreground',
                    status.tone === 'primary' && 'bg-player-o/15 text-player-o',
                    status.tone === 'win' && 'bg-success/15 text-success',
                    status.tone === 'lose' && 'bg-error/15 text-error',
                )}
            >
                {status.text}
            </p>

            {/* Kept compact so the court and slider fit on one phone screen. */}
            {opponent?.isAi ? (
                <AiTaunt roomId={roomId} name={opponent.username ?? 'AI'} />
            ) : (
                players.length === 2 && !info?.ranked && <CasualNotice opponentUserId={opponent?.userId} />
            )}

            {/* The court keeps a 2:3 shape and shrinks to leave room for the slider on short screens. */}
            <div
                className='mx-auto aspect-[2/3] w-full overflow-hidden rounded-2xl border bg-card/50 shadow-[inset_0_0_40px_-20px_var(--player-o)]'
                style={{ maxWidth: 'min(100%, calc((100dvh - 25rem) / 1.5))', minWidth: 'min(100%, 200px)' }}
            >
                <PaddleCourt frameRef={frameRef} you={you} />
            </div>

            <label className='flex flex-col gap-1'>
                <span className='sr-only'>Paddle position</span>
                <input
                    type='range'
                    min={0}
                    max={1000}
                    step={10}
                    value={slider}
                    onChange={handleSlider}
                    disabled={phase === 'finished' || !connected}
                    className='paddle-slider'
                />
                <span className='text-center text-[11px] text-muted-foreground'>Slide to move your paddle (arrow keys work too)</span>
            </label>

            <div className='flex flex-col gap-2 sm:flex-row'>
                {phase === 'finished' && (
                    <Button size='lg' className='sm:flex-1' onClick={() => socket.emit('paddle_rematch', roomId)} disabled={!connected || players.length < 2}>
                        <IoReloadCircleOutline /> Rematch
                    </Button>
                )}
                <Button size='lg' variant='outline' className='sm:flex-1' onClick={onLeave}>
                    <IoExitOutline /> Leave room
                </Button>
            </div>
        </div>
    )
}

export default PaddleClash
