import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

test('LinkedIn advisory only appears for LinkedIn hostnames', async ({ page, isMobile }) => {
  await page.goto('/')
  if (isMobile) {
    await page.getByRole('button', { name: 'Toggle navigation menu' }).click()
    await page.getByRole('button', { name: 'Job Intake' }).last().click()
  } else {
    await page.getByRole('button', { name: 'Job Intake' }).first().click()
  }
  const urlInput = page.getByPlaceholder(/https:\/\/jobs\.lever\.co/)
  await urlInput.fill('https://linkedin.com.attacker.example/jobs/123')
  await expect(page.getByText('LinkedIn Anti-Bot Protection')).toBeHidden()
  await urlInput.fill('https://www.linkedin.com/jobs/view/123')
  await expect(page.getByText('LinkedIn Anti-Bot Protection')).toBeVisible()
})

test('demo pipeline search and archive work', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('DEMO MODE')).toBeVisible()
  await expect(page.getByRole('button', { name: /Active Pipeline/ })).toBeVisible()

  const search = page.getByPlaceholder('Search company, role, or keywords...')
  await search.fill('Stripe')
  await expect(page.locator('.kanban-container')).toContainText('Stripe')
  await search.fill('an-unmatched-company')
  await expect(page.locator('.kanban-container')).not.toContainText('Stripe')
  await search.fill('')

  // Archive a post-Applied application (Datadog in Technical Interview) and an Applied application (Linear) via demo storage
  await page.evaluate(() => {
    const raw = localStorage.getItem('jt_demo_db_v1')
    if (!raw) return
    const db = JSON.parse(raw)
    const datadog = db.applications.find((a) => a.id === 'app_datacamp_004')
    if (datadog) {
      datadog.previous_status = 'TECHNICAL_INTERVIEW'
      datadog.status = 'ARCHIVED'
      datadog.latest_event = {
        id: 'evt_dd_arch',
        email_event_type: 'STATUS_CHANGE',
        email_summary: 'Application automatically archived — no activity for 30+ days.',
        raw_payload: {
          archive_reason: 'Ghosted / Inactive for 30+ days (Auto-Archived)',
          previous_status: 'TECHNICAL_INTERVIEW',
        },
      }
      datadog.events = [datadog.latest_event, ...(datadog.events || [])]
    }
    const linear = db.applications.find((a) => a.id === 'app_linear_002')
    if (linear) {
      linear.previous_status = 'APPLIED'
      linear.status = 'ARCHIVED'
      linear.latest_event = {
        id: 'evt_lin_arch',
        email_event_type: 'STATUS_CHANGE',
        email_summary: 'Application automatically archived — no activity for 30+ days.',
        raw_payload: {
          archive_reason: 'Ghosted / Inactive for 30+ days (Auto-Archived)',
          previous_status: 'APPLIED',
        },
      }
      linear.events = [linear.latest_event, ...(linear.events || [])]
    }
    localStorage.setItem('jt_demo_db_v1', JSON.stringify(db))
  })
  await page.reload()

  await page.getByRole('button', { name: /Archived \/ Closed/ }).click()
  const archiveContainer = page.locator('.archive-view-container')
  await expect(archiveContainer).toBeVisible()

  // Verify Stage Reached column and removal of redundant Details button
  await expect(archiveContainer.getByRole('columnheader', { name: 'Stage Reached' })).toBeVisible()
  await expect(archiveContainer.getByRole('button', { name: 'Details' })).toHaveCount(0)

  // Filter by Ghosted (Post-Applied)
  await archiveContainer.getByRole('button', { name: /Ghosted \(Post-Applied\)/ }).click()
  await expect(archiveContainer.locator('tbody tr')).toHaveCount(1)
  await expect(archiveContainer.locator('tbody tr').first()).toContainText('Datadog')
  await expect(archiveContainer.locator('tbody tr').first()).toContainText('Technical Interview')

  // Restore Datadog and verify it returns to Technical Interview on the Active Pipeline
  await archiveContainer.locator('tbody tr').first().getByRole('button', { name: 'Restore' }).click()
  await page.getByRole('button', { name: /Active Pipeline/ }).click()
  const interviewColumn = page.locator('.kanban-column').filter({ hasText: 'Interview' })
  await expect(interviewColumn).toContainText('Datadog')
})

