import type { Profile } from './voice/profile'

const tones = ['purple', 'peach', 'mint', 'blue', 'pink', 'lemon']
export function Avatar({ id, profile }: { id: number; profile?: Profile }) {
  id = profile?.avatar ?? id
  if (profile?.photo)
    return (
      <span aria-hidden="true" className="voice-avatar">
        <img src={profile.photo} alt="" />
      </span>
    )
  return (
    <span aria-hidden="true" className={'voice-avatar ' + tones[id % tones.length]}>
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <path
          d={
            [
              'M2 2h2v1h2v2h4V3h2V2h2v11H2z',
              'M3 4V1h3v3h4V1h3v3h1v9H2V4z',
              'M2 6h1V3h3V2h4v1h3v3h1v7H2z',
              'M1 6h2V4h4V2h2v2h4v2h2v4h-2v3H3v-3H1z',
            ][id % 4]
          }
          fill="currentColor"
        />
        <path fill="white" d="M4 6h3v3H4zm5 0h3v3H9z" />
        <path fill="#29204e" d="M5 7h2v2H5zm4 0h2v2H9zm-3 3h4v1H6z" />
        <path fill="#ffb1b1" d="M3 10h2v1H3zm8 0h2v1h-2z" />
      </svg>
    </span>
  )
}
