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
async function exitToHome(p: Page) {
  await expect(p.getByRole('group', { name: 'Media tools' })).toBeHidden()
  await p.getByRole('button', { name: 'Exit', exact: true }).click()
  await expect(p.getByRole('heading', { name: 'Public rooms' })).toBeVisible()
  await expect(p.getByRole('group', { name: 'Media tools' })).toBeVisible()
  await expect(p.getByRole('dialog')).toHaveCount(0)
  expect(new URL(p.url()).hash).toBe('')
  await expect.poll(() => p.evaluate(() => window.scrollY)).toBe(0)
}
async function end(p: Page) {
  await act(p, 'People in room')
  await act(p, 'End room')
  await p.getByRole('dialog').getByRole('button', { name: 'End room' }).press('Enter')
}
async function rename(p: Page, title: string) {
  await act(p, 'Rename room')
  const dialog = p.getByRole('dialog')
  await dialog.getByLabel('Room name').fill(title)
  await dialog.getByRole('button', { name: 'Save name' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(p.locator('.voice-title h1')).toHaveText(title)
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

test('Exit returns directly to the homepage from a focused room on a short phone', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 320, height: 568 })
  await start(page, 'Saturday night talks', true)
  const exit = page.getByRole('button', { name: 'Exit', exact: true })
  await expect(exit).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('heading', { name: 'Speakers' })).toBeInViewport()
  await expect(page.getByRole('heading', { name: 'Listening' })).toBeInViewport()
  await expect(page.getByRole('log')).toBeHidden()
  await act(page, 'Chat')
  await expect(page.getByRole('log')).toBeInViewport()
  await expect(exit).toBeInViewport({ ratio: 1 })
  await exitToHome(page)
  await expect(page.locator('.voice-live')).toHaveCount(0)
})

test('room titles are limited to 20 characters on creation and rename on a phone', async ({ page }) => {
  await signaling()(page)
  await directory().watch(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('./')
  const name = 'Saturday night talks'
  const input = page.getByLabel('Room name')
  await input.fill(name + ' extra')
  await expect(input).toHaveValue(name)
  await page.getByRole('switch').check()
  await page.getByRole('button', { name: 'Create room', exact: true }).click()
  const title = page.locator('.voice-title h1')
  await expect(title).toHaveText(name)
  const edit = page.getByRole('button', { name: 'Rename room' })
  await expect(edit).toBeInViewport()
  await edit.click()
  const field = page.getByRole('dialog').getByLabel('Room name')
  await field.fill('The Midnight Kitchen' + ' extra')
  await expect(field).toHaveValue('The Midnight Kitchen')
  await field.press('Enter')
  await expect(title).toHaveText('The Midnight Kitchen')
  expect(
    await title.evaluate(
      (el) => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
    ),
  ).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await end(page)
})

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
  await host.getByLabel('Room mode').selectOption('piano')
  await expect(guest.locator('.listing-mode')).toHaveText('Piano Learning Room')
  expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await host.getByLabel('Room mode').selectOption('chill')
  await expect(guest.locator('.listing-mode')).toHaveCount(0)
  await act(host, 'Lock room')
  await expect(join).toHaveCount(0)
  await act(host, 'Unlock room')
  await expect(join).toBeVisible()
  await join.press('Enter')
  await expect(guest.getByRole('heading', { name, exact: true })).toBeVisible()
  await expect(guest.locator('.empty-seat')).toHaveCount(8)
  await expect(guest.locator('.host-seat')).toContainText('Hidden from the room list')
  await expect(guest.locator('.host-seat img')).toHaveCount(1)
  await expect(host.getByRole('log')).toBeHidden()
  await act(host, 'Chat')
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
  await exitToHome(guest)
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
  await expect(guest.getByRole('button', { name: 'Rename room' })).toHaveCount(0)
  await rename(host, 'New private name')
  await expect(guest.locator('.voice-title h1')).toHaveText('New private name')
  await act(host, 'Chat')
  await act(guest, 'Chat')
  await guest.getByLabel('Chat message').fill('Only inside this room')
  await act(guest, 'Send message')
  await expect(host.getByRole('log')).toContainText('Only inside this room')
  await exitToHome(guest)
  await expect(host.getByLabel('People in room')).toHaveText('1')
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.join('')).not.toContain(link.split('=')[1])
  expect(frames.join('')).not.toMatch(/Unlisted sample|New private name|Only inside this room/)
  await end(host)
})

