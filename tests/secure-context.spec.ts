import { expect, test } from '@playwright/test'

test('HTTP explains the secure connection requirement and preserves private invitations', async ({
  page,
  baseURL,
}) => {
  // Localhost is a secure context even over HTTP. Use a test origin backed
  // by our own build so the browser applies its real HTTP restrictions.
  const origin = 'http://retro.test/'
  await page.route(origin + '**', async (route) => {
    const url = new URL(route.request().url())
    const response = await page.request.get(new URL(url.pathname + url.search, baseURL).href)
    await route.fulfill({ response })
  })
  await page.setViewportSize({ width: 320, height: 730 })
  for (const tool of ['room', 'share']) {
    const fragment = '#' + tool + '=' + 'ab'.repeat(32)
    await page.goto(origin + fragment)
    await expect(page.getByRole('alert')).toHaveText(tool === 'room' ? /microphone.*HTTP/ : /HTTPS/)
    await expect(page.getByRole('link', { name: 'Open securely with HTTPS' })).toHaveAttribute(
      'href',
      'https://retro.test/' + fragment,
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  }
  // Finish proxying late font and icon requests before Playwright closes the page.
  await page.unrouteAll({ behavior: 'wait' })
})
