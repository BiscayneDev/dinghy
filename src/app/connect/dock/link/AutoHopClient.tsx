'use client'

import { useEffect } from 'react'

export function AutoHopClient({ href }: { href: string }) {
    useEffect(() => {
        // Auto-redirect real mobile/desktop browsers immediately while keeping static OG metadata intact for iMessage link previews.
        const t = setTimeout(() => {
            window.location.replace(href)
        }, 120)
        return () => clearTimeout(t)
    }, [href])

    return null
}