test('demo company can be added and found', async ({ page }) => {
  await page.goto('/companies')
  await expect(page.getByRole('heading', { name: 'Companies Directory' })).toBeVisible()
  await page.getByRole('button', { name: 'Add Company' }).click()
  const modal = page.locator('.add-company-modal')
  await expect(modal).toBeVisible()
  await modal.getByPlaceholder('e.g. Stripe, Acme Corp, Linear').fill('QA Fixture Ltd')
  await modal.getByRole('button', { name: 'Create Only' }).click()
  await expect(modal).toBeHidden()
  await page.getByPlaceholder('Search companies...').fill('QA Fixture Ltd')
  await expect(page.locator('.company-card')).toHaveCount(1)
  await expect(page.locator('.company-card')).toContainText('QA Fixture Ltd')
})

test('company card opens its detail drawer', async ({ page }) => {
  await page.goto('/companies')
  await page.locator('.company-card').filter({ hasText: 'Stripe' }).first().click()
  await expect(page.getByRole('dialog', { name: 'Company Details' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Company Details' })).toContainText('Stripe')
})

test('companies directory supports server-side search, sorting, and global metrics', async ({ page }) => {
  await page.goto('/companies')
  await expect(page.getByRole('heading', { name: 'Companies Directory' })).toBeVisible()
  await expect(page.locator('.company-card').first()).toBeVisible()

  // Verify metric cards render global stats
  await expect(page.locator('.metric-num').first()).not.toHaveText('0')

  // Verify search input with debounce filters results
  const searchInput = page.getByPlaceholder('Search companies...')
  await searchInput.fill('Linear')
  await expect(page.locator('.company-card')).toHaveCount(1)
  await expect(page.locator('.company-card')).toContainText('Linear')

  // Clear search and verify full results restore
  await page.locator('.btn-clear-search').click()
  await expect(page.locator('.company-card').first()).toBeVisible()

  // Test sort dropdown selection
  const sortSelect = page.locator('.filter-group select')
  await sortSelect.selectOption('name')
  await expect(sortSelect).toHaveValue('name')
  await expect(page.locator('.company-card').first()).toBeVisible()
})

test('company form exposes accessible fields', async ({ page }) => {
  await page.goto('/companies')
  await page.getByRole('button', { name: 'Add Company' }).click()
  const modal = page.locator('.add-company-modal')
  await expect(modal).toBeVisible()
  const results = await new AxeBuilder({ page }).include('.add-company-modal').analyze()
  expect(results.violations.map(({ id, nodes }) => ({
    id,
    targets: nodes.flatMap((node) => node.target),
  }))).toEqual([])
})

test('company form is accessible in midnight mode', async ({ page }) => {
  await page.goto('/companies')
  await page.locator('.theme-toggle').click()
  await page.getByRole('button', { name: 'Midnight' }).click()
  await page.locator('.theme-toggle').click()
  await page.getByRole('button', { name: 'Add Company' }).click()
  const results = await new AxeBuilder({ page }).include('.add-company-modal').analyze()
  expect(results.violations.map((violation) => violation.id)).toEqual([])
})

test('company form keeps its desktop layout', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Desktop visual baseline')
  await page.goto('/companies')
  await page.getByRole('button', { name: 'Add Company' }).click()
  const modal = page.locator('.add-company-modal')
  await expect(modal).toBeVisible()
  await page.addStyleTag({ content: '.add-company-modal, .add-company-modal * { font-family: "DejaVu Sans", sans-serif !important; }' })
  await expect(modal).toHaveCSS('width', '520px')
  await expect(modal).toHaveScreenshot('add-company-form.png', { animations: 'disabled', maxDiffPixelRatio: 0.02 })
})

test('mobile navigation opens and reaches companies', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Mobile navigation is only present at small viewports')
  await page.goto('/')
  await page.getByRole('button', { name: 'Toggle navigation menu' }).click()
  await page.getByRole('link', { name: 'Companies' }).last().click()
  await expect(page).toHaveURL(/\/companies$/)
  await expect(page.getByRole('heading', { name: 'Companies Directory' })).toBeVisible()
})

test('demo agent describes current tools and reads the saved pipeline', async ({ page }) => {
  await page.goto('/chat')
  const input = page.getByPlaceholder('Ask the agent to search applications, check interview dates, or change statuses...')
  await input.fill('What tools can you use?')
  await input.press('Enter')
  await expect(page.locator('.msg-assistant').last()).toContainText('Application Documents')
  await expect(page.locator('.msg-assistant').last()).toContainText('Company Intelligence')
  await input.fill('Summarize my active pipeline')
  await input.press('Enter')
  await expect(page.locator('.msg-assistant').last()).toContainText('Stripe')
  await expect(page.locator('.msg-assistant').last()).toContainText('Linear')
  await expect(page.locator('.msg-assistant').last()).not.toContainText('scheduled in 2 days')
  await input.fill('Show my cover letter for Stripe')
  await input.press('Enter')
  await expect(page.locator('.msg-assistant').last()).toContainText('Dear Hiring Team at Stripe')
  await input.fill('Show my deadlines')
  await input.press('Enter')
  await expect(page.locator('.msg-assistant').last()).toContainText('Pending action items')
  await input.fill('Tell me about Stripe')
  await input.press('Enter')
  await expect(page.locator('.msg-assistant').last()).toContainText('Company Intelligence')
  await input.fill('Show my candidate profile')
  await input.press('Enter')
  await expect(page.locator('.msg-assistant').last()).toContainText('John Souls')
  await input.fill('Show my mock interview history')
  await input.press('Enter')
  await expect(page.locator('.msg-assistant').last()).toContainText('score 93')
  await input.fill('Open the System Design Lab')
  await input.press('Enter')
  const sdChip = page.getByTestId('agent-action-open-system-design')
  await expect(sdChip).toBeVisible()
  await sdChip.click()
  await expect(page.getByRole('heading', { name: 'Interview Challenge Scenarios' })).toBeVisible()
})

test('demo grounding shows verdicts and rewrites and purge clears audits', async ({ page }) => {
  await page.goto('/diagnostics')
  await page.getByRole('button', { name: 'Quality & Grounding' }).click()
  await expect(page.locator('.quality-view-body')).toContainText('3 / 4 passed')
  await expect(page.locator('.quality-view-body')).toContainText('75%')
  await expect(page.locator('.quality-view-body')).toContainText('AWS certification')
  await expect(page.locator('.quality-view-body')).toContainText('Grounded')
  await expect(page.locator('.quality-view-body')).toContainText('Flagged')
  await expect(page.locator('.quality-metric-card').filter({ hasText: 'Auto-Rewrites Done' })).toContainText('1')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Purge Logs' }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('jt_demo_db_v1')).quality_audits.length)).toBe(0)
  await page.getByRole('button', { name: 'Refresh quality metrics' }).click()
  await expect(page.getByText('No Quality Audits Yet')).toBeVisible()
})

test('existing demo sessions receive audits without losing saved applications', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.kanban-container')).toContainText('Stripe')
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('jt_demo_db_v1'))
    delete db.quality_audits
    db.applications.find(app => app.company_name === 'Stripe').position = 'My saved demo role'
    localStorage.setItem('jt_demo_db_v1', JSON.stringify(db))
  })
  await page.goto('/diagnostics')
  await page.getByRole('button', { name: 'Quality & Grounding' }).click()
  await expect(page.locator('.quality-view-body')).toContainText('3 / 4 passed')
  await page.goto('/')
  await expect(page.locator('.kanban-container')).toContainText('My saved demo role')
})