test('host rename updates guests and the public listing without changing the link', async ({
  page: creator,
  receiver: guest,
  browser,
}) => {
  const visitor = await browser.newPage()
  try {
    const { frames } = await setup(creator, guest, visitor)
    const id = Math.random().toString(36).slice(2, 7)
    const original = 'Morning ' + id,
      updated = 'Evening ' + id,
      locked = 'Night ' + id,
      final = 'Daybreak ' + id
    await visitor.goto('./')
    await start(creator, original)
    await act(creator, 'Invite')
    const link = await creator.getByLabel('Public room link').inputValue()
    await act(creator, 'Close')
    await guest.goto(link)
    await act(guest, 'Join room')
    await expect(guest.locator('.voice-title h1')).toHaveText(original)
    const listed = (name: string) => visitor.getByRole('button', { name: 'Join ' + name, exact: true })
    await expect(listed(original)).toBeVisible()
    await expect(guest.getByRole('button', { name: 'Rename room' })).toHaveCount(0)
    await act(creator, 'Rename room')
    const field = creator.getByRole('dialog').getByLabel('Room name')
    await expect(field).toHaveValue(original)
    await field.fill('   ')
    await expect(creator.getByRole('button', { name: 'Save name' })).toBeDisabled()
    await act(creator, 'Cancel')
    await expect(creator.locator('.voice-title h1')).toHaveText(original)
    await rename(creator, updated)
    await expect(guest.locator('.voice-title h1')).toHaveText(updated)
    await expect(listed(updated)).toBeVisible()
    await expect(listed(original)).toHaveCount(0)
    await act(creator, 'Lock room')
    await expect(listed(updated)).toHaveCount(0)
    await rename(creator, locked)
    await expect(guest.locator('.voice-title h1')).toHaveText(locked)
    expect(frames.join('')).not.toContain(locked)
    await act(creator, 'Unlock room')
    await expect(listed(locked)).toBeVisible()
    await exitToHome(creator)
    await guest.setViewportSize({ width: 320, height: 720 })
    await rename(guest, final)
    await expect(listed(final)).toBeVisible()
    await expect(listed(locked)).toHaveCount(0)
    await act(guest, 'Invite')
    await expect(guest.getByLabel('Public room link')).toHaveValue(link)
    await act(guest, 'Close')
    await end(guest)
    await expect(listed(final)).toHaveCount(0)
  } finally {
    await visitor.close()
  }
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
    await rename(first, 'Renamed Q&A')
    await expect(names).toHaveText(['Evening hangout', 'Renamed Q&A'])
    await end(second)
    await expect(names).toHaveText(['Renamed Q&A'])
    await end(first)
    await expect(names).toHaveCount(0)
  } finally {
    await visitor.close()
  }
})

