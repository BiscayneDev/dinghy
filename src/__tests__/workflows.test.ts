import { describe, expect, it } from 'vitest'
import { needsChanged, planRun, renderWorkflowDraft, runTask, validateWorkflow } from '@/lib/workflows/model'
import { buildSystemPrompt } from '@/lib/spectrum/dinghy'

const ok = (v: ReturnType<typeof validateWorkflow>) => {
  if (!v.ok) throw new Error(v.error)
  return v.def
}

describe('workflow model', () => {
  it('accepts a read-only workflow and normalizes the site', () => {
    const d = ok(validateWorkflow({ name: ' check   expenses ', steps: ['open reports', 'read totals'], needs: ['https://www.concur.com/'] }))
    expect(d.name).toBe('check expenses')
    expect(d.needs).toEqual(['concur.com'])
  })
  it('rejects steps that send as the user, spend, or touch secrets', () => {
    for (const step of ['email my boss as me the totals', 'buy the cheapest one', 'enter my password', 'change my account settings']) {
      expect(validateWorkflow({ name: 'x', steps: [step] }).ok).toBe(false)
    }
  })
  it('rejects denylisted sites, many sites, empty and oversized input', () => {
    expect(validateWorkflow({ name: 'x', steps: ['a'], needs: ['chase.com'] }).ok).toBe(false)
    expect(validateWorkflow({ name: 'x', steps: ['a'], needs: ['github.com', 'notion.so'] }).ok).toBe(false)
    expect(validateWorkflow({ name: '', steps: ['a'] }).ok).toBe(false)
    expect(validateWorkflow({ name: 'x', steps: [] }).ok).toBe(false)
    expect(validateWorkflow({ name: 'x', steps: Array(13).fill('a') }).ok).toBe(false)
  })
  it('fails closed when a needed login is gone', () => {
    const d = ok(validateWorkflow({ name: 'x', steps: ['a'], needs: ['concur.com'] }))
    const p = planRun(d, [])
    expect(p.ok).toBe(false)
    if (!p.ok) expect(p.error).toContain('concur.com')
    expect(planRun(d, ['concur.com'])).toEqual({ ok: true, site: 'concur.com' })
  })
  it('flags widened needs and renders the draft with the safety line', () => {
    const a = ok(validateWorkflow({ name: 'x', steps: ['a'], needs: [] }))
    const b = ok(validateWorkflow({ name: 'x', steps: ['a'], needs: ['github.com'] }))
    expect(needsChanged(a, b)).toBe(true)
    expect(renderWorkflowDraft(b, false)).toContain('read-only')
    expect(renderWorkflowDraft(b, true)).toMatch(/^Replace/)
    expect(runTask(a)).toContain('1. a')
  })
  it('prompt names the workflow tools when computer is enabled', () => {
    const p = buildSystemPrompt([], false, { google: true, wallet: false, computer: true })
    for (const t of ['workflow_save', 'workflow_run', 'workflow_update', 'workflow_delete', 'workflow_list']) {
      expect(p).toContain(t)
    }
  })
})
