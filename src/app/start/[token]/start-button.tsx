import styles from './start.module.css'

export default function StartButton({
  href,
  label,
  secondary = false,
}: {
  href: string
  label: string
  secondary?: boolean
}) {
  return (
    <a className={secondary ? styles.buttonSecondary : styles.button} href={href}>
      <span>{label}</span>
      <span aria-hidden="true">&rarr;</span>
    </a>
  )
}
