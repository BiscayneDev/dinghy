import { PaperPage } from '@/components/brand/PaperPage'

export default function NotFound() {
  return (
    <PaperPage
      label="404 · Not found"
      title="Off the"
      accent="charts"
      body="That page does not exist or its private link has expired."
      action={{ href: '/', label: 'Back to Dinghy' }}
    />
  )
}
