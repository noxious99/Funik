import React, { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion'
import Mark from '@/features/tic_tac_toe/Mark'

type PieceKind = 'x' | 'o' | 'ship' | 'blip'

type Piece = {
    kind: PieceKind
    left: string
    top: string
    size: number
    /** Parallax strength in px; negative values drift against the cursor. */
    depth: number
    duration: number
    delay: number
    rotate?: number
    opacity: number
    /** Hidden on small screens to keep phones uncluttered. */
    desktopOnly?: boolean
}

// Hand-placed around the edges so the hero and game cards stay readable.
const PIECES: Piece[] = [
    { kind: 'x', left: '6%', top: '14%', size: 44, depth: -24, duration: 7, delay: 0, rotate: -12, opacity: 0.35 },
    { kind: 'o', left: '88%', top: '10%', size: 52, depth: 30, duration: 8.5, delay: -2, opacity: 0.35 },
    { kind: 'ship', left: '78%', top: '34%', size: 76, depth: -18, duration: 9, delay: -4, rotate: -8, opacity: 0.3 },
    { kind: 'blip', left: '13%', top: '42%', size: 38, depth: 20, duration: 6, delay: -1, opacity: 0.45 },
    { kind: 'o', left: '4%', top: '68%', size: 40, depth: -30, duration: 7.5, delay: -3, opacity: 0.3 },
    { kind: 'x', left: '91%', top: '58%', size: 36, depth: 26, duration: 6.5, delay: -5, rotate: 14, opacity: 0.3 },
    { kind: 'ship', left: '8%', top: '86%', size: 60, depth: 16, duration: 10, delay: -6, rotate: 6, opacity: 0.25 },
    { kind: 'blip', left: '84%', top: '82%', size: 46, depth: -22, duration: 7, delay: -2.5, opacity: 0.4 },
    { kind: 'x', left: '46%', top: '5%', size: 26, depth: 12, duration: 8, delay: -1.5, rotate: 20, opacity: 0.22 },
    { kind: 'o', left: '58%', top: '93%', size: 28, depth: -14, duration: 9, delay: -3.5, opacity: 0.22 },
    { kind: 'blip', left: '30%', top: '24%', size: 22, depth: 34, duration: 5.5, delay: -0.5, opacity: 0.35, desktopOnly: true },
    { kind: 'x', left: '70%', top: '20%', size: 24, depth: -34, duration: 6, delay: -4.5, opacity: 0.25, desktopOnly: true },
    { kind: 'o', left: '24%', top: '62%', size: 30, depth: 22, duration: 8, delay: -2, opacity: 0.18, desktopOnly: true },
    { kind: 'ship', left: '64%', top: '66%', size: 50, depth: -26, duration: 11, delay: -7, rotate: 12, opacity: 0.18, desktopOnly: true },
]

const PING_RADIUS = 260
const PING_DURATION_MS = 900

const PieceShape: React.FC<{ kind: PieceKind, size: number }> = ({ kind, size }) => {
    if (kind === 'x' || kind === 'o') {
        return <div style={{ width: size, height: size }}><Mark symbol={kind.toUpperCase()} className='size-full' /></div>
    }
    if (kind === 'ship') {
        return (
            <svg viewBox='0 0 100 32' width={size} height={size * 0.32} className='glow-o text-player-o' aria-hidden>
                <rect x='3' y='3' width='94' height='26' rx='13' fill='color-mix(in oklch, var(--secondary) 70%, transparent)' stroke='currentColor' strokeWidth='3' />
                {[25, 50, 75].map((cx) => <circle key={cx} cx={cx} cy='16' r='4' fill='currentColor' />)}
            </svg>
        )
    }
    return (
        <svg viewBox='0 0 100 100' width={size} height={size} className='text-primary' style={{ filter: 'drop-shadow(0 0 8px var(--primary))' }} aria-hidden>
            <circle cx='50' cy='50' r='9' fill='currentColor' />
            <circle cx='50' cy='50' r='27' fill='none' stroke='currentColor' strokeWidth='3' opacity='0.6' />
            <circle cx='50' cy='50' r='45' fill='none' stroke='currentColor' strokeWidth='3' opacity='0.3' />
        </svg>
    )
}

type Ping = { id: number, x: number, y: number }

/**
 * Decorative home page background: floating game pieces with mouse parallax,
 * a cursor spotlight, and a sonar ping on click that lights up nearby pieces.
 */
const HomeBackdrop: React.FC = () => {
    const reducedMotion = usePrefersReducedMotion()
    const layerRef = useRef<HTMLDivElement>(null)
    const spotlightRef = useRef<HTMLDivElement>(null)
    const pieceRefs = useRef<(HTMLDivElement | null)[]>([])
    const [pings, setPings] = useState<Ping[]>([])

    // Parallax + spotlight. Writes CSS variables / transforms directly so moving the mouse never re-renders React.
    useEffect(() => {
        const layer = layerRef.current
        const spotlight = spotlightRef.current
        if (reducedMotion || !layer || !spotlight) return

        let targetX = 0, targetY = 0, currentX = 0, currentY = 0
        let pointerX = window.innerWidth / 2, pointerY = window.innerHeight / 3
        let spotX = pointerX, spotY = pointerY
        let frame = 0

        const tick = () => {
            currentX += (targetX - currentX) * 0.08
            currentY += (targetY - currentY) * 0.08
            spotX += (pointerX - spotX) * 0.2
            spotY += (pointerY - spotY) * 0.2
            layer.style.setProperty('--mx', currentX.toFixed(4))
            layer.style.setProperty('--my', currentY.toFixed(4))
            spotlight.style.transform = `translate3d(${spotX}px, ${spotY}px, 0)`

            const settled = Math.abs(targetX - currentX) < 0.001 && Math.abs(targetY - currentY) < 0.001
                && Math.abs(pointerX - spotX) < 0.5 && Math.abs(pointerY - spotY) < 0.5
            frame = settled ? 0 : requestAnimationFrame(tick)
        }
        const start = () => { if (!frame) frame = requestAnimationFrame(tick) }

        const onMove = (event: PointerEvent) => {
            if (event.pointerType !== 'mouse') return
            pointerX = event.clientX
            pointerY = event.clientY
            targetX = (pointerX / window.innerWidth - 0.5) * 2
            targetY = (pointerY / window.innerHeight - 0.5) * 2
            spotlight.style.opacity = '1'
            start()
        }
        const onLeave = () => {
            spotlight.style.opacity = '0'
            targetX = 0
            targetY = 0
            start()
        }

        window.addEventListener('pointermove', onMove, { passive: true })
        document.documentElement.addEventListener('mouseleave', onLeave)
        return () => {
            cancelAnimationFrame(frame)
            window.removeEventListener('pointermove', onMove)
            document.documentElement.removeEventListener('mouseleave', onLeave)
        }
    }, [reducedMotion])

    // Sonar ping on click / tap; pieces light up as the ring reaches them.
    useEffect(() => {
        if (reducedMotion) return
        let nextId = 0
        const timers: number[] = []

        const onDown = (event: PointerEvent) => {
            const { clientX: x, clientY: y } = event
            const id = ++nextId
            setPings((current) => [...current.slice(-3), { id, x, y }])

            pieceRefs.current.forEach((piece) => {
                if (!piece || piece.offsetParent === null) return
                const rect = piece.getBoundingClientRect()
                const distance = Math.hypot(rect.left + rect.width / 2 - x, rect.top + rect.height / 2 - y)
                if (distance > PING_RADIUS) return
                // The ring eases out, so it reaches nearby pieces quickly and far ones later.
                const arrival = (distance / PING_RADIUS) ** 2 * PING_DURATION_MS * 0.6
                timers.push(window.setTimeout(() => { piece.dataset.pinged = '' }, arrival))
                timers.push(window.setTimeout(() => { delete piece.dataset.pinged }, arrival + 650))
            })
        }

        window.addEventListener('pointerdown', onDown, { passive: true })
        return () => {
            window.removeEventListener('pointerdown', onDown)
            timers.forEach(clearTimeout)
        }
    }, [reducedMotion])

    const removePing = (id: number) => setPings((current) => current.filter((ping) => ping.id !== id))

    return (
        <>
            <div ref={layerRef} aria-hidden className='pointer-events-none fixed inset-0 -z-10 overflow-hidden'>
                {/* Cursor spotlight (mouse only) */}
                <div
                    ref={spotlightRef}
                    className='absolute top-0 left-0 -mt-[260px] -ml-[260px] size-[520px] rounded-full opacity-0 transition-opacity duration-500'
                    style={{ background: 'radial-gradient(circle, color-mix(in oklch, var(--primary) 14%, transparent), transparent 62%)' }}
                />

                {PIECES.map((piece, index) => (
                    <div
                        key={index}
                        ref={(el) => { pieceRefs.current[index] = el }}
                        className={cn('absolute', piece.desktopOnly && 'hidden sm:block')}
                        style={{
                            left: piece.left,
                            top: piece.top,
                            transform: `translate3d(calc(var(--mx, 0) * ${piece.depth}px), calc(var(--my, 0) * ${piece.depth}px), 0)`,
                        }}
                    >
                        <div
                            className='animate-float'
                            style={{
                                animationDuration: `${piece.duration}s`,
                                animationDelay: `${piece.delay}s`,
                                '--float-rotate': `${piece.rotate ?? 0}deg`,
                            } as React.CSSProperties}
                        >
                            <div
                                className='piece-pop'
                                style={{ '--piece-opacity': piece.opacity, animationDelay: `${index * 70}ms` } as React.CSSProperties}
                            >
                                <PieceShape kind={piece.kind} size={piece.size} />
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            {/* Sonar pings sit above the content but below the navbar */}
            <div aria-hidden className='pointer-events-none fixed inset-0 z-30 overflow-hidden'>
                {pings.map((ping) => (
                    <React.Fragment key={ping.id}>
                        {[0, 160].map((delay) => (
                            <span
                                key={delay}
                                className='sonar-ping-ring absolute rounded-full border-2 border-primary shadow-[0_0_24px_var(--primary)]'
                                style={{ left: ping.x, top: ping.y, width: PING_RADIUS * 2, height: PING_RADIUS * 2, animationDelay: `${delay}ms` }}
                                onAnimationEnd={delay ? () => removePing(ping.id) : undefined}
                            />
                        ))}
                    </React.Fragment>
                ))}
            </div>
        </>
    )
}

export default HomeBackdrop