test('my room remembers a rename, privacy and lock across visits until profile reset', async ({
  page,
}) => {
  const { frames } = await setup(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await start(page, 'Book club', true)
  await rename(page, 'Hidden book club')
  await act(page, 'Invite')
  const first = await page.getByLabel('Private room link').inputValue()
  await act(page, 'Close')
  await act(page, 'Lock room')
  await exitToHome(page)
  await page.reload()
  const card = page.getByRole('region', { name: 'My room' })
  await expect(card).toContainText('Hidden book club')
  await expect(card).toContainText('Private · Locked')
  await expect(page.getByRole('button', { name: 'Create room' })).toHaveCount(0)
  await act(page, 'Edit profile')
  await page.getByLabel('Display name').fill('Book lover')
  await act(page, 'Save profile')
  await act(page, 'Open my room')
  await expect(page.locator('.voice-title h1')).toHaveText('Hidden book club')
  await expect(page.getByRole('button', { name: 'Invite' })).toBeDisabled()
  await act(page, 'Unlock room')
  await act(page, 'Invite')
  expect(await page.getByLabel('Private room link').inputValue()).not.toBe(first)
  await act(page, 'Close')
  await end(page)
  await expect(card).toContainText('Private · Invite only')
  await act(page, 'Edit room settings')
  await expect(page.getByLabel('Room name')).toHaveValue('Hidden book club')
  await page.getByLabel('Room name').fill('Public book club')
  await page.getByRole('switch', { name: 'Private room' }).uncheck()
  await act(page, 'Save changes')
  await expect(card).toContainText('Public book club')
  await page.reload()
  await expect(card).toContainText('Public book club')
  await expect(card).toContainText('Public · Listed when open')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await act(page, 'Open my room')
  await expect(page.getByText(/Listed on homepage/)).toBeVisible()
  await exitToHome(page)
  expect(frames.join('')).not.toContain('Hidden book club')
  expect(frames.join('')).not.toContain(first.split('=')[1])
  await act(page, 'Edit profile')
  await act(page, 'Reset profile')
  await act(page, 'Reset profile')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Create room' })).toBeVisible()
  await expect(card).toHaveCount(0)
})

test('my room reconnects to a live handoff and never replaces a visiting host’s own room', async ({
  page: owner,
  receiver: guest,
}) => {
  await setup(owner, guest)
  await start(guest, 'Other room', true)
  await exitToHome(guest)
  await start(owner, 'First room', true)
  await act(owner, 'Invite')
  const link = await owner.getByLabel('Private room link').inputValue()
  await act(owner, 'Close')
  await guest.goto(link)
  await act(guest, 'Join room')
  await expect(guest.locator('.voice-title h1')).toHaveText('First room')
  await exitToHome(owner)
  await expect(guest.getByRole('button', { name: 'Invite' })).toBeEnabled()
  await rename(guest, 'Live title')
  await owner.reload()
  await expect(owner.getByRole('button', { name: 'Open my room' })).toHaveCount(0)
  await act(owner, 'Rejoin room')
  await expect(owner.locator('.voice-title h1')).toHaveText('Live title')
  await expect(owner.locator('.room-self')).toContainText('Welcome back')
  await expect(owner.getByLabel('People in room')).toHaveText('2')
  await end(guest)
  await expect(guest.locator('.saved-room h3')).toHaveText('Other room')
  await expect(owner.locator('.saved-room h3')).toHaveText('First room')
  await expect(owner.getByRole('button', { name: 'Open my room' })).toBeEnabled()
})

test('my room only clears an old invite when the conversation is no longer reachable', async ({
  page: owner,
  receiver: guest,
}) => {
  await setup(owner, guest)
  await start(owner, 'Star gazing', true)
  await act(owner, 'Invite')
  const link = await owner.getByLabel('Private room link').inputValue()
  await act(owner, 'Close')
  await guest.goto(link)
  await act(guest, 'Join room')
  await expect(guest.locator('.voice-title h1')).toHaveText('Star gazing')
  await exitToHome(owner)
  await expect(guest.getByRole('button', { name: 'Invite' })).toBeEnabled()
  await act(guest, 'Lock room')
  await act(owner, 'Rejoin room')
  await expect(owner.getByRole('alert')).toContainText('locked')
  await expect(owner.getByRole('button', { name: 'Rejoin room' })).toBeEnabled()
  await exitToHome(guest)
  await act(owner, 'Rejoin room')
  await expect(owner.getByRole('alert')).toContainText('previous conversation')
  await act(owner, 'Open my room')
  await expect(owner.locator('.voice-title h1')).toHaveText('Star gazing')
  await expect(owner.getByRole('button', { name: 'Invite' })).toBeEnabled()
})

test('my room syncs a generated name and prevents stale edits from another tab', async ({ page }) => {
  const other = await page.context().newPage()
  try {
    await setup(page, other)
    await page.goto('./')
    await page.getByRole('switch').check()
    await act(page, 'Create room')
    const title = await page.locator('.voice-title h1').innerText()
    expect(title).toContain('Lounge')
    await other.goto('./')
    await expect(other.locator('.saved-room h3')).toHaveText(title)
    await act(other, 'Edit room settings')
    await other.getByLabel('Room name').fill('Stale name')
    await act(other, 'Save changes')
    await expect(other.getByRole('alert')).toContainText('other tab')
    await rename(page, 'New name')
    await expect(other.locator('.saved-room h3')).toHaveText('New name')
    await exitToHome(page)
    await act(other, 'Edit room settings')
    await other.getByRole('switch', { name: 'Open locked' }).check()
    await act(other, 'Save changes')
    await expect(page.locator('.saved-room')).toContainText('Private · Locked')
    await act(page, 'Open my room')
    await expect(page.locator('.voice-title h1')).toHaveText('New name')
    await expect(page.getByRole('button', { name: 'Unlock room' })).toBeVisible()
  } finally {
    await other.close()
  }
})
