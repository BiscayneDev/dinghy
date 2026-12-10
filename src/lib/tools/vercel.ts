import { z } from 'zod'
import { vercelGet } from '@/lib/integrations/vercel'
import type { Tool, ToolResult, UserContext } from '@/lib/llm/types'

/** Read-only Vercel tools. Every request is a GET. */

function token(ctx: UserContext): string {
    const t = ctx.tokens.vercel?.accessToken
    if (!t) throw new Error('Vercel is not connected')
    return t
}

interface Scope { teamId?: string; label: string }
const MAX_TEAMS = 10

async function scopes(accessToken: string): Promise<Scope[]> {
    const out: Scope[] = [{ label: 'personal' }]
    try {
        const r = (await vercelGet('/v2/teams', accessToken, { limit: MAX_TEAMS })) as { teams?: Array<{ id: string; slug?: string; name?: string }> }
        for (const t of (r.teams ?? []).slice(0, MAX_TEAMS)) out.push({ teamId: t.id, label: t.slug ?? t.name ?? t.id })
    } catch {
        // A token with no team access still works for the personal scope.
    }
    return out
}

interface RawProject {
    id: string
    name: string
    framework?: string | null
    updatedAt?: number
    link?: { repo?: string; org?: string; type?: string }
    latestDeployments?: Array<{ readyState?: string; url?: string; createdAt?: number }>
}

const iso = (ms?: number): string | null => (typeof ms === 'number' ? new Date(ms).toISOString() : null)

async function findProjects(accessToken: string, search?: string): Promise<Array<{ scope: Scope; project: RawProject }>> {
    const found: Array<{ scope: Scope; project: RawProject }> = []
    for (const scope of await scopes(accessToken)) {
        try {
            const r = (await vercelGet('/v9/projects', accessToken, { teamId: scope.teamId, search, limit: 100 })) as { projects?: RawProject[] }
            for (const project of r.projects ?? []) found.push({ scope, project })
        } catch {
            // Skip a scope the token cannot read.
        }
    }
    return found
}

const norm = (s: string): string => s.toLowerCase().replace(/[\s_-]+/g, '')

const ListProjectsInput = z.object({ search: z.string().optional() })

export const vercelListProjects: Tool = {
    name: 'vercel_list_projects',
    description:
        "List the user's Vercel projects across their personal account and teams, with each project's latest deployment state. Pass search to match a name loosely (case-insensitive, partial, hyphens or spaces). Read-only.",
    inputSchema: {
        type: 'object',
        properties: { search: { type: 'string', description: 'Optional project name to look for' } },
    },
    async execute(input: unknown, ctx: UserContext): Promise<ToolResult> {
        try {
            const { search } = ListProjectsInput.parse(input ?? {})
            const all = await findProjects(token(ctx))
            const want = search ? norm(search) : ''
            const hits = all.filter(({ project }) => !want || norm(project.name).includes(want))
            const projects = hits.slice(0, 50).map(({ scope, project }) => {
                const latest = project.latestDeployments?.[0]
                return {
                    name: project.name,
                    scope: scope.label,
                    framework: project.framework ?? null,
                    repo: project.link?.repo ? `${project.link.org ?? ''}/${project.link.repo}` : null,
                    latestDeployment: latest ? { state: latest.readyState ?? null, url: latest.url ?? null, createdAt: iso(latest.createdAt) } : null,
                    updatedAt: iso(project.updatedAt),
                }
            })
            return { success: true, data: { count: projects.length, projects } }
        } catch (err) {
            return { success: false, error: err instanceof Error ? err.message : String(err) }
        }
    },
}

const ListDeploymentsInput = z.object({
    project: z.string().min(1),
    limit: z.number().int().min(1).max(20).optional().default(5),
    production: z.boolean().optional().default(false),
})

interface RawDeployment {
    uid: string
    url?: string
    state?: string
    readyState?: string
    target?: string | null
    created?: number
    meta?: Record<string, string | undefined>
}

export const vercelListDeployments: Tool = {
    name: 'vercel_list_deployments',
    description:
        "Recent deployments for one of the user's Vercel projects, newest first: state (READY, ERROR, BUILDING, QUEUED, CANCELED), production or preview, time, branch and commit message. Use it for 'is the deploy green' or 'did it build'. Read-only.",
    inputSchema: {
        type: 'object',
        properties: {
            project: { type: 'string', description: 'Project name (loose match)' },
            limit: { type: 'number', description: 'How many deployments, 1-20 (default 5)' },
            production: { type: 'boolean', description: 'Only production deployments' },
        },
        required: ['project'],
    },
    async execute(input: unknown, ctx: UserContext): Promise<ToolResult> {
        try {
            const parsed = ListDeploymentsInput.parse(input)
            const accessToken = token(ctx)
            const want = norm(parsed.project)
            const all = await findProjects(accessToken, parsed.project)
            const matches = all.filter(({ project }) => norm(project.name).includes(want))
            const exact = matches.filter(({ project }) => norm(project.name) === want)
            const pool = exact.length ? exact : matches
            if (pool.length === 0) return { success: false, error: `No Vercel project matching "${parsed.project}". Try vercel_list_projects.` }
            if (pool.length > 1) {
                return { success: false, error: `More than one project matches: ${pool.slice(0, 8).map((m) => m.project.name).join(', ')}. Ask which one.` }
            }
            const { scope, project } = pool[0]
            const r = (await vercelGet('/v6/deployments', accessToken, {
                projectId: project.id,
                teamId: scope.teamId,
                limit: parsed.limit,
                target: parsed.production ? 'production' : undefined,
            })) as { deployments?: RawDeployment[] }
            const deployments = (r.deployments ?? []).slice(0, parsed.limit).map((d) => ({
                state: d.state ?? d.readyState ?? null,
                target: d.target ?? 'preview',
                createdAt: iso(d.created),
                url: d.url ?? null,
                branch: d.meta?.githubCommitRef ?? null,
                commit: d.meta?.githubCommitMessage ? d.meta.githubCommitMessage.split('\n')[0].slice(0, 160) : null,
            }))
            return { success: true, data: { project: project.name, scope: scope.label, count: deployments.length, deployments } }
        } catch (err) {
            return { success: false, error: err instanceof Error ? err.message : String(err) }
        }
    },
}
