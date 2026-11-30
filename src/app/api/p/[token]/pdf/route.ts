import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { loadPublicPageByToken } from '@/lib/files/first-party-page'
import { renderFile } from '@/lib/files/render'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
): Promise<NextResponse> {
  const { token } = await params
  const page = await loadPublicPageByToken(token)
  if (!page) {
    return new NextResponse('Page not found or expired', { status: 404 })
  }

  if (page.pdfStoragePath) {
    const filename = page.pdfStoragePath.split('/').pop() || 'dinghy-document.pdf'
    const signed = await createServerClient()
      .storage.from('dinghy-files')
      .createSignedUrl(page.pdfStoragePath, 60, { download: filename })
    if (!signed.error && signed.data?.signedUrl) {
      return NextResponse.redirect(signed.data.signedUrl, {
        status: 302,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }
  }

  // On-demand fallback PDF render if no pre-uploaded PDF path was stored.
  const rendered = await renderFile(
    { title: page.title, ...(page.subtitle ? { subtitle: page.subtitle } : {}), body: page.markdown },
    'pdf'
  )
  return new NextResponse(new Uint8Array(rendered.bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${rendered.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
