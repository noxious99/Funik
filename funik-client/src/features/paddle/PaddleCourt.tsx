import React, { useEffect, useRef } from 'react'
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion'
import { BALL_RADIUS, COURT_HEIGHT, PADDLE_INSET, PADDLE_THICKNESS, PADDLE_WIDTH, type PaddleFrame } from './types'

export type FrameRef = React.RefObject<{ frame: PaddleFrame, receivedAt: number } | null>

type PaddleCourtProps = {
    frameRef: FrameRef
    /** Which player is viewing; player 1's view is rotated so they always defend the bottom. */
    you: number
}

const TRAIL_LENGTH = 8
const RING_LIFETIME_MS = 600

const readColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** Predicts the ball between server frames, bouncing off the side walls. */
const extrapolate = (frame: PaddleFrame, elapsedMs: number) => {
    const [x, y, vx, vy] = frame.ball
    if (frame.phase !== 'playing' || frame.serving) return { x, y }
    const t = Math.min(elapsedMs, 120) / 1000
    let nx = x + vx * t
    if (nx < BALL_RADIUS) nx = 2 * BALL_RADIUS - nx
    if (nx > 1 - BALL_RADIUS) nx = 2 * (1 - BALL_RADIUS) - nx
    return { x: nx, y: y + vy * t }
}

const PaddleCourt: React.FC<PaddleCourtProps> = ({ frameRef, you }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const reducedMotion = usePrefersReducedMotion()

    useEffect(() => {
        const canvas = canvasRef.current
        const ctx = canvas?.getContext('2d')
        if (!canvas || !ctx) return

        const colors = {
            ball: readColor('--primary'),
            mine: readColor('--player-o'),
            theirs: readColor('--player-x'),
            line: readColor('--border'),
            text: readColor('--foreground'),
        }

        let width = 0, height = 0
        const resize = () => {
            const rect = canvas.getBoundingClientRect()
            const dpr = window.devicePixelRatio || 1
            width = rect.width
            height = rect.height
            canvas.width = Math.round(width * dpr)
            canvas.height = Math.round(height * dpr)
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        }
        resize()
        const observer = new ResizeObserver(resize)
        observer.observe(canvas)

        // Court units -> screen pixels, rotated for player 1.
        const sx = (x: number) => (you === 1 ? 1 - x : x) * width
        const sy = (y: number) => ((you === 1 ? COURT_HEIGHT - y : y) / COURT_HEIGHT) * height

        const shown: [number, number] = [0.5, 0.5]
        const trail: { x: number, y: number }[] = []
        const rings: { x: number, y: number, born: number }[] = []
        let lastVy = 0
        let raf = 0

        const drawPaddle = (player: number, x: number, color: string) => {
            const faceY = player === 0 ? COURT_HEIGHT - PADDLE_INSET : PADDLE_INSET
            const top = player === 0 ? faceY : faceY - PADDLE_THICKNESS
            const y1 = sy(top), y2 = sy(top + PADDLE_THICKNESS)
            const left = sx(x - PADDLE_WIDTH / 2), right = sx(x + PADDLE_WIDTH / 2)
            ctx.save()
            ctx.fillStyle = color
            ctx.shadowColor = color
            ctx.shadowBlur = 16
            ctx.beginPath()
            ctx.roundRect(Math.min(left, right), Math.min(y1, y2), Math.abs(right - left), Math.abs(y2 - y1), 999)
            ctx.fill()
            ctx.restore()
        }

        const draw = (now: number) => {
            raf = requestAnimationFrame(draw)
            ctx.clearRect(0, 0, width, height)

            // Centre line and sonar rings
            ctx.strokeStyle = colors.line
            ctx.globalAlpha = 0.7
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(0, height / 2)
            ctx.lineTo(width, height / 2)
            ctx.stroke()
            ctx.beginPath()
            ctx.arc(width / 2, height / 2, width * 0.14, 0, Math.PI * 2)
            ctx.stroke()
            ctx.globalAlpha = 1

            const latest = frameRef.current
            if (!latest) return
            const { frame, receivedAt } = latest

            // Ease paddles towards their reported positions.
            for (const p of [0, 1] as const) shown[p] += (frame.paddles[p] - shown[p]) * 0.45
            drawPaddle(you === 0 ? 1 : 0, shown[you === 0 ? 1 : 0], colors.theirs)
            drawPaddle(you, shown[you as 0 | 1], colors.mine)

            if (frame.phase === 'countdown') {
                const seconds = Math.max(1, Math.ceil((frame.countdownMs - (now - receivedAt)) / 1000))
                ctx.fillStyle = colors.text
                ctx.font = `900 ${Math.round(width * 0.22)}px Orbitron, sans-serif`
                ctx.textAlign = 'center'
                ctx.textBaseline = 'middle'
                ctx.fillText(String(seconds), width / 2, height / 2)
                trail.length = 0
                return
            }
            if (frame.phase === 'waiting') return

            const ball = extrapolate(frame, performance.now() - receivedAt)
            const bx = sx(ball.x), by = sy(ball.y), r = BALL_RADIUS * width

            // A paddle hit flips the ball's vertical direction: send out a sonar ring.
            const vy = frame.ball[3]
            if (!reducedMotion && lastVy !== 0 && vy !== 0 && Math.sign(vy) !== Math.sign(lastVy)) {
                rings.push({ x: bx, y: by, born: now })
            }
            if (vy !== 0) lastVy = vy
            for (let i = rings.length - 1; i >= 0; i--) {
                const age = (now - rings[i].born) / RING_LIFETIME_MS
                if (age >= 1) { rings.splice(i, 1); continue }
                ctx.strokeStyle = colors.ball
                ctx.globalAlpha = 1 - age
                ctx.lineWidth = 2
                ctx.beginPath()
                ctx.arc(rings[i].x, rings[i].y, r + age * width * 0.12, 0, Math.PI * 2)
                ctx.stroke()
            }
            ctx.globalAlpha = 1

            if (!reducedMotion && frame.phase === 'playing' && !frame.serving) {
                trail.push({ x: bx, y: by })
                if (trail.length > TRAIL_LENGTH) trail.shift()
            } else {
                trail.length = 0
            }
            trail.forEach((p, i) => {
                ctx.globalAlpha = ((i + 1) / trail.length) * 0.35
                ctx.fillStyle = colors.ball
                ctx.beginPath()
                ctx.arc(p.x, p.y, r * (0.5 + (0.5 * i) / trail.length), 0, Math.PI * 2)
                ctx.fill()
            })
            ctx.globalAlpha = 1

            ctx.save()
            ctx.fillStyle = colors.ball
            ctx.shadowColor = colors.ball
            ctx.shadowBlur = 18
            ctx.beginPath()
            ctx.arc(bx, by, r, 0, Math.PI * 2)
            ctx.fill()
            ctx.restore()
        }
        raf = requestAnimationFrame(draw)

        return () => {
            cancelAnimationFrame(raf)
            observer.disconnect()
        }
    }, [frameRef, you, reducedMotion])

    return (
        <canvas
            ref={canvasRef}
            role='img'
            aria-label='Paddle Clash court. Your paddle is at the bottom.'
            className='block size-full'
        />
    )
}

export default PaddleCourt
