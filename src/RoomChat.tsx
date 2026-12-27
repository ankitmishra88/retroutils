import { useLayoutEffect, useRef, useState } from 'react'
import { Crown, MessageCircle, Send, X } from 'lucide-react'
import { chatText, messageLimit, type ChatMessage } from './voice/chat'
import { Avatar } from './Avatar'
import { nickname } from './voice/stage'

interface Props {
  open: boolean
  messages: ChatMessage[]
  me: number
  host: number
  close: () => void
  send: (text: string) => boolean
}

export default function RoomChat({ open, messages, me, host, close, send }: Props) {
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const field = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [slow, setSlow] = useState(false)
  useLayoutEffect(() => {
    const box = log.current!
    if (open && follow.current) box.scrollTop = box.scrollHeight
  }, [messages, open])
  return (
    <section aria-label="Room chat" className="room-chat">
      <div className="chat-heading">
        <h2>
          <MessageCircle size={18} />
          Room chat
        </h2>
        <button className="icon-button" aria-label="Close chat" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <div
        className="chat-log"
        ref={log}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 42
        }}
      >
        {!messages.length && (
          <div className="chat-empty">
            <MessageCircle size={31} />
            <strong>Say hello</strong>
            <p>Everyone in the room can chat, even without taking a seat.</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={'chat-entry' + (m.sender === me ? ' mine' : '')}>
            <div>
              <Avatar id={m.sender} profile={m.profile} />
              {m.sender === host && <Crown size={13} aria-label="Host" />}
              <strong dir="auto">
                {m.sender === me ? 'You' : (m.profile?.name ?? nickname(m.sender))}
              </strong>
              <time dateTime={new Date(m.received).toISOString()}>
                {new Date(m.received).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </time>
            </div>
            <p dir="auto">{m.text}</p>
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!chatText(draft)) return
          if (!send(draft)) {
            setSlow(true)
            return
          }
          setSlow(false)
          setDraft('')
          follow.current = true
          field.current?.focus()
        }}
      >
        {slow && <p role="alert">Please wait a few seconds before sending again.</p>}
        <div>
          <input
            ref={field}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setSlow(false)
            }}
            maxLength={messageLimit}
            placeholder="Write a message…"
            aria-label="Chat message"
            autoComplete="off"
            dir="auto"
          />
          <button aria-label="Send message" className="primary" disabled={!chatText(draft)}>
            <Send size={17} />
          </button>
        </div>
      </form>
    </section>
  )
}
