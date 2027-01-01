import { describe, expect, it } from 'vitest'
import { studio, studioURL, outputName } from './export'

describe('Studio link', () => {
  it('opens the creator dashboard when no link is provided', () => {
    expect(studioURL('  ')).toBe(studio)
  })
  it.each([
    'youtu.be/Abc_123-XYZ?si=private',
    'https://m.youtube.com/shorts/Abc_123-XYZ',
    'www.youtube.com/watch?list=ignore&v=Abc_123-XYZ&t=15',
    'https://music.youtube.com/watch?v=Abc_123-XYZ',
    'https://youtube.com/live/Abc_123-XYZ?feature=share',
    'https://studio.youtube.com/video/Abc_123-XYZ/edit',
  ])('only carries the video ID from %s', (value) => {
    expect(studioURL(value)).toBe(studio + 'video/Abc_123-XYZ/edit')
  })
  it.each([
    'not a link',
    'https://youtube.com.example.net/watch?v=Abc_123-XYZ',
    'https://youtube.com/watch?v=1',
    'https://youtu.be/Abc_123-XYZ/extra',
    'javascript:alert(1)',
    'https://user@youtu.be/Abc_123-XYZ',
    'https://youtube.com/playlist?list=Abc_123-XYZ',
  ])('rejects invalid video input %s', (value) => {
    expect(studioURL(value)).toBeUndefined()
  })
})
it('keeps multi-part names and replaces only the media extension', () => {
  expect(outputName('Home.movie.MP4', 'mp3')).toBe('Home.movie.mp3')
})