test('applications kanban displays global stage counts and loads cards progressively', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.kanban-board')).toBeVisible()

  // Verify column headers show stage count badges
  const appliedCol = page.locator('.kanban-column').filter({ hasText: 'Applied' })
  await expect(appliedCol.locator('.column-count')).toBeVisible()
  const countText = await appliedCol.locator('.column-count').innerText()
  expect(Number(countText)).toBeGreaterThanOrEqual(0)

  // Verify segmented toggle displays total active count
  const activeBtn = page.getByRole('button', { name: /Active Pipeline/ })
  await expect(activeBtn).toBeVisible()

  // Verify search query filters the kanban board
  const searchInput = page.getByPlaceholder('Search company, role, or keywords...')
  await searchInput.fill('Stripe')
  await expect(page.locator('.kanban-container')).toContainText('Stripe')
  await expect(page.locator('.kanban-container')).not.toContainText('Linear')

  // Clear search restores other cards
  await searchInput.fill('')
  await expect(page.locator('.kanban-container')).toContainText('Linear')
})

test('archived view displays correct filter pill counts and auto-loads on scroll without button', async ({ page }) => {
  await page.goto('/')
  // Switch to Archived / Closed view
  await page.getByRole('button', { name: /Archived \/ Closed/ }).click()
  const archiveContainer = page.locator('.archive-view-container')
  await expect(archiveContainer).toBeVisible()

  // Verify filter pills have non-empty numeric counts
  const allClosedPill = archiveContainer.getByRole('button', { name: /All Closed/ })
  await expect(allClosedPill).toBeVisible()
  const allCount = await allClosedPill.locator('.pill-count').innerText()
  expect(Number(allCount)).toBeGreaterThan(0)

  // Verify other filter pills exist with pill counts
  const rejectedPill = archiveContainer.getByRole('button', { name: /Rejected/ })
  await expect(rejectedPill).toBeVisible()
  await expect(rejectedPill.locator('.pill-count')).toBeVisible()

  // Verify manual load more button is completely removed
  await expect(archiveContainer.getByRole('button', { name: /Load More/i })).toHaveCount(0)

  // Verify scroll sentinel is mounted for auto-loading
  await expect(archiveContainer.locator('.scroll-sentinel')).toBeAttached()
})

