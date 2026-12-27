import { expect, type Page } from '@playwright/test'
import { test, signaling, live } from './peers'
import { directory, realDirectory } from './directory'

const act = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).press('Enter')
async function start(host: Page, name: string, privateRoom = false) {
  await host.goto('./')
  await expect(host.getByRole('heading', { name: 'Public rooms' })).toBeVisible()
  const toggle = host.getByRole('switch', { name: 'Private room' })
  await expect(toggle).not.toBeChecked()
  await host.getByLabel('Room name').fill(name)
  if (privateRoom) await toggle.check()
  await act(host, 'Create room')
  await expect(host.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(host.getByText(privateRoom ? /Private · Invite only/ : /Listed on homepage/)).toBeVisible()
}
async function end(p: Page) {
  await act(p, 'End room')
  await p.getByRole('dialog').getByRole('button', { name: 'End room' }).press('Enter')
}
const setup = async (...pages: Page[]) => {
  const lobby = directory(),
    signal = signaling()
  for (const page of pages) {
    if (!live) await signal(page)
    await lobby.watch(page)
  }
  return lobby
}

test('public rooms appear on other browsers, hide when locked, and allow listener chat', async ({
  page: host,
  receiver: guest,
}) => {
  const { frames } = await setup(host, guest)
  const name = 'Coffee break ' + Math.random().toString(36).slice(2, 7)
  await start(host, name)
  await act(host, 'Edit profile')
  await host.getByLabel('Display name').fill('Hidden from the room list')
  await host.getByLabel('Profile photo').setInputFiles('tests/fixtures/from-png.png')
  await host.getByLabel('Photo zoom').waitFor()
  await act(host, 'Save profile')
  const device = await host.evaluate(
    () => JSON.parse(localStorage.getItem('retroutils.voice.profile.v1')!).id,
  )
  await guest.setViewportSize({ width: 320, height: 690 })
  await guest.goto('./')
  const join = guest.getByRole('button', { name: 'Join ' + name, exact: true })
  await expect(join).toBeVisible()
  await expect(guest.getByText(name, { exact: true })).toHaveCount(1)
  expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await act(host, 'Lock room')
  await expect(join).toHaveCount(0)
  await act(host, 'Unlock room')
  await expect(join).toBeVisible()
  await join.press('Enter')
  await expect(guest.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(guest.locator('.empty-seat')).toHaveCount(8)
  await expect(guest.locator('.listener-strip')).toContainText('Hidden from the room list')
  await expect(guest.locator('.listener-strip img')).toHaveCount(1)
  await host.getByLabel('Chat message').fill('Checking listener chat')
  await act(host, 'Send message')
  await expect(guest.getByLabel('1 new message')).toBeVisible()
  await guest.getByRole('button', { name: /^Chat/ }).press('Enter')
  const log = guest.getByRole('log')
  await expect(log).toContainText('Checking listener chat')
  const sample = '<em>hello from a listener</em>'
  await guest.getByLabel('Chat message').fill(sample)
  await guest.getByLabel('Chat message').press('Enter')
  await expect(host.getByRole('log')).toContainText(sample)
  await expect(log).toContainText(sample)
  await expect(host.getByRole('log').locator('em')).toHaveCount(0)
  await expect(host.getByRole('log').locator('.chat-entry')).toHaveCount(2)
  expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  expect(frames.join('')).not.toMatch(
    /Checking listener chat|hello from a listener|Hidden from the room list|data:image/,
  )
  expect(frames.join('')).not.toContain(device)
  await act(guest, 'Leave room')
  await guest.getByRole('dialog').getByRole('button', { name: 'Leave room' }).press('Enter')
  await expect(join).toBeVisible()
  await end(host)
  await expect(join).toHaveCount(0)
})

test('private rooms never publish names, invitations or chat to the homepage', async ({
  page: host,
  receiver: guest,
}) => {
  const { frames } = await setup(host, guest)
  await guest.goto('./')
  await start(host, 'Unlisted sample', true)
  await act(host, 'Invite')
  const link = await host.getByLabel('Private room link').inputValue()
  await act(host, 'Close')
  await expect(guest.getByRole('button', { name: 'Refresh rooms' })).toBeEnabled()
  await act(guest, 'Refresh rooms')
  await expect(guest.getByRole('button', { name: 'Refresh rooms' })).toBeEnabled()
  await expect(guest.getByText('Unlisted sample')).toHaveCount(0)
  await guest.goto(link)
  await act(guest, 'Join room')
  await expect(guest.getByText('Private · Invite only')).toBeVisible()
  await act(guest, 'Chat')
  await guest.getByLabel('Chat message').fill('Only inside this room')
  await act(guest, 'Send message')
  await expect(host.getByRole('log')).toContainText('Only inside this room')
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.join('')).not.toContain(link.split('=')[1])
  expect(frames.join('')).not.toMatch(/Unlisted sample|Only inside this room/)
  await end(host)
})

test('newest public room comes first and the older one stays visible after it closes', async ({
  page: first,
  receiver: second,
  browser,
}) => {
  test.skip(realDirectory, 'Use isolated relays for the ordering fixture.')
  const visitor = await browser.newPage()
  try {
    await setup(first, second, visitor)
    await visitor.goto('./')
    await start(first, 'Afternoon Q&A')
    await start(second, 'Evening hangout')
    const names = visitor.locator('.room-list h3')
    await expect(names).toHaveText(['Evening hangout', 'Afternoon Q&A'])
    await end(second)
    await expect(names).toHaveText(['Afternoon Q&A'])
    await end(first)
    await expect(names).toHaveCount(0)
  } finally {
    await visitor.close()
  }
})
