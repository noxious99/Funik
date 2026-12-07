import React, { useEffect, useState } from 'react'
import { Bot } from 'lucide-react'
import { socket } from '@/socket'

/** Shows the AI opponent's latest one-liner for this room. */
const AiTaunt: React.FC<{ roomId: string, name: string }> = ({ roomId, name }) => {
    const [message, setMessage] = useState<{ id: number, text: string } | null>(null)

    useEffect(() => {
        let id = 0
        const onMessage = (payload: { roomId: string, text: string }) => {
            if (payload.roomId === roomId) setMessage({ id: ++id, text: payload.text })
        }
        socket.on('ai_message', onMessage)
        return () => { socket.off('ai_message', onMessage) }
    }, [roomId])

    if (!message) return null

    return (
        <div key={message.id} className='flex items-start gap-2 animate-in fade-in slide-in-from-top-1 duration-300' aria-live='polite'>
            <span className='grid size-7 shrink-0 place-items-center rounded-full bg-secondary text-secondary-foreground'>
                <Bot className='size-4' aria-hidden />
            </span>
            <p className='rounded-2xl rounded-tl-sm border bg-card/80 px-3 py-2 text-sm'>
                <span className='sr-only'>{name} says: </span>
                {message.text}
            </p>
        </div>
    )
}

export default AiTaunt