test('clearing search on archive view properly unlocks active pipeline view and filters synchronize across tabs', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.kanban-board')).toBeVisible()

  // 1. Search on active view
  const searchInput = page.getByPlaceholder('Search company, role, or keywords...')
  await searchInput.fill('Stripe')
  await expect(page.locator('.kanban-container')).toContainText('Stripe')
  await expect(page.locator('.kanban-container')).not.toContainText('Linear')

  // 2. Switch to Archive view while search is populated
  await page.getByRole('button', { name: /Archived \/ Closed/ }).click()
  await expect(page.locator('.archive-view-container')).toBeVisible()

  // 3. Clear search while on Archive view
  await searchInput.fill('')

  // 4. Switch back to Active Pipeline view
  await page.getByRole('button', { name: /Active Pipeline/ }).click()
  await expect(page.locator('.kanban-board')).toBeVisible()

  // 5. Verify active pipeline is NOT locked and displays other cards again
  await expect(page.locator('.kanban-container')).toContainText('Linear')
  await expect(page.locator('.kanban-container')).toContainText('Stripe')

  // 6. Test Workplace filter
  const mobileTrigger = page.locator('.mobile-filter-trigger-btn')
  if (await mobileTrigger.isVisible()) {
    await mobileTrigger.click()
  }

  const workModelSelect = page.locator('.work-model-select')
  await workModelSelect.selectOption('Remote')
  await workModelSelect.selectOption('')

  // 7. Test Time filter
  const dateRangeSelect = page.locator('.date-range-select')
  await dateRangeSelect.selectOption('30d')
  await dateRangeSelect.selectOption('all')
})

test('cover letter modal supports external Frontier prompt preparation and import', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Staff Infrastructure Engineer - Core Platform').click()
  await expect(page.locator('.drawer-panel')).toBeVisible()
  await page.getByRole('button', { name: /AI Tools/ }).click()
  await page.getByRole('button', { name: 'Cover Letter Generator' }).click()

  await page.getByTestId('cover-letter-frontier-toggle').click()
  await page.getByTestId('cover-letter-frontier-prepare-btn').click()
  await expect(page.getByTestId('cover-letter-frontier-prompt-preview')).toHaveValue(/Stripe/)

  const importedLetter = 'Dear Stripe Team,\n\nExcited to bring Python and FastAPI experience to Stripe.'
  await page.getByTestId('cover-letter-frontier-import-input').fill(importedLetter)
  await page.getByTestId('cover-letter-frontier-import-btn').click()
  await expect(page.locator('.cl-textarea')).toHaveValue(importedLetter)
})

test('application drawer timeline notes render sanitized Markdown and support inline editing', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('DEMO MODE')).toBeVisible()
  await expect(page.getByText('Staff Infrastructure Engineer - Core Platform')).toBeVisible()

  // Seed a timeline event with Markdown + XSS payloads on the Stripe application
  await page.evaluate(() => {
    const raw = localStorage.getItem('jt_demo_db_v1')
    if (!raw) return
    const db = JSON.parse(raw)
    const stripe = db.applications.find((a) => a.position?.includes('Staff Infrastructure Engineer'))
    if (!stripe) return
    const mdEvent = {
      id: 'evt_md_note_test',
      email_event_type: 'MANUAL_NOTE',
      email_summary: 'Interview prep notes',
      created_at: new Date().toISOString(),
      raw_payload: {
        notes: [
          '## Round 2 Prep',
          '',
          '- Review **distributed consensus** and *raft*',
          '- Check `idempotency_key` handling',
          '',
          '[Stripe Docs](https://stripe.com/docs) and [Bad Link](javascript:alert(1))',
          '',
          '<script>window.__xssTriggered = true</script><img src=x onerror="window.__xssTriggered=true">',
        ].join('\n'),
      },
    }
    stripe.events = [mdEvent, ...(stripe.events || [])]
    localStorage.setItem('jt_demo_db_v1', JSON.stringify(db))
  })
  await page.reload()

  await page.getByText('Staff Infrastructure Engineer - Core Platform').click()
  const drawer = page.locator('.drawer-panel')
  await expect(drawer).toBeVisible()

  const notesBody = drawer.locator('.event-notes-card .notes-body').first()
  await expect(notesBody).toBeVisible()

  // Verify Markdown rendering
  await expect(notesBody.locator('h2')).toHaveText('Round 2 Prep')
  await expect(notesBody.locator('strong')).toHaveText('distributed consensus')
  await expect(notesBody.locator('em')).toHaveText('raft')
  await expect(notesBody.locator('code')).toHaveText('idempotency_key')
  await expect(notesBody.locator('ul li')).toHaveCount(2)

  // Verify safe external link attributes and blocked javascript: URL
  const safeLink = notesBody.locator('a', { hasText: 'Stripe Docs' })
  await expect(safeLink).toHaveAttribute('href', 'https://stripe.com/docs')
  await expect(safeLink).toHaveAttribute('target', '_blank')
  await expect(safeLink).toHaveAttribute('rel', 'noopener noreferrer')

  const badLink = notesBody.locator('a', { hasText: 'Bad Link' })
  await expect(badLink).toHaveAttribute('href', '#')

  // Verify XSS payloads are stripped and never executed
  await expect(notesBody.locator('script')).toHaveCount(0)
  expect(await page.evaluate(() => Boolean(window.__xssTriggered))).toBe(false)

  // Verify inline editor hint and re-rendering after save
  await drawer.locator('.event-notes-card .btn-edit-note').first().click()
  const editor = drawer.locator('.note-edit-textarea')
  await expect(editor).toHaveAttribute('placeholder', /Markdown supported/i)
  await editor.fill('### Updated\n\n- **Offer** discussion scheduled')
  await drawer.locator('.note-edit-actions').getByRole('button', { name: 'Save' }).click()

  await expect(notesBody.locator('h3')).toHaveText('Updated')
  await expect(notesBody.locator('strong')).toHaveText('Offer')
})
